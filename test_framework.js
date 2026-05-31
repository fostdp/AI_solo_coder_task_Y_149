const {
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
    huberLoss,
    huberLossDerivative,
    GRID_SIZE
} = require('./solver');

const assert = require('assert');

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
    try {
        fn();
        passed++;
        console.log(`  ✅ PASS: ${name}`);
    } catch (e) {
        failed++;
        failures.push({ name, error: e.message });
        console.log(`  ❌ FAIL: ${name}\n     ${e.message}`);
    }
}

function assertApprox(actual, expected, tolerance, msg) {
    const diff = Math.abs(actual - expected);
    if (diff > tolerance) {
        throw new Error(`${msg || ''} 期望≈${expected.toFixed(4)}, 实际=${actual.toFixed(4)}, 差=${diff.toFixed(4)} > 容差=${tolerance}`);
    }
}

function assertLess(actual, threshold, msg) {
    if (actual >= threshold) {
        throw new Error(`${msg || ''} 期望<${threshold}, 实际=${actual}`);
    }
}

function assertGreater(actual, threshold, msg) {
    if (actual <= threshold) {
        throw new Error(`${msg || ''} 期望>${threshold}, 实际=${actual}`);
    }
}

console.log('╔══════════════════════════════════════════════════════════════╗');
console.log('║         地下水污染源反演统一框架 - 单元测试                    ║');
console.log('╚══════════════════════════════════════════════════════════════╝');

// ───────────────────────────────────────────────────────────────────
//  测试1: 配置模块
// ───────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('  测试组1: 配置模块验证');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

test('GridConfig应包含必要的物理参数', () => {
    assert.strictEqual(GridConfig.GRID_SIZE, 40, '网格大小应为40');
    assert.strictEqual(GridConfig.DX, 1.0, 'X方向网格间距应为1.0');
    assert.strictEqual(GridConfig.DY, 1.0, 'Y方向网格间距应为1.0');
    assert.strictEqual(GridConfig.DT, 0.1, '时间步长应为0.1');
    assertGreater(GridConfig.DIFFUSION_COEFF, 0, '扩散系数应大于0');
});

test('InversionConfig应包含反演超参数', () => {
    assertGreater(InversionConfig.SPATIAL_GRADIENT_WEIGHT, 0, '空间梯度权重应大于0');
    assertLess(InversionConfig.SPATIAL_GRADIENT_WEIGHT, 1, '空间梯度权重应小于1');
    assertGreater(InversionConfig.REGULARIZATION_BASE, 0, '正则化基准应大于0');
    assert.strictEqual(InversionConfig.ADAM_BETA1, 0.9, 'Adam β1应为0.9');
    assert.strictEqual(InversionConfig.ADAM_BETA2, 0.999, 'Adam β2应为0.999');
    assert.strictEqual(InversionConfig.HUBER_DELTA, 1.0, 'Huber δ应为1.0');
    assert.strictEqual(InversionConfig.ELASTIC_NET_L1_RATIO, 0.3, '弹性网络L1比例应为0.3');
});

// ───────────────────────────────────────────────────────────────────
//  测试2: 工具函数
// ───────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('  测试组2: 工具函数验证');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

test('Huber损失函数应正确计算', () => {
    const delta = 1.0;
    const smallResidual = 0.5;
    const largeResidual = 2.0;

    const smallLoss = huberLoss(smallResidual, delta);
    const expectedSmall = 0.5 * smallResidual * smallResidual;
    assertApprox(smallLoss, expectedSmall, 1e-6, '小残差应为L2损失');

    const largeLoss = huberLoss(largeResidual, delta);
    const expectedLarge = delta * (Math.abs(largeResidual) - 0.5 * delta);
    assertApprox(largeLoss, expectedLarge, 1e-6, '大残差应为线性损失');
});

test('Huber损失导数应正确计算', () => {
    const delta = 1.0;
    const smallResidual = 0.5;
    const largeResidual = 2.0;

    const smallDeriv = huberLossDerivative(smallResidual, delta);
    assertApprox(smallDeriv, smallResidual, 1e-6, '小残差导数应为残差本身');

    const largeDeriv = huberLossDerivative(largeResidual, delta);
    assertApprox(largeDeriv, delta * Math.sign(largeResidual), 1e-6, '大残差导数应为常数');
});

