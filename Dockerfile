FROM node:18-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --production

COPY public/ public/
COPY python-service/proto/ python-service/proto/
COPY server.js .
COPY solver.js .
COPY db.js .
COPY grpc-client.js .

FROM node:18-alpine AS runtime

WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/public ./public
COPY --from=builder /app/python-service/proto ./python-service/proto
COPY --from=builder /app/server.js .
COPY --from=builder /app/solver.js .
COPY --from=builder /app/db.js .
COPY --from=builder /app/grpc-client.js .

COPY package.json .

EXPOSE 9090

CMD ["node", "server.js"]
