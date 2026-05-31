import numpy as np
from dataclasses import dataclass
from typing import List, Dict, Tuple, Optional
import time


@dataclass
class GridConfig:
    GRID_SIZE: int = 40
    DX: float = 1.0
    DY: float = 1.0
    DT: float = 0.1
    DIFFUSION_COEFF: float = 0.5
    VELOCITY_X: float = 0.3
    VELOCITY_Y: float = 0.0
    POROSITY: float = 0.3
    DECAY_RATE: float = 0.01
    TOTAL_TIME: float = 50.0


@dataclass
class InversionConfig:
    SPATIAL_GRADIENT_WEIGHT: float = 0.35
    REGULARIZATION_BASE: float = 0.01
    REGULARIZATION_MAX: float = 0.5
    NOISE_THRESHOLD: float = 0.2
    ADAM_BETA1: float = 0.9
    ADAM_BETA2: float = 0.999
    ADAM_EPSILON: float = 1e-8
    GRADIENT_CLIP_NORM: float = 10.0
    MAX_RESTARTS: int = 5
    HUBER_DELTA: float = 1.0
    ELASTIC_NET_L1_RATIO: float = 0.3


class ForwardModel:
    def __init__(self, config: GridConfig = None):
        self.config = config or GridConfig()

    def solve(self, source_params: Dict, wells: List[Dict]) -> Dict:
        cfg = self.config
        source_x = source_params['source_x']
        source_y = source_params['source_y']
        source_strength = source_params['source_strength']
        release_start = source_params['release_start']
        release_end = source_params['release_end']

        concentration = np.zeros((cfg.GRID_SIZE, cfg.GRID_SIZE))
        history = []
        well_observations = {well['id']: [] for well in wells}
        gradient_observations = {well['id']: [] for well in wells}

        num_steps = int(cfg.TOTAL_TIME / cfg.DT)

        for step in range(num_steps + 1):
            t = step * cfg.DT

            if release_start <= t <= release_end:
                sx = int(source_x)
                sy = int(source_y)
                if 0 <= sx < cfg.GRID_SIZE and 0 <= sy < cfg.GRID_SIZE:
                    concentration[sx, sy] += (source_strength * cfg.DT) / cfg.POROSITY

            new_concentration = np.zeros((cfg.GRID_SIZE, cfg.GRID_SIZE))

            for i in range(cfg.GRID_SIZE):
                for j in range(cfg.GRID_SIZE):
                    laplacian = 0.0
                    if i > 0:
                        laplacian += concentration[i - 1, j]
                    if i < cfg.GRID_SIZE - 1:
                        laplacian += concentration[i + 1, j]
                    if j > 0:
                        laplacian += concentration[i, j - 1]
                    if j < cfg.GRID_SIZE - 1:
                        laplacian += concentration[i, j + 1]
                    laplacian -= 4 * concentration[i, j]
                    laplacian /= (cfg.DX * cfg.DY)

                    advection_x = 0.0
                    if i > 0:
                        advection_x = -cfg.VELOCITY_X * (concentration[i, j] - concentration[i - 1, j]) / cfg.DX

                    advection_y = 0.0
                    if j > 0:
                        advection_y = -cfg.VELOCITY_Y * (concentration[i, j] - concentration[i, j - 1]) / cfg.DY

                    decay = -cfg.DECAY_RATE * concentration[i, j]
                    dCdt = cfg.DIFFUSION_COEFF * laplacian + advection_x + advection_y + decay

                    new_concentration[i, j] = max(0, concentration[i, j] + cfg.DT * dCdt)

            concentration = new_concentration.copy()

            for well in wells:
                wi = int(well['x'])
                wj = int(well['y'])
                if 0 <= wi < cfg.GRID_SIZE and 0 <= wj < cfg.GRID_SIZE:
                    well_observations[well['id']].append({
                        'time': t,
                        'concentration': concentration[wi, wj]
                    })

                    dCdx, dCdy = self._compute_gradient(concentration, wi, wj)
                    gradient_observations[well['id']].append({
                        'time': t,
                        'dCdx': dCdx,
                        'dCdy': dCdy,
                        'magnitude': np.sqrt(dCdx ** 2 + dCdy ** 2)
                    })

            if step % 5 == 0 or step == num_steps:
                history.append({
                    'time': t,
                    'concentration': concentration.copy()
                })

        return {
            'finalConcentration': concentration,
            'history': history,
            'wellObservations': well_observations,
            'gradientObservations': gradient_observations
        }

    def _compute_gradient(self, concentration: np.ndarray, i: int, j: int) -> Tuple[float, float]:
        cfg = self.config
        dCdx = 0.0
        dCdy = 0.0

        if 0 < i < cfg.GRID_SIZE - 1:
            dCdx = (concentration[i + 1, j] - concentration[i - 1, j]) / (2 * cfg.DX)
        elif i == 0:
            dCdx = (concentration[i + 1, j] - concentration[i, j]) / cfg.DX
        else:
            dCdx = (concentration[i, j] - concentration[i - 1, j]) / cfg.DX

        if 0 < j < cfg.GRID_SIZE - 1:
            dCdy = (concentration[i, j + 1] - concentration[i, j - 1]) / (2 * cfg.DY)
        elif j == 0:
            dCdy = (concentration[i, j + 1] - concentration[i, j]) / cfg.DY
        else:
            dCdy = (concentration[i, j] - concentration[i, j - 1]) / cfg.DY

        return dCdx, dCdy


