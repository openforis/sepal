#!/bin/bash
# Tests for module-images.sh. A module's source hash decides whether Jenkins rebuilds its image or
# reuses the one built from the same sources, so a source missing from the hash ships stale code.
set -u
REPO=$(cd "$(dirname "$0")/../../.." && pwd)
# shellcheck source=../script/module-images.sh
source "$REPO/modules/ops/script/module-images.sh" || exit 1

export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com
PLAYBOOKS=$REPO/hosting-services/aws/sepal
COMPOSE_DIR=$REPO/modules
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
passed=0

every_dockerfile_source_is_a_hash_input() {
    local image module source count=0 uncovered=()
    for image in $(published_images); do
        module=$(image_module "$image")
        while read -r source; do
            count=$((count + 1))
            is_input "$module" "$source" || uncovered+=("$image reads $source")
        done < <(dockerfile_sources "$module" "$(dockerfile_of "$image")")
    done
    (( count > 0 )) || fail "no Dockerfile sources found"
    (( ${#uncovered[@]} == 0 )) || fail "Dockerfile sources missing from module_inputs" "${uncovered[@]}"
    pass "every source the published Dockerfiles read is a hash input ($count sources)"
}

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
            grep -qE "\{(module|image): *$image\}" "$PLAYBOOKS/deploy.yml" ||
                unpinned+=("deploy.yml lists $image neither as a module nor as an image")
        done < <(sed -nE 's|.*image: *"[^"]*/openforis/([a-z0-9-]+):\$\{SEPAL_VERSION.*|\1|p' \
            "$COMPOSE_DIR/$module/docker-compose.yml")
    done < <(grep -oE '\{module: *[a-z0-9-]+\}' "$PLAYBOOKS/deploy.yml" | sed -E 's/\{module: *([a-z0-9-]+)\}/\1/')
    (( count > 0 )) || fail "no main host images found"
    (( ${#unpinned[@]} == 0 )) || fail "main host images run without a pinned digest" "${unpinned[@]}"
    pass "every image a main host module runs has its digest pinned ($count images)"
}

every_module_run_by_a_playbook_has_its_digest_pinned() {
    local playbook module unpinned=() count=0
    for playbook in deploy-sepal-apps deploy-sepal-storage; do
        while read -r module; do
            count=$((count + 1))
            grep -E "images\.py env " "$PLAYBOOKS/$playbook.yml" | grep -qE "[[:space:]]$module([[:space:]]|\$)" ||
                unpinned+=("$playbook.yml runs $module but images.py env does not list it")
        done < <(grep -E '^[[:space:]]*-[[:space:]]*\{[[:space:]]*role: run-module' "$PLAYBOOKS/$playbook.yml" |
            sed -E 's/.*module: *([a-z0-9-]+).*/\1/')
    done
    (( count > 0 )) || fail "no run-module entries found"
    (( ${#unpinned[@]} == 0 )) || fail "modules run without a pinned digest" "${unpinned[@]}"
    pass "every module a playbook runs has its digest pinned ($count modules)"
}

a_change_to_a_module_changes_only_its_hash() {
    local repo=$WORK/module-change
    fixture_repo "$repo"
    local gee user
    gee=$(hash_of "$repo" gee); user=$(hash_of "$repo" user)

    commit_change "$repo" modules/gee/src.js

    [[ $(hash_of "$repo" gee) != "$gee" ]] || fail "gee's hash ignored a change to modules/gee"
    [[ $(hash_of "$repo" user) == "$user" ]] || fail "user's hash changed with modules/gee"
    pass "a change to a module changes only its hash"
}

a_library_change_changes_every_module_that_reads_it() {
    local repo=$WORK/library-change
    fixture_repo "$repo"
    local gee user
    gee=$(hash_of "$repo" gee); user=$(hash_of "$repo" user)

    commit_change "$repo" lib/js/ee/ee.js

    local gee_after_ee
    gee_after_ee=$(hash_of "$repo" gee)
    [[ $gee_after_ee != "$gee" ]] || fail "gee's hash ignored a change to lib/js/ee"
    [[ $(hash_of "$repo" user) == "$user" ]] || fail "user's hash changed with lib/js/ee"

    commit_change "$repo" lib/js/shared/shared.js

    [[ $(hash_of "$repo" gee) != "$gee_after_ee" ]] || fail "gee's hash ignored a change to lib/js/shared"
    [[ $(hash_of "$repo" user) != "$user" ]] || fail "user's hash ignored a change to lib/js/shared"
    pass "a library change changes the hash of every module that reads it, and only those"
}

the_hash_ignores_uncommitted_edits() {
    local repo=$WORK/uncommitted
    fixture_repo "$repo"
    local gee
    gee=$(hash_of "$repo" gee)

    echo edit >> "$repo/modules/gee/src.js"

    [[ $(hash_of "$repo" gee) == "$gee" ]] || fail "an uncommitted edit changed gee's hash"
    pass "the hash ignores uncommitted edits"
}

an_input_missing_at_head_fails_the_hash() {
    local repo=$WORK/missing-input
    fixture_repo "$repo"
    git -C "$repo" rm -rq lib/js/ee
    git -C "$repo" commit -qm 'drop ee'

    if hash_of "$repo" gee >/dev/null 2>&1; then
        fail "gee hashed without lib/js/ee"
    fi
    pass "an input missing at HEAD fails the hash"
}

fixture_repo() {
    local repo=$1 file
    git -c init.defaultBranch=main init -q "$repo"
    for file in .dockerignore modules/gee/src.js modules/user/src.js lib/js/shared/shared.js lib/js/ee/ee.js; do
        mkdir -p "$(dirname "$repo/$file")"
        echo "$file" > "$repo/$file"
    done
    git -C "$repo" add -A
    git -C "$repo" commit -qm fixture
}

commit_change() {
    echo change >> "$1/$2"
    git -C "$1" commit -qam change
}

hash_of() {
    (cd "$1" && source_hash "$2")
}

deployed_modules() {
    grep -hoE 'module: *[a-z0-9-]+' "$PLAYBOOKS"/deploy*.yml | awk '{print $2}' | sort -u
}

dockerfile_of() {
    case $1 in
        pgadmin) echo "$REPO/modules/postgres/Dockerfile.pgadmin" ;;
        *) echo "$REPO/modules/$1/Dockerfile" ;;
    esac
}

# Prints the repo paths a module's Dockerfile reads: ADD/COPY sources from the build context, and
# for a FROM openforis/<base>, the base module and the sources its own Dockerfile reads.
dockerfile_sources() {
    local dockerfile=${2:-$REPO/modules/$1/Dockerfile}
    local module_name; module_name=$(sed -nE 's/^ENV +MODULE_NAME[ =]+([^ ]+).*/\1/p' "$dockerfile" | head -1)
    local instruction rest words word sources
    while read -r instruction rest; do
        case ${instruction^^} in
            FROM)
                if [[ $rest =~ (^|[[:space:]])openforis/([a-z0-9-]+) ]]; then
                    echo "modules/${BASH_REMATCH[2]}"
                    dockerfile_sources "${BASH_REMATCH[2]}"
                fi
                ;;
            ADD|COPY)
                read -ra words <<< "$rest"
                sources=()
                for word in "${words[@]}"; do
                    case $word in
                        --from=*) continue 2 ;;
                        --*) ;;
                        *) sources+=("${word//\$\{MODULE_NAME\}/$module_name}") ;;
                    esac
                done
                unset 'sources[-1]'
                printf '%s\n' "${sources[@]}"
                ;;
        esac
    done < <(sed -e ':a' -e '/\\$/N; s/\\\n//; ta' "$dockerfile")
}

is_input() {
    local input
    while read -r input; do
        [[ $2 == "$input" || $2 == "$input"/* ]] && return 0
    done < <(module_inputs "$1")
    return 1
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

every_dockerfile_source_is_a_hash_input
every_deployed_module_is_pinned_by_its_compose_image
every_image_a_main_host_module_runs_has_its_digest_pinned
every_module_run_by_a_playbook_has_its_digest_pinned
a_change_to_a_module_changes_only_its_hash
a_library_change_changes_every_module_that_reads_it
the_hash_ignores_uncommitted_edits
an_input_missing_at_head_fails_the_hash
echo "$passed passed, 0 failed"
