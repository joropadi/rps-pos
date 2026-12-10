# Imagen de la API central para ECS Fargate. Construir desde la raíz del repositorio:
#   docker build -f apps/central/Dockerfile -t rps-central .
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/tarifas/package.json packages/tarifas/
COPY apps/central/package.json apps/central/
COPY apps/caja/package.json apps/caja/
COPY apps/panel/package.json apps/panel/
RUN npm ci --workspace @rps/central --workspace @rps/tarifas --include-workspace-root
COPY packages/tarifas packages/tarifas
COPY apps/central apps/central
RUN npm run build -w @rps/tarifas && npm run build -w @rps/central \
 && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build /repo/node_modules node_modules
COPY --from=build /repo/packages/tarifas/package.json packages/tarifas/
COPY --from=build /repo/packages/tarifas/dist packages/tarifas/dist
COPY --from=build /repo/apps/central/package.json apps/central/
COPY --from=build /repo/apps/central/dist apps/central/dist
COPY --from=build /repo/apps/central/migraciones apps/central/migraciones
USER node
EXPOSE 3000
HEALTHCHECK CMD wget -qO- http://localhost:3000/api/v1/salud || exit 1
CMD ["node", "apps/central/dist/main.js"]
