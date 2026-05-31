@echo off
echo ========================================
echo Docker Compose 启动脚本
echo ========================================
echo.

echo [1/4] 构建 Docker 镜像...
docker-compose build
if errorlevel 1 (
    echo 镜像构建失败!
    pause
    exit /b 1
)

echo.
echo [2/4] 启动服务...
docker-compose up -d

echo.
echo [3/4] 等待服务启动...
timeout /t 5 /nobreak > nul

echo.
echo [4/4] 检查服务状态...
docker-compose ps

echo.
echo ========================================
echo 服务启动完成!
echo ========================================
echo.
echo Web 应用:  http://localhost:9090
echo gRPC 服务: localhost:50051
echo.
echo 常用命令:
echo   查看日志: docker-compose logs -f
echo   停止服务: docker-compose down
echo   重启服务: docker-compose restart
echo.
pause
