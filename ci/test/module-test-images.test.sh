#!/bin/bash
# Tests of the modules' test images as Jenkins builds them: release metadata leaves the GUI and gateway test images
# unchanged while code, library and test changes do not, and test files and tools stay out of production. Builds
# real images from a copy of the build context, with the Docker daemon at hand, in the Jenkins image:
#   ci/test/module-test-images.test.sh [image]    (default: jenkins)
# shellcheck disable=SC2034  # the images are read by the conditions check evaluates
set -euo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd)

if [[ -z ${IN_JENKINS_IMAGE:-} ]]; then
    exec docker run --rm --volume /var/run/docker.sock:/var/run/docker.sock --volume "$REPO:$REPO:ro" \
        --env IN_JENKINS_IMAGE=1 --user root --entrypoint bash "${1:-jenkins}" "$REPO/ci/test/module-test-images.test.sh"
fi

pass=0; fail=0
ok()  { echo "ok   - $1"; pass=$((pass+1)); }
bad() { echo "FAIL - $1"; echo "        $2"; fail=$((fail+1)); }
check() { if eval "$2"; then ok "$1"; else bad "$1" "${3:-$2}"; fi; }

WORK=$(mktemp -d)
export WORKSPACE=$WORK/workspace TEST_PROJECT=module-test-images-$$ DOCKER_REGISTRY_HOST=module-test-images \
    SEPAL_VERSION=$$ BUILD_NUMBER=1 GIT_COMMIT=aaaaaaa
mkdir "$WORKSPACE"
tar -C "$REPO" --exclude=node_modules -c .dockerignore ci lib/js modules/docker-compose.logger.yml \
    modules/gateway modules/user modules/gui modules/worker modules/gee | tar -C "$WORKSPACE" -x
trap '"$WORKSPACE/ci/test-images.sh" clean "$DOCKER_REGISTRY_HOST/openforis/*" > /dev/null' EXIT

function test_image {  # suite → the ID of its test image, built as Jenkins builds it
    "$WORKSPACE/ci/test-images.sh" build "$1" > "$WORK/out" 2>&1 || { tail -20 "$WORK/out" >&2; return 1; }
    docker image inspect --format '{{.Id}}' "$TEST_PROJECT/$1"
    # Nothing is left dangling by the next build
    docker image rm "$TEST_PROJECT/$1" > /dev/null
}

function changes_test_image {  # suite file → whether changing the file changes the suite's test image
    local before after
    before=$(test_image "$1")
    cp "$WORKSPACE/$2" "$WORK/original"
    echo '// changed' >> "$WORKSPACE/$2"
    after=$(test_image "$1")
    cp "$WORK/original" "$WORKSPACE/$2"
    [[ $before != "$after" ]]
}

function production {  # module → its production image, built as Jenkins builds it
    docker compose --file "$WORKSPACE/modules/$1/docker-compose.yml" build --quiet "$1" > "$WORK/out" 2>&1 \
        || { tail -20 "$WORK/out" >&2; return 1; }
    echo "$DOCKER_REGISTRY_HOST/openforis/$1:$SEPAL_VERSION"
}

# shellcheck disable=SC2034  # read by the conditions check evaluates
ESC=$'\e'

function has { docker run --rm --entrypoint sh "$1" -c "$2"; }

for suite in gateway gui; do
    first=$(test_image $suite)
    second=$(BUILD_NUMBER=2 GIT_COMMIT=bbbbbbb test_image $suite)
    check "release metadata leaves the $suite test image unchanged" '[[ $first == "$second" ]]'
done
check "a code change changes the gateway test image" 'changes_test_image gateway modules/gateway/src/config.js'
check "a library change changes the gateway test image" 'changes_test_image gateway lib/js/shared/src/log.js'
check "a test change changes the gateway test image" 'changes_test_image gateway modules/gateway/src/authMiddleware.test.js'
check "a User route change changes the composed Gateway test image" 'changes_test_image gateway modules/user/src/routes.js'
check "a code change changes the GUI test image" 'changes_test_image gui modules/gui/src/apps.js'
check "a library change changes the GUI test image" 'changes_test_image gui lib/js/shared/src/log.js'
check "a test change changes the GUI test image" 'changes_test_image gui modules/gui/test/apps.test.js'

function image_id { docker image inspect --format '{{.Id}}' "$1"; }

gateway=$(production gateway)
gui=$(production gui)
first_gateway=$(image_id "$gateway"); first_gui=$(image_id "$gui")
docker image rm "$gateway" "$gui" > /dev/null
gateway=$(BUILD_NUMBER=2 GIT_COMMIT=bbbbbbb production gateway)
gui=$(BUILD_NUMBER=2 GIT_COMMIT=bbbbbbb production gui)
check "release metadata leaves the production images unchanged, so deploys leave unchanged modules running" \
    '[[ $(image_id "$gateway") == "$first_gateway" && $(image_id "$gui") == "$first_gui" ]]'
page_version=$(has "$gui" 'grep -oE "version: .[0-9a-f]{12}." "$MODULE/dist/index.html"' | cut -c11-22)
served_version=$(has "$gui" 'cat "$MODULE/dist/version.json"')
check "the GUI's production image carries its version in the page and in version.json" \
    '[[ -n $page_version && $served_version == "{\"version\": \"$page_version\"}" ]]' "page: $page_version, served: $served_version"