class AdjointModel:
    def __init__(self, config: GridConfig = None):
        self.config = config or GridConfig()

    def solve(self, source_params: Dict, wells: List[Dict],
              observed_data: Dict[str, List[Dict]],
              final_concentration: np.ndarray,
              regularization_param: float) -> Dict:
        cfg = self.config
        source_x = source_params['source_x']
        source_y = source_params['source_y']
        source_strength = source_params['source_strength']

        adjoint = np.zeros((cfg.GRID_SIZE, cfg.GRID_SIZE))
        gradient = {'x': 0.0, 'y': 0.0, 'strength': 0.0, 'time': 0.0}

        num_steps = int(cfg.TOTAL_TIME / cfg.DT)

        for step in range(num_steps, -1, -1):
            t = step * cfg.DT

            observation_term = np.zeros((cfg.GRID_SIZE, cfg.GRID_SIZE))
            for well in wells:
                wi = int(well['x'])
                wj = int(well['y'])

                observations = observed_data.get(well['id'], [])
                observed_at_time = None
                for obs in observations:
                    if abs(obs['time'] - t) < cfg.DT * 2:
                        observed_at_time = obs
                        break

                if observed_at_time and 0 <= wi < cfg.GRID_SIZE and 0 <= wj < cfg.GRID_SIZE:
                    simulated_conc = final_concentration[wi, wj]
                    residual = simulated_conc - observed_at_time['concentration']
                    observation_term[wi, wj] = self._huber_derivative(residual)

            new_adjoint = np.zeros((cfg.GRID_SIZE, cfg.GRID_SIZE))
            for i in range(cfg.GRID_SIZE):
                for j in range(cfg.GRID_SIZE):
                    laplacian = 0.0
                    if i > 0:
                        laplacian += adjoint[i - 1, j]
                    if i < cfg.GRID_SIZE - 1:
                        laplacian += adjoint[i + 1, j]
                    if j > 0:
                        laplacian += adjoint[i, j - 1]
                    if j < cfg.GRID_SIZE - 1:
                        laplacian += adjoint[i, j + 1]
                    laplacian -= 4 * adjoint[i, j]
                    laplacian /= (cfg.DX * cfg.DY)

                    adv_back_x = 0.0
                    if i < cfg.GRID_SIZE - 1:
                        adv_back_x = cfg.VELOCITY_X * (adjoint[i + 1, j] - adjoint[i, j]) / cfg.DX

                    adv_back_y = 0.0
                    if j < cfg.GRID_SIZE - 1:
                        adv_back_y = cfg.VELOCITY_Y * (adjoint[i, j + 1] - adjoint[i, j]) / cfg.DY

                    decay = cfg.DECAY_RATE * adjoint[i, j]
                    dAdjointDt = cfg.DIFFUSION_COEFF * laplacian + adv_back_x + adv_back_y + decay + observation_term[i, j]

                    new_adjoint[i, j] = max(0, adjoint[i, j] + cfg.DT * dAdjointDt)

            adjoint = new_adjoint.copy()

            sx = int(source_x)
            sy = int(source_y)
            if 0 <= sx < cfg.GRID_SIZE and 0 <= sy < cfg.GRID_SIZE:
                gradient['x'] += adjoint[sx, sy] * (source_x - sx)
                gradient['y'] += adjoint[sx, sy] * (source_y - sy)
                gradient['strength'] += adjoint[sx, sy]

        gradient['x'] += regularization_param * source_x * 0.01
        gradient['y'] += regularization_param * source_y * 0.01
        gradient['strength'] += regularization_param * source_strength * 0.02

        return {
            'gradient': gradient,
            'finalAdjoint': adjoint
        }

    def _huber_derivative(self, residual: float) -> float:
        config = InversionConfig()
        abs_r = abs(residual)
        if abs_r <= config.HUBER_DELTA:
            return residual
        else:
            return config.HUBER_DELTA * np.sign(residual)


