class AquiferRenderer {
    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        this.ctx = this.canvas.getContext('2d');
        this.gridSize = 40;
        this.cellSize = this.canvas.width / this.gridSize;
        this.concentrationField = null;
        this.wells = [];
        this.sourceLocation = null;
        this.maxConcentration = 5.0;
    }

    setGridSize(size) {
        this.gridSize = size;
        this.cellSize = this.canvas.width / this.gridSize;
    }

    setConcentrationField(field) {
        this.concentrationField = field;
        if (field) {
            let max = 0;
            for (let i = 0; i < field.length; i++) {
                for (let j = 0; j < field[i].length; j++) {
                    if (field[i][j] > max) max = field[i][j];
                }
            }
            this.maxConcentration = Math.max(max, 1.0);
            const legendMax = document.getElementById('legend-max');
            if (legendMax) {
                legendMax.textContent = this.maxConcentration.toFixed(2);
            }
        }
    }

    setWells(wells) {
        this.wells = wells || [];
    }

    setSourceLocation(x, y) {
        this.sourceLocation = { x, y };
    }

    getColorForConcentration(concentration) {
        const normalized = Math.min(concentration / this.maxConcentration, 1.0);

        const colors = [
            { r: 26, g: 54, b: 93 },
            { r: 49, g: 130, b: 206 },
            { r: 104, g: 211, b: 145 },
            { r: 246, g: 224, b: 94 },
            { r: 252, g: 129, b: 129 }
        ];

        const segment = normalized * (colors.length - 1);
        const index = Math.floor(segment);
        const fraction = segment - index;

        if (index >= colors.length - 1) {
            const c = colors[colors.length - 1];
            return `rgb(${c.r}, ${c.g}, ${c.b})`;
        }

        const c1 = colors[index];
        const c2 = colors[index + 1];

        const r = Math.round(c1.r + (c2.r - c1.r) * fraction);
        const g = Math.round(c1.g + (c2.g - c1.g) * fraction);
        const b = Math.round(c1.b + (c2.b - c1.b) * fraction);

        return `rgb(${r}, ${g}, ${b})`;
    }

    render() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        this.drawGrid();

        if (this.concentrationField) {
            this.drawConcentrationField();
        }

        this.drawFlowDirection();

        this.drawWells();

        if (this.sourceLocation) {
            this.drawSourceLocation();
        }

        this.drawBorder();
    }

    drawGrid() {
        this.ctx.strokeStyle = 'rgba(200, 200, 200, 0.3)';
        this.ctx.lineWidth = 0.5;

        for (let i = 0; i <= this.gridSize; i++) {
            const pos = i * this.cellSize;

            this.ctx.beginPath();
            this.ctx.moveTo(pos, 0);
            this.ctx.lineTo(pos, this.canvas.height);
            this.ctx.stroke();

            this.ctx.beginPath();
            this.ctx.moveTo(0, pos);
            this.ctx.lineTo(this.canvas.width, pos);
            this.ctx.stroke();
        }
    }

    drawConcentrationField() {
        if (!this.concentrationField) return;

        for (let i = 0; i < this.gridSize; i++) {
            for (let j = 0; j < this.gridSize; j++) {
                const concentration = this.concentrationField[i][j];
                if (concentration > 0.001) {
                    this.ctx.fillStyle = this.getColorForConcentration(concentration);
                    this.ctx.fillRect(
                        i * this.cellSize,
                        j * this.cellSize,
                        this.cellSize,
                        this.cellSize
                    );
                }
            }
        }
    }

    drawFlowDirection() {
        const arrowSpacing = 5;
        const arrowLength = this.cellSize * 2;
        const arrowColor = 'rgba(100, 100, 100, 0.4)';

        this.ctx.strokeStyle = arrowColor;
        this.ctx.fillStyle = arrowColor;
        this.ctx.lineWidth = 1.5;

        for (let i = arrowSpacing; i < this.gridSize; i += arrowSpacing) {
            for (let j = arrowSpacing; j < this.gridSize; j += arrowSpacing) {
                const x = i * this.cellSize + this.cellSize / 2;
                const y = j * this.cellSize + this.cellSize / 2;

                this.ctx.beginPath();
                this.ctx.moveTo(x, y);
                this.ctx.lineTo(x + arrowLength, y);
                this.ctx.stroke();

                this.ctx.beginPath();
                this.ctx.moveTo(x + arrowLength, y);
                this.ctx.lineTo(x + arrowLength - 5, y - 4);
                this.ctx.lineTo(x + arrowLength - 5, y + 4);
                this.ctx.closePath();
                this.ctx.fill();
            }
        }
    }

    drawWells() {
        for (const well of this.wells) {
            const x = well.x * this.cellSize;
            const y = well.y * this.cellSize;

            this.ctx.beginPath();
            this.ctx.arc(x, y, this.cellSize * 0.8, 0, Math.PI * 2);
            this.ctx.fillStyle = '#4299e1';
            this.ctx.fill();
            this.ctx.strokeStyle = '#2b6cb0';
            this.ctx.lineWidth = 2;
            this.ctx.stroke();

            this.ctx.fillStyle = 'white';
            this.ctx.font = `${this.cellSize * 0.8}px Arial`;
            this.ctx.textAlign = 'center';
            this.ctx.textBaseline = 'middle';
            this.ctx.fillText(well.id, x, y);
        }
    }

    drawSourceLocation() {
        if (!this.sourceLocation) return;

        const x = this.sourceLocation.x * this.cellSize;
        const y = this.sourceLocation.y * this.cellSize;

        this.ctx.beginPath();
        this.ctx.arc(x, y, this.cellSize * 1.2, 0, Math.PI * 2);
        this.ctx.fillStyle = 'rgba(245, 101, 101, 0.6)';
        this.ctx.fill();
        this.ctx.strokeStyle = '#c53030';
        this.ctx.lineWidth = 3;
        this.ctx.stroke();

        this.ctx.beginPath();
        this.ctx.moveTo(x, y - this.cellSize * 1.5);
        this.ctx.lineTo(x - this.cellSize * 0.5, y - this.cellSize * 2.5);
        this.ctx.lineTo(x + this.cellSize * 0.5, y - this.cellSize * 2.5);
        this.ctx.closePath();
        this.ctx.fillStyle = '#f56565';
        this.ctx.fill();

        this.ctx.fillStyle = '#c53030';
        this.ctx.font = 'bold 10px Arial';
        this.ctx.textAlign = 'center';
        this.ctx.textBaseline = 'middle';
        this.ctx.fillText('源', x, y - this.cellSize * 2.5);
    }

    drawBorder() {
        this.ctx.strokeStyle = '#4a5568';
        this.ctx.lineWidth = 3;
        this.ctx.strokeRect(0, 0, this.canvas.width, this.canvas.height);
    }

    gridToCanvas(x, y) {
        return {
            x: x * this.cellSize,
            y: y * this.cellSize
        };
    }

    canvasToGrid(canvasX, canvasY) {
        return {
            x: canvasX / this.cellSize,
            y: canvasY / this.cellSize
        };
    }
}

