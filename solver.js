// ═══════════════════════════════════════════════════════════════════════════
//  地下水污染源反演识别模拟 - 统一反演框架
//  Groundwater Contaminant Source Inversion - Unified Framework
// ═══════════════════════════════════════════════════════════════════════════
//
//  架构设计:
//  ┌─────────────────────────────────────────────────────────────────┐
//  │                    InversionFramework                          │
//  │  ┌─────────────┐  ┌─────────────┐  ┌───────────────────────┐  │
//  │  │  GridConfig │  │  ForwardModel│  │  ObjectiveFunction    │  │
//  │  │  (网格/物理)│  │  (对流扩散)  │  │  ┌─────────────────┐  │  │
//  │  └─────────────┘  └─────────────┘  │  │ dataMisfit      │  │  │
//  │                                     │  │ spatialGradient │  │  │
//  │  ┌──────────────┐  ┌─────────────┐  │  │ regularization  │  │  │
//  │  │ AdjointModel │  │  Optimizer  │  │  └─────────────────┘  │  │
//  │  │  (伴随方程)  │  │  (Adam)     │  └───────────────────────┘  │
//  │  └──────────────┘  └─────────────┘                             │
//  │  ┌──────────────────────────────────────────────────────────┐  │
//  │  │  Regularizer (鲁棒正则化)                                │  │
//  │  │  ┌───────────┐  ┌───────────┐  ┌───────────────────┐   │  │
//  │  │  │ HuberLoss │  │ ElasticNet│  │ TikhonovRegularity│   │  │
//  │  │  └───────────┘  └───────────┘  └───────────────────┘   │  │
//  │  └──────────────────────────────────────────────────────────┘  │
//  └─────────────────────────────────────────────────────────────────┘
//
// ═══════════════════════════════════════════════════════════════════════════

// ───────────────────────────────────────────────────────────────────────────
//  1. 配置模块 - GridConfig
//     集中管理网格参数、物理参数和算法超参数
// ───────────────────────────────────────────────────────────────────────────

const GridConfig = {
    GRID_SIZE: 40,
    DX: 1.0,
    DY: 1.0,
    DT: 0.1,
    DIFFUSION_COEFF: 0.5,
    VELOCITY_X: 0.3,
    VELOCITY_Y: 0.0,
    POROSITY: 0.3,
    DECAY_RATE: 0.01,
    TOTAL_TIME: 50
};

const InversionConfig = {
    SPATIAL_GRADIENT_WEIGHT: 0.35,
    REGULARIZATION_BASE: 0.01,
    REGULARIZATION_MAX: 0.5,
    NOISE_THRESHOLD: 0.2,
    ADAM_BETA1: 0.9,
    ADAM_BETA2: 0.999,
    ADAM_EPSILON: 1e-8,
    GRADIENT_CLIP_NORM: 10.0,
    MAX_RESTARTS: 5,
    HUBER_DELTA: 1.0,
    ELASTIC_NET_ALPHA: 0.5,
    ELASTIC_NET_L1_RATIO: 0.3
};

// ───────────────────────────────────────────────────────────────────────────
//  2. 工具函数
// ───────────────────────────────────────────────────────────────────────────

function createGrid(value = 0) {
    const grid = [];
    for (let i = 0; i < GridConfig.GRID_SIZE; i++) {
        grid[i] = [];
        for (let j = 0; j < GridConfig.GRID_SIZE; j++) {
            grid[i][j] = value;
        }
    }
    return grid;
}

function cloneGrid(grid) {
    return grid.map(row => [...row]);
}

function computeConcentrationGradient(concentration, i, j) {
    const { GRID_SIZE, DX, DY } = GridConfig;
    let dCdx = 0;
    let dCdy = 0;

    if (i > 0 && i < GRID_SIZE - 1) {
        dCdx = (concentration[i + 1][j] - concentration[i - 1][j]) / (2 * DX);
    } else if (i === 0) {
        dCdx = (concentration[i + 1][j] - concentration[i][j]) / DX;
    } else {
        dCdx = (concentration[i][j] - concentration[i - 1][j]) / DX;
    }

    if (j > 0 && j < GRID_SIZE - 1) {
        dCdy = (concentration[i][j + 1] - concentration[i][j - 1]) / (2 * DY);
    } else if (j === 0) {
        dCdy = (concentration[i][j + 1] - concentration[i][j]) / DY;
    } else {
        dCdy = (concentration[i][j] - concentration[i][j - 1]) / DY;
    }

    return { dCdx, dCdy };
}