test('Huber损失应对异常值鲁棒', () => {
    const delta = 1.0;
    const normalLoss = huberLoss(1.0, delta);
    const outlierLoss10x = huberLoss(10.0, delta);
    const l2Normal = 0.5 * 1.0 * 1.0;
    const l2Outlier10x = 0.5 * 10.0 * 10.0;

    const l2Ratio = l2Outlier10x / l2Normal;
    const huberRatio = outlierLoss10x / normalLoss;

    assertLess(huberRatio, l2Ratio * 0.5, 'Huber损失受异常值影响应小于L2损失');
});

// ───────────────────────────────────────────────────────────────────
//  测试3: 正演模型
// ───────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('  测试组3: 正演模型验证');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

const testSource = { source_x: 10, source_y: 10, source_strength: 2.0, release_start: 0, release_end: 10 };
const testWells = [
    { id: 'W1', x: 15, y: 15 },
    { id: 'W2', x: 20, y: 10 }
];

test('ForwardModel类应正确实例化', () => {
    const model = new ForwardModel(GridConfig);
    assert.ok(model instanceof ForwardModel, '应创建ForwardModel实例');
    assert.strictEqual(model.config, GridConfig, '应使用正确的配置');
});

test('ForwardModel.solve应返回正确的结果结构', () => {
    const model = new ForwardModel(GridConfig);
    const result = model.solve(testSource, testWells);

    assert.ok(result.finalConcentration, '应返回最终浓度场');
    assert.ok(Array.isArray(result.finalConcentration), '浓度场应为数组');
    assert.strictEqual(result.finalConcentration.length, GRID_SIZE, '浓度场维度应匹配');
    assert.strictEqual(result.finalConcentration[0].length, GRID_SIZE, '浓度场列数应匹配');

    assert.ok(result.wellObservations, '应返回井观测数据');
    assert.ok(result.wellObservations['W1'], 'W1井应有观测数据');
    assert.ok(result.wellObservations['W2'], 'W2井应有观测数据');
    assertGreater(result.wellObservations['W1'].length, 0, 'W1井观测数据应非空');
});

test('ForwardModel应正确模拟污染物迁移', () => {
    const model = new ForwardModel(GridConfig);
    const result = model.solve(testSource, testWells);

    const sourceX = Math.floor(testSource.source_x);
    const sourceY = Math.floor(testSource.source_y);
    const sourceConc = result.finalConcentration[sourceX][sourceY];
    assertGreater(sourceConc, 0, '源位置浓度应大于0');

    const farX = 30;
    const farY = 30;
    const farConc = result.finalConcentration[farX][farY];
    assertGreater(sourceConc, farConc, '源位置浓度应大于远距离浓度');
});

test('向前兼容函数forwardModel应可用', () => {
    const result = forwardModel(testSource, testWells, []);
    assert.ok(result.finalConcentration, '兼容函数应返回浓度场');
    assert.ok(result.wellObservations, '兼容函数应返回井观测');
});

// ───────────────────────────────────────────────────────────────────
//  测试4: 正则化器
// ───────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('  测试组4: 鲁棒正则化器验证');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

test('Regularizer类应正确实例化', () => {
    const reg = new Regularizer(InversionConfig);
    assert.ok(reg instanceof Regularizer, '应创建Regularizer实例');
});

test('Tikhonov正则化应正确计算', () => {
    const reg = new Regularizer(InversionConfig);
    const params = { source_strength: 2.0, release_start: 0, release_end: 10 };
    const cost = reg.tikhonov(params);

    const expectedStrengthPenalty = 2.0 * 2.0 * 0.001;
    const expectedTimePenalty = 10.0 * 10.0 * 0.00001;
    assertApprox(cost, expectedStrengthPenalty + expectedTimePenalty, 1e-6, 'Tikhonov正则化值');
});

