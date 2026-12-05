# syntax=docker/dockerfile:1.7
# Amber Spirits web (admin portal + customer site) — static build served by nginx.
# Build context: repository root.

FROM node:22-alpine AS build
WORKDIR /app
COPY apps/web/package.json apps/web/package-lock.json apps/web/.npmrc ./
RUN npm ci
COPY apps/web/ ./
# Public, non-secret build-time settings (see apps/web/.env.example)
ARG VITE_API_URL=/api
ARG VITE_APP_NAME="Amber Spirits"
ARG VITE_APP_MODE=
ARG VITE_LOCALE=en-IN
ARG VITE_CURRENCY=INR
ENV VITE_API_URL=$VITE_API_URL VITE_APP_NAME=$VITE_APP_NAME VITE_APP_MODE=$VITE_APP_MODE \
    VITE_LOCALE=$VITE_LOCALE VITE_CURRENCY=$VITE_CURRENCY
RUN npm run build

FROM nginx:1.27-alpine AS runtime
COPY infra/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
ENV API_UPSTREAM=http://api:4000
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1/ > /dev/null || exit 1
