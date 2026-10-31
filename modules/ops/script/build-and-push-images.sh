#!/usr/bin/env bash
set -e

export SEPAL_VERSION=$1
export SEPAL_DATA_DIR=/data
export SEPAL_BACKUP_DIR=/tmp/sepal-backup
export DEPLOY_ENVIRONMENT=OPS
export DOCKER_BUILDKIT=1

source "${WORKSPACE}/modules/ops/script/module-images.sh"

ACCEPT_MANIFESTS=(
  --header 'Accept: application/vnd.oci.image.index.v1+json'
  --header 'Accept: application/vnd.docker.distribution.manifest.list.v2+json'
  --header 'Accept: application/vnd.oci.image.manifest.v1+json'
  --header 'Accept: application/vnd.docker.distribution.manifest.v2+json'
)

# Tags the image built from the module's current sources as ${SEPAL_VERSION}: an image already
# pushed as src-<hash> is tagged in the registry, without a rebuild, so its digest stays the same
# and deploys leave the module's containers running.
function publish {
  local MODULE=$1
  local SOURCE_TAG
  SOURCE_TAG=src-$(cd "${WORKSPACE}" && source_hash "${MODULE}")
  if manifest_exists "${MODULE}" "${SOURCE_TAG}"; then
    copy_manifest "${MODULE}" "${SOURCE_TAG}" "${SEPAL_VERSION}"
    echo "reused ${MODULE} ${SOURCE_TAG}"
  else
    build "${MODULE}"
    local IMAGE=${DOCKER_REGISTRY_HOST}/openforis/${MODULE}
    docker tag "${IMAGE}:${SEPAL_VERSION}" "${IMAGE}:${SOURCE_TAG}"
    push "${MODULE}" "${SEPAL_VERSION}"
    # Pushed last, so a source tag only ever names a completely pushed image
    push "${MODULE}" "${SOURCE_TAG}"
    echo "built ${MODULE} ${SOURCE_TAG}"
  fi
}

function build {
  local MODULE=$1
  local MODULE_DIR=${WORKSPACE}/modules/${MODULE}
  echo
  echo "******* Building ${MODULE} *******"
  cd ${MODULE_DIR}
  set -o pipefail
  BUILD_NUMBER=${SEPAL_VERSION} GIT_COMMIT=${GIT_COMMIT} docker compose --file ${MODULE_DIR}/docker-compose.yml build | tee /var/log/sepal-build/${MODULE}.log
}

function push {
  local MODULE=$1
  local TAG=$2
  echo
  echo "******* Pushing ${MODULE}:${TAG} *******"
  docker push "${DOCKER_REGISTRY_HOST}/openforis/${MODULE}:${TAG}"
}

function manifest_exists {
  local MODULE=$1
  local TAG=$2
  local STATUS
  STATUS=$(registry "openforis/${MODULE}/manifests/${TAG}" --head --output /dev/null --write-out '%{http_code}' \
    "${ACCEPT_MANIFESTS[@]}" || true)
  case ${STATUS} in
    200) return 0 ;;
    404) return 1 ;;
    *)
      echo "Error: registry ${DOCKER_REGISTRY_HOST} answered HTTP ${STATUS} for openforis/${MODULE}:${TAG}" >&2
      exit 1
      ;;
  esac
}

# Puts the manifest of one tag, byte for byte, under another, so both tags share a digest
function copy_manifest {
  local MODULE=$1
  local FROM=$2
  local TO=$3
  local DIR
  DIR=$(mktemp -d)
  registry "openforis/${MODULE}/manifests/${FROM}" --fail "${ACCEPT_MANIFESTS[@]}" \
    --dump-header "${DIR}/get-headers" --output "${DIR}/manifest"
  local DIGEST
  DIGEST=$(header Docker-Content-Digest "${DIR}/get-headers")
  registry "openforis/${MODULE}/manifests/${TO}" --fail --request PUT \
    --header "Content-Type: $(header Content-Type "${DIR}/get-headers")" \
    --data-binary "@${DIR}/manifest" --dump-header "${DIR}/put-headers" --output /dev/null
  local COPY_DIGEST
  COPY_DIGEST=$(header Docker-Content-Digest "${DIR}/put-headers")
  rm -rf "${DIR}"
  if [[ -z ${DIGEST} || ${COPY_DIGEST} != "${DIGEST}" ]]; then
    echo "Error: openforis/${MODULE}:${TO} got digest '${COPY_DIGEST}', not ${FROM}'s '${DIGEST}'" >&2
    exit 1
  fi
}

function registry {
  local API_PATH=$1
  shift
  curl --silent --show-error --user "${DOCKER_REGISTRY_USERNAME}:${DOCKER_REGISTRY_PASSWORD}" "$@" \
    "https://${DOCKER_REGISTRY_HOST}/v2/${API_PATH}"
}

function header {
  awk -v name="$1" 'tolower($1) == tolower(name ":") {value = $2} END {sub(/\r$/, "", value); print value}' "$2"
}

function start {
  local MODULE=$1
  local MODULE_DIR=${WORKSPACE}/modules/${MODULE}
  echo
  echo "******* Starting ${MODULE} *******"
  cd ${MODULE_DIR}
#  docker compose --file ${MODULE_DIR}/docker-compose.yml down
  docker compose --file ${MODULE_DIR}/docker-compose.yml up -d
}

function restart {
  local MODULE=$1
  local MODULE_DIR=${WORKSPACE}/modules/${MODULE}
  echo
  echo "******* Restarting ${MODULE} *******"
  cd ${MODULE_DIR}
  docker compose --file ${MODULE_DIR}/docker-compose.yml down
  docker compose --file ${MODULE_DIR}/docker-compose.yml up -d
}

start logger

build sandbox-base

# The sandbox build installs its R packages through r-proxy
build r-proxy
restart r-proxy

echo "${DOCKER_REGISTRY_PASSWORD}" | docker login "${DOCKER_REGISTRY_HOST}" -u "${DOCKER_REGISTRY_USERNAME}" --password-stdin

for MODULE in "${PUBLISHED_MODULES[@]}"; do
  publish "${MODULE}"
done

docker logout localhost
docker system prune --force