class ChartRenderer {
    constructor(canvasId, options = {}) {
        this.canvas = document.getElementById(canvasId);
        this.ctx = this.canvas.getContext('2d');
        this.data = [];
        this.maxDataPoints = options.maxDataPoints || 100;
        this.color = options.color || '#667eea';
        this.backgroundColor = options.backgroundColor || 'rgba(102, 126, 234, 0.1)';
        this.title = options.title || '';
        this.xLabel = options.xLabel || '';
        this.yLabel = options.yLabel || '';
    }

    setData(data) {
        this.data = data.slice(-this.maxDataPoints);
    }

    addDataPoint(value) {
        this.data.push(value);
        if (this.data.length > this.maxDataPoints) {
            this.data.shift();
        }
    }

    clear() {
        this.data = [];
    }

    render() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        const padding = { top: 20, right: 20, bottom: 30, left: 50 };
        const chartWidth = this.canvas.width - padding.left - padding.right;
        const chartHeight = this.canvas.height - padding.top - padding.bottom;

        this.ctx.strokeStyle = '#e2e8f0';
        this.ctx.lineWidth = 1;
        this.ctx.strokeRect(padding.left, padding.top, chartWidth, chartHeight);

        if (this.data.length < 2) {
            this.ctx.fillStyle = '#718096';
            this.ctx.font = '12px Arial';
            this.ctx.textAlign = 'center';
            this.ctx.fillText('等待数据...', this.canvas.width / 2, this.canvas.height / 2);
            return;
        }