class Regularizer:
    def __init__(self, config: InversionConfig = None):
        self.config = config or InversionConfig()

    def tikhonov(self, source_params: Dict) -> float:
        strength_penalty = source_params['source_strength'] ** 2
        time_range = source_params['release_end'] - source_params['release_start']
        time_penalty = time_range ** 2
        return strength_penalty * 0.001 + time_penalty * 0.00001

    def elastic_net(self, source_params: Dict) -> float:
        l2_penalty = self.tikhonov(source_params)
        l1_penalty = abs(source_params['source_strength']) * 0.001 + abs(
            source_params['release_end'] - source_params['release_start']) * 0.00001
        return self.config.ELASTIC_NET_L1_RATIO * l1_penalty + \
               (1 - self.config.ELASTIC_NET_L1_RATIO) * l2_penalty

    def huber(self, source_params: Dict) -> float:
        delta = self.config.HUBER_DELTA
        strength_residual = source_params['source_strength']
        time_residual = source_params['release_end'] - source_params['release_start']
        return self._huber_loss(strength_residual, delta) * 0.001 + \
               self._huber_loss(time_residual, delta * 10) * 0.00001

    def _huber_loss(self, residual: float, delta: float) -> float:
        abs_r = abs(residual)
        if abs_r <= delta:
            return 0.5 * residual ** 2
        else:
            return delta * (abs_r - 0.5 * delta)

    def compute(self, source_params: Dict, reg_type: str = 'elastic') -> float:
        if reg_type == 'tikhonov':
            return self.tikhonov(source_params)
        elif reg_type == 'huber':
            return self.huber(source_params)
        else:
            return self.elastic_net(source_params)

    def adaptive_parameter(self, noise_level: float, iteration: int,
                           max_iterations: int, well_count: int) -> float:
        noise_factor = min(noise_level / self.config.NOISE_THRESHOLD, 1.0)
        iteration_factor = 1.0 - (iteration / max_iterations) * 0.5
        well_factor = max(0.2, 1.0 - well_count * 0.05)

        reg_param = self.config.REGULARIZATION_BASE + noise_factor * self.config.REGULARIZATION_MAX
        reg_param *= iteration_factor * well_factor
        return reg_param


