import grpc
import asyncio
from concurrent import futures
import numpy as np

import inversion_pb2
import inversion_pb2_grpc
from inversion_engine import (
    InversionFramework, ForwardModel, ObjectiveFunction,
    WellOptimizer, GridConfig, InversionConfig
)


class InversionService(inversion_pb2_grpc.InversionServiceServicer):

    def __init__(self):
        self.forward_model = ForwardModel()
        self.well_optimizer = WellOptimizer()

    def ForwardModel(self, request, context):
        try:
            source_params = {
                'source_x': request.source_params.source_x,
                'source_y': request.source_params.source_y,
                'source_strength': request.source_params.source_strength,
                'release_start': request.source_params.release_start,
                'release_end': request.source_params.release_end
            }

            wells = [{'id': w.id, 'x': w.x, 'y': w.y} for w in request.wells]

            result = self.forward_model.solve(source_params, wells)

            response = inversion_pb2.ForwardResponse()
            response.success = True
            response.final_concentration.extend(
                result['finalConcentration'].flatten().tolist()
            )
            response.grid_size = GridConfig().GRID_SIZE

            for well_id, observations in result['wellObservations'].items():
                obs_list = inversion_pb2.ObservationList()
                for obs in observations:
                    o = inversion_pb2.Observation()
                    o.well_id = well_id
                    o.time = obs['time']
                    o.concentration = obs['concentration']
                    obs_list.observations.append(o)
                response.well_observations[well_id].CopyFrom(obs_list)

            return response

        except Exception as e:
            return inversion_pb2.ForwardResponse(
                success=False,
                error=str(e)
            )

    def RunInversion(self, request, context):
        try:
            wells = [{'id': w.id, 'x': w.x, 'y': w.y} for w in request.wells]

            observed_data = {}
            for obs in request.observations:
                if obs.well_id not in observed_data:
                    observed_data[obs.well_id] = []
                observed_data[obs.well_id].append({
                    'time': obs.time,
                    'concentration': obs.concentration
                })

            framework = InversionFramework(
                wells=wells,
                observed_data=observed_data,
                options={
                    'max_iterations': request.max_iterations if request.max_iterations > 0 else 100,
                    'learning_rate': request.learning_rate if request.learning_rate > 0 else 0.1
                }
            )

            if request.HasField('initial_guess'):
                framework.source_params = {
                    'source_x': request.initial_guess.source_x,
                    'source_y': request.initial_guess.source_y,
                    'source_strength': request.initial_guess.source_strength,
                    'release_start': request.initial_guess.release_start,
                    'release_end': request.initial_guess.release_end
                }

            snapshots = []

            async def on_iteration(snapshot):
                pb_snapshot = self._dict_to_snapshot(snapshot)
                snapshots.append(pb_snapshot)

            framework.on_iteration = on_iteration

            loop = asyncio.get_event_loop()
            loop.run_until_complete(framework.run())

            for snapshot in snapshots:
                yield snapshot

        except Exception as e:
            yield inversion_pb2.InversionSnapshot(
                iteration=-1,
                is_best=False
            )

    def EvaluateCost(self, request, context):
        try:
            source_params = {
                'source_x': request.source_params.source_x,
                'source_y': request.source_params.source_y,
                'source_strength': request.source_params.source_strength,
                'release_start': request.source_params.release_start,
                'release_end': request.source_params.release_end
            }

            wells = [{'id': w.id, 'x': w.x, 'y': w.y} for w in request.wells]

            observed_data = {}
            for obs in request.observations:
                if obs.well_id not in observed_data:
                    observed_data[obs.well_id] = []
                observed_data[obs.well_id].append({
                    'time': obs.time,
                    'concentration': obs.concentration
                })

            from inversion_engine import ObjectiveFunction, Regularizer
            regularizer = Regularizer()
            obj_func = ObjectiveFunction(self.forward_model, regularizer)

            result = obj_func.evaluate(source_params, wells, observed_data)

            cost_components = inversion_pb2.CostComponents(
                total=result['total'],
                data_fit=result['data_fit'],
                gradient_fit=result['gradient_fit'],
                regularization=result['regularization'],
                regularization_param=result['regularization_param'],
                regularization_type=result['regularization_type'],
                noise_level=result['noise_level']
            )

            return inversion_pb2.CostEvaluationResponse(
                success=True,
                cost_components=cost_components
            )

        except Exception as e:
            return inversion_pb2.CostEvaluationResponse(
                success=False,
                error=str(e)
            )

    def OptimizeWells(self, request, context):
        try:
            existing_wells = [
                {'id': w.id, 'x': w.x, 'y': w.y}
                for w in request.existing_wells
            ]

            result = self.well_optimizer.optimize(
                num_wells=request.num_wells,
                min_distance=request.min_distance if request.min_distance > 0 else 5.0,
                existing_wells=existing_wells,
                strategy=request.strategy if request.strategy else 'uniform'
            )

            response = inversion_pb2.WellOptimizationResponse()
            response.success = True
            response.coverage_score = result['coverage_score']
            response.explanation = result['explanation']

            for well in result['recommended_wells']:
                pb_well = inversion_pb2.Well()
                pb_well.id = well['id']
                pb_well.x = well['x']
                pb_well.y = well['y']
                response.recommended_wells.append(pb_well)

            return response

        except Exception as e:
            return inversion_pb2.WellOptimizationResponse(
                success=False,
                error=str(e)
            )

    def _dict_to_snapshot(self, snapshot: dict) -> inversion_pb2.InversionSnapshot:
        pb_snapshot = inversion_pb2.InversionSnapshot()
        pb_snapshot.iteration = snapshot['iteration']
        pb_snapshot.cost = snapshot['cost']
        pb_snapshot.concentration_field.extend(snapshot['concentration_field'])
        pb_snapshot.grid_size = snapshot['grid_size']
        pb_snapshot.gradient_norm = snapshot['gradient_norm']
        pb_snapshot.cost_change = snapshot['cost_change']
        pb_snapshot.learning_rate = snapshot['learning_rate']
        pb_snapshot.restart_count = snapshot['restart_count']
        pb_snapshot.stagnation_count = snapshot.get('stagnation_count', 0)
        pb_snapshot.is_best = snapshot['is_best']

        params = snapshot.get('source_params', {})
        pb_snapshot.source_params.CopyFrom(inversion_pb2.SourceParams(
            source_x=params.get('source_x', 0),
            source_y=params.get('source_y', 0),
            source_strength=params.get('source_strength', 0),
            release_start=params.get('release_start', 0),
            release_end=params.get('release_end', 0)
        ))

        cost_components = snapshot.get('cost_components', {})
        pb_snapshot.cost_components.CopyFrom(inversion_pb2.CostComponents(
            total=cost_components.get('total', 0),
            data_fit=cost_components.get('data_fit', 0),
            gradient_fit=cost_components.get('gradient_fit', 0),
            regularization=cost_components.get('regularization', 0),
            regularization_param=cost_components.get('regularization_param', 0),
            regularization_type=cost_components.get('regularization_type', 'elastic_net'),
            noise_level=cost_components.get('noise_level', 0)
        ))

        return pb_snapshot


def serve():
    server = grpc.aio.server(futures.ThreadPoolExecutor(max_workers=10))
    inversion_pb2_grpc.add_InversionServiceServicer_to_server(
        InversionService(), server
    )
    server.add_insecure_port('[::]:50051')
    print("Python gRPC服务启动，端口: 50051")
    server.start()
    server.wait_for_termination()


if __name__ == '__main__':
    serve()