function huberLoss(residual, delta) {
    const absR = Math.abs(residual);
    if (absR <= delta) {
        return 0.5 * residual * residual;
    } else {
        return delta * (absR - 0.5 * delta);
    }
}

function huberLossDerivative(residual, delta) {
    const absR = Math.abs(residual);
    if (absR <= delta) {
        return residual;
    } else {
        return delta * Math.sign(residual);
    }
}

// ───────────────────────────────────────────────────────────────────────────
//  3. 正演模型 - ForwardModel
//     求解对流-扩散方程: ∂C/∂t = D∇²C - v·∇C - λC + q
// ───────────────────────────────────────────────────────────────────────────

class ForwardModel {
    constructor(config = GridConfig) {
        this.config = config;
    }

    solve(sourceParams, wells) {
        const { source_x, source_y, source_strength, release_start, release_end } = sourceParams;
        const { GRID_SIZE, DX, DY, DT, DIFFUSION_COEFF, VELOCITY_X, VELOCITY_Y, POROSITY, DECAY_RATE, TOTAL_TIME } = this.config;

        const concentration = createGrid(0);
        const history = [];
        const wellObservations = {};
        const gradientObservations = {};

        for (const well of wells) {
            wellObservations[well.id] = [];
            gradientObservations[well.id] = [];
        }

        const numSteps = Math.floor(TOTAL_TIME / DT);

        for (let step = 0; step <= numSteps; step++) {
            const time = step * DT;

            if (time >= release_start && time <= release_end) {
                const sx = Math.floor(source_x);
                const sy = Math.floor(source_y);
                if (sx >= 0 && sx < GRID_SIZE && sy >= 0 && sy < GRID_SIZE) {
                    concentration[sx][sy] += (source_strength * DT) / POROSITY;
                }
            }

            const newConcentration = createGrid(0);

            for (let i = 0; i < GRID_SIZE; i++) {
                for (let j = 0; j < GRID_SIZE; j++) {
                    let laplacian = 0;
                    if (i > 0) laplacian += concentration[i - 1][j];
                    if (i < GRID_SIZE - 1) laplacian += concentration[i + 1][j];
                    if (j > 0) laplacian += concentration[i][j - 1];
                    if (j < GRID_SIZE - 1) laplacian += concentration[i][j + 1];
                    laplacian -= 4 * concentration[i][j];
                    laplacian /= (DX * DY);

                    let advectionX = 0;
                    if (i > 0) {
                        advectionX = -VELOCITY_X * (concentration[i][j] - concentration[i - 1][j]) / DX;
                    }

                    let advectionY = 0;
                    if (j > 0) {
                        advectionY = -VELOCITY_Y * (concentration[i][j] - concentration[i][j - 1]) / DY;
                    }

                    const decay = -DECAY_RATE * concentration[i][j];

                    const dCdt = DIFFUSION_COEFF * laplacian + advectionX + advectionY + decay;

                    newConcentration[i][j] = concentration[i][j] + DT * dCdt;
                    if (newConcentration[i][j] < 0) newConcentration[i][j] = 0;
                }
            }

            for (let i = 0; i < GRID_SIZE; i++) {
                for (let j = 0; j < GRID_SIZE; j++) {
                    concentration[i][j] = newConcentration[i][j];
                }
            }

            for (const well of wells) {
                const wi = Math.floor(well.x);
                const wj = Math.floor(well.y);
                if (wi >= 0 && wi < GRID_SIZE && wj >= 0 && wj < GRID_SIZE) {
                    wellObservations[well.id].push({
                        time: time,
                        concentration: concentration[wi][wj]
                    });

                    const gradient = computeConcentrationGradient(concentration, wi, wj);
                    gradientObservations[well.id].push({
                        time: time,
                        dCdx: gradient.dCdx,
                        dCdy: gradient.dCdy,
                        magnitude: Math.sqrt(gradient.dCdx * gradient.dCdx + gradient.dCdy * gradient.dCdy)
                    });
                }
            }

            if (step % 5 === 0 || step === numSteps) {
                history.push({
                    time: time,
                    concentration: cloneGrid(concentration)
                });
            }
        }

        return {
            finalConcentration: cloneGrid(concentration),
            history: history,
            wellObservations: wellObservations,
            gradientObservations: gradientObservations
        };
    }
}

// ───────────────────────────────────────────────────────────────────────────
//  4. 伴随方程模型 - AdjointModel
//     求解伴随方程: ∂λ/∂t = -D∇²λ - v·∇λ + λλ + (C_sim - C_obs)
//     用于高效计算目标函数关于源参数的梯度
// ───────────────────────────────────────────────────────────────────────────