        const minValue = Math.min(...this.data) * 0.9;
        const maxValue = Math.max(...this.data) * 1.1;
        const valueRange = maxValue - minValue || 1;

        this.ctx.fillStyle = '#718096';
        this.ctx.font = '10px Arial';
        this.ctx.textAlign = 'right';
        for (let i = 0; i <= 4; i++) {
            const value = minValue + (valueRange * i / 4);
            const y = padding.top + chartHeight - (chartHeight * i / 4);
            this.ctx.fillText(value.toFixed(4), padding.left - 5, y + 3);
        }

        this.ctx.fillStyle = '#718096';
        this.ctx.textAlign = 'center';
        this.ctx.fillText('0', padding.left, padding.top + chartHeight + 15);
        this.ctx.fillText(String(this.data.length), padding.left + chartWidth, padding.top + chartHeight + 15);

        this.ctx.beginPath();
        this.ctx.moveTo(padding.left, padding.top + chartHeight);
        for (let i = 0; i < this.data.length; i++) {
            const x = padding.left + (chartWidth * i / (this.data.length - 1));
            const y = padding.top + chartHeight - (chartHeight * (this.data[i] - minValue) / valueRange);
            this.ctx.lineTo(x, y);
        }
        this.ctx.strokeStyle = this.color;
        this.ctx.lineWidth = 2;
        this.ctx.stroke();

        this.ctx.lineTo(padding.left + chartWidth, padding.top + chartHeight);
        this.ctx.lineTo(padding.left, padding.top + chartHeight);
        this.ctx.closePath();
        this.ctx.fillStyle = this.backgroundColor;
        this.ctx.fill();

        if (this.title) {
            this.ctx.fillStyle = '#4a5568';
            this.ctx.font = 'bold 12px Arial';
            this.ctx.fillText(this.title, this.canvas.width / 2, 12);
        }
    }
}

