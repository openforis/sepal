# Source stage: the app's dependencies and source
FROM node:26-alpine AS source

ENV MODULE_NAME=gui
ENV MODULE=/usr/local/src/sepal/modules/gui
ENV SHARED=/usr/local/src/sepal/lib/js/shared

WORKDIR ${MODULE}
ADD modules/${MODULE_NAME}/.npmrc .
ADD modules/${MODULE_NAME}/package.json .
ADD modules/${MODULE_NAME}/package-lock.json .
RUN npm install

ADD modules/${MODULE_NAME}/src ./src
ADD modules/${MODULE_NAME}/public ./public
ADD modules/${MODULE_NAME}/.env ./.env
ADD modules/${MODULE_NAME}/jsconfig.json ./jsconfig.json
ADD modules/${MODULE_NAME}/index.html ./index.html
ADD modules/${MODULE_NAME}/vite.config.js ./vite.config.js

# shared library source, resolved by the #sepal/* alias in vite.config.js
ADD lib/js/shared/src ${SHARED}/src

# Test stage: the tests and the linter
FROM source AS test
ADD modules/${MODULE_NAME}/eslint.config.js ./eslint.config.js
ADD modules/${MODULE_NAME}/vitest.config.js ./vitest.config.js
# Vitest runs once instead of watching, and with a worker per CPU of the suite's two instead of leaving one idle
ENV CI=true
CMD ["sh", "-c", "npm test -- --maxWorkers=2 && npm run lint"]

# Build stage: compile the React app
FROM source AS build

# The version is a fingerprint of the built files, so unchanged sources build an identical image, which deploys leave
# running, and a running GUI notices a different one by polling version.json.
RUN npm run build \
    && VERSION=$(cd dist && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -c1-12) \
    && sed -i "s/__SEPAL_GUI_VERSION__/${VERSION}/" dist/index.html \
    && printf '{"version": "%s"}\n' "${VERSION}" > dist/version.json

ADD --chmod=0755 modules/${MODULE_NAME}/start.sh /usr/local/bin/start.sh

EXPOSE 80
CMD ["/usr/local/bin/start.sh"]

# Runtime stage: serve the static dist with unprivileged nginx
FROM nginxinc/nginx-unprivileged:alpine

ENV MODULE_NAME=gui
ENV MODULE=/usr/local/src/sepal/modules/gui

COPY --chown=nginx:nginx modules/gui/nginx.conf /etc/nginx/conf.d/default.conf
COPY --chown=nginx:nginx --from=build ${MODULE}/dist ${MODULE}/dist
COPY --chmod=0755 modules/gui/template-html.sh /docker-entrypoint.d/90-template-html.sh
COPY --chmod=0755 modules/gui/notify-gateway.sh /docker-entrypoint.d/95-notify-gateway.sh

EXPOSE 80
# Inherits ENTRYPOINT and CMD from nginxinc/nginx-unprivileged:alpine:
# /docker-entrypoint.sh runs /docker-entrypoint.d/*.sh, then execs nginx -g 'daemon off;'
