FROM node:26-alpine AS production

EXPOSE 80

ENV MODULE_NAME gateway
ENV MODULE /usr/local/src/sepal/modules/${MODULE_NAME}
ENV SHARED /usr/local/src/sepal/lib/js/shared

# install global packages
RUN apk update && apk add net-tools
RUN npm install -g nodemon

# install lib packages
WORKDIR ${SHARED}
ADD lib/js/shared .
ADD modules/${MODULE_NAME}/lib/shared/package-lock.json .
RUN npm install --omit=dev

# install module packages
WORKDIR ${MODULE}
ADD modules/${MODULE_NAME}/package.json .
ADD modules/${MODULE_NAME}/package-lock.json .
RUN npm install --omit=dev

# add module source
WORKDIR ${MODULE}
ADD modules/${MODULE_NAME}/src ./src
ADD modules/${MODULE_NAME}/config ./config

# add shell scripts
ADD --chmod=0755 modules/${MODULE_NAME}/start.sh /usr/local/bin

# run
USER node
CMD start.sh

FROM production AS test
# The credential-boundary test runs Gateway against the production User routes and SSH-key handler.
COPY --chown=node:node modules/user /usr/local/src/sepal/modules/user
WORKDIR /usr/local/src/sepal/modules/user
RUN npm ci
WORKDIR ${MODULE}
CMD ["npm", "test"]

FROM production