class TrajectoryRenderer {
    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        this.ctx = this.canvas.getContext('2d');
        this.trajectory = [];
        this.maxPoints = 100;
        this.gridSize = 40;
    }

    setGridSize(size) {
        this.gridSize = size;
    }

    addPoint(x, y) {
        this.trajectory.push({ x, y });
        if (this.trajectory.length > this.maxPoints) {
            this.trajectory.shift();
        }
    }

    clear() {
        this.trajectory = [];
    }

    render() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        const padding = { top: 20, right: 20, bottom: 30, left: 50 };
        const chartWidth = this.canvas.width - padding.left - padding.right;
        const chartHeight = this.canvas.height - padding.top - padding.bottom;

        this.ctx.strokeStyle = '#e2e8f0';
        this.ctx.lineWidth = 1;
        this.ctx.strokeRect(padding.left, padding.top, chartWidth, chartHeight);

        this.ctx.fillStyle = '#718096';
        this.ctx.font = '10px Arial';
        this.ctx.textAlign = 'right';
        this.ctx.fillText('0', padding.left - 5, padding.top + chartHeight + 3);
        this.ctx.fillText(String(this.gridSize), padding.left - 5, padding.top + 5);

        this.ctx.textAlign = 'center';
        this.ctx.fillText('0', padding.left, padding.top + chartHeight + 15);
        this.ctx.fillText(String(this.gridSize), padding.left + chartWidth, padding.top + chartHeight + 15);

        this.ctx.fillStyle = '#718096';
        this.ctx.font = 'bold 10px Arial';
        this.ctx.fillText('Y', padding.left - 35, padding.top + chartHeight / 2);
        this.ctx.fillText('X', padding.left + chartWidth / 2, padding.top + chartHeight + 25);

        if (this.trajectory.length < 2) {
            this.ctx.fillStyle = '#718096';
            this.ctx.font = '12px Arial';
            this.ctx.fillText('等待数据...', this.canvas.width / 2, this.canvas.height / 2);
            return;
        }

        this.ctx.beginPath();
        for (let i = 0; i < this.trajectory.length; i++) {
            const point = this.trajectory[i];
            const x = padding.left + (chartWidth * point.x / this.gridSize);
            const y = padding.top + chartHeight - (chartHeight * point.y / this.gridSize);

            if (i === 0) {
                this.ctx.moveTo(x, y);
            } else {
                this.ctx.lineTo(x, y);
            }
        }
        this.ctx.strokeStyle = '#48bb78';
        this.ctx.lineWidth = 2;
        this.ctx.stroke();

        for (let i = 0; i < this.trajectory.length; i++) {
            const point = this.trajectory[i];
            const x = padding.left + (chartWidth * point.x / this.gridSize);
            const y = padding.top + chartHeight - (chartHeight * point.y / this.gridSize);

            const alpha = 0.3 + (0.7 * i / this.trajectory.length);
            this.ctx.beginPath();
            this.ctx.arc(x, y, 3, 0, Math.PI * 2);
            this.ctx.fillStyle = `rgba(72, 187, 120, ${alpha})`;
            this.ctx.fill();
        }

        if (this.trajectory.length > 0) {
            const last = this.trajectory[this.trajectory.length - 1];
            const x = padding.left + (chartWidth * last.x / this.gridSize);
            const y = padding.top + chartHeight - (chartHeight * last.y / this.gridSize);

            this.ctx.beginPath();
            this.ctx.arc(x, y, 6, 0, Math.PI * 2);
            this.ctx.fillStyle = '#f56565';
            this.ctx.fill();
            this.ctx.strokeStyle = '#c53030';
            this.ctx.lineWidth = 2;
            this.ctx.stroke();
        }
    }
}

class StackedAreaChartRenderer {
    constructor(canvasId, options = {}) {
        this.canvas = document.getElementById(canvasId);
        this.ctx = this.canvas.getContext('2d');
        this.dataSets = options.dataSets || [
            { key: 'data_fit', label: '数据拟合', color: '#4299e1', backgroundColor: 'rgba(66, 153, 225, 0.6)' },
            { key: 'gradient_fit', label: '梯度拟合', color: '#48bb78', backgroundColor: 'rgba(72, 187, 120, 0.6)' },
            { key: 'regularization', label: '正则化', color: '#ed8936', backgroundColor: 'rgba(237, 137, 54, 0.6)' }
        ];
        this.data = [];
        this.maxDataPoints = options.maxDataPoints || 100;
    }

    addDataPoint(dataPoint) {
        this.data.push(dataPoint);
        if (this.data.length > this.maxDataPoints) {
            this.data.shift();
        }
    }

    clear() {
        this.data = [];
    }

    render() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        const padding = { top: 25, right: 100, bottom: 30, left: 50 };
        const chartWidth = this.canvas.width - padding.left - padding.right;
        const chartHeight = this.canvas.height - padding.top - padding.bottom;

        this.ctx.strokeStyle = '#e2e8f0';
        this.ctx.lineWidth = 1;
        this.ctx.strokeRect(padding.left, padding.top, chartWidth, chartHeight);