class ObjectiveFunction:
    def __init__(self, forward_model: ForwardModel, regularizer: Regularizer,
                 config: InversionConfig = None):
        self.forward_model = forward_model
        self.regularizer = regularizer
        self.config = config or InversionConfig()

    def evaluate(self, source_params: Dict, wells: List[Dict],
                 observed_data: Dict[str, List[Dict]],
                 options: Dict = None) -> Dict:
        options = options or {}
        iteration = options.get('iteration', 0)
        max_iterations = options.get('max_iterations', 100)

        data_result = self._compute_data_misfit(source_params, wells, observed_data)
        gradient_result = self._compute_spatial_gradient_misfit(
            wells, observed_data, data_result['well_observations'])

        noise_level = self._estimate_noise_level(observed_data)
        regularization_param = self.regularizer.adaptive_parameter(
            noise_level, iteration, max_iterations, len(wells))
        regularization_cost = self.regularizer.compute(source_params, 'elastic')

        weight = self.config.SPATIAL_GRADIENT_WEIGHT
        total_cost = (1 - weight) * data_result['cost'] + \
                     weight * gradient_result['cost'] + \
                     regularization_param * regularization_cost

        return {
            'total': total_cost,
            'data_fit': data_result['cost'],
            'gradient_fit': gradient_result['cost'],
            'regularization': regularization_param * regularization_cost,
            'regularization_param': regularization_param,
            'regularization_type': 'elastic_net',
            'noise_level': noise_level,
            'data_count': data_result['count'],
            'gradient_count': gradient_result['count'],
            'forwardResult': data_result['forward_result']
        }

    def _compute_data_misfit(self, source_params: Dict, wells: List[Dict],
                             observed_data: Dict[str, List[Dict]]) -> Dict:
        cfg = self.forward_model.config
        forward_result = self.forward_model.solve(source_params, wells)

        data_cost = 0.0
        data_count = 0

        for well in wells:
            observations = observed_data.get(well['id'], [])
            simulated = forward_result['wellObservations'].get(well['id'], [])

            for obs in observations:
                sim = None
                for s in simulated:
                    if abs(s['time'] - obs['time']) < cfg.DT * 2:
                        sim = s
                        break
                if sim:
                    residual = sim['concentration'] - obs['concentration']
                    data_cost += self._huber_loss(residual)
                    data_count += 1

        return {
            'cost': data_cost / data_count if data_count > 0 else 0,
            'count': data_count,
            'well_observations': forward_result['wellObservations'],
            'forward_result': forward_result
        }

    def _compute_spatial_gradient_misfit(self, wells: List[Dict],
                                         observed_data: Dict[str, List[Dict]],
                                         well_observations: Dict[str, List[Dict]]) -> Dict:
        cfg = self.forward_model.config
        unique_times = set()

        for well_id in observed_data:
            for obs in observed_data[well_id]:
                unique_times.add(round(obs['time'] / (cfg.DT * 20)) * (cfg.DT * 20))

        gradient_cost = 0.0
        for t in unique_times:
            gradient_cost += self._compute_well_pair_gradient(wells, observed_data, well_observations, t)

        count = len(unique_times)
        return {
            'cost': gradient_cost / count if count > 0 else 0,
            'count': count
        }

    def _compute_well_pair_gradient(self, wells: List[Dict],
                                     observed_data: Dict[str, List[Dict]],
                                     simulated: Dict[str, List[Dict]],
                                     time: float) -> float:
        cfg = self.forward_model.config
        well_concentrations = {}

        for well in wells:
            sim = None
            for s in simulated.get(well['id'], []):
                if abs(s['time'] - time) < cfg.DT * 2:
                    sim = s
                    break

            obs = None
            for o in observed_data.get(well['id'], []):
                if abs(o['time'] - time) < cfg.DT * 2:
                    obs = o
                    break

            if sim and obs:
                well_concentrations[well['id']] = {
                    'well': well,
                    'sim_conc': sim['concentration'],
                    'obs_conc': obs['concentration']
                }

        gradient_cost = 0.0
        count = 0
        well_ids = list(well_concentrations.keys())

        for i in range(len(well_ids)):
            for j in range(i + 1, len(well_ids)):
                w1 = well_concentrations[well_ids[i]]
                w2 = well_concentrations[well_ids[j]]

                dx = w2['well']['x'] - w1['well']['x']
                dy = w2['well']['y'] - w1['well']['y']
                dist = np.sqrt(dx ** 2 + dy ** 2)

                if dist > 0:
                    obs_gradient = (w2['obs_conc'] - w1['obs_conc']) / dist
                    sim_gradient = (w2['sim_conc'] - w1['sim_conc']) / dist
                    residual = obs_gradient - sim_gradient
                    gradient_cost += self._huber_loss(residual)
                    count += 1

        return gradient_cost / count if count > 0 else 0

    def _huber_loss(self, residual: float) -> float:
        delta = self.config.HUBER_DELTA
        abs_r = abs(residual)
        if abs_r <= delta:
            return 0.5 * residual ** 2
        else:
            return delta * (abs_r - 0.5 * delta)

    def _estimate_noise_level(self, observed_data: Dict[str, List[Dict]]) -> float:
        total_variance = 0.0
        total_count = 0

        for well_id in observed_data:
            observations = observed_data[well_id]
            if len(observations) >= 3:
                for i in range(1, len(observations) - 1):
                    predicted = (observations[i - 1]['concentration'] + observations[i + 1]['concentration']) / 2
                    total_variance += (observations[i]['concentration'] - predicted) ** 2
                    total_count += 1

        return np.sqrt(total_variance / total_count) if total_count > 0 else 0.0