class AdjointModel {
    constructor(config = GridConfig) {
        this.config = config;
    }

    solve(sourceParams, wells, observedData, finalConcentration, regularizationParam) {
        const { source_x, source_y } = sourceParams;
        const { GRID_SIZE, DX, DY, DT, DIFFUSION_COEFF, VELOCITY_X, VELOCITY_Y, DECAY_RATE, TOTAL_TIME } = this.config;

        const adjoint = createGrid(0);
        const sourceLocationGradient = { x: 0, y: 0, strength: 0, time: 0 };

        const numSteps = Math.floor(TOTAL_TIME / DT);

        for (let step = numSteps; step >= 0; step--) {
            const time = step * DT;

            const observationTerm = createGrid(0);
            for (const well of wells) {
                const wi = Math.floor(well.x);
                const wj = Math.floor(well.y);

                const observedAtTime = observedData[well.id]?.find(
                    d => Math.abs(d.time - time) < DT * 2
                );

                if (observedAtTime && wi >= 0 && wi < GRID_SIZE && wj >= 0 && wj < GRID_SIZE) {
                    const simulatedConc = finalConcentration[wi][wj];
                    const residual = simulatedConc - observedAtTime.concentration;

                    observationTerm[wi][wj] = huberLossDerivative(
                        residual,
                        InversionConfig.HUBER_DELTA
                    );
                }
            }

            const newAdjoint = createGrid(0);
            for (let i = 0; i < GRID_SIZE; i++) {
                for (let j = 0; j < GRID_SIZE; j++) {
                    let laplacian = 0;
                    if (i > 0) laplacian += adjoint[i - 1][j];
                    if (i < GRID_SIZE - 1) laplacian += adjoint[i + 1][j];
                    if (j > 0) laplacian += adjoint[i][j - 1];
                    if (j < GRID_SIZE - 1) laplacian += adjoint[i][j + 1];
                    laplacian -= 4 * adjoint[i][j];
                    laplacian /= (DX * DY);

                    let advBackX = 0;
                    if (i < GRID_SIZE - 1) {
                        advBackX = VELOCITY_X * (adjoint[i + 1][j] - adjoint[i][j]) / DX;
                    }

                    let advBackY = 0;
                    if (j < GRID_SIZE - 1) {
                        advBackY = VELOCITY_Y * (adjoint[i][j + 1] - adjoint[i][j]) / DY;
                    }

                    const decay = DECAY_RATE * adjoint[i][j];

                    const dAdjointDt = DIFFUSION_COEFF * laplacian + advBackX + advBackY + decay + observationTerm[i][j];

                    newAdjoint[i][j] = adjoint[i][j] + DT * dAdjointDt;
                    if (newAdjoint[i][j] < 0) newAdjoint[i][j] = 0;
                }
            }

            for (let i = 0; i < GRID_SIZE; i++) {
                for (let j = 0; j < GRID_SIZE; j++) {
                    adjoint[i][j] = newAdjoint[i][j];
                }
            }

            const sx = Math.floor(source_x);
            const sy = Math.floor(source_y);
            if (sx >= 0 && sx < GRID_SIZE && sy >= 0 && sy < GRID_SIZE) {
                sourceLocationGradient.x += adjoint[sx][sy] * (source_x - Math.floor(source_x));
                sourceLocationGradient.y += adjoint[sx][sy] * (source_y - Math.floor(source_y));
                sourceLocationGradient.strength += adjoint[sx][sy];
            }
        }

        sourceLocationGradient.x += regularizationParam * sourceParams.source_x * 0.01;
        sourceLocationGradient.y += regularizationParam * sourceParams.source_y * 0.01;
        sourceLocationGradient.strength += regularizationParam * sourceParams.source_strength * 0.02;

        return {
            gradient: sourceLocationGradient,
            finalAdjoint: cloneGrid(adjoint)
        };
    }
}

// ───────────────────────────────────────────────────────────────────────────
//  5. 正则化器 - Regularizer
//     提供多种鲁棒正则化方法:
//     - TikhonovRegularity: L2 范数正则化
//     - ElasticNetRegularity: L1 + L2 弹性网络
//     - HuberRegularizer: Huber 损失正则化 (鲁棒于异常值)
// ───────────────────────────────────────────────────────────────────────────

class Regularizer {
    constructor(config = InversionConfig) {
        this.config = config;
    }

