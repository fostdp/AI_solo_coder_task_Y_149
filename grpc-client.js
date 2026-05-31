const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const path = require('path');

const PROTO_PATH = process.env.PROTO_PATH || 
    path.join(__dirname, '..', 'python-service', 'proto', 'inversion.proto');

class GrpcClient {
    constructor() {
        this.client = null;
        this.connected = false;
    }

    connect(host = 'localhost', port = 50051) {
        try {
            const packageDefinition = protoLoader.loadSync(PROTO_PATH, {
                keepCase: true,
                longs: String,
                enums: String,
                defaults: true,
                oneofs: true
            });

            const protoDescriptor = grpc.loadPackageDefinition(packageDefinition);
            const inversionProto = protoDescriptor.inversion;

            this.client = new inversionProto.InversionService(
                `${host}:${port}`,
                grpc.credentials.createInsecure()
            );

            this.connected = true;
            console.log(`gRPC客户端已连接到 ${host}:${port}`);
            return true;
        } catch (err) {
            console.error('gRPC客户端连接失败:', err.message);
            this.connected = false;
            return false;
        }
    }

    isConnected() {
        return this.connected && this.client !== null;
    }

    forwardModel(sourceParams, wells) {
        return new Promise((resolve, reject) => {
            if (!this.isConnected()) {
                return reject(new Error('gRPC客户端未连接'));
            }

            const request = {
                source_params: {
                    source_x: sourceParams.source_x,
                    source_y: sourceParams.source_y,
                    source_strength: sourceParams.source_strength,
                    release_start: sourceParams.release_start,
                    release_end: sourceParams.release_end
                },
                wells: wells.map(w => ({
                    id: w.id,
                    x: w.x,
                    y: w.y
                }))
            };

            this.client.ForwardModel(request, (err, response) => {
                if (err) {
                    reject(err);
                } else {
                    resolve(response);
                }
            });
        });
    }

    evaluateCost(sourceParams, wells, observations) {
        return new Promise((resolve, reject) => {
            if (!this.isConnected()) {
                return reject(new Error('gRPC客户端未连接'));
            }

            const obsList = [];
            for (const wellId in observations) {
                for (const obs of observations[wellId]) {
                    obsList.push({
                        well_id: wellId,
                        time: obs.time,
                        concentration: obs.concentration
                    });
                }
            }

            const request = {
                source_params: {
                    source_x: sourceParams.source_x,
                    source_y: sourceParams.source_y,
                    source_strength: sourceParams.source_strength,
                    release_start: sourceParams.release_start,
                    release_end: sourceParams.release_end
                },
                wells: wells.map(w => ({
                    id: w.id,
                    x: w.x,
                    y: w.y
                })),
                observations: obsList
            };

            this.client.EvaluateCost(request, (err, response) => {
                if (err) {
                    reject(err);
                } else {
                    resolve(response);
                }
            });
        });
    }

    runInversion(wells, observations, options = {}) {
        return new Promise((resolve, reject) => {
            if (!this.isConnected()) {
                return reject(new Error('gRPC客户端未连接'));
            }

            const obsList = [];
            for (const wellId in observations) {
                for (const obs of observations[wellId]) {
                    obsList.push({
                        well_id: wellId,
                        time: obs.time,
                        concentration: obs.concentration
                    });
                }
            }

            const request = {
                wells: wells.map(w => ({
                    id: w.id,
                    x: w.x,
                    y: w.y
                })),
                observations: obsList,
                max_iterations: options.maxIterations || 100,
                learning_rate: options.learningRate || 0.1
            };

            if (options.initialGuess) {
                request.initial_guess = {
                    source_x: options.initialGuess.source_x,
                    source_y: options.initialGuess.source_y,
                    source_strength: options.initialGuess.source_strength,
                    release_start: options.initialGuess.release_start,
                    release_end: options.initialGuess.release_end
                };
            }

            const snapshots = [];
            const stream = this.client.RunInversion(request);

            stream.on('data', (snapshot) => {
                snapshots.push(snapshot);
                if (options.onSnapshot) {
                    options.onSnapshot(snapshot);
                }
            });

            stream.on('end', () => {
                resolve(snapshots);
            });

            stream.on('error', (err) => {
                reject(err);
            });
        });
    }

    optimizeWells(numWells, minDistance, existingWells, strategy = 'uniform') {
        return new Promise((resolve, reject) => {
            if (!this.isConnected()) {
                return reject(new Error('gRPC客户端未连接'));
            }

            const request = {
                num_wells: numWells,
                min_distance: minDistance,
                existing_wells: existingWells.map(w => ({
                    id: w.id,
                    x: w.x,
                    y: w.y
                })),
                strategy: strategy
            };

            this.client.OptimizeWells(request, (err, response) => {
                if (err) {
                    reject(err);
                } else {
                    resolve(response);
                }
            });
        });
    }
}

const grpcClient = new GrpcClient();

module.exports = grpcClient;