class AdamOptimizer:
    def __init__(self, initial_params: Dict, learning_rate: float = 0.01,
                 config: InversionConfig = None):
        self.params = initial_params.copy()
        self.learning_rate = learning_rate
        self.config = config or InversionConfig()
        self.m = {'x': 0.0, 'y': 0.0, 'strength': 0.0, 'time': 0.0}
        self.v = {'x': 0.0, 'y': 0.0, 'strength': 0.0, 'time': 0.0}
        self.t = 0

    def step(self, gradient: Dict) -> Dict:
        cfg = self.config
        grid_size = GridConfig().GRID_SIZE
        self.t += 1

        self.m['x'] = cfg.ADAM_BETA1 * self.m['x'] + (1 - cfg.ADAM_BETA1) * gradient['x']
        self.m['y'] = cfg.ADAM_BETA1 * self.m['y'] + (1 - cfg.ADAM_BETA1) * gradient['y']
        self.m['strength'] = cfg.ADAM_BETA1 * self.m['strength'] + (1 - cfg.ADAM_BETA1) * gradient['strength']

        self.v['x'] = cfg.ADAM_BETA2 * self.v['x'] + (1 - cfg.ADAM_BETA2) * gradient['x'] ** 2
        self.v['y'] = cfg.ADAM_BETA2 * self.v['y'] + (1 - cfg.ADAM_BETA2) * gradient['y'] ** 2
        self.v['strength'] = cfg.ADAM_BETA2 * self.v['strength'] + (1 - cfg.ADAM_BETA2) * gradient['strength'] ** 2

        m_hat = {
            'x': self.m['x'] / (1 - cfg.ADAM_BETA1 ** self.t),
            'y': self.m['y'] / (1 - cfg.ADAM_BETA1 ** self.t),
            'strength': self.m['strength'] / (1 - cfg.ADAM_BETA1 ** self.t)
        }

        v_hat = {
            'x': self.v['x'] / (1 - cfg.ADAM_BETA2 ** self.t),
            'y': self.v['y'] / (1 - cfg.ADAM_BETA2 ** self.t),
            'strength': self.v['strength'] / (1 - cfg.ADAM_BETA2 ** self.t)
        }

        self.params['source_x'] -= self.learning_rate * m_hat['x'] / (np.sqrt(v_hat['x']) + cfg.ADAM_EPSILON)
        self.params['source_y'] -= self.learning_rate * m_hat['y'] / (np.sqrt(v_hat['y']) + cfg.ADAM_EPSILON)
        self.params['source_strength'] -= self.learning_rate * m_hat['strength'] / (np.sqrt(v_hat['strength']) + cfg.ADAM_EPSILON)

        self.params['source_x'] = max(2, min(grid_size - 2, self.params['source_x']))
        self.params['source_y'] = max(2, min(grid_size - 2, self.params['source_y']))
        self.params['source_strength'] = max(0.1, self.params['source_strength'])

        return self.params.copy()

    def clip_gradient(self, gradient: Dict) -> Dict:
        max_norm = self.config.GRADIENT_CLIP_NORM
        norm = np.sqrt(gradient['x'] ** 2 + gradient['y'] ** 2 + gradient['strength'] ** 2)
        if norm > max_norm:
            scale = max_norm / norm
            return {
                'x': gradient['x'] * scale,
                'y': gradient['y'] * scale,
                'strength': gradient['strength'] * scale,
                'time': gradient.get('time', 0.0)
            }
        return gradient


