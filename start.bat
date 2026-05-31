@echo off
echo ========================================
echo 地下水污染源反演模拟系统 - 启动脚本
echo ========================================
echo.

echo [1/3] 检查 Node.js 依赖...
if not exist "node_modules" (
    echo 正在安装 Node.js 依赖...
    npm install
) else (
    echo Node.js 依赖已安装
)

echo.
echo [2/3] 检查 Python 服务 (可选)...
echo.
echo 提示: 如果需要使用 Python gRPC 微服务，请手动启动:
echo   cd python-service
echo   pip install -r requirements.txt
echo   python -m grpc_tools.protoc -Iproto --python_out=. --grpc_python_out=. proto/inversion.proto
echo   python server.py
echo.

echo [3/3] 启动 Node.js Web 服务...
echo.
echo 服务将启动在 http://localhost:9090
echo 按 Ctrl+C 停止服务
echo.

node server.js

pause
