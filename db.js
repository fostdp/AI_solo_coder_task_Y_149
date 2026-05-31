const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, 'data', 'groundwater.db');

let db;
let SQL;

async function initDB() {
    SQL = await initSqlJs();
    let dbData = null;

    if (fs.existsSync(DB_PATH)) {
        dbData = fs.readFileSync(DB_PATH);
    }

    db = new SQL.Database(dbData);

    db.run(`
        CREATE TABLE IF NOT EXISTS monitoring_data (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            well_id TEXT NOT NULL,
            timestamp REAL NOT NULL,
            concentration REAL NOT NULL,
            created_at TEXT DEFAULT (datetime('now', 'localtime'))
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS wells (
            id TEXT PRIMARY KEY,
            x REAL NOT NULL,
            y REAL NOT NULL,
            created_at TEXT DEFAULT (datetime('now', 'localtime'))
        )
    `);

    const tableInfo = db.exec("PRAGMA table_info(inversion_snapshots)");
    const existingColumns = tableInfo[0]?.values?.map(col => col[1]) || [];

    if (existingColumns.length === 0) {
        db.run(`
            CREATE TABLE inversion_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                iteration INTEGER NOT NULL,
                source_x REAL NOT NULL,
                source_y REAL NOT NULL,
                source_strength REAL NOT NULL,
                release_start REAL NOT NULL,
                release_end REAL NOT NULL,
                cost REAL NOT NULL,
                cost_data_fit REAL NOT NULL DEFAULT 0,
                cost_gradient_fit REAL NOT NULL DEFAULT 0,
                cost_regularization REAL NOT NULL DEFAULT 0,
                regularization_param REAL NOT NULL DEFAULT 0,
                regularization_type TEXT NOT NULL DEFAULT 'elastic_net',
                noise_level REAL NOT NULL DEFAULT 0,
                gradient_norm REAL NOT NULL DEFAULT 0,
                cost_change REAL NOT NULL DEFAULT 0,
                learning_rate REAL NOT NULL DEFAULT 0,
                restart_count INTEGER NOT NULL DEFAULT 0,
                stagnation_count INTEGER NOT NULL DEFAULT 0,
                is_best INTEGER NOT NULL DEFAULT 0,
                concentration_field TEXT NOT NULL,
                source_history TEXT NOT NULL,
                cost_components_history TEXT,
                created_at TEXT DEFAULT (datetime('now', 'localtime'))
            )
        `);
    } else {
        const columnsToAdd = [
            { name: 'cost_data_fit', def: 'REAL NOT NULL DEFAULT 0' },
            { name: 'cost_gradient_fit', def: 'REAL NOT NULL DEFAULT 0' },
            { name: 'cost_regularization', def: 'REAL NOT NULL DEFAULT 0' },
            { name: 'regularization_param', def: 'REAL NOT NULL DEFAULT 0' },
            { name: 'regularization_type', def: 'TEXT NOT NULL DEFAULT "elastic_net"' },
            { name: 'noise_level', def: 'REAL NOT NULL DEFAULT 0' },
            { name: 'gradient_norm', def: 'REAL NOT NULL DEFAULT 0' },
            { name: 'cost_change', def: 'REAL NOT NULL DEFAULT 0' },
            { name: 'learning_rate', def: 'REAL NOT NULL DEFAULT 0' },
            { name: 'restart_count', def: 'INTEGER NOT NULL DEFAULT 0' },
            { name: 'stagnation_count', def: 'INTEGER NOT NULL DEFAULT 0' },
            { name: 'is_best', def: 'INTEGER NOT NULL DEFAULT 0' },
            { name: 'cost_components_history', def: 'TEXT' }
        ];

        for (const col of columnsToAdd) {
            if (!existingColumns.includes(col.name)) {
                try {
                    db.run(`ALTER TABLE inversion_snapshots ADD COLUMN ${col.name} ${col.def}`);
                    console.log(`已添加列: ${col.name}`);
                } catch (err) {
                    console.log(`列 ${col.name} 已存在或添加失败:`, err.message);
                }
            }
        }
    }

    console.log('数据库初始化完成');
}