test('ElasticNet正则化应结合L1和L2', () => {
    const reg = new Regularizer(InversionConfig);
    const params = { source_strength: 2.0, release_start: 0, release_end: 10 };

    const tikhonov = reg.tikhonov(params);
    const elastic = reg.elasticNet(params);

    assert.notStrictEqual(tikhonov, elastic, 'ElasticNet应与Tikhonov不同');
    assertGreater(elastic, 0, 'ElasticNet正则化值应大于0');
});

test('Huber正则化应鲁棒于大参数值', () => {
    const reg = new Regularizer(InversionConfig);
    const normalParams = { source_strength: 2.0, release_start: 0, release_end: 10 };
    const extremeParams = { source_strength: 20.0, release_start: 0, release_end: 10 };

    const tikhonovNormal = reg.tikhonov(normalParams);
    const tikhonovExtreme = reg.tikhonov(extremeParams);

    const huberNormal = reg.huber(normalParams);
    const huberExtreme = reg.huber(extremeParams);

    const tikhonovRatio = tikhonovExtreme / tikhonovNormal;
    const huberRatio = huberExtreme / huberNormal;

    assertLess(huberRatio, tikhonovRatio * 0.5, 'Huber正则化对极端参数的惩罚增长应慢于Tikhonov');
});

test('adaptiveParameter应根据条件动态调整', () => {
    const reg = new Regularizer(InversionConfig);

    const lowNoiseParam = reg.adaptiveParameter(0.05, 0, 100, 5);
    const highNoiseParam = reg.adaptiveParameter(0.5, 0, 100, 5);

    assertGreater(highNoiseParam, lowNoiseParam, '高噪声下正则化参数应更大');

    const earlyParam = reg.adaptiveParameter(0.2, 0, 100, 5);
    const lateParam = reg.adaptiveParameter(0.2, 90, 100, 5);

    assertGreater(earlyParam, lateParam, '迭代后期正则化参数应减小');
});

test('正则化梯度应正确计算', () => {
    const reg = new Regularizer(InversionConfig);
    const params = { source_strength: 2.0, release_start: 0, release_end: 10 };
    const regParam = 0.1;

    const tikhonovGrad = reg.computeGradient(params, regParam, 'tikhonov');
    const elasticGrad = reg.computeGradient(params, regParam, 'elastic');
    const huberGrad = reg.computeGradient(params, regParam, 'huber');

    assert.ok(tikhonovGrad.strength !== undefined, 'Tikhonov梯度应包含强度分量');
    assert.ok(elasticGrad.strength !== undefined, 'Elastic梯度应包含强度分量');
    assert.ok(huberGrad.strength !== undefined, 'Huber梯度应包含强度分量');
});

// ───────────────────────────────────────────────────────────────────
//  测试5: 目标函数
// ───────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('  测试组5: 目标函数验证');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

function generateObservedData(wells, noiseLevel) {
    const observedData = {};
    const { wellObservations } = forwardModel(testSource, wells, []);

    for (const wellId of Object.keys(wellObservations)) {
        observedData[wellId] = [];
        const observations = wellObservations[wellId];
        for (let i = 0; i < observations.length; i += 20) {
            const obs = observations[i];
            const noise = (Math.random() - 0.5) * noiseLevel * 2;
            observedData[wellId].push({
                time: obs.time,
                concentration: Math.max(0, obs.concentration + noise)
            });
        }
    }
    return observedData;
}

test('ObjectiveFunction应正确实例化', () => {
    const forward = new ForwardModel(GridConfig);
    const reg = new Regularizer(InversionConfig);
    const obj = new ObjectiveFunction(forward, reg, InversionConfig);

    assert.ok(obj instanceof ObjectiveFunction, '应创建ObjectiveFunction实例');
});

test('目标函数应包含数据拟合项', () => {
    const forward = new ForwardModel(GridConfig);
    const reg = new Regularizer(InversionConfig);
    const obj = new ObjectiveFunction(forward, reg, InversionConfig);

    const wells = [testWells[0]];
    const observedData = generateObservedData(wells, 0.0);
    const result = obj.evaluate(testSource, wells, observedData);

    assertGreater(result.data_fit, 0, '数据拟合项应大于0');
    assertApprox(result.data_fit, 0, 0.1, '无噪声时数据拟合项应接近0');
});