class InversionFramework:
    def __init__(self, wells: List[Dict], observed_data: Dict[str, List[Dict]],
                 options: Dict = None):
        self.wells = wells
        self.observed_data = observed_data

        self.source_params = {
            'source_x': 20.0,
            'source_y': 20.0,
            'source_strength': 5.0,
            'release_start': 0.0,
            'release_end': 20.0
        }

        self.iteration = 0
        self.total_iterations = 0
        self.cost_history = []
        self.cost_components_history = []
        self.gradient_history = []

        options = options or {}
        self.max_iterations = options.get('max_iterations', 100)
        self.learning_rate = options.get('learning_rate', 0.1)
        self.convergence_threshold = options.get('convergence_threshold', 1e-6)

        self.is_running = False
        self.on_iteration = None
        self.on_complete = None

        self.restart_count = 0
        self.best_solution = None
        self.best_cost = float('inf')

        self.forward_model = ForwardModel()
        self.adjoint_model = AdjointModel()
        self.regularizer = Regularizer()
        self.objective_function = ObjectiveFunction(self.forward_model, self.regularizer)

    async def run(self):
        self.is_running = True
        self.best_cost = float('inf')
        self.best_solution = None
        self.restart_count = 0

        noise_level = self.objective_function._estimate_noise_level(self.observed_data)

        await self._run_single_start()

        if (self.cost_history and
                self.cost_history[-1] > 0.01 and
                self.restart_count < InversionConfig().MAX_RESTARTS):
            while self.restart_count < InversionConfig().MAX_RESTARTS and self.is_running:
                self.restart_count += 1
                self.source_params = self._generate_random_start()
                self.iteration = 0
                await self._run_single_start()

        if self.best_solution:
            self.source_params = self.best_solution.copy()

        self.is_running = False

        if self.on_complete:
            self.on_complete({
                'final_params': self.source_params.copy(),
                'final_cost': self.cost_history[-1] if self.cost_history else 0,
                'final_cost_components': self.cost_components_history[-1] if self.cost_components_history else None,
                'total_iterations': self.total_iterations,
                'cost_history': self.cost_history,
                'cost_components_history': self.cost_components_history,
                'noise_level': noise_level,
                'best_cost': self.best_cost,
                'best_solution': self.best_solution,
                'restart_count': self.restart_count
            })

    async def _run_single_start(self):
        optimizer = AdamOptimizer(self.source_params, self.learning_rate)
        stagnation_count = 0
        stagnation_threshold = 8

        while self.is_running and self.iteration < self.max_iterations:
            self.iteration += 1
            self.total_iterations += 1

            cost_components = self.objective_function.evaluate(
                self.source_params, self.wells, self.observed_data, {
                    'iteration': self.iteration,
                    'max_iterations': self.max_iterations
                })

            cost = cost_components['total']
            self.cost_history.append(cost)
            self.cost_components_history.append(cost_components)

            if cost < self.best_cost:
                self.best_cost = cost
                self.best_solution = self.source_params.copy()

            forward_result = cost_components.get('forwardResult') or \
                             self.forward_model.solve(self.source_params, self.wells)
            adjoint_result = self.adjoint_model.solve(
                self.source_params, self.wells, self.observed_data,
                forward_result['finalConcentration'],
                cost_components['regularization_param']
            )

            gradient = optimizer.clip_gradient(adjoint_result['gradient'])
            self.gradient_history.append(gradient.copy())

            prev_cost = self.cost_history[-2] if len(self.cost_history) > 1 else float('inf')
            cost_change = abs(prev_cost - cost)

            if cost_change < self.convergence_threshold * 100:
                stagnation_count += 1
            else:
                stagnation_count = 0

            if stagnation_count >= stagnation_threshold:
                optimizer.learning_rate *= 0.5
                stagnation_count = 0
                if optimizer.learning_rate < 0.0001:
                    break

            snapshot = {
                'iteration': self.total_iterations,
                'source_params': self.source_params.copy(),
                'cost': cost,
                'cost_components': cost_components,
                'concentration_field': forward_result['finalConcentration'].flatten().tolist(),
                'grid_size': GridConfig().GRID_SIZE,
                'gradient_norm': np.sqrt(gradient['x'] ** 2 + gradient['y'] ** 2 + gradient['strength'] ** 2),
                'cost_change': cost_change,
                'learning_rate': optimizer.learning_rate,
                'restart_count': self.restart_count,
                'stagnation_count': stagnation_count,
                'is_best': cost == self.best_cost
            }

            if self.on_iteration:
                await self.on_iteration(snapshot)

            self.source_params = optimizer.step(gradient)

            if cost_change < self.convergence_threshold:
                break

            await asyncio.sleep(0.05)

    def _generate_random_start(self) -> Dict:
        grid_size = GridConfig().GRID_SIZE
        return {
            'source_x': 2 + np.random.random() * (grid_size - 4),
            'source_y': 2 + np.random.random() * (grid_size - 4),
            'source_strength': 1.0 + np.random.random() * 4.0,
            'release_start': 0.0,
            'release_end': 20.0
        }


