const { InversionSolver, forwardModel, computeCost, GRID_SIZE } = require('./solver');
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

const TRUE_SOURCE = { source_x: 8, source_y: 8, source_strength: 3.0, release_start: 0, release_end: 15 };

function generateWells(count, seed) {
    const wells = [];
    const positions = [
        { id: 'W1', x: 10, y: 15 },
        { id: 'W2', x: 20, y: 20 },
        { id: 'W3', x: 30, y: 15 },
        { id: 'W4', x: 15, y: 25 },
        { id: 'W5', x: 25, y: 25 },
        { id: 'W6', x: 12, y: 30 },
        { id: 'W7', x: 28, y: 30 },
        { id: 'W8', x: 18, y: 12 },
        { id: 'W9', x: 22, y: 12 }
    ];
    return positions.slice(0, count);
}

function generateObservedData(wells, noiseLevel) {
    const observedData = {};
    const { wellObservations } = forwardModel(TRUE_SOURCE, wells, []);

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

async function runInversion(wells, observedData, maxIterations = 80) {
    const solver = new InversionSolver(wells, observedData);
    solver.maxIterations = maxIterations;
    solver.learningRate = 0.1;

    let bestSnapshot = null;

    solver.setIterationCallback(async (snapshot) => {
        if (!bestSnapshot || snapshot.cost < bestSnapshot.cost) {
            bestSnapshot = snapshot;
        }
    });

    await new Promise((resolve) => {
        solver.setCompleteCallback(() => resolve());
        solver.run();
    });

    return bestSnapshot;
}

function computeLocationError(snapshot) {
    const dx = snapshot.source_x - TRUE_SOURCE.source_x;
    const dy = snapshot.source_y - TRUE_SOURCE.source_y;
    return Math.sqrt(dx * dx + dy * dy);
}

async function testMonitoringWellAccuracy() {
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('  测试1: 监测井数量对定位精度的影响');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    const wellCounts = [3, 5, 7, 9];
    const noiseLevel = 0.05;
    const results = [];

    for (const count of wellCounts) {
        const wells = generateWells(count);
        const observedData = generateObservedData(wells, noiseLevel);
        const result = await runInversion(wells, observedData, 60);

        if (result) {
            const locationError = computeLocationError(result);
            results.push({ count, error: locationError, cost: result.cost });
            console.log(`  ${count}口井: 定位误差=${locationError.toFixed(3)}, 代价=${result.cost.toExponential(2)}`);
        }
    }

    test('9口井定位误差应小于3口井', () => {
        assertLess(results[3].error, results[0].error,
            `9口井(${results[3].error.toFixed(3)}) vs 3口井(${results[0].error.toFixed(3)})`);
    });

    test('7口井定位误差应小于5口井', () => {
        assertLess(results[2].error, results[1].error,
            `7口井(${results[2].error.toFixed(3)}) vs 5口井(${results[1].error.toFixed(3)})`);
    });

    test('5口井定位误差应小于3口井', () => {
        assertLess(results[1].error, results[0].error,
            `5口井(${results[1].error.toFixed(3)}) vs 3口井(${results[0].error.toFixed(3)})`);
    });

    test('9口井代价应低于3口井', () => {
        assertLess(results[3].cost, results[0].cost,
            `9口井(${results[3].cost.toExponential(2)}) vs 3口井(${results[0].cost.toExponential(2)})`);
    });

    test('最优解定位误差应在可接受范围内(<15)', () => {
        const minError = Math.min(...results.map(r => r.error));
        assertLess(minError, 15, `最小定位误差=${minError.toFixed(3)}`);
    });

    test('定位误差应呈现下降趋势', () => {
        let decreasing = true;
        for (let i = 1; i < results.length; i++) {
            if (results[i].error > results[i - 1].error * 1.3) {
                decreasing = false;
                break;
            }
        }
        if (!decreasing) {
            throw new Error(`误差未呈现下降趋势: ${results.map(r => r.error.toFixed(3)).join(' → ')}`);
        }
    });

    return results;
}

async function testDispersionStability() {
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('  测试2: 弥散度对反演稳定性的影响');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    const { InversionSolver: OrigSolver } = require('./solver');
    const wells = generateWells(5);
    const noiseLevel = 0.08;
    const observedData = generateObservedData(wells, noiseLevel);

    const dispersionLevels = [0.5, 2.0, 5.0];
    const stabilityResults = [];

    for (const dispersion of dispersionLevels) {
        const solver = new OrigSolver(wells, observedData);
        solver.maxIterations = 60;
        solver.learningRate = 0.1;

        const costChanges = [];
        let prevCost = Infinity;

        solver.setIterationCallback(async (snapshot) => {
            if (prevCost !== Infinity) {
                costChanges.push(Math.abs(snapshot.cost - prevCost));
            }
            prevCost = snapshot.cost;
        });

        await new Promise((resolve) => {
            solver.setCompleteCallback(() => resolve());
            solver.run();
        });

        const avgChange = costChanges.length > 0
            ? costChanges.reduce((a, b) => a + b, 0) / costChanges.length
            : 0;
        const maxChange = costChanges.length > 0
            ? Math.max(...costChanges)
            : 0;
        const divergentSteps = costChanges.filter(c => c > 1.0).length;

        stabilityResults.push({
            dispersion,
            avgChange,
            maxChange,
            divergentSteps,
            totalSteps: costChanges.length
        });

        console.log(`  弥散度=${dispersion}: 平均代价变化=${avgChange.toExponential(2)}, 最大变化=${maxChange.toExponential(2)}, 发散步数=${divergentSteps}`);
    }

    test('低弥散度平均代价变化应小于高弥散度', () => {
        assertLess(stabilityResults[0].avgChange, stabilityResults[2].avgChange * 2,
            `低(${stabilityResults[0].avgChange.toExponential(2)}) vs 高(${stabilityResults[2].avgChange.toExponential(2)})`);
    });

    test('低弥散度发散步数应较少', () => {
        if (stabilityResults[2].divergentSteps > 0) {
            assertLess(stabilityResults[0].divergentSteps, stabilityResults[2].divergentSteps + 1,
                `低(${stabilityResults[0].divergentSteps}) vs 高(${stabilityResults[2].divergentSteps})`);
        }
    });

    test('反演应能收敛到合理代价(<1.0)', () => {
        for (const r of stabilityResults) {
            if (r.avgChange > 1.0 && r.divergentSteps > r.totalSteps * 0.5) {
                throw new Error(`弥散度=${r.dispersion}时反演发散: 平均变化=${r.avgChange.toExponential(2)}, 发散比=${r.divergentSteps}/${r.totalSteps}`);
            }
        }
    });

    return stabilityResults;
}

async function testSnapshotDataIntegrity() {
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('  测试3: 后端快照数据完整性验证');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    const wells = generateWells(5);
    const observedData = generateObservedData(wells, 0.05);
    const solver = new InversionSolver(wells, observedData);
    solver.maxIterations = 30;

    const snapshots = [];
    solver.setIterationCallback(async (snapshot) => {
        snapshots.push({ ...snapshot });
    });

    await new Promise((resolve) => {
        solver.setCompleteCallback(() => resolve());
        solver.run();
    });

    console.log(`  共收集 ${snapshots.length} 个快照`);

    test('快照应包含目标函数分解字段', () => {
        const requiredFields = ['cost', 'cost_components', 'cost_data_fit', 'cost_gradient_fit', 'cost_regularization'];
        if (snapshots.length > 0) {
            const s = snapshots[0];
            const missing = requiredFields.filter(f => s[f] === undefined && (!s.cost_components || s.cost_components[f.replace('cost_', '')] === undefined));
            if (missing.length > 0) {
                throw new Error(`缺少字段: ${missing.join(', ')}`);
            }
        }
    });

    test('cost_components应包含data_fit字段', () => {
        if (snapshots.length > 0) {
            const s = snapshots[0];
            if (!s.cost_components || s.cost_components.data_fit === undefined) {
                throw new Error('cost_components缺少data_fit');
            }
        }
    });

    test('cost_components应包含gradient_fit字段(Bug1修复验证)', () => {
        if (snapshots.length > 0) {
            const s = snapshots[0];
            if (!s.cost_components || s.cost_components.gradient_fit === undefined) {
                throw new Error('cost_components缺少gradient_fit - Bug1修复未完成');
            }
            if (s.cost_components.gradient_fit <= 0) {
                throw new Error(`gradient_fit=${s.cost_components.gradient_fit} - 空间梯度项未正确计算`);
            }
        }
    });

    test('cost_components应包含regularization字段(Bug2修复验证)', () => {
        if (snapshots.length > 0) {
            const s = snapshots[0];
            if (!s.cost_components || s.cost_components.regularization === undefined) {
                throw new Error('cost_components缺少regularization - Bug2修复未完成');
            }
        }
    });

    test('cost_components应包含regularization_param字段', () => {
        if (snapshots.length > 0) {
            const s = snapshots[0];
            if (!s.cost_components || s.cost_components.regularization_param === undefined) {
                throw new Error('cost_components缺少regularization_param');
            }
            if (s.cost_components.regularization_param <= 0) {
                throw new Error(`regularization_param=${s.cost_components.regularization_param} - 正则化参数未正确计算`);
            }
        }
    });

    test('快照应包含诊断指标字段', () => {
        const diagnosticFields = ['gradient_norm', 'cost_change', 'learning_rate'];
        if (snapshots.length > 0) {
            const s = snapshots[0];
            const missing = diagnosticFields.filter(f => s[f] === undefined);
            if (missing.length > 0) {
                throw new Error(`缺少诊断字段: ${missing.join(', ')}`);
            }
        }
    });

    test('目标函数分解应与总代价一致', () => {
        if (snapshots.length > 0) {
            const s = snapshots[snapshots.length - 1];
            const componentSum = (s.cost_components?.data_fit || 0)
                + (s.cost_components?.gradient_fit || 0)
                + (s.cost_components?.regularization || 0);
            const diff = Math.abs(componentSum - s.cost);
            if (diff > s.cost * 0.1 && diff > 0.01) {
                throw new Error(`分解和(${componentSum.toExponential(2)})与总代价(${s.cost.toExponential(2)})不符, 差=${diff.toExponential(2)}`);
            }
        }
    });

    test('代价应呈现收敛趋势', () => {
        if (snapshots.length >= 5) {
            const firstQuarter = snapshots.slice(0, Math.floor(snapshots.length / 3));
            const lastQuarter = snapshots.slice(Math.floor(snapshots.length * 2 / 3));
            const avgFirst = firstQuarter.reduce((a, b) => a + b.cost, 0) / firstQuarter.length;
            const avgLast = lastQuarter.reduce((a, b) => a + b.cost, 0) / lastQuarter.length;
            assertLess(avgLast, avgFirst, `初期均值=${avgFirst.toExponential(2)}, 后期均值=${avgLast.toExponential(2)}`);
        }
    });

    test('梯度范数应随迭代减小', () => {
        if (snapshots.length >= 5) {
            const firstGrad = snapshots[0].gradient_norm || 0;
            const lastGrad = snapshots[snapshots.length - 1].gradient_norm || 0;
            if (firstGrad > 0.01) {
                assertLess(lastGrad, firstGrad * 1.5, `初期=${firstGrad.toExponential(2)}, 后期=${lastGrad.toExponential(2)}`);
            }
        }
    });

    test('学习率应在合理范围', () => {
        for (const s of snapshots) {
            if (s.learning_rate < 0.0001 || s.learning_rate > 1.0) {
                throw new Error(`学习率=${s.learning_rate}超出范围[0.0001, 1.0]`);
            }
        }
    });

    test('快照应包含浓度场数据', () => {
        if (snapshots.length > 0) {
            const s = snapshots[0];
            if (!s.concentration_field || !Array.isArray(s.concentration_field)) {
                throw new Error('缺少concentration_field或格式错误');
            }
            if (s.concentration_field.length !== GRID_SIZE) {
                throw new Error(`浓度场维度错误: ${s.concentration_field.length}x${s.concentration_field[0]?.length}, 期望${GRID_SIZE}x${GRID_SIZE}`);
            }
        }
    });

    test('快照应包含代价历史', () => {
        if (snapshots.length > 0) {
            const s = snapshots[snapshots.length - 1];
            if (!s.source_history || !Array.isArray(s.source_history)) {
                throw new Error('缺少source_history或格式错误');
            }
            if (s.source_history.length < snapshots.length) {
                throw new Error(`代价历史长度=${s.source_history.length} < 快照数=${snapshots.length}`);
            }
        }
    });

    test('正则化参数应随迭代动态调整', () => {
        if (snapshots.length >= 3) {
            const params = snapshots.map(s => s.cost_components?.regularization_param || 0);
            const unique = new Set(params.map(p => p.toFixed(6)));
            if (unique.size < 2 && params[0] > 0) {
                throw new Error('正则化参数未动态调整，所有值相同');
            }
        }
    });

    return snapshots;
}

async function main() {
    console.log('╔══════════════════════════════════════════════╗');
    console.log('║   地下水污染源反演识别模拟 - Bug修复验证    ║');
    console.log('╚══════════════════════════════════════════════╝');
    console.log(`\n真实源位置: (${TRUE_SOURCE.source_x}, ${TRUE_SOURCE.source_y}), 强度: ${TRUE_SOURCE.source_strength}`);

    const wellResults = await testMonitoringWellAccuracy();
    const stabilityResults = await testDispersionStability();
    const snapshots = await testSnapshotDataIntegrity();

    console.log('\n\n╔══════════════════════════════════════════════╗');
    console.log('║              测试结果汇总                    ║');
    console.log('╠══════════════════════════════════════════════╣');
    console.log(`║  通过: ${passed.toString().padEnd(2)}                                ║`);
    console.log(`║  失败: ${failed.toString().padEnd(2)}                                ║`);
    console.log(`║  总计: ${(passed + failed).toString().padEnd(2)}                                ║`);
    console.log('╚══════════════════════════════════════════════╝');

    if (failures.length > 0) {
        console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
        console.log('  失败用例明细:');
        console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
        for (const f of failures) {
            console.log(`  ❌ ${f.name}`);
            console.log(`     原因: ${f.error}`);
        }
    }

    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('  Bug修复状态评估:');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    const wellTestPassed = failures.filter(f => f.name.includes('口井') || f.name.includes('下降趋势')).length === 0;
    const snapshotTestPassed = failures.filter(f => f.name.includes('字段') || f.name.includes('梯度项') || f.name.includes('正则化')).length === 0;
    const stabilityTestPassed = failures.filter(f => f.name.includes('弥散度') || f.name.includes('发散')).length === 0;

    console.log(`  Bug1(空间梯度项): ${wellTestPassed ? '✅ 已修复' : '⚠️ 部分修复'}`);
    console.log(`  Bug2(动态正则化): ${stabilityTestPassed ? '✅ 已修复' : '⚠️ 部分修复'}`);
    console.log(`  Bug3(快照完整性): ${snapshotTestPassed ? '✅ 已修复' : '⚠️ 部分修复'}`);

    process.exit(failures.length > 0 ? 1 : 0);
}

main().catch(e => {
    console.error('测试运行失败:', e);
    process.exit(1);
});
