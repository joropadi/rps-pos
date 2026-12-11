# Imagen del panel web (Next.js standalone) para ECS Fargate. Construir desde la raíz:
#   docker build -f apps/panel/Dockerfile -t rps-panel .
FROM node:22-alpine AS build
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY packages/tarifas/package.json packages/tarifas/
COPY apps/central/package.json apps/central/
COPY apps/caja/package.json apps/caja/
COPY apps/panel/package.json apps/panel/
RUN npm ci --workspace @rps/panel --workspace @rps/tarifas --include-workspace-root
COPY packages/tarifas packages/tarifas
RUN npm run build -w @rps/tarifas
COPY apps/panel apps/panel
RUN npm run build -w @rps/panel

FROM node:22-alpine
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3001 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/panel/.next/standalone ./
COPY --from=build /repo/apps/panel/.next/static ./apps/panel/.next/static
COPY --from=build /repo/apps/panel/public ./apps/panel/public
USER node
EXPOSE 3001
CMD ["node", "apps/panel/server.js"]