    tikhonov(sourceParams) {
        const strengthPenalty = sourceParams.source_strength * sourceParams.source_strength;
        const timeRange = sourceParams.release_end - sourceParams.release_start;
        const timePenalty = timeRange * timeRange;

        return strengthPenalty * 0.001 + timePenalty * 0.00001;
    }

    elasticNet(sourceParams) {
        const { ELASTIC_NET_L1_RATIO } = this.config;
        const l2Penalty = this.tikhonov(sourceParams);
        const l1Penalty = Math.abs(sourceParams.source_strength) * 0.001 + Math.abs(sourceParams.release_end - sourceParams.release_start) * 0.00001;

        return ELASTIC_NET_L1_RATIO * l1Penalty + (1 - ELASTIC_NET_L1_RATIO) * l2Penalty;
    }

    huber(sourceParams) {
        const { HUBER_DELTA } = this.config;
        const strengthResidual = sourceParams.source_strength;
        const timeResidual = sourceParams.release_end - sourceParams.release_start;

        return huberLoss(strengthResidual, HUBER_DELTA) * 0.001
            + huberLoss(timeResidual, HUBER_DELTA * 10) * 0.00001;
    }

    compute(sourceParams, type = 'elastic') {
        switch (type) {
            case 'tikhonov':
                return this.tikhonov(sourceParams);
            case 'huber':
                return this.huber(sourceParams);
            case 'elastic':
            default:
                return this.elasticNet(sourceParams);
        }
    }

    computeGradient(sourceParams, regularizationParam, type = 'elastic') {
        const gradient = { x: 0, y: 0, strength: 0, time: 0 };

        switch (type) {
            case 'tikhonov':
                gradient.strength = regularizationParam * sourceParams.source_strength * 0.002;
                break;
            case 'huber':
                gradient.strength = regularizationParam * huberLossDerivative(sourceParams.source_strength, this.config.HUBER_DELTA) * 0.002;
                break;
            case 'elastic':
            default:
                const l1Ratio = this.config.ELASTIC_NET_L1_RATIO;
                const l2Grad = regularizationParam * sourceParams.source_strength * 0.002;
                const l1Grad = regularizationParam * Math.sign(sourceParams.source_strength) * 0.001;
                gradient.strength = l1Ratio * l1Grad + (1 - l1Ratio) * l2Grad;
                break;
        }

        return gradient;
    }

    adaptiveParameter(noiseLevel, iteration, maxIterations, wellCount) {
        const { REGULARIZATION_BASE, REGULARIZATION_MAX, NOISE_THRESHOLD } = this.config;
        const noiseFactor = Math.min(noiseLevel / NOISE_THRESHOLD, 1.0);
        const iterationFactor = 1.0 - (iteration / maxIterations) * 0.5;
        const wellFactor = Math.max(0.2, 1.0 - wellCount * 0.05);

        let regParam = REGULARIZATION_BASE + noiseFactor * REGULARIZATION_MAX;
        regParam *= iterationFactor * wellFactor;

        return regParam;
    }
}

// ───────────────────────────────────────────────────────────────────────────
//  6. 目标函数 - ObjectiveFunction
//     J(θ) = ω_data * Σ(C_sim - C_obs)² + ω_grad * Σ(∇C_sim - ∇C_obs)² + λ * R(θ)
// ───────────────────────────────────────────────────────────────────────────

class ObjectiveFunction {
    constructor(forwardModel, regularizer, config = InversionConfig) {
        this.forwardModel = forwardModel;
        this.regularizer = regularizer;
        this.config = config;
    }

    computeDataMisfit(sourceParams, wells, observedData) {
        const { DT } = GridConfig;
        const forwardResult = this.forwardModel.solve(sourceParams, wells);

        let dataCost = 0;
        let dataCount = 0;

        for (const well of wells) {
            const observations = observedData[well.id] || [];
            const simulated = forwardResult.wellObservations[well.id] || [];

            for (const obs of observations) {
                const sim = simulated.find(
                    s => Math.abs(s.time - obs.time) < DT * 2
                );
                if (sim) {
                    const residual = sim.concentration - obs.concentration;
                    dataCost += huberLoss(residual, this.config.HUBER_DELTA);
                    dataCount++;
                }
            }
        }

        return {
            cost: dataCount > 0 ? dataCost / dataCount : 0,
            count: dataCount,
            forwardResult: forwardResult
        };
    }