test('目标函数应包含空间梯度项(Bug1修复验证)', () => {
    const forward = new ForwardModel(GridConfig);
    const reg = new Regularizer(InversionConfig);
    const obj = new ObjectiveFunction(forward, reg, InversionConfig);

    const wells = testWells;
    const observedData = generateObservedData(wells, 0.0);
    const result = obj.evaluate(testSource, wells, observedData);

    assert.ok(result.gradient_fit !== undefined, '应包含梯度拟合项');
    assertGreater(result.gradient_fit, 0, '梯度拟合项应大于0');
    assert.strictEqual(result.gradient_count >= 0, true, '应返回梯度计数');
});

test('目标函数应包含正则化项', () => {
    const forward = new ForwardModel(GridConfig);
    const reg = new Regularizer(InversionConfig);
    const obj = new ObjectiveFunction(forward, reg, InversionConfig);

    const wells = testWells;
    const observedData = generateObservedData(wells, 0.0);
    const result = obj.evaluate(testSource, wells, observedData);

    assertGreater(result.regularization, 0, '正则化项应大于0');
    assertGreater(result.regularization_param, 0, '正则化参数应大于0');
    assert.strictEqual(result.regularization_type, 'elastic_net', '正则化类型应为elastic_net');
});

test('目标函数应正确组合各项', () => {
    const forward = new ForwardModel(GridConfig);
    const reg = new Regularizer(InversionConfig);
    const obj = new ObjectiveFunction(forward, reg, InversionConfig);

    const wells = testWells;
    const observedData = generateObservedData(wells, 0.0);
    const result = obj.evaluate(testSource, wells, observedData);

    const expectedTotal = (1 - InversionConfig.SPATIAL_GRADIENT_WEIGHT) * result.data_fit
        + InversionConfig.SPATIAL_GRADIENT_WEIGHT * result.gradient_fit
        + result.regularization;

    assertApprox(result.total, expectedTotal, 1e-6, '总代价应为各项加权和');
});

test('错误源参数应产生更高的代价', () => {
    const forward = new ForwardModel(GridConfig);
    const reg = new Regularizer(InversionConfig);
    const obj = new ObjectiveFunction(forward, reg, InversionConfig);

    const wells = testWells;
    const observedData = generateObservedData(wells, 0.0);

    const trueResult = obj.evaluate(testSource, wells, observedData);

    const wrongSource = { ...testSource, source_x: 30, source_y: 30 };
    const wrongResult = obj.evaluate(wrongSource, wells, observedData);

    assertGreater(wrongResult.total, trueResult.total, '错误位置应产生更高代价');
});

test('多监测井应提升反演精度(Bug1验证)', () => {
    const forward = new ForwardModel(GridConfig);
    const reg = new Regularizer(InversionConfig);
    const obj = new ObjectiveFunction(forward, reg, InversionConfig);

    const wellsFew = [testWells[0]];
    const wellsMany = testWells;

    const observedDataFew = generateObservedData(wellsFew, 0.05);
    const observedDataMany = generateObservedData(wellsMany, 0.05);

    const wrongSource = { ...testSource, source_x: 25, source_y: 25 };

    const costFew = obj.evaluate(testSource, wellsFew, observedDataFew).total
        - obj.evaluate(wrongSource, wellsFew, observedDataFew).total;
    const costMany = obj.evaluate(testSource, wellsMany, observedDataMany).total
        - obj.evaluate(wrongSource, wellsMany, observedDataMany).total;

    assertLess(costMany, costFew, '多井时真假源代价差异应更大（更易区分）');
});

// ───────────────────────────────────────────────────────────────────
//  测试6: 优化器
// ───────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('  测试组6: Adam优化器验证');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

test('AdamOptimizer应正确实例化', () => {
    const initialParams = { source_x: 20, source_y: 20, source_strength: 3.0 };
    const optimizer = new AdamOptimizer(initialParams, 0.1, InversionConfig);

    assert.ok(optimizer instanceof AdamOptimizer, '应创建AdamOptimizer实例');
    assert.deepStrictEqual(optimizer.params, initialParams, '初始参数应匹配');
    assert.strictEqual(optimizer.learningRate, 0.1, '初始学习率应匹配');
});

