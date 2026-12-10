FROM node:26-alpine AS production

ENV MODULE_NAME user
ENV MODULE /usr/local/src/sepal/modules/${MODULE_NAME}
ENV SHARED /usr/local/src/sepal/lib/js/shared

# install global packages
RUN apk update && apk add curl sudo openssh-keygen python3
RUN npm install -g nodemon

# install lib/shared packages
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
ADD modules/${MODULE_NAME}/src ${MODULE}/src
ADD modules/${MODULE_NAME}/config ${MODULE}/config
ADD modules/${MODULE_NAME}/migrations ${MODULE}/migrations

# add shell scripts
ADD --chmod=0755 modules/${MODULE_NAME}/start.sh /usr/local/bin/start.sh

# privileged provisioning scripts (invoked by the non-root node user via sudo)
ADD --chmod=0755 modules/${MODULE_NAME}/script/provision-user /usr/local/bin/provision-user
ADD --chmod=0755 modules/${MODULE_NAME}/script/save-credentials /usr/local/bin/save-credentials
ADD --chmod=0755 modules/${MODULE_NAME}/script/delete-credentials /usr/local/bin/delete-credentials
ADD --chmod=0755 modules/${MODULE_NAME}/script/publish-google-adc /usr/local/bin/publish-google-adc
RUN printf '%s\n' 'node ALL=(root) NOPASSWD: /usr/local/bin/provision-user, /usr/local/bin/save-credentials, /usr/local/bin/delete-credentials, /usr/local/bin/publish-google-adc ""' > /etc/sudoers.d/user \
    && chmod 0440 /etc/sudoers.d/user

# run
USER node
CMD /usr/local/bin/start.sh

FROM production AS test
# The tests read the repository copies of the scripts the image installs
ADD modules/${MODULE_NAME}/script ./script
ADD modules/${MODULE_NAME}/test ./test
USER root
RUN npm ci
# The credential-writer tests exercise chroot and setuid; the Node suite runs as usual as node.
CMD ["sh", "-c", "python3 -B -m unittest discover -s test -p 'test_*.py' && exec sudo -EH -u node -- npm test"]

FROM production