        if (this.data.length < 2) {
            this.ctx.fillStyle = '#718096';
            this.ctx.font = '12px Arial';
            this.ctx.textAlign = 'center';
            this.ctx.fillText('等待数据...', this.canvas.width / 2, this.canvas.height / 2);
            return;
        }

        let maxTotal = 0;
        for (const point of this.data) {
            let total = 0;
            for (const ds of this.dataSets) {
                total += point[ds.key] || 0;
            }
            maxTotal = Math.max(maxTotal, total);
        }
        maxTotal *= 1.1;
        if (maxTotal === 0) maxTotal = 1;

        this.ctx.fillStyle = '#718096';
        this.ctx.font = '10px Arial';
        this.ctx.textAlign = 'right';
        for (let i = 0; i <= 4; i++) {
            const value = maxTotal * i / 4;
            const y = padding.top + chartHeight - (chartHeight * i / 4);
            this.ctx.fillText(value.toFixed(4), padding.left - 5, y + 3);
        }

        this.ctx.textAlign = 'center';
        this.ctx.fillText('0', padding.left, padding.top + chartHeight + 15);
        this.ctx.fillText(String(this.data.length), padding.left + chartWidth, padding.top + chartHeight + 15);

        for (let dsIdx = this.dataSets.length - 1; dsIdx >= 0; dsIdx--) {
            const ds = this.dataSets[dsIdx];

            this.ctx.beginPath();
            for (let i = 0; i < this.data.length; i++) {
                let bottomY = 0;
                for (let j = 0; j < dsIdx; j++) {
                    bottomY += this.data[i][this.dataSets[j].key] || 0;
                }
                const topY = bottomY + (this.data[i][ds.key] || 0);

                const x = padding.left + (chartWidth * i / (this.data.length - 1));
                const y = padding.top + chartHeight - (chartHeight * topY / maxTotal);

                if (i === 0) {
                    this.ctx.moveTo(x, y);
                } else {
                    this.ctx.lineTo(x, y);
                }
            }

            for (let i = this.data.length - 1; i >= 0; i--) {
                let bottomY = 0;
                for (let j = 0; j < dsIdx; j++) {
                    bottomY += this.data[i][this.dataSets[j].key] || 0;
                }

                const x = padding.left + (chartWidth * i / (this.data.length - 1));
                const y = padding.top + chartHeight - (chartHeight * bottomY / maxTotal);

                this.ctx.lineTo(x, y);
            }

            this.ctx.closePath();
            this.ctx.fillStyle = ds.backgroundColor;
            this.ctx.fill();
            this.ctx.strokeStyle = ds.color;
            this.ctx.lineWidth = 1.5;
            this.ctx.stroke();
        }

        const legendX = padding.left + chartWidth + 10;
        let legendY = padding.top + 10;
        this.ctx.font = '11px Arial';
        this.ctx.textAlign = 'left';

        for (const ds of this.dataSets) {
            this.ctx.fillStyle = ds.backgroundColor;
            this.ctx.fillRect(legendX, legendY, 15, 15);
            this.ctx.strokeStyle = ds.color;
            this.ctx.lineWidth = 1;
            this.ctx.strokeRect(legendX, legendY, 15, 15);

            this.ctx.fillStyle = '#4a5568';
            this.ctx.fillText(ds.label, legendX + 20, legendY + 11);

            legendY += 20;
        }
    }
}

class MultiLineChartRenderer {
    constructor(canvasId, options = {}) {
        this.canvas = document.getElementById(canvasId);
        this.ctx = this.canvas.getContext('2d');
        this.dataSets = options.dataSets || [
            { key: 'gradient_norm', label: '梯度范数', color: '#9f7aea' }
        ];
        this.data = [];
        this.maxDataPoints = options.maxDataPoints || 100;
        this.logScale = options.logScale !== undefined ? options.logScale : true;
    }

