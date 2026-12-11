# Build the web edition's static page from the repository root context.
FROM node:24-slim AS build
WORKDIR /app
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci --no-audit --no-fund
COPY web/build.mjs ./web/build.mjs
COPY web/src ./web/src
COPY scribe/entrypoints/static ./scribe/entrypoints/static
RUN npm --prefix web run build

FROM alpine:3.22 AS artifacts-init
RUN apk add --no-cache ca-certificates coreutils curl
COPY docker/init-web-artifacts.sh /usr/local/bin/init-web-artifacts
RUN chmod 755 /usr/local/bin/init-web-artifacts
ENTRYPOINT ["/usr/local/bin/init-web-artifacts"]

FROM nginx:alpine AS web
COPY --from=build /app/web/dist/ /usr/share/nginx/html/
COPY docker/web-nginx.conf /etc/nginx/conf.d/default.conf