function saveDB() {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    fs.writeFileSync(DB_PATH, buffer);
}

function queryAll(sql, params = []) {
    const results = db.exec(sql);
    if (!results || results.length === 0) return [];

    const columns = results[0].columns;
    const values = results[0].values;

    return values.map(row => {
        const obj = {};
        columns.forEach((col, idx) => {
            obj[col] = row[idx];
        });
        return obj;
    });
}

function queryOne(sql, params = []) {
    const results = db.exec(sql);
    if (!results || results.length === 0 || results[0].values.length === 0) return null;

    const columns = results[0].columns;
    const row = results[0].values[0];

    const obj = {};
    columns.forEach((col, idx) => {
        obj[col] = row[idx];
    });
    return obj;
}

function insertMonitoringData(wellId, timestamp, concentration) {
    db.run(
        'INSERT INTO monitoring_data (well_id, timestamp, concentration) VALUES (?, ?, ?)',
        [wellId, timestamp, concentration]
    );
    saveDB();
}

function getMonitoringData() {
    return queryAll('SELECT * FROM monitoring_data ORDER BY timestamp');
}

function getMonitoringDataByWell(wellId) {
    return queryAll('SELECT * FROM monitoring_data WHERE well_id = ? ORDER BY timestamp', [wellId]);
}

function clearMonitoringData() {
    db.run('DELETE FROM monitoring_data');
    saveDB();
}

function insertWell(id, x, y) {
    db.run('INSERT OR REPLACE INTO wells (id, x, y) VALUES (?, ?, ?)', [id, x, y]);
    saveDB();
}

function getWells() {
    return queryAll('SELECT * FROM wells');
}

function clearWells() {
    db.run('DELETE FROM wells');
    saveDB();
}