    addDataPoint(dataPoint) {
        this.data.push(dataPoint);
        if (this.data.length > this.maxDataPoints) {
            this.data.shift();
        }
    }

    clear() {
        this.data = [];
    }

    render() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        const padding = { top: 25, right: 100, bottom: 30, left: 50 };
        const chartWidth = this.canvas.width - padding.left - padding.right;
        const chartHeight = this.canvas.height - padding.top - padding.bottom;

        this.ctx.strokeStyle = '#e2e8f0';
        this.ctx.lineWidth = 1;
        this.ctx.strokeRect(padding.left, padding.top, chartWidth, chartHeight);

        if (this.data.length < 2) {
            this.ctx.fillStyle = '#718096';
            this.ctx.font = '12px Arial';
            this.ctx.textAlign = 'center';
            this.ctx.fillText('等待数据...', this.canvas.width / 2, this.canvas.height / 2);
            return;
        }

        let allValues = [];
        for (const point of this.data) {
            for (const ds of this.dataSets) {
                const val = point[ds.key];
                if (val !== undefined && val !== null && isFinite(val)) {
                    allValues.push(this.logScale ? Math.log10(val + 1e-10) : val);
                }
            }
        }

        if (allValues.length === 0) return;

        let minValue = Math.min(...allValues) * 0.9;
        let maxValue = Math.max(...allValues) * 1.1;
        const valueRange = maxValue - minValue || 1;

        this.ctx.fillStyle = '#718096';
        this.ctx.font = '10px Arial';
        this.ctx.textAlign = 'right';
        for (let i = 0; i <= 4; i++) {
            const logVal = minValue + (valueRange * i / 4);
            const displayVal = this.logScale ? Math.pow(10, logVal) : logVal;
            const y = padding.top + chartHeight - (chartHeight * i / 4);
            this.ctx.fillText(displayVal.toExponential(1), padding.left - 5, y + 3);
        }

        this.ctx.textAlign = 'center';
        this.ctx.fillText('0', padding.left, padding.top + chartHeight + 15);
        this.ctx.fillText(String(this.data.length), padding.left + chartWidth, padding.top + chartHeight + 15);

        for (const ds of this.dataSets) {
            this.ctx.beginPath();
            let firstPoint = true;

            for (let i = 0; i < this.data.length; i++) {
                const rawVal = this.data[i][ds.key];
                if (rawVal === undefined || rawVal === null || !isFinite(rawVal)) continue;

                const val = this.logScale ? Math.log10(rawVal + 1e-10) : rawVal;
                const x = padding.left + (chartWidth * i / (this.data.length - 1));
                const y = padding.top + chartHeight - (chartHeight * (val - minValue) / valueRange);

                if (firstPoint) {
                    this.ctx.moveTo(x, y);
                    firstPoint = false;
                } else {
                    this.ctx.lineTo(x, y);
                }
            }

            this.ctx.strokeStyle = ds.color;
            this.ctx.lineWidth = 2;
            this.ctx.stroke();
        }

        const legendX = padding.left + chartWidth + 10;
        let legendY = padding.top + 10;
        this.ctx.font = '11px Arial';
        this.ctx.textAlign = 'left';

        for (const ds of this.dataSets) {
            this.ctx.strokeStyle = ds.color;
            this.ctx.lineWidth = 2;
            this.ctx.beginPath();
            this.ctx.moveTo(legendX, legendY + 7);
            this.ctx.lineTo(legendX + 15, legendY + 7);
            this.ctx.stroke();

            this.ctx.fillStyle = '#4a5568';
            this.ctx.fillText(ds.label, legendX + 20, legendY + 11);

            legendY += 20;
        }

        this.ctx.fillStyle = '#718096';
        this.ctx.font = '9px Arial';
        this.ctx.textAlign = 'center';
        this.ctx.fillText(this.logScale ? '对数刻度' : '线性刻度', padding.left + chartWidth / 2, padding.top - 5);
    }
}