# The GUI serving the release a deploy writes into the folder it mounts, as a deploy replaces the file: by renaming
release_volume=module-test-images-release-$$
release_gui=module-test-images-gui-$$
function write_release { docker run --rm --volume "$release_volume:/release" alpine:3 sh -c \
    "printf '%s' '$1' > /release/.new && mv /release/.new /release/release.json"; }
function served_release { docker exec "$release_gui" wget -q -S -O - http://127.0.0.1/release.json 2>&1 || true; }
docker volume create "$release_volume" > /dev/null
docker run --detach --name "$release_gui" --volume "$release_volume:/usr/local/share/sepal/release:ro" "$gui" > /dev/null
for _ in $(seq 50); do docker exec "$release_gui" nc -z 127.0.0.1 80 2> /dev/null && break; sleep 0.2; done
missing_release=$(served_release)
write_release '{"buildNumber": "1", "gitCommit": "aaaaaaa"}'
first_release=$(served_release)
write_release '{"buildNumber": "2", "gitCommit": "bbbbbbb"}'
second_release=$(served_release)
docker rm --force "$release_gui" > /dev/null; docker volume rm "$release_volume" > /dev/null
check "the GUI serves no release until a deploy writes one" '[[ $missing_release == *" 404 "* ]]' "$missing_release"
check "the GUI serves the release a deploy writes, uncached, and the next one without being recreated" \
    '[[ $first_release == *"no-cache"* && $first_release == *"\"buildNumber\": \"1\""* \
        && $second_release == *"\"buildNumber\": \"2\""* ]]' "first: $first_release; second: $second_release"

# The GUI telling the gateway it started, to a stand-in gateway that prints what it receives
notify_network=module-test-images-notify-$$
gateway_stand_in=module-test-images-gateway-$$
notifying_gui=module-test-images-notifying-gui-$$
docker network create "$notify_network" > /dev/null
docker run --detach --name "$gateway_stand_in" --network "$notify_network" --network-alias gateway alpine:3 \
    sh -c "printf 'HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n' | nc -l -p 80" > /dev/null
docker run --detach --name "$notifying_gui" --network "$notify_network" "$gui" > /dev/null
timeout 30 docker wait "$gateway_stand_in" > /dev/null || true
announcement=$(docker logs "$gateway_stand_in" 2>&1)
docker rm --force "$gateway_stand_in" "$notifying_gui" > /dev/null
check "the GUI tells the gateway it started, once it serves its version" \
    '[[ $announcement == "POST /gui/started "* ]]' "$announcement"

alone_gui=module-test-images-alone-gui-$$
docker run --detach --name "$alone_gui" --network "$notify_network" "$gui" > /dev/null
served_alone=''
for _ in $(seq 50); do
    served_alone=$(docker exec "$alone_gui" wget -q -O - http://127.0.0.1/version.json 2> /dev/null) && break
    sleep 0.2
done
docker rm --force "$alone_gui" > /dev/null; docker network rm "$notify_network" > /dev/null
check "the GUI starts and serves its version with no gateway reachable" \
    '[[ $served_alone == *"\"version\""* ]]' "$served_alone"

"$WORKSPACE/ci/test-images.sh" build worker gee gui > "$WORK/out" 2>&1 || { tail -20 "$WORK/out"; exit 1; }
worker=$(production worker)
gee=$(production gee)
check "development dependencies stay out of production" \
    '! has "$worker" "test -e node_modules/aws-sdk-client-mock" && has "$TEST_PROJECT/worker" "test -e node_modules/aws-sdk-client-mock"'
check "test files stay out of production" \
    '! has "$gee" "test -e test -o -e verify" && has "$TEST_PROJECT/gee" "test -d test -a -d verify"'
check "the GUI's production image serves the build without its sources and tools" \
    'has "$gui" "test -d \$MODULE/dist -a ! -e \$MODULE/node_modules -a ! -e \$MODULE/src -a ! -e \$MODULE/test" && has "$TEST_PROJECT/gui" "test -e node_modules/vitest -a -f test/apps.test.js -a -f test/setup.js"'

"$WORKSPACE/ci/test-images.sh" build lib-js-shared > "$WORK/out" 2>&1 || { tail -20 "$WORK/out"; exit 1; }
# The backends' logger colours its output whatever NO_COLOR says
backend_error=(docker run --rm --env NO_COLOR=1 "$TEST_PROJECT/lib-js-shared" node --input-type=module
    --eval "import {getLogger} from '#sepal/log'; getLogger('backend').error('expected failure')")
"${backend_error[@]}" > "$WORK/raw" 2>&1
(source "$WORKSPACE/ci/console.sh"; BUILD_LOGS=$WORK/logs logged backend error "${backend_error[@]}") > "$WORK/out" 2>&1
check "a backend's coloured log output is plain text in the operation's log" \
    'grep -qF "$ESC" "$WORK/raw" && grep -q "expected failure" "$WORK/logs/backend.error.log" \
        && ! grep -qF "$ESC" "$WORK/logs/backend.error.log"' "$(cat -v "$WORK/raw" "$WORK/logs/backend.error.log")"

# The production image is the default build output: no module's last stage is its test stage
for dockerfile in "$REPO"/modules/*/Dockerfile; do
    if grep -q '^FROM .* AS test$' "$dockerfile"; then
        check "$(basename "$(dirname "$dockerfile")"): the test stage is not the last" \
            '[[ $(grep "^FROM " "$dockerfile" | tail -1) != *" AS test" ]]'
    fi
done

echo "$pass passed, $fail failed"
(( fail == 0 ))
