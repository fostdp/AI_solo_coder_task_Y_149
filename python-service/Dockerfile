FROM python:3.11-slim AS builder

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY proto/ proto/
RUN python -m grpc_tools.protoc -Iproto --python_out=. --grpc_python_out=. proto/inversion.proto

FROM python:3.11-slim AS runtime

WORKDIR /app

COPY --from=builder /usr/local/lib/python3.11/site-packages /usr/local/lib/python3.11/site-packages
COPY --from=builder /app/inversion_pb2.py .
COPY --from=builder /app/inversion_pb2_grpc.py .

COPY inversion_engine.py .
COPY server.py .

EXPOSE 50051

CMD ["python", "server.py"]
