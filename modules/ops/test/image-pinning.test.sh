#!/bin/bash
# Tests that deployments can pin every image they run by digest. An image left on its build tag changes with every
# build, so its containers would be recreated by every deploy, changed or not. Also that only the run playbooks
# recreate containers, the gui last: its start prompts browsers to reload. deploy_test.py covers the order of the hosts.
set -u
REPO=$(cd "$(dirname "$0")/../../.." && pwd)
PLAYBOOKS=$REPO/hosting-services/aws/sepal
COMPOSE_DIR=$REPO/modules
passed=0

every_deployed_module_is_pinned_by_its_compose_image() {
    local module var count=0 unpinned=()
    while read -r module; do
        count=$((count + 1))
        var=$(tr 'a-z-' 'A-Z_' <<< "$module")_IMAGE
        grep -qF "image: \"\${$var:-" "$COMPOSE_DIR/$module/docker-compose.yml" 2>/dev/null ||
            unpinned+=("modules/$module/docker-compose.yml has no image line using \${$var:-")
    done < <(deployed_modules)
    (( count > 0 )) || fail "no deployed modules found"
    (( ${#unpinned[@]} == 0 )) || fail "deployed modules not digest-pinnable" "${unpinned[@]}"
    pass "every deployed module's compose image line is pinnable ($count modules)"
}

every_image_a_main_host_module_runs_has_its_digest_pinned() {
    local module image var count=0 unpinned=()
    while read -r module; do
        while read -r image; do
            count=$((count + 1))
            var=$(tr 'a-z-' 'A-Z_' <<< "$image")_IMAGE
            grep -qF "image: \"\${$var:-" "$COMPOSE_DIR/$module/docker-compose.yml" ||
                unpinned+=("modules/$module/docker-compose.yml runs $image without \${$var:-")
            grep -qE "\{(module|image): *$image\}" "$PLAYBOOKS/deploy-modules.yml" ||
                unpinned+=("deploy-modules.yml lists $image neither as a module nor as an image")
        done < <(sed -nE 's|.*image: *"[^"]*/openforis/([a-z0-9-]+):\$\{SEPAL_VERSION.*|\1|p' \
            "$COMPOSE_DIR/$module/docker-compose.yml")
    done < <(grep -oE '\{module: *[a-z0-9-]+\}' "$PLAYBOOKS/deploy-modules.yml" | sed -E 's/\{module: *([a-z0-9-]+)\}/\1/')
    (( count > 0 )) || fail "no main host images found"
    (( ${#unpinned[@]} == 0 )) || fail "main host images run without a pinned digest" "${unpinned[@]}"
    pass "every image a main host module runs has its digest pinned ($count images)"
}

every_module_run_by_a_playbook_has_its_digest_pinned() {
    local host module unpinned=() count=0
    for host in sepal-apps sepal-storage; do
        while read -r module; do
            count=$((count + 1))
            grep -E '^ *host_images:' "$PLAYBOOKS/deploy-prepare-$host.yml" | grep -qE "[[ ,]$module[],]" ||
                unpinned+=("deploy-run-$host.yml runs $module but deploy-prepare-$host.yml's host_images does not list it")
        done < <(grep -E '^[[:space:]]*-[[:space:]]*\{[[:space:]]*role: run-module' "$PLAYBOOKS/deploy-run-$host.yml" |
            sed -E 's/.*module: *([a-z0-9-]+).*/\1/')
    done
    (( count > 0 )) || fail "no run-module entries found"
    (( ${#unpinned[@]} == 0 )) || fail "modules run without a pinned digest" "${unpinned[@]}"
    pass "every module a playbook runs has its digest pinned ($count modules)"
}

only_the_run_playbooks_recreate_containers_the_gui_last() {
    local run=$PLAYBOOKS/deploy-run-sepal.yml playbook release run_modules
    for playbook in "$PLAYBOOKS"/deploy-prepare-*.yml; do
        grep -qE 'run-module|docker_compose' "$playbook" &&
            fail "$(basename "$playbook") must leave containers to its run playbook"
    done
    [[ $(grep -c 'run-module' "$run") == 1 ]] ||
        fail "deploy-run-sepal.yml must run every module in its one Run modules loop"
    sed -n '/- name: Run modules$/,/loop:/p' "$run" |
        grep -qE "^ *loop: .*\\+ \\(modules \\| selectattr\\('module', 'equalto', 'gui'\\) \\| list\\) *\\}\\}\"$" ||
        fail "deploy-run-sepal.yml's Run modules loop must run the gui last"
    release=$(grep -n -- '- name: Write the release$' "$run" | cut -d: -f1)
    run_modules=$(grep -n -- '- name: Run modules$' "$run" | cut -d: -f1)
    [[ -n $release && -n $run_modules ]] && (( release < run_modules )) ||
        fail "deploy-run-sepal.yml must write the release before running the modules"
    pass "only the run playbooks recreate containers, the gui last, after the release"
}

deployed_modules() {
    grep -hoE 'module: *[a-z0-9-]+' "$PLAYBOOKS"/deploy*.yml | awk '{print $2}' | sort -u
}

pass() {
    echo "ok   - $1"
    passed=$((passed + 1))
}

fail() {
    echo "FAIL - $1"
    shift
    (( $# == 0 )) || printf '  %s\n' "$@"
    exit 1
}

every_deployed_module_is_pinned_by_its_compose_image
every_image_a_main_host_module_runs_has_its_digest_pinned
every_module_run_by_a_playbook_has_its_digest_pinned
only_the_run_playbooks_recreate_containers_the_gui_last
echo "$passed passed, 0 failed"