function insertSnapshot(snapshot) {
    const costComponents = snapshot.cost_components || {};

    db.run(`
        INSERT INTO inversion_snapshots 
        (iteration, source_x, source_y, source_strength, release_start, release_end, 
         cost, cost_data_fit, cost_gradient_fit, cost_regularization, 
         regularization_param, regularization_type, noise_level, gradient_norm, cost_change, learning_rate,
         restart_count, stagnation_count, is_best,
         concentration_field, source_history, cost_components_history)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        snapshot.iteration,
        snapshot.source_x,
        snapshot.source_y,
        snapshot.source_strength,
        snapshot.release_start,
        snapshot.release_end,
        snapshot.cost,
        costComponents.data_fit || 0,
        costComponents.gradient_fit || 0,
        costComponents.regularization || 0,
        costComponents.regularization_param || 0,
        costComponents.regularization_type || 'elastic_net',
        costComponents.noise_level || 0,
        snapshot.gradient_norm || 0,
        snapshot.cost_change || 0,
        snapshot.learning_rate || 0,
        snapshot.restart_count || 0,
        snapshot.stagnation_count || 0,
        snapshot.is_best ? 1 : 0,
        JSON.stringify(snapshot.concentration_field),
        JSON.stringify(snapshot.source_history),
        JSON.stringify(snapshot.cost_components_history || [])
    ]);
    saveDB();
}

function getSnapshots() {
    const rows = queryAll('SELECT * FROM inversion_snapshots ORDER BY iteration');
    return rows.map(row => ({
        ...row,
        concentration_field: JSON.parse(row.concentration_field),
        source_history: JSON.parse(row.source_history),
        cost_components_history: row.cost_components_history ? JSON.parse(row.cost_components_history) : [],
        is_best: !!row.is_best,
        cost_components: {
            data_fit: row.cost_data_fit,
            gradient_fit: row.cost_gradient_fit,
            regularization: row.cost_regularization,
            regularization_param: row.regularization_param,
            regularization_type: row.regularization_type || 'elastic_net',
            noise_level: row.noise_level
        }
    }));
}

function getLatestSnapshot() {
    const row = queryOne('SELECT * FROM inversion_snapshots ORDER BY iteration DESC LIMIT 1');
    if (!row) return null;
    return {
        ...row,
        concentration_field: JSON.parse(row.concentration_field),
        source_history: JSON.parse(row.source_history),
        cost_components_history: row.cost_components_history ? JSON.parse(row.cost_components_history) : [],
        is_best: !!row.is_best,
        cost_components: {
            data_fit: row.cost_data_fit,
            gradient_fit: row.cost_gradient_fit,
            regularization: row.cost_regularization,
            regularization_param: row.regularization_param,
            regularization_type: row.regularization_type || 'elastic_net',
            noise_level: row.noise_level
        }
    };
}

function clearSnapshots() {
    db.run('DELETE FROM inversion_snapshots');
    saveDB();
}

function getInversionDiagnostics() {
    const rows = queryAll(`
        SELECT 
            iteration,
            source_x,
            source_y,
            source_strength,
            cost,
            cost_data_fit,
            cost_gradient_fit,
            cost_regularization,
            regularization_param,
            regularization_type,
            noise_level,
            gradient_norm,
            cost_change,
            learning_rate,
            restart_count,
            stagnation_count,
            is_best,
            created_at
        FROM inversion_snapshots 
        ORDER BY iteration
    `);
    return rows.map(row => ({ ...row, is_best: !!row.is_best }));
}

function getConvergenceTrajectory() {
    const rows = queryAll(`
        SELECT 
            iteration,
            source_x,
            source_y,
            source_strength,
            cost,
            cost_data_fit,
            cost_gradient_fit,
            cost_regularization,
            regularization_param,
            regularization_type,
            noise_level,
            gradient_norm,
            cost_change,
            learning_rate,
            restart_count,
            stagnation_count,
            is_best
        FROM inversion_snapshots 
        ORDER BY iteration
    `);

    const trajectory = {
        iterations: [],
        source_trajectory: [],
        cost_history: [],
        cost_components: {
            data_fit: [],
            gradient_fit: [],
            regularization: [],
            regularization_param: [],
            regularization_type: [],
            noise_level: []
        },
        gradient_norms: [],
        learning_rates: [],
        best_iteration: -1,
        best_cost: Infinity,
        total_restarts: 0
    };

    for (const row of rows) {
        trajectory.iterations.push(row.iteration);
        trajectory.source_trajectory.push({
            x: row.source_x,
            y: row.source_y,
            strength: row.source_strength
        });
        trajectory.cost_history.push(row.cost);
        trajectory.cost_components.data_fit.push(row.cost_data_fit);
        trajectory.cost_components.gradient_fit.push(row.cost_gradient_fit);
        trajectory.cost_components.regularization.push(row.cost_regularization);
        trajectory.cost_components.regularization_param.push(row.regularization_param);
        trajectory.cost_components.regularization_type.push(row.regularization_type || 'elastic_net');
        trajectory.cost_components.noise_level.push(row.noise_level);
        trajectory.gradient_norms.push(row.gradient_norm);
        trajectory.learning_rates.push(row.learning_rate);
        trajectory.total_restarts = Math.max(trajectory.total_restarts, row.restart_count);

        if (row.cost < trajectory.best_cost) {
            trajectory.best_cost = row.cost;
            trajectory.best_iteration = row.iteration;
        }
    }

    return trajectory;
}

module.exports = {
    initDB,
    insertMonitoringData,
    getMonitoringData,
    getMonitoringDataByWell,
    clearMonitoringData,
    insertWell,
    getWells,
    clearWells,
    insertSnapshot,
    getSnapshots,
    getLatestSnapshot,
    getInversionDiagnostics,
    getConvergenceTrajectory,
    clearSnapshots
};