class WellOptimizer:
    def __init__(self, grid_size: int = 40):
        self.grid_size = grid_size

    def optimize(self, num_wells: int, min_distance: float = 5.0,
                 existing_wells: List[Dict] = None,
                 strategy: str = 'uniform') -> Dict:
        existing_wells = existing_wells or []

        if strategy == 'uniform':
            recommended = self._uniform_placement(num_wells, min_distance)
        elif strategy == 'random':
            recommended = self._random_placement(num_wells, min_distance)
        elif strategy == 'optimized':
            recommended = self._optimized_placement(num_wells, min_distance, existing_wells)
        else:
            recommended = self._uniform_placement(num_wells, min_distance)

        coverage = self._compute_coverage(recommended)

        explanations = {
            'uniform': '均匀网格布设，适用于初步勘察',
            'random': '随机布设，适用于探索性研究',
            'optimized': '基于D-最优设计，最大化信息获取'
        }

        return {
            'recommended_wells': recommended,
            'coverage_score': coverage,
            'explanation': explanations.get(strategy, '未知策略')
        }

    def _uniform_placement(self, num_wells: int, min_distance: float) -> List[Dict]:
        wells = []
        side = int(np.ceil(np.sqrt(num_wells)))
        spacing = (self.grid_size - 4) / (side + 1)

        idx = 0
        for i in range(1, side + 1):
            for j in range(1, side + 1):
                if idx >= num_wells:
                    break
                wells.append({
                    'id': f'W{idx + 1}',
                    'x': 2 + i * spacing,
                    'y': 2 + j * spacing
                })
                idx += 1

        return wells

    def _random_placement(self, num_wells: int, min_distance: float) -> List[Dict]:
        wells = []
        max_attempts = 1000
        attempts = 0

        while len(wells) < num_wells and attempts < max_attempts:
            x = 2 + np.random.random() * (self.grid_size - 4)
            y = 2 + np.random.random() * (self.grid_size - 4)

            valid = True
            for well in wells:
                dist = np.sqrt((x - well['x']) ** 2 + (y - well['y']) ** 2)
                if dist < min_distance:
                    valid = False
                    break

            if valid:
                wells.append({
                    'id': f'W{len(wells) + 1}',
                    'x': x,
                    'y': y
                })

            attempts += 1

        return wells

    def _optimized_placement(self, num_wells: int, min_distance: float,
                              existing_wells: List[Dict]) -> List[Dict]:
        if not existing_wells:
            return self._uniform_placement(num_wells, min_distance)

        wells = existing_wells.copy()
        max_attempts = 500

        while len(wells) < num_wells + len(existing_wells):
            best_x = None
            best_y = None
            best_min_dist = 0

            for _ in range(max_attempts):
                x = 2 + np.random.random() * (self.grid_size - 4)
                y = 2 + np.random.random() * (self.grid_size - 4)

                min_dist = float('inf')
                for well in wells:
                    dist = np.sqrt((x - well['x']) ** 2 + (y - well['y']) ** 2)
                    min_dist = min(min_dist, dist)

                if min_dist > best_min_dist and min_dist >= min_distance:
                    best_min_dist = min_dist
                    best_x = x
                    best_y = y

            if best_x is not None:
                wells.append({
                    'id': f'W{len(wells) + 1}',
                    'x': best_x,
                    'y': best_y
                })
            else:
                break

        return wells[len(existing_wells):]

    def _compute_coverage(self, wells: List[Dict]) -> float:
        if not wells:
            return 0.0

        grid_points = np.meshgrid(
            np.linspace(0, self.grid_size, 20),
            np.linspace(0, self.grid_size, 20)
        )

        total_points = grid_points[0].size
        covered_points = 0

        for i in range(20):
            for j in range(20):
                px = grid_points[0][i, j]
                py = grid_points[1][i, j]

                for well in wells:
                    dist = np.sqrt((px - well['x']) ** 2 + (py - well['y']) ** 2)
                    if dist < self.grid_size / 3:
                        covered_points += 1
                        break

        return covered_points / total_points
