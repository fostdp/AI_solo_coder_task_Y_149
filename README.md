# 地下水污染源反演识别模拟系统

基于伴随方程与梯度优化的地下水污染源反演识别全栈应用系统。

## 系统架构

```
┌─────────────────────────────────────────────────────────────────┐
│                           前端 Web UI                            │
│  ┌──────────────┐  ┌──────────────────────────────────────┐    │
│  │ Canvas可视化 │  │ 监测井布设优化向导(三步交互式)         │    │
│  └──────────────┘  └──────────────────────────────────────┘    │
└──────────────────────────────────┬──────────────────────────────┘
                                   │ HTTP/WebSocket
                                   ▼
┌─────────────────────────────────────────────────────────────────┐
│                     Node.js Web 服务层                           │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐  │
│  │   REST API   │  │  WebSocket   │  │   gRPC Client        │  │
│  └──────────────┘  └──────────────┘  └──────────────────────┘  │
└──────────────────────────────────┬──────────────────────────────┘
                                   │ gRPC
                                   ▼
┌─────────────────────────────────────────────────────────────────┐
│                    Python 反演算法微服务                         │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │  InversionFramework (统一反演框架)                        │  │
│  │  ┌──────────┐┌──────────┐┌──────────┐┌───────────────┐  │  │
│  │  │ Forward  ││ Adjoint  ││ Objective││  Regularizer  │  │  │
│  │  │  Model   ││  Model   ││ Function ││ (Huber/Elastic)│  │  │
│  │  └──────────┘└──────────┘└──────────┘└───────────────┘  │  │
│  └──────────────────────────────────────────────────────────┘  │
│  ┌──────────────────┐  ┌──────────────────────────────────┐    │
│  │ WellOptimizer    │  │      AdamOptimizer               │    │
│  └──────────────────┘  └──────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────┘
```

## 功能特性

### 核心功能
- ✅ **正演模拟**: 对流-扩散方程数值求解
- ✅ **反演识别**: 伴随方程 + Adam梯度下降优化
- ✅ **实时可视化**: Canvas浓度场热力图 + 迭代动画
- ✅ **数据持久化**: SQLite存储监测数据和反演快照

### 工程化特性
- ✅ **微服务架构**: Python gRPC 反演服务 + Node.js Web服务
- ✅ **监测井优化向导**: 三步交互式布设优化（均匀/优化/随机策略）
- ✅ **Docker多阶段构建**: 分离编译环境和运行环境
- ✅ **统一反演框架**: 模块化封装正演/伴随/正则化/优化器

## 快速开始

### 方式一：Docker Compose (推荐)

```bash
# 构建并启动所有服务
docker-compose up -d

# 查看服务状态
docker-compose ps

# 访问应用
# http://localhost:9090
```

### 方式二：本地开发

#### 1. 启动 Python gRPC 服务

```bash
cd python-service
pip install -r requirements.txt

# 生成 gRPC 代码
python -m grpc_tools.protoc -Iproto --python_out=. --grpc_python_out=. proto/inversion.proto

# 启动服务
python server.py
```

#### 2. 启动 Node.js Web 服务

```bash
# 安装依赖
npm install

# 启动服务 (启用gRPC)
USE_GRPC=true node server.js

# 或不启用gRPC (使用内置JS算法)
node server.js
```

#### 3. 访问应用

打开浏览器访问: `http://localhost:9090`

## API 接口

### 监测井管理

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/wells` | 获取所有监测井 |
| POST | `/api/wells` | 添加监测井 |
| DELETE | `/api/wells` | 删除监测井 |
| GET | `/api/wells/optimize` | 获取优化布设方案 |

### 监测数据

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/monitoring` | 获取所有监测数据 |
| POST | `/api/monitoring` | 添加监测数据 |
| POST | `/api/monitoring/batch` | 批量添加监测数据 |

### 反演控制

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/inversion/start` | 开始反演 |
| POST | `/api/inversion/stop` | 停止反演 |
| GET | `/api/inversion/status` | 获取反演状态 |

### gRPC 服务

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/grpc/status` | 获取gRPC连接状态 |
| POST | `/api/grpc/evaluate-cost` | 通过gRPC评估代价函数 |

