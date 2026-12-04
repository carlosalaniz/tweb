# Telegram Web K with this fork's plugins, served as static files by nginx.
# The build context is the repository root (see compose.yaml).

FROM node:24-bookworm-slim AS build
WORKDIR /src
ENV CI=1
RUN npm install -g pnpm@11.16.0

# Dependencies first, so they are cached across source changes. No package the
# build uses needs its install script (the native ones belong to ssh uploads).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches patches
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY . .
# src/plugins/vite.config.ts, not upstream's: that one builds without plugins
RUN NODE_OPTIONS=--max-old-space-size=4096 ./node_modules/.bin/vite build --config src/plugins/vite.config.ts \
  && node scripts/check-bundle-mangling.mjs dist

# public/ holds the static assets, and upstream's own last build beside them,
# which has no plugins: keepAsset.js is upstream's word on which is which.
RUN node -e "\
  const fs = require('fs'), keep = require('./keepAsset.js'); \
  for(const entry of fs.readdirSync('public', {withFileTypes: true})) { \
    if(entry.isDirectory() || keep(entry.name)) fs.cpSync('public/' + entry.name, 'site/' + entry.name, {recursive: true}); \
  } \
  fs.cpSync('dist', 'site', {recursive: true, filter: (file) => !file.endsWith('.map')});"

FROM nginx:1.28-alpine
COPY harbor/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/site /usr/share/nginx/html
EXPOSE 80