    computeSpatialGradientMisfit(wells, observedData, wellObservations) {
        const { DT } = GridConfig;
        const { SPATIAL_GRADIENT_WEIGHT } = this.config;

        let gradientCost = 0;
        const uniqueTimes = new Set();

        for (const wellId of Object.keys(observedData)) {
            for (const obs of observedData[wellId]) {
                uniqueTimes.add(Math.round(obs.time / (DT * 20)) * (DT * 20));
            }
        }

        const timesArray = Array.from(uniqueTimes);

        for (const time of timesArray) {
            gradientCost += this.computeWellPairGradient(wells, observedData, wellObservations, time);
        }

        return {
            cost: timesArray.length > 0 ? gradientCost / timesArray.length : 0,
            count: timesArray.length
        };
    }

    computeWellPairGradient(wells, observations, simulated, time) {
        const { DT } = GridConfig;
        const wellConcentrations = {};

        for (const well of wells) {
            const sim = simulated[well.id]?.find(s => Math.abs(s.time - time) < DT * 2);
            const obs = observations[well.id]?.find(o => Math.abs(o.time - time) < DT * 2);
            if (sim && obs) {
                wellConcentrations[well.id] = {
                    well,
                    simConc: sim.concentration,
                    obsConc: obs.concentration
                };
            }
        }

        let gradientCost = 0;
        let count = 0;
        const wellIds = Object.keys(wellConcentrations);

        for (let i = 0; i < wellIds.length; i++) {
            for (let j = i + 1; j < wellIds.length; j++) {
                const w1 = wellConcentrations[wellIds[i]];
                const w2 = wellConcentrations[wellIds[j]];

                const dx = w2.well.x - w1.well.x;
                const dy = w2.well.y - w1.well.y;
                const dist = Math.sqrt(dx * dx + dy * dy);

                if (dist > 0) {
                    const obsGradient = (w2.obsConc - w1.obsConc) / dist;
                    const simGradient = (w2.simConc - w1.simConc) / dist;
                    const residual = obsGradient - simGradient;

                    gradientCost += huberLoss(residual, this.config.HUBER_DELTA);
                    count++;
                }
            }
        }

        return count > 0 ? gradientCost / count : 0;
    }

    evaluate(sourceParams, wells, observedData, options = {}) {
        const { iteration = 0, maxIterations = 100 } = options;
        const { SPATIAL_GRADIENT_WEIGHT } = this.config;

        const dataResult = this.computeDataMisfit(sourceParams, wells, observedData);
        const gradientResult = this.computeSpatialGradientMisfit(
            wells, observedData, dataResult.forwardResult.wellObservations
        );

        const noiseLevel = this.estimateNoiseLevel(observedData);
        const regularizationParam = this.regularizer.adaptiveParameter(
            noiseLevel, iteration, maxIterations, wells.length
        );
        const regularizationCost = this.regularizer.compute(sourceParams, 'elastic');

        const totalCost = (1 - SPATIAL_GRADIENT_WEIGHT) * dataResult.cost
            + SPATIAL_GRADIENT_WEIGHT * gradientResult.cost
            + regularizationParam * regularizationCost;

        return {
            total: totalCost,
            data_fit: dataResult.cost,
            gradient_fit: gradientResult.cost,
            regularization: regularizationParam * regularizationCost,
            regularization_param: regularizationParam,
            regularization_type: 'elastic_net',
            noise_level: noiseLevel,
            data_count: dataResult.count,
            gradient_count: gradientResult.count,
            forwardResult: dataResult.forwardResult
        };
    }

    estimateNoiseLevel(observedData) {
        let totalVariance = 0;
        let totalCount = 0;

        for (const wellId of Object.keys(observedData)) {
            const observations = observedData[wellId];
            if (observations.length >= 3) {
                for (let i = 1; i < observations.length - 1; i++) {
                    const predicted = (observations[i - 1].concentration + observations[i + 1].concentration) / 2;
                    totalVariance += Math.pow(observations[i].concentration - predicted, 2);
                    totalCount++;
                }
            }
        }

        return totalCount > 0 ? Math.sqrt(totalVariance / totalCount) : 0;
    }
}

// ───────────────────────────────────────────────────────────────────────────
//  7. 优化器 - AdamOptimizer
//     自适应学习率的梯度下降优化器
// ───────────────────────────────────────────────────────────────────────────

class AdamOptimizer {
    constructor(initialParams, learningRate = 0.01, config = InversionConfig) {
        this.params = { ...initialParams };
        this.learningRate = learningRate;
        this.config = config;
        this.m = { x: 0, y: 0, strength: 0, time: 0 };
        this.v = { x: 0, y: 0, strength: 0, time: 0 };
        this.t = 0;
    }

