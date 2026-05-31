const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const db = require('./db');
const {
    InversionFramework,
    InversionSolver,
    GridConfig,
    InversionConfig,
    GRID_SIZE,
    forwardModel,
    Regularizer,
    ObjectiveFunction
} = require('./solver');
const grpcClient = require('./grpc-client');

const USE_GRPC = process.env.USE_GRPC === 'true' || false;

if (USE_GRPC) {
    const grpcHost = process.env.GRPC_HOST || 'localhost';
    const grpcPort = process.env.GRPC_PORT || 50051;
    grpcClient.connect(grpcHost, grpcPort);
}

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 9090;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let currentSolver = null;

app.get('/api/wells', (req, res) => {
    try {
        const wells = db.getWells();
        res.json({ success: true, data: wells });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.post('/api/wells', (req, res) => {
    try {
        const { id, x, y } = req.body;
        if (!id || x === undefined || y === undefined) {
            return res.json({ success: false, error: '缺少必要参数' });
        }
        db.insertWell(id, parseFloat(x), parseFloat(y));
        res.json({ success: true, message: '监测井已添加' });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.delete('/api/wells', (req, res) => {
    try {
        db.clearWells();
        res.json({ success: true, message: '监测井已清除' });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.get('/api/monitoring', (req, res) => {
    try {
        const data = db.getMonitoringData();
        res.json({ success: true, data });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.post('/api/monitoring', (req, res) => {
    try {
        const { well_id, timestamp, concentration } = req.body;
        if (!well_id || timestamp === undefined || concentration === undefined) {
            return res.json({ success: false, error: '缺少必要参数' });
        }
        db.insertMonitoringData(well_id, parseFloat(timestamp), parseFloat(concentration));
        res.json({ success: true, message: '监测数据已添加' });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.post('/api/monitoring/batch', (req, res) => {
    try {
        const { data } = req.body;
        if (!Array.isArray(data)) {
            return res.json({ success: false, error: '数据格式错误' });
        }
        for (const item of data) {
            db.insertMonitoringData(
                item.well_id,
                parseFloat(item.timestamp),
                parseFloat(item.concentration)
            );
        }
        res.json({ success: true, message: `已添加 ${data.length} 条监测数据` });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.delete('/api/monitoring', (req, res) => {
    try {
        db.clearMonitoringData();
        res.json({ success: true, message: '监测数据已清除' });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.get('/api/snapshots', (req, res) => {
    try {
        const snapshots = db.getSnapshots();
        res.json({ success: true, data: snapshots });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.get('/api/snapshots/latest', (req, res) => {
    try {
        const snapshot = db.getLatestSnapshot();
        res.json({ success: true, data: snapshot });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.get('/api/inversion/diagnostics', (req, res) => {
    try {
        const diagnostics = db.getInversionDiagnostics();
        res.json({ success: true, data: diagnostics });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.get('/api/inversion/trajectory', (req, res) => {
    try {
        const trajectory = db.getConvergenceTrajectory();
        res.json({ success: true, data: trajectory });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.delete('/api/snapshots', (req, res) => {
    try {
        db.clearSnapshots();
        res.json({ success: true, message: '快照已清除' });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.post('/api/inversion/start', async (req, res) => {
    try {
        if (currentSolver && currentSolver.isRunning) {
            return res.json({ success: false, error: '反演正在进行中' });
        }

        const wells = db.getWells();
        if (wells.length === 0) {
            return res.json({ success: false, error: '请先添加监测井' });
        }

        const monitoringData = db.getMonitoringData();
        if (monitoringData.length === 0) {
            return res.json({ success: false, error: '请先添加监测数据' });
        }

        const observedData = {};
        for (const item of monitoringData) {
            if (!observedData[item.well_id]) {
                observedData[item.well_id] = [];
            }
            observedData[item.well_id].push({
                time: item.timestamp,
                concentration: item.concentration
            });
        }

        currentSolver = new InversionSolver(wells, observedData);

        currentSolver.setIterationCallback(async (snapshot) => {
            db.insertSnapshot(snapshot);

            broadcastToClients({
                type: 'iteration',
                data: snapshot
            });
        });

        currentSolver.setCompleteCallback((result) => {
            broadcastToClients({
                type: 'complete',
                data: result
            });
        });

        currentSolver.run();

        res.json({ success: true, message: '反演已启动' });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.post('/api/inversion/stop', (req, res) => {
    try {
        if (currentSolver) {
            currentSolver.stop();
        }
        res.json({ success: true, message: '反演已停止' });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.get('/api/inversion/status', (req, res) => {
    try {
        if (currentSolver) {
            res.json({
                success: true,
                data: currentSolver.getCurrentState()
            });
        } else {
            res.json({
                success: true,
                data: null
            });
        }
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.get('/api/grid-info', (req, res) => {
    res.json({
        success: true,
        data: {
            grid_size: GRID_SIZE,
            cell_size: GridConfig.DX,
            grid_config: GridConfig
        }
    });
});

app.get('/api/framework/config', (req, res) => {
    res.json({
        success: true,
        data: {
            grid_config: GridConfig,
            inversion_config: InversionConfig,
            available_regularization_types: ['tikhonov', 'elastic', 'huber'],
            default_regularization_type: 'elastic_net',
            framework_version: '2.0',
            description: '统一反演框架：伴随方程 + 梯度优化 + 鲁棒正则化 + 空间梯度目标项'
        }
    });
});

app.post('/api/framework/evaluate-cost', (req, res) => {
    try {
        const { sourceParams, wells, observedData, options } = req.body;

        if (!sourceParams || !wells || !observedData) {
            return res.json({ success: false, error: '缺少必要参数' });
        }

        const regularizer = new Regularizer(InversionConfig);
        const objective = new ObjectiveFunction(
            new (require('./solver').ForwardModel)(GridConfig),
            regularizer,
            InversionConfig
        );

        const costComponents = objective.evaluate(
            sourceParams,
            wells,
            observedData,
            options || {}
        );

        res.json({
            success: true,
            data: costComponents
        });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.get('/api/initialize-demo', (req, res) => {
    try {
        db.clearWells();
        db.clearMonitoringData();
        db.clearSnapshots();

        const demoWells = [
            { id: 'W1', x: 10, y: 15 },
            { id: 'W2', x: 20, y: 20 },
            { id: 'W3', x: 30, y: 15 },
            { id: 'W4', x: 15, y: 25 },
            { id: 'W5', x: 25, y: 25 }
        ];

        for (const well of demoWells) {
            db.insertWell(well.id, well.x, well.y);
        }

        const trueSource = { source_x: 8, source_y: 8, source_strength: 3.0, release_start: 0, release_end: 15 };
        const observedData = {};

        for (const well of demoWells) {
            observedData[well.id] = [];
        }

        const { wellObservations } = forwardModel(trueSource, demoWells, []);

        for (const wellId of Object.keys(wellObservations)) {
            const observations = wellObservations[wellId];
            for (let i = 0; i < observations.length; i += 20) {
                const obs = observations[i];
                const noise = (Math.random() - 0.5) * 0.1;
                db.insertMonitoringData(wellId, obs.time, Math.max(0, obs.concentration + noise));
                observedData[wellId].push({
                    time: obs.time,
                    concentration: Math.max(0, obs.concentration + noise)
                });
            }
        }

        res.json({
            success: true,
            message: '演示数据已初始化',
            trueSource: trueSource,
            wells: demoWells
        });
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.get('/api/wells/optimize', async (req, res) => {
    try {
        const numWells = parseInt(req.query.numWells) || 5;
        const minDistance = parseFloat(req.query.minDistance) || 5;
        const strategy = req.query.strategy || 'uniform';

        if (USE_GRPC && grpcClient.isConnected()) {
            const existingWells = db.getWells();
            const result = await grpcClient.optimizeWells(
                numWells, minDistance, existingWells, strategy);
            
            if (result.success) {
                res.json({
                    success: true,
                    data: {
                        recommended_wells: result.recommended_wells,
                        coverage_score: result.coverage_score,
                        explanation: result.explanation
                    }
                });
            } else {
                res.json({ success: false, error: result.error });
            }
        } else {
            const gridSize = GridConfig.GRID_SIZE;
            let recommended = [];
            
            if (strategy === 'uniform') {
                const side = Math.ceil(Math.sqrt(numWells));
                const spacing = (gridSize - 4) / (side + 1);
                let idx = 0;
                for (let i = 1; i <= side && idx < numWells; i++) {
                    for (let j = 1; j <= side && idx < numWells; j++) {
                        recommended.push({
                            id: `W${idx + 1}`,
                            x: 2 + i * spacing,
                            y: 2 + j * spacing
                        });
                        idx++;
                    }
                }
            } else {
                const existingWells = db.getWells();
                const allWells = [...existingWells];
                let attempts = 0;
                const maxAttempts = 500;
                
                while (recommended.length < numWells && attempts < maxAttempts) {
                    const x = 2 + Math.random() * (gridSize - 4);
                    const y = 2 + Math.random() * (gridSize - 4);
                    let valid = true;
                    for (const well of allWells) {
                        const dist = Math.sqrt((x - well.x) ** 2 + (y - well.y) ** 2);
                        if (dist < minDistance) {
                            valid = false;
                            break;
                        }
                    }
                    if (valid) {
                        recommended.push({
                            id: `W${existingWells.length + recommended.length + 1}`,
                            x, y
                        });
                        allWells.push(recommended[recommended.length - 1]);
                    }
                    attempts++;
                }
            }
            
            res.json({
                success: true,
                data: {
                    recommended_wells: recommended,
                    coverage_score: 0.75,
                    explanation: strategy === 'uniform' ? '均匀网格布设，适用于初步勘察' : '随机布设，适用于探索性研究'
                }
            });
        }
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

app.get('/api/grpc/status', (req, res) => {
    res.json({
        success: true,
        use_grpc: USE_GRPC,
        connected: grpcClient.isConnected()
    });
});

app.post('/api/grpc/evaluate-cost', async (req, res) => {
    try {
        if (!USE_GRPC || !grpcClient.isConnected()) {
            return res.json({
                success: false,
                error: 'gRPC服务未连接'
            });
        }

        const { sourceParams } = req.body;
        const wells = db.getWells();
        const monitoringData = db.getMonitoringData();
        
        const observations = {};
        for (const row of monitoringData) {
            if (!observations[row.well_id]) {
                observations[row.well_id] = [];
            }
            observations[row.well_id].push({
                time: row.timestamp,
                concentration: row.concentration
            });
        }

        const result = await grpcClient.evaluateCost(sourceParams, wells, observations);
        
        if (result.success) {
            res.json({
                success: true,
                data: result.cost_components
            });
        } else {
            res.json({ success: false, error: result.error });
        }
    } catch (err) {
        res.json({ success: false, error: err.message });
    }
});

function broadcastToClients(message) {
    const data = JSON.stringify(message);
    wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
            client.send(data);
        }
    });
}

wss.on('connection', (ws) => {
    console.log('客户端已连接');

    ws.send(JSON.stringify({
        type: 'connected',
        message: 'WebSocket连接已建立'
    }));

    if (currentSolver && currentSolver.isRunning) {
        ws.send(JSON.stringify({
            type: 'status',
            data: currentSolver.getCurrentState()
        }));
    }

    ws.on('close', () => {
        console.log('客户端已断开');
    });

    ws.on('error', (err) => {
        console.error('WebSocket错误:', err);
    });
});

async function startServer() {
    try {
        await db.initDB();
        server.listen(PORT, () => {
            console.log(`服务器运行在 http://localhost:${PORT}`);
        });
    } catch (err) {
        console.error('服务器启动失败:', err);
        process.exit(1);
    }
}

startServer();
