# QANTERA — imagen de produccion (M-45.7.5). Multi-stage, usuario no root, sin secretos.
# Build:  docker build -t qantera:local .
# Runtime esperado: se monta la config como volumen (api.config.production.json)
# y los datos como volumenes separados (ver docker-compose.example.yml).
# NOT VERIFIED contra un daemon real en el entorno de desarrollo (sin Docker alli):
# este Dockerfile es la receta reproducible; su construccion real es pendiente.

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts=false
COPY tsconfig.json ./
COPY automation ./automation
COPY qa ./qa
RUN npm run build:runner && npm run build:pipeline && npm run build:api && npm run build:dashboard

FROM node:24-alpine AS runtime
RUN apk add --no-cache python3 py3-pip tini \
  && addgroup -S qantera && adduser -S qantera -G qantera
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/automation/.dist ./automation/.dist
COPY --from=build /app/automation ./automation
COPY --from=build /app/qa ./qa
COPY --from=build /app/tsconfig.json ./tsconfig.json
# Directorios de estado (volumenes en despliegue; nunca horneados en la imagen)
RUN mkdir -p /data/api /data/projects /data/pipeline && chown -R qantera:qantera /data /app
USER qantera
EXPOSE 3000 3100
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "automation/.dist/api/cli.js", "--config", "/data/api/api.config.production.json"]
