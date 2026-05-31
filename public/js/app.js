class GroundwaterInversionApp {
    constructor() {
        this.apiBase = '/api';
        this.ws = null;
        this.aquiferRenderer = new AquiferRenderer('concentration-canvas');
        this.costChart = new ChartRenderer('cost-chart', {
            color: '#f56565',
            backgroundColor: 'rgba(245, 101, 101, 0.1)',
            maxDataPoints: 100
        });
        this.trajectoryRenderer = new TrajectoryRenderer('trajectory-chart');
        this.costBreakdownChart = new StackedAreaChartRenderer('cost-breakdown-chart', {
            maxDataPoints: 100
        });
        this.gradientChart = new MultiLineChartRenderer('gradient-chart', {
            maxDataPoints: 100,
            logScale: true
        });
        this.wells = [];
        this.monitoringData = [];
        this.isInversionRunning = false;
        this.animationId = null;
        this.wizardStep = 1;
        this.wizardData = {
            strategy: 'uniform',
            numWells: 5,
            minDistance: 5,
            result: null
        };
        this.init();
    }

    init() {
        this.bindEvents();
        this.connectWebSocket();
        this.loadGridInfo();
        this.startRenderLoop();
    }

    bindEvents() {
        document.getElementById('btn-demo').addEventListener('click', () => this.loadDemoData());
        document.getElementById('btn-clear').addEventListener('click', () => this.clearAllData());
        document.getElementById('btn-add-well').addEventListener('click', () => this.addWell());
        document.getElementById('btn-add-monitoring').addEventListener('click', () => this.addMonitoringData());
        document.getElementById('btn-start').addEventListener('click', () => this.startInversion());
        document.getElementById('btn-stop').addEventListener('click', () => this.stopInversion());
        document.getElementById('btn-optimize-wells').addEventListener('click', () => this.openWizard());
        document.getElementById('wizard-close').addEventListener('click', () => this.closeWizard());
        document.getElementById('wizard-prev').addEventListener('click', () => this.wizardPrevStep());
        document.getElementById('wizard-next').addEventListener('click', () => this.wizardNextStep());
        document.getElementById('wizard-apply').addEventListener('click', () => this.applyWizardResult());
        document.querySelectorAll('.strategy-card').forEach(card => {
            card.addEventListener('click', () => this.selectStrategy(card));
        });
    }

    async connectWebSocket() {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${protocol}//${window.location.host}`;

        try {
            this.ws = new WebSocket(wsUrl);

            this.ws.onopen = () => {
                console.log('WebSocket连接已建立');
            };

            this.ws.onmessage = (event) => {
                const message = JSON.parse(event.data);
                this.handleWebSocketMessage(message);
            };

            this.ws.onclose = () => {
                console.log('WebSocket连接已关闭，尝试重连...');
                setTimeout(() => this.connectWebSocket(), 3000);
            };

            this.ws.onerror = (error) => {
                console.error('WebSocket错误:', error);
            };
        } catch (error) {
            console.error('WebSocket连接失败:', error);
        }
    }

    handleWebSocketMessage(message) {
        switch (message.type) {
            case 'iteration':
                this.handleIterationUpdate(message.data);
                break;
            case 'complete':
                this.handleInversionComplete(message.data);
                break;
            case 'status':
                this.handleStatusUpdate(message.data);
                break;
            case 'connected':
                console.log(message.message);
                break;
        }
    }

    handleIterationUpdate(data) {
        document.getElementById('status-iteration').textContent = data.iteration;
        document.getElementById('status-cost').textContent = data.cost.toFixed(6);
        document.getElementById('status-source-x').textContent = data.source_x.toFixed(2);
        document.getElementById('status-source-y').textContent = data.source_y.toFixed(2);
        document.getElementById('status-source-strength').textContent = data.source_strength.toFixed(3);

        if (data.cost_components) {
            document.getElementById('status-data-fit').textContent = data.cost_components.data_fit.toExponential(2);
            document.getElementById('status-gradient-fit').textContent = data.cost_components.gradient_fit.toExponential(2);
            document.getElementById('status-regularization').textContent = data.cost_components.regularization.toExponential(2);
            document.getElementById('status-reg-param').textContent = data.cost_components.regularization_param.toFixed(4);
            document.getElementById('status-noise').textContent = data.cost_components.noise_level.toFixed(4);
            if (data.cost_components.regularization_type) {
                document.getElementById('status-reg-type').textContent = data.cost_components.regularization_type;
            }
            this.costBreakdownChart.addDataPoint(data.cost_components);
        }

        if (data.gradient_norm !== undefined) {
            document.getElementById('status-grad-norm').textContent = data.gradient_norm.toExponential(2);
            this.gradientChart.addDataPoint({ gradient_norm: data.gradient_norm });
        }

        if (data.learning_rate !== undefined) {
            document.getElementById('status-lr').textContent = data.learning_rate.toFixed(4);
        }

        this.aquiferRenderer.setConcentrationField(data.concentration_field);
        this.aquiferRenderer.setSourceLocation(data.source_x, data.source_y);

        this.costChart.addDataPoint(data.cost);
        this.trajectoryRenderer.addPoint(data.source_x, data.source_y);
    }

    handleInversionComplete(data) {
        this.isInversionRunning = false;
        document.getElementById('btn-start').disabled = false;
        document.getElementById('btn-stop').disabled = true;

        console.log('反演完成:', data);
    }

    handleStatusUpdate(data) {
        if (data && data.isRunning) {
            this.isInversionRunning = true;
            document.getElementById('btn-start').disabled = true;
            document.getElementById('btn-stop').disabled = false;
        }
    }

    async loadGridInfo() {
        try {
            const response = await fetch(`${this.apiBase}/grid-info`);
            const result = await response.json();
            if (result.success) {
                this.aquiferRenderer.setGridSize(result.data.grid_size);
                this.trajectoryRenderer.setGridSize(result.data.grid_size);
            }

            const fwResponse = await fetch(`${this.apiBase}/framework/config`);
            const fwResult = await fwResponse.json();
            if (fwResult.success) {
                document.getElementById('status-framework-ver').textContent = fwResult.data.framework_version;
            }
        } catch (error) {
            console.error('加载网格信息失败:', error);
        }
    }

    resetStatusDisplay() {
        document.getElementById('status-iteration').textContent = '0';
        document.getElementById('status-cost').textContent = '--';
        document.getElementById('status-source-x').textContent = '--';
        document.getElementById('status-source-y').textContent = '--';
        document.getElementById('status-source-strength').textContent = '--';
        document.getElementById('status-data-fit').textContent = '--';
        document.getElementById('status-gradient-fit').textContent = '--';
        document.getElementById('status-regularization').textContent = '--';
        document.getElementById('status-reg-param').textContent = '--';
        document.getElementById('status-noise').textContent = '--';
        document.getElementById('status-grad-norm').textContent = '--';
        document.getElementById('status-lr').textContent = '--';
        document.getElementById('status-reg-type').textContent = '--';
    }

    async loadDemoData() {
        try {
            const response = await fetch(`${this.apiBase}/initialize-demo`);
            const result = await response.json();
            if (result.success) {
                console.log('演示数据已加载:', result);
                this.loadWells();
                this.loadMonitoringData();
                this.showMessage('演示数据已加载，包含5个监测井和模拟观测数据');
            } else {
                this.showMessage('加载演示数据失败: ' + result.error, 'error');
            }
        } catch (error) {
            console.error('加载演示数据失败:', error);
            this.showMessage('加载演示数据失败', 'error');
        }
    }

    async clearAllData() {
        if (!confirm('确定要清除所有数据吗？')) return;

        try {
            await Promise.all([
                fetch(`${this.apiBase}/wells`, { method: 'DELETE' }),
                fetch(`${this.apiBase}/monitoring`, { method: 'DELETE' }),
                fetch(`${this.apiBase}/snapshots`, { method: 'DELETE' })
            ]);

            this.wells = [];
            this.monitoringData = [];
            this.costChart.clear();
            this.trajectoryRenderer.clear();
            this.costBreakdownChart.clear();
            this.gradientChart.clear();
            this.aquiferRenderer.setWells([]);
            this.aquiferRenderer.setConcentrationField(null);
            this.aquiferRenderer.setSourceLocation(null);
            this.resetStatusDisplay();

            this.updateWellList();
            this.updateMonitoringList();
            this.updateWellSelect();

            this.showMessage('所有数据已清除');
        } catch (error) {
            console.error('清除数据失败:', error);
            this.showMessage('清除数据失败', 'error');
        }
    }

    async addWell() {
        const id = document.getElementById('well-id').value.trim();
        const x = parseFloat(document.getElementById('well-x').value);
        const y = parseFloat(document.getElementById('well-y').value);

        if (!id || isNaN(x) || isNaN(y)) {
            this.showMessage('请填写完整的监测井信息', 'error');
            return;
        }

        try {
            const response = await fetch(`${this.apiBase}/wells`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id, x, y })
            });
            const result = await response.json();

            if (result.success) {
                document.getElementById('well-id').value = '';
                document.getElementById('well-x').value = '';
                document.getElementById('well-y').value = '';

                this.loadWells();
                this.showMessage('监测井已添加');
            } else {
                this.showMessage('添加监测井失败: ' + result.error, 'error');
            }
        } catch (error) {
            console.error('添加监测井失败:', error);
            this.showMessage('添加监测井失败', 'error');
        }
    }

    async loadWells() {
        try {
            const response = await fetch(`${this.apiBase}/wells`);
            const result = await response.json();
            if (result.success) {
                this.wells = result.data;
                this.aquiferRenderer.setWells(this.wells);
                this.updateWellList();
                this.updateWellSelect();
            }
        } catch (error) {
            console.error('加载监测井失败:', error);
        }
    }

    updateWellList() {
        const list = document.getElementById('well-list');
        list.innerHTML = '';

        for (const well of this.wells) {
            const item = document.createElement('div');
            item.className = 'well-item';
            item.innerHTML = `
                <span>${well.id}</span>
                <span>(${well.x.toFixed(1)}, ${well.y.toFixed(1)})</span>
            `;
            list.appendChild(item);
        }
    }

    updateWellSelect() {
        const select = document.getElementById('monitoring-well');
        select.innerHTML = '';

        for (const well of this.wells) {
            const option = document.createElement('option');
            option.value = well.id;
            option.textContent = well.id;
            select.appendChild(option);
        }
    }

    async addMonitoringData() {
        const wellId = document.getElementById('monitoring-well').value;
        const timestamp = parseFloat(document.getElementById('monitoring-time').value);
        const concentration = parseFloat(document.getElementById('monitoring-concentration').value);

        if (!wellId || isNaN(timestamp) || isNaN(concentration)) {
            this.showMessage('请填写完整的监测数据', 'error');
            return;
        }

        try {
            const response = await fetch(`${this.apiBase}/monitoring`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ well_id: wellId, timestamp, concentration })
            });
            const result = await response.json();

            if (result.success) {
                document.getElementById('monitoring-time').value = '';
                document.getElementById('monitoring-concentration').value = '';

                this.loadMonitoringData();
                this.showMessage('监测数据已添加');
            } else {
                this.showMessage('添加监测数据失败: ' + result.error, 'error');
            }
        } catch (error) {
            console.error('添加监测数据失败:', error);
            this.showMessage('添加监测数据失败', 'error');
        }
    }

    async loadMonitoringData() {
        try {
            const response = await fetch(`${this.apiBase}/monitoring`);
            const result = await response.json();
            if (result.success) {
                this.monitoringData = result.data;
                this.updateMonitoringList();
            }
        } catch (error) {
            console.error('加载监测数据失败:', error);
        }
    }

    updateMonitoringList() {
        const list = document.getElementById('monitoring-list');
        list.innerHTML = '';

        const displayData = this.monitoringData.slice(-10);
        for (const item of displayData) {
            const div = document.createElement('div');
            div.className = 'monitoring-item';
            div.innerHTML = `
                <span>${item.well_id}</span>
                <span>t=${item.timestamp.toFixed(1)}</span>
                <span>C=${item.concentration.toFixed(3)}</span>
            `;
            list.appendChild(div);
        }

        if (this.monitoringData.length > 10) {
            const more = document.createElement('div');
            more.className = 'monitoring-item';
            more.innerHTML = `<span>... 共 ${this.monitoringData.length} 条数据</span>`;
            list.appendChild(more);
        }
    }

    async startInversion() {
        this.isInversionRunning = true;
        document.getElementById('btn-start').disabled = true;
        document.getElementById('btn-stop').disabled = false;

        this.costChart.clear();
        this.trajectoryRenderer.clear();
        this.costBreakdownChart.clear();
        this.gradientChart.clear();
        this.resetStatusDisplay();

        try {
            const response = await fetch(`${this.apiBase}/inversion/start`, {
                method: 'POST'
            });
            const result = await response.json();

            if (!result.success) {
                this.isInversionRunning = false;
                document.getElementById('btn-start').disabled = false;
                document.getElementById('btn-stop').disabled = true;
                this.showMessage('启动反演失败: ' + result.error, 'error');
            }
        } catch (error) {
            console.error('启动反演失败:', error);
            this.isInversionRunning = false;
            document.getElementById('btn-start').disabled = false;
            document.getElementById('btn-stop').disabled = true;
            this.showMessage('启动反演失败', 'error');
        }
    }

    async stopInversion() {
        try {
            await fetch(`${this.apiBase}/inversion/stop`, { method: 'POST' });
            this.isInversionRunning = false;
            document.getElementById('btn-start').disabled = false;
            document.getElementById('btn-stop').disabled = true;
            this.showMessage('反演已停止');
        } catch (error) {
            console.error('停止反演失败:', error);
            this.showMessage('停止反演失败', 'error');
        }
    }

    showMessage(text, type = 'info') {
        const colors = {
            info: '#667eea',
            success: '#48bb78',
            error: '#f56565'
        };

        const message = document.createElement('div');
        message.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            padding: 12px 20px;
            background: ${colors[type] || colors.info};
            color: white;
            border-radius: 8px;
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
            z-index: 10000;
            animation: slideIn 0.3s ease;
        `;
        message.textContent = text;

        document.body.appendChild(message);

        setTimeout(() => {
            message.style.opacity = '0';
            message.style.transition = 'opacity 0.3s ease';
            setTimeout(() => message.remove(), 300);
        }, 3000);
    }

    startRenderLoop() {
        const render = () => {
            this.aquiferRenderer.render();
            this.costChart.render();
            this.trajectoryRenderer.render();
            this.costBreakdownChart.render();
            this.gradientChart.render();
            this.animationId = requestAnimationFrame(render);
        };
        render();
    }

    openWizard() {
        document.getElementById('wizard-modal').classList.remove('hidden');
        this.wizardStep = 1;
        this.updateWizardStep();
        document.getElementById('wizard-current-count').textContent = `当前已布设 ${this.wells.length} 口监测井`;
        document.querySelectorAll('.strategy-card').forEach(card => {
            card.classList.remove('selected');
            if (card.dataset.strategy === this.wizardData.strategy) {
                card.classList.add('selected');
            }
        });
    }

    closeWizard() {
        document.getElementById('wizard-modal').classList.add('hidden');
    }

    selectStrategy(card) {
        document.querySelectorAll('.strategy-card').forEach(c => c.classList.remove('selected'));
        card.classList.add('selected');
        this.wizardData.strategy = card.dataset.strategy;
    }

    wizardPrevStep() {
        if (this.wizardStep > 1) {
            this.wizardStep--;
            this.updateWizardStep();
        }
    }

    async wizardNextStep() {
        if (this.wizardStep === 1) {
            if (!this.wizardData.strategy) {
                this.showMessage('请选择布设策略', 'error');
                return;
            }
        } else if (this.wizardStep === 2) {
            this.wizardData.numWells = parseInt(document.getElementById('wizard-num-wells').value) || 5;
            this.wizardData.minDistance = parseFloat(document.getElementById('wizard-min-distance').value) || 5;
            await this.fetchOptimizationResult();
        }

        if (this.wizardStep < 3) {
            this.wizardStep++;
            this.updateWizardStep();
        }
    }

    updateWizardStep() {
        document.querySelectorAll('.wizard-step').forEach((step, index) => {
            if (index + 1 === this.wizardStep) {
                step.classList.remove('hidden');
            } else {
                step.classList.add('hidden');
            }
        });

        document.getElementById('wizard-prev').disabled = this.wizardStep === 1;
        document.getElementById('wizard-next').classList.toggle('hidden', this.wizardStep === 3);
        document.getElementById('wizard-apply').classList.toggle('hidden', this.wizardStep !== 3);
    }

    async fetchOptimizationResult() {
        try {
            const response = await fetch(
                `${this.apiBase}/wells/optimize?numWells=${this.wizardData.numWells}&minDistance=${this.wizardData.minDistance}&strategy=${this.wizardData.strategy}`
            );
            const result = await response.json();

            if (result.success) {
                this.wizardData.result = result.data;
                this.displayWizardResult();
            } else {
                this.showMessage('获取优化结果失败', 'error');
            }
        } catch (error) {
            console.error('获取优化结果失败:', error);
            this.showMessage('获取优化结果失败', 'error');
        }
    }

    displayWizardResult() {
        const result = this.wizardData.result;
        if (!result) return;

        document.getElementById('result-well-count').textContent = result.recommended_wells.length;
        document.getElementById('result-coverage').textContent = (result.coverage_score * 100).toFixed(1) + '%';
        
        const strategyNames = {
            'uniform': '均匀网格',
            'optimized': '优化布设',
            'random': '随机布设'
        };
        document.getElementById('result-strategy').textContent = strategyNames[this.wizardData.strategy] || this.wizardData.strategy;
        document.getElementById('result-explanation').textContent = result.explanation;

        const wellList = document.getElementById('result-well-list');
        wellList.innerHTML = '';
        result.recommended_wells.forEach(well => {
            const item = document.createElement('div');
            item.className = 'result-well-item';
            item.innerHTML = `
                <span class="well-name">${well.id}</span>
                <span class="well-coords">(${well.x.toFixed(1)}, ${well.y.toFixed(1)})</span>
            `;
            wellList.appendChild(item);
        });
    }

    async applyWizardResult() {
        if (!this.wizardData.result) {
            this.showMessage('没有可应用的布设方案', 'error');
            return;
        }

        try {
            for (const well of this.wizardData.result.recommended_wells) {
                const response = await fetch(`${this.apiBase}/wells`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(well)
                });
                await response.json();
            }

            await this.loadWells();
            this.closeWizard();
            this.showMessage('监测井布设方案已应用');
        } catch (error) {
            console.error('应用布设方案失败:', error);
            this.showMessage('应用布设方案失败', 'error');
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {
    new GroundwaterInversionApp();
});