    step(gradient) {
        const { ADAM_BETA1, ADAM_BETA2, ADAM_EPSILON } = this.config;
        const { GRID_SIZE } = GridConfig;
        this.t++;

        this.m.x = ADAM_BETA1 * this.m.x + (1 - ADAM_BETA1) * gradient.x;
        this.m.y = ADAM_BETA1 * this.m.y + (1 - ADAM_BETA1) * gradient.y;
        this.m.strength = ADAM_BETA1 * this.m.strength + (1 - ADAM_BETA1) * gradient.strength;

        this.v.x = ADAM_BETA2 * this.v.x + (1 - ADAM_BETA2) * gradient.x * gradient.x;
        this.v.y = ADAM_BETA2 * this.v.y + (1 - ADAM_BETA2) * gradient.y * gradient.y;
        this.v.strength = ADAM_BETA2 * this.v.strength + (1 - ADAM_BETA2) * gradient.strength * gradient.strength;

        const mHat = {
            x: this.m.x / (1 - Math.pow(ADAM_BETA1, this.t)),
            y: this.m.y / (1 - Math.pow(ADAM_BETA1, this.t)),
            strength: this.m.strength / (1 - Math.pow(ADAM_BETA1, this.t))
        };

        const vHat = {
            x: this.v.x / (1 - Math.pow(ADAM_BETA2, this.t)),
            y: this.v.y / (1 - Math.pow(ADAM_BETA2, this.t)),
            strength: this.v.strength / (1 - Math.pow(ADAM_BETA2, this.t))
        };

        this.params.source_x -= this.learningRate * mHat.x / (Math.sqrt(vHat.x) + ADAM_EPSILON);
        this.params.source_y -= this.learningRate * mHat.y / (Math.sqrt(vHat.y) + ADAM_EPSILON);
        this.params.source_strength -= this.learningRate * mHat.strength / (Math.sqrt(vHat.strength) + ADAM_EPSILON);

        this.params.source_x = Math.max(2, Math.min(GRID_SIZE - 2, this.params.source_x));
        this.params.source_y = Math.max(2, Math.min(GRID_SIZE - 2, this.params.source_y));
        this.params.source_strength = Math.max(0.1, this.params.source_strength);

        return { ...this.params };
    }

    clipGradient(gradient) {
        const { GRADIENT_CLIP_NORM } = this.config;
        const norm = Math.sqrt(gradient.x * gradient.x + gradient.y * gradient.y + gradient.strength * gradient.strength);
        if (norm > GRADIENT_CLIP_NORM) {
            const scale = GRADIENT_CLIP_NORM / norm;
            return {
                x: gradient.x * scale,
                y: gradient.y * scale,
                strength: gradient.strength * scale,
                time: gradient.time
            };
        }
        return gradient;
    }
}

// ───────────────────────────────────────────────────────────────────────────
//  8. 统一反演框架 - InversionFramework
//     整合正演、伴随、目标函数、正则化和优化器
// ───────────────────────────────────────────────────────────────────────────

class InversionFramework {
    constructor(wells, observedData, options = {}) {
        this.wells = wells;
        this.observedData = observedData;

        this.sourceParams = {
            source_x: 20,
            source_y: 20,
            source_strength: 5.0,
            release_start: 0,
            release_end: 20
        };

        this.iteration = 0;
        this.totalIterations = 0;
        this.costHistory = [];
        this.costComponentsHistory = [];
        this.gradientHistory = [];

        this.maxIterations = options.maxIterations || 100;
        this.learningRate = options.learningRate || 0.1;
        this.convergenceThreshold = options.convergenceThreshold || 1e-6;

        this.isRunning = false;
        this.onIteration = null;
        this.onComplete = null;

        this.restartCount = 0;
        this.bestSolution = null;
        this.bestCost = Infinity;

        this.forwardModel = new ForwardModel(GridConfig);
        this.adjointModel = new AdjointModel(GridConfig);
        this.regularizer = new Regularizer(InversionConfig);
        this.objectiveFunction = new ObjectiveFunction(this.forwardModel, this.regularizer, InversionConfig);
    }

    setIterationCallback(callback) {
        this.onIteration = callback;
    }

    setCompleteCallback(callback) {
        this.onComplete = callback;
    }

    generateRandomStart() {
        return {
            source_x: 2 + Math.random() * (GridConfig.GRID_SIZE - 4),
            source_y: 2 + Math.random() * (GridConfig.GRID_SIZE - 4),
            source_strength: 1.0 + Math.random() * 4.0,
            release_start: 0,
            release_end: 20
        };
    }