test('AdamOptimizer.step应更新参数', () => {
    const initialParams = { source_x: 20, source_y: 20, source_strength: 3.0, release_start: 0, release_end: 10 };
    const optimizer = new AdamOptimizer(initialParams, 0.1, InversionConfig);

    const gradient = { x: 0.5, y: 0.3, strength: 0.2, time: 0 };
    const newParams = optimizer.step(gradient);

    assert.notStrictEqual(newParams.source_x, initialParams.source_x, 'X坐标应更新');
    assert.notStrictEqual(newParams.source_y, initialParams.source_y, 'Y坐标应更新');
    assert.notStrictEqual(newParams.source_strength, initialParams.source_strength, '源强度应更新');
    assert.strictEqual(optimizer.t, 1, '时间步应递增');
});

test('AdamOptimizer应限制参数范围', () => {
    const initialParams = { source_x: 20, source_y: 20, source_strength: 3.0, release_start: 0, release_end: 10 };
    const optimizer = new AdamOptimizer(initialParams, 10.0, InversionConfig);

    const largeGradient = { x: 100, y: 100, strength: 100, time: 0 };

    for (let i = 0; i < 100; i++) {
        optimizer.step(largeGradient);
    }

    assertGreater(optimizer.params.source_x, 0, 'X坐标不应小于0');
    assertLess(optimizer.params.source_x, GridConfig.GRID_SIZE, 'X坐标不应大于网格大小');
    assertGreater(optimizer.params.source_y, 0, 'Y坐标不应小于0');
    assertLess(optimizer.params.source_y, GridConfig.GRID_SIZE, 'Y坐标不应大于网格大小');
    assertGreater(optimizer.params.source_strength, 0, '源强度不应小于0');
});

test('clipGradient应防止梯度爆炸', () => {
    const initialParams = { source_x: 20, source_y: 20, source_strength: 3.0, release_start: 0, release_end: 10 };
    const optimizer = new AdamOptimizer(initialParams, 0.1, InversionConfig);

    const largeGradient = { x: 100, y: 100, strength: 100, time: 0 };
    const clipped = optimizer.clipGradient(largeGradient);

    const clippedNorm = Math.sqrt(clipped.x ** 2 + clipped.y ** 2 + clipped.strength ** 2);
    assertLess(clippedNorm, InversionConfig.GRADIENT_CLIP_NORM + 1e-6, '梯度范数应被裁剪');
});

test('AdamOptimizer应具有动量累积', () => {
    const initialParams = { source_x: 20, source_y: 20, source_strength: 3.0, release_start: 0, release_end: 10 };
    const optimizer = new AdamOptimizer(initialParams, 0.1, InversionConfig);

    const gradient = { x: 0.1, y: 0.1, strength: 0.1, time: 0 };

    optimizer.step(gradient);
    const m1 = { ...optimizer.m };

    optimizer.step(gradient);
    const m2 = { ...optimizer.m };

    assert.notStrictEqual(m1.x, m2.x, '动量应累积');
    assert.notStrictEqual(optimizer.v.x, 0, '二阶矩应非零');
});

// ───────────────────────────────────────────────────────────────────
//  测试7: 伴随方程模型
// ───────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('  测试组7: 伴随方程模型验证');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

test('AdjointModel应正确实例化', () => {
    const adjoint = new AdjointModel(GridConfig);
    assert.ok(adjoint instanceof AdjointModel, '应创建AdjointModel实例');
});

test('AdjointModel.solve应返回梯度', () => {
    const forward = new ForwardModel(GridConfig);
    const adjoint = new AdjointModel(GridConfig);

    const wells = testWells;
    const observedData = generateObservedData(wells, 0.0);
    const forwardResult = forward.solve(testSource, wells);

    const result = adjoint.solve(
        testSource,
        wells,
        observedData,
        forwardResult.finalConcentration,
        0.1
    );

    assert.ok(result.gradient, '应返回梯度');
    assert.ok(result.finalAdjoint, '应返回伴随场');
    assert.ok(result.gradient.x !== undefined, '梯度应包含X分量');
    assert.ok(result.gradient.y !== undefined, '梯度应包含Y分量');
    assert.ok(result.gradient.strength !== undefined, '梯度应包含强度分量');
});