### 其他

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/grid-info` | 获取网格配置 |
| GET | `/api/framework/config` | 获取反演框架配置 |
| GET | `/api/snapshots` | 获取反演快照 |
| GET | `/api/initialize-demo` | 加载演示数据 |

## 监测井布设优化向导

### 三步式交互流程

1. **选择策略** (步骤 1/3)
   - 均匀网格: 规则覆盖整个区域，适用于初步勘察
   - 优化布设: 基于D-最优设计，最大化信息获取效率
   - 随机布设: 随机分布，适用于探索性研究

2. **配置参数** (步骤 2/3)
   - 监测井数量: 1-20口
   - 最小间距: 1-30米

3. **预览结果** (步骤 3/3)
   - 显示推荐井位坐标
   - 覆盖率评估
   - 一键应用布设方案

## Docker 部署说明

### 多阶段构建

**Python 服务 Dockerfile:**
- **Builder 阶段**: 安装编译依赖，生成 gRPC 代码
- **Runtime 阶段**: 仅保留运行时依赖，镜像体积最小化

**Node.js 服务 Dockerfile:**
- **Builder 阶段**: 安装所有依赖
- **Runtime 阶段**: 仅复制生产依赖和代码

### docker-compose 服务

```yaml
services:
  python-service:    # gRPC 反演微服务 (端口 50051)
  node-service:      # Web 前端/API 服务 (端口 9090)
```

### 常用命令

```bash
# 构建镜像
docker-compose build

# 启动服务
docker-compose up -d

# 查看日志
docker-compose logs -f

# 停止服务
docker-compose down

# 重建并启动
docker-compose up -d --build
```

## 项目结构

```
.
├── python-service/          # Python gRPC 微服务
│   ├── proto/               # Protocol Buffers 定义
│   │   └── inversion.proto  # gRPC 服务接口定义
│   ├── inversion_engine.py  # 反演算法核心引擎
│   ├── server.py            # gRPC 服务端
│   ├── requirements.txt     # Python 依赖
│   ├── Dockerfile           # Python 服务 Dockerfile
│   └── .dockerignore
├── public/                  # 前端静态资源
│   ├── css/
│   ├── js/
│   └── index.html
├── data/                    # 数据库文件目录
├── solver.js                # JavaScript 反演算法 (备用)
├── server.js                # Node.js Web 服务
├── grpc-client.js           # gRPC 客户端封装
├── db.js                    # 数据库操作
├── Dockerfile               # Node.js 服务 Dockerfile
├── docker-compose.yml       # Docker Compose 配置
├── package.json
└── README.md
```

## 统一反演框架

### 核心模块

| 模块 | 类名 | 功能 |
|------|------|------|
| 配置 | `GridConfig` | 网格/物理参数配置 |
| 正演 | `ForwardModel` | 对流-扩散方程求解 |
| 伴随 | `AdjointModel` | 伴随方程求解，计算梯度 |
| 目标函数 | `ObjectiveFunction` | 数据拟合 + 空间梯度 + 正则化 |
| 正则化 | `Regularizer` | Huber/ElasticNet/Tikhonov |
| 优化器 | `AdamOptimizer` | Adam梯度下降 + 梯度裁剪 |
| 井优化 | `WellOptimizer` | 监测井布设优化算法 |
| 框架 | `InversionFramework` | 统一整合所有模块 |

### 目标函数组成

```
总代价 = (1-ω) × 数据拟合项 + ω × 空间梯度项 + λ × 正则化项
  ω = 0.35 (空间梯度权重)
  λ = 自适应正则化参数 (根据噪声水平调整)
```

### 正则化类型

- **ElasticNet (默认)**: L1 + L2 组合，特征选择 + 平滑
- **Huber**: 大残差线性增长，鲁棒于异常值
- **Tikhonov**: L2范数，计算简单

## 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | 9090 | Node.js 服务端口 |
| `USE_GRPC` | false | 是否启用 Python gRPC 服务 |
| `GRPC_HOST` | localhost | gRPC 服务主机 |
| `GRPC_PORT` | 50051 | gRPC 服务端口 |
| `NODE_ENV` | development | 运行环境 |

## 测试

```bash
# 运行反演框架单元测试
node test_framework.js

# 运行功能验证测试
node test_validation.js
```

## 技术栈

### 前端
- 原生 JavaScript + Canvas
- 无框架依赖

### 后端 (Node.js)
- Express.js - Web 框架
- ws - WebSocket 通信
- sql.js - SQLite 数据库 (纯 JS)
- @grpc/grpc-js - gRPC 客户端

### 后端 (Python)
- NumPy - 数值计算
- grpcio - gRPC 服务端
- protobuf - 序列化

### DevOps
- Docker - 容器化
- Docker Compose - 服务编排
- 多阶段构建 - 镜像优化

## 许可证

MIT License