    async run() {
        this.isRunning = true;
        this.bestCost = Infinity;
        this.bestSolution = null;
        this.restartCount = 0;

        const noiseLevel = this.objectiveFunction.estimateNoiseLevel(this.observedData);
        console.log(`[InversionFramework] 估计噪声水平: ${noiseLevel.toFixed(4)}`);

        await this.runSingleStart();

        if (this.costHistory.length > 0 && this.costHistory[this.costHistory.length - 1] > 0.01
            && this.restartCount < InversionConfig.MAX_RESTARTS) {
            console.log(`[InversionFramework] 代价未充分收敛，启动多起点策略 (重启 ${this.restartCount + 1}/${InversionConfig.MAX_RESTARTS})`);

            while (this.restartCount < InversionConfig.MAX_RESTARTS && this.isRunning) {
                this.restartCount++;
                this.sourceParams = this.generateRandomStart();
                this.iteration = 0;

                console.log(`[InversionFramework] 重启 ${this.restartCount}: 初始位置 (${this.sourceParams.source_x.toFixed(1)}, ${this.sourceParams.source_y.toFixed(1)})`);
                await this.runSingleStart();
            }
        }

        if (this.bestSolution) {
            this.sourceParams = { ...this.bestSolution };
            console.log(`[InversionFramework] 采用最优解: 位置 (${this.bestSolution.source_x.toFixed(2)}, ${this.bestSolution.source_y.toFixed(2)}), 代价 ${this.bestCost.toExponential(2)}`);
        }

        this.isRunning = false;

        if (this.onComplete) {
            this.onComplete({
                finalParams: { ...this.sourceParams },
                finalCost: this.costHistory.length > 0 ? this.costHistory[this.costHistory.length - 1] : 0,
                finalCostComponents: this.costComponentsHistory.length > 0 ? this.costComponentsHistory[this.costComponentsHistory.length - 1] : null,
                totalIterations: this.totalIterations,
                costHistory: this.costHistory,
                costComponentsHistory: this.costComponentsHistory,
                gradientHistory: this.gradientHistory,
                noiseLevel: noiseLevel,
                bestCost: this.bestCost,
                bestSolution: this.bestSolution,
                restartCount: this.restartCount
            });
        }
    }

    async runSingleStart() {
        const optimizer = new AdamOptimizer(this.sourceParams, this.learningRate, InversionConfig);
        let stagnationCount = 0;
        const stagnationThreshold = 8;
        const localMinIterations = this.maxIterations;

        while (this.isRunning && this.iteration < localMinIterations) {
            this.iteration++;
            this.totalIterations++;

            const costComponents = this.objectiveFunction.evaluate(
                this.sourceParams, this.wells, this.observedData, {
                    iteration: this.iteration,
                    maxIterations: localMinIterations
                }
            );

            const cost = costComponents.total;
            this.costHistory.push(cost);
            this.costComponentsHistory.push(costComponents);

            if (cost < this.bestCost) {
                this.bestCost = cost;
                this.bestSolution = { ...this.sourceParams };
            }

            const forwardResult = costComponents.forwardResult || this.forwardModel.solve(this.sourceParams, this.wells);
            const adjointResult = this.adjointModel.solve(
                this.sourceParams,
                this.wells,
                this.observedData,
                forwardResult.finalConcentration,
                costComponents.regularization_param
            );

            let gradient = adjointResult.gradient;
            gradient = optimizer.clipGradient(gradient);
            this.gradientHistory.push({ ...gradient });

            const prevCost = this.costHistory.length > 1 ? this.costHistory[this.costHistory.length - 2] : Infinity;
            const costChange = Math.abs(prevCost - cost);

            if (costChange < this.convergenceThreshold * 100) {
                stagnationCount++;
            } else {
                stagnationCount = 0;
            }

            if (stagnationCount >= stagnationThreshold) {
                optimizer.learningRate *= 0.5;
                stagnationCount = 0;
                console.log(`[InversionFramework] 迭代 ${this.totalIterations}: 停滞，Adam学习率调整为 ${optimizer.learningRate.toFixed(6)}`);

                if (optimizer.learningRate < 0.0001) {
                    console.log(`[InversionFramework] 迭代 ${this.totalIterations}: 学习率过小，退出当前起点`);
                    break;
                }
            }

            const snapshot = {
                iteration: this.totalIterations,
                source_x: this.sourceParams.source_x,
                source_y: this.sourceParams.source_y,
                source_strength: this.sourceParams.source_strength,
                release_start: this.sourceParams.release_start,
                release_end: this.sourceParams.release_end,
                cost: cost,
                cost_components: {
                    data_fit: costComponents.data_fit,
                    gradient_fit: costComponents.gradient_fit,
                    regularization: costComponents.regularization,
                    regularization_param: costComponents.regularization_param,
                    regularization_type: costComponents.regularization_type,
                    noise_level: costComponents.noise_level
                },
                concentration_field: forwardResult.finalConcentration,
                source_history: this.costHistory,
                cost_components_history: this.costComponentsHistory,
                gradient: gradient,
                gradient_norm: Math.sqrt(gradient.x * gradient.x + gradient.y * gradient.y + gradient.strength * gradient.strength),
                cost_change: costChange,
                learning_rate: optimizer.learningRate,
                stagnation_count: stagnationCount,
                restart_count: this.restartCount,
                is_best: cost === this.bestCost
            };

            if (this.onIteration) {
                await this.onIteration(snapshot);
            }

            this.sourceParams = optimizer.step(gradient);

            if (costChange < this.convergenceThreshold) {
                console.log(`[InversionFramework] 迭代 ${this.totalIterations}: 收敛，代价变化 ${costChange.toExponential(2)} < 阈值 ${this.convergenceThreshold}`);
                break;
            }

            await this.delay(50);
        }
    }