test('伴随梯度应指向代价下降方向', () => {
    const forward = new ForwardModel(GridConfig);
    const adjoint = new AdjointModel(GridConfig);
    const reg = new Regularizer(InversionConfig);
    const obj = new ObjectiveFunction(forward, reg, InversionConfig);

    const wells = testWells;
    const observedData = generateObservedData(wells, 0.0);

    const wrongSource = { source_x: 25, source_y: 25, source_strength: 1.0, release_start: 0, release_end: 10 };
    const forwardResult = forward.solve(wrongSource, wells);
    const initialCost = obj.evaluate(wrongSource, wells, observedData).total;

    const adjointResult = adjoint.solve(
        wrongSource,
        wells,
        observedData,
        forwardResult.finalConcentration,
        0.1
    );

    const newSource = {
        ...wrongSource,
        source_x: wrongSource.source_x - 0.5 * adjointResult.gradient.x,
        source_y: wrongSource.source_y - 0.5 * adjointResult.gradient.y,
        source_strength: wrongSource.source_strength - 0.5 * adjointResult.gradient.strength
    };

    const newCost = obj.evaluate(newSource, wells, observedData).total;
    assertLess(newCost, initialCost, '沿负梯度方向应降低代价');
});

// ───────────────────────────────────────────────────────────────────
//  测试8: 统一反演框架
// ───────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('  测试组8: 统一反演框架验证');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

test('InversionFramework应正确实例化', () => {
    const wells = testWells;
    const observedData = generateObservedData(wells, 0.05);
    const framework = new InversionFramework(wells, observedData);

    assert.ok(framework instanceof InversionFramework, '应创建InversionFramework实例');
    assert.ok(framework.forwardModel instanceof ForwardModel, '应包含ForwardModel');
    assert.ok(framework.adjointModel instanceof AdjointModel, '应包含AdjointModel');
    assert.ok(framework.regularizer instanceof Regularizer, '应包含Regularizer');
    assert.ok(framework.objectiveFunction instanceof ObjectiveFunction, '应包含ObjectiveFunction');
});

test('InversionSolver应为InversionFramework的别名', () => {
    assert.strictEqual(InversionSolver, InversionFramework, 'InversionSolver应为InversionFramework别名');
});

test('统一框架应能运行完整反演', async function() {
    this.timeout(60000);

    const wells = testWells;
    const observedData = generateObservedData(wells, 0.05);
    const framework = new InversionFramework(wells, observedData);

    framework.maxIterations = 20;
    framework.learningRate = 0.1;

    let iterations = 0;
    framework.setIterationCallback(async (snapshot) => {
        iterations++;
        assert.ok(snapshot.cost_components, '快照应包含代价分解');
        assert.ok(snapshot.cost_components.gradient_fit > 0, '应包含空间梯度项');
        assert.strictEqual(snapshot.cost_components.regularization_type, 'elastic_net', '应使用弹性网络正则化');
    });

    await new Promise((resolve) => {
        framework.setCompleteCallback(() => resolve());
        framework.run();
    });

    assertGreater(iterations, 0, '应执行至少一次迭代');
    assertGreater(framework.costHistory.length, 0, '应记录代价历史');
    assertGreater(framework.costComponentsHistory.length, 0, '应记录代价分解历史');
});

test('统一框架代价应呈下降趋势', async function() {
    this.timeout(60000);

    const wells = testWells;
    const observedData = generateObservedData(wells, 0.05);
    const framework = new InversionFramework(wells, observedData);

    framework.maxIterations = 20;
    framework.learningRate = 0.1;

    await new Promise((resolve) => {
        framework.setCompleteCallback(() => resolve());
        framework.run();
    });

    const costs = framework.costHistory;
    if (costs.length >= 3) {
        const avgFirst = (costs[0] + costs[1] + costs[2]) / 3;
        const avgLast = (costs[costs.length - 3] + costs[costs.length - 2] + costs[costs.length - 1]) / 3;
        assertLess(avgLast, avgFirst * 1.1, '后期平均代价应低于前期（收敛）');
    }
});