    stop() {
        this.isRunning = false;
    }

    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    getCurrentState() {
        return {
            iteration: this.totalIterations,
            sourceParams: { ...this.sourceParams },
            costHistory: [...this.costHistory],
            costComponentsHistory: [...this.costComponentsHistory],
            isRunning: this.isRunning,
            bestCost: this.bestCost,
            restartCount: this.restartCount
        };
    }

    getConcentrationField() {
        return this.forwardModel.solve(this.sourceParams, this.wells);
    }
}

// ───────────────────────────────────────────────────────────────────────────
//  9. 向后兼容 - 导出原有的 InversionSolver 和函数
//     保持与现有 server.js 和测试代码的兼容性
// ───────────────────────────────────────────────────────────────────────────

const InversionSolver = InversionFramework;

function forwardModel(sourceParams, wells, observationTimes) {
    const model = new ForwardModel(GridConfig);
    return model.solve(sourceParams, wells);
}

function adjointModel(sourceParams, wells, observedData, finalConcentration, regularizationParam) {
    const model = new AdjointModel(GridConfig);
    return model.solve(sourceParams, wells, observedData, finalConcentration, regularizationParam);
}

function computeCost(sourceParams, wells, observedData, options = {}) {
    const forward = new ForwardModel(GridConfig);
    const regularizer = new Regularizer(InversionConfig);
    const objective = new ObjectiveFunction(forward, regularizer, InversionConfig);
    return objective.evaluate(sourceParams, wells, observedData, options);
}

function estimateNoiseLevel(observedData) {
    const forward = new ForwardModel(GridConfig);
    const regularizer = new Regularizer(InversionConfig);
    const objective = new ObjectiveFunction(forward, regularizer, InversionConfig);
    return objective.estimateNoiseLevel(observedData);
}

function computeLCurveRegularization(noiseLevel, iteration, maxIterations, wellCount) {
    const regularizer = new Regularizer(InversionConfig);
    return regularizer.adaptiveParameter(noiseLevel, iteration, maxIterations, wellCount);
}

// ───────────────────────────────────────────────────────────────────────────
//  10. 模块导出
// ───────────────────────────────────────────────────────────────────────────

module.exports = {
    InversionFramework,
    InversionSolver,
    ForwardModel,
    AdjointModel,
    ObjectiveFunction,
    Regularizer,
    AdamOptimizer,
    GridConfig,
    InversionConfig,
    forwardModel,
    adjointModel,
    computeCost,
    estimateNoiseLevel,
    computeLCurveRegularization,
    createGrid,
    cloneGrid,
    huberLoss,
    huberLossDerivative,
    GRID_SIZE: GridConfig.GRID_SIZE,
    DX: GridConfig.DX,
    DY: GridConfig.DY,
    DT: GridConfig.DT,
    GRADIENT_WEIGHT: InversionConfig.SPATIAL_GRADIENT_WEIGHT,
    REGULARIZATION_BASE: InversionConfig.REGULARIZATION_BASE,
    REGULARIZATION_MAX: InversionConfig.REGULARIZATION_MAX
};