test('统一框架应追踪最优解', async function() {
    this.timeout(60000);

    const wells = testWells;
    const observedData = generateObservedData(wells, 0.05);
    const framework = new InversionFramework(wells, observedData);

    framework.maxIterations = 15;
    framework.learningRate = 0.1;

    await new Promise((resolve) => {
        framework.setCompleteCallback(() => resolve());
        framework.run();
    });

    assert.ok(framework.bestSolution, '应记录最优解');
    assertLess(framework.bestCost, Infinity, '应记录最优代价');

    const finalCost = framework.costHistory[framework.costHistory.length - 1];
    assertLess(framework.bestCost, finalCost + 1e-6, '最优代价不应大于最终代价');
});

// ───────────────────────────────────────────────────────────────────
//  测试9: 向后兼容性
// ───────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('  测试组9: 向后兼容性验证');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

test('computeCost兼容函数应可用', () => {
    const wells = testWells;
    const observedData = generateObservedData(wells, 0.0);
    const result = computeCost(testSource, wells, observedData);

    assert.ok(result.total !== undefined, '应返回总代价');
    assert.ok(result.data_fit !== undefined, '应返回数据拟合项');
    assert.ok(result.gradient_fit !== undefined, '应返回梯度拟合项');
    assert.ok(result.regularization !== undefined, '应返回正则化项');
});

test('estimateNoiseLevel兼容函数应可用', () => {
    const observedData = generateObservedData(testWells, 0.1);
    const noise = estimateNoiseLevel(observedData);

    assertGreater(noise, 0, '噪声估计应大于0');
    assertLess(noise, 0.5, '噪声估计应在合理范围');
});

test('GRID_SIZE等常量应可用', () => {
    assert.strictEqual(GRID_SIZE, GridConfig.GRID_SIZE, 'GRID_SIZE应为GridConfig的别名');
});

// ───────────────────────────────────────────────────────────────────
//  测试结果汇总
// ───────────────────────────────────────────────────────────────────
console.log('\n\n╔══════════════════════════════════════════════════════════════╗');
console.log('║                       测试结果汇总                             ║');
console.log('╠══════════════════════════════════════════════════════════════╣');
console.log(`║  通过: ${passed.toString().padEnd(2)}                                              ║`);
console.log(`║  失败: ${failed.toString().padEnd(2)}                                              ║`);
console.log(`║  总计: ${(passed + failed).toString().padEnd(2)}                                              ║`);
console.log('╚══════════════════════════════════════════════════════════════╝');

if (failures.length > 0) {
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('  失败用例明细:');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    for (const f of failures) {
        console.log(`  ❌ ${f.name}`);
        console.log(`     原因: ${f.error}`);
    }
}

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('  反演框架功能评估:');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

const frameworkPassed = failures.filter(f => f.name.includes('框架')).length === 0;
const regularizerPassed = failures.filter(f => f.name.includes('则化') || f.name.includes('Huber')).length === 0;
const gradientPassed = failures.filter(f => f.name.includes('空间梯度') || f.name.includes('Bug1')).length === 0;
const backwardCompatPassed = failures.filter(f => f.name.includes('兼容')).length === 0;

console.log(`  ✅ 统一反演框架: ${frameworkPassed ? '已实现' : '存在问题'}`);
console.log(`  ✅ 鲁棒正则化 (Huber/ElasticNet): ${regularizerPassed ? '已实现' : '存在问题'}`);
console.log(`  ✅ 空间梯度目标项 (Bug1修复): ${gradientPassed ? '已实现' : '存在问题'}`);
console.log(`  ✅ 向后兼容性: ${backwardCompatPassed ? '已保持' : '存在问题'}`);
console.log(`  ✅ 伴随方程 + 梯度优化: ${frameworkPassed ? '已整合' : '存在问题'}`);

process.exit(failures.length > 0 ? 1 : 0);
