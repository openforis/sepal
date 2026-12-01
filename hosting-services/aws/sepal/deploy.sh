#!/usr/bin/env bash
set -e

export VERSION=$1
export CONFIG_HOME=$2
# Optional: deploy only these main host modules, leave monit stopped and skip the apps and storage hosts
ONLY_MODULES=("${@:3}")
export PRIVATE_KEY=$CONFIG_HOME/certificates/aws.pem
cd "$( dirname "${BASH_SOURCE[0]}" )"
export AWS_COMMON=$(realpath -m "${AWS_COMMON:-$CONFIG_HOME/../aws-common}")

# Export all in the environment's env file, and in the aws-common/env all environments share
set -a
source $CONFIG_HOME/env
source $AWS_COMMON/env
set +a

export ANSIBLE_HOST_KEY_CHECKING=False
export ANSIBLE_CONFIG=../ansible.cfg
# Ansible colors only a terminal, and labelled pipes the playbooks
if [ -t 1 ]; then
    export ANSIBLE_FORCE_COLOR=true
fi

function playbook {  # type playbook [ansible-playbook option...] → the playbook run on the hosts of that type
    local type=$1 playbook=$2
    shift 2
    ansible-playbook "$playbook" -i "$(../inventory.sh "$type")" --private-key="$PRIVATE_KEY" "$@"
}

function labelled {  # label command... → the command, each line of its output prefixed with the time and the label
    local label=$1 status=0
    shift
    (set -o pipefail; "$@" 2>&1 | timed "[$label] ") || status=$?
    # Left running, the other hosts' playbooks would otherwise go on with no sign the deploy is about to stop
    (( status == 0 )) || log "[$label] Failed: the deploy stops once every host running this step finishes"
    return $status
}

function log {  # message → the message, prefixed with the time
    echo "$1" | timed
}

function timed {  # [prefix] → each line of the input, prefixed with the time and the prefix, as it comes
    local prefix=${1:-} line
    while IFS= read -r line || [[ -n $line ]]; do
        printf '%(%F %T)T %s%s\n' -1 "$prefix" "$line"
    done
}

function succeed_all {  # pid... → waits for every process, and fails when any did
    local pid failed=0
    for pid in "$@"; do
        wait "$pid" || failed=1
    done
    return $failed
}

function finish {  # → the deploy's total time, once it ends, successfully or not
    local status=$? elapsed
    elapsed=$(printf '%dm%02ds' $((SECONDS / 60)) $((SECONDS % 60)))
    if [ -n "${SWARM_TOKEN_FILE:-}" ]; then
        rm -f "$SWARM_TOKEN_FILE"
    fi
    if (( status == 0 )); then
        log "Deployed in $elapsed"
    else
        log "Deploy failed after $elapsed"
    fi
}
trap finish EXIT

# Before anything changes, on every host, even for a subset deploy. YAML results keep the package list readable.
export ANSIBLE_CALLBACK_RESULT_FORMAT=yaml ANSIBLE_CALLBACK_FORMAT_PRETTY=true
pids=()
labelled main playbook Sepal amazon-linux-release.yml &
pids+=($!)
labelled apps playbook SepalApps amazon-linux-release.yml &
pids+=($!)
labelled storage playbook SepalStorage amazon-linux-release.yml &
pids+=($!)
succeed_all "${pids[@]}"
unset ANSIBLE_CALLBACK_RESULT_FORMAT ANSIBLE_CALLBACK_FORMAT_PRETTY

WORKER_AMI_HASH=$(python3 worker-ami/worker_ami.py hash "$VERSION")
WORKER_AMI_VERSION=$(python3 worker-ami/worker_ami.py lookup "$WORKER_AMI_HASH")
if [ -z "$WORKER_AMI_VERSION" ]; then
    log "No worker AMI for build $VERSION (hash $WORKER_AMI_HASH): run provision first"
    exit 1
fi

log "Deploying Sepal on AWS [\
CONFIG_HOME: $CONFIG_HOME, \
VERSION: $VERSION, \
WORKER_AMI_VERSION: $WORKER_AMI_VERSION]"

export DOCKER_COMPOSE_VERSION=5.5.1

SUBSET_VARS=()
if [ ${#ONLY_MODULES[@]} -gt 0 ]; then
    MODULES_JSON=$(printf '{"module":"%s"},' "${ONLY_MODULES[@]}")
    SUBSET_VARS=(--extra-vars "{\"modules\":[${MODULES_JSON%,}],\"images\":[],\"start_monit\":false}")
fi

DEPLOY_VARS="env_file=$CONFIG_HOME/env config_home=$CONFIG_HOME version=$VERSION"
# The main host's swarm join token, for the apps and storage hosts
SWARM_TOKEN_FILE=$(mktemp)

# Prepare: every host at once. Nothing running changes, so a failure leaves the deployed release running.
pids=()
labelled main playbook Sepal deploy-prepare-sepal.yml \
    --extra-vars "$DEPLOY_VARS worker_ami_version=$WORKER_AMI_VERSION swarm_token_file=$SWARM_TOKEN_FILE" \
    "${SUBSET_VARS[@]}" &
pids+=($!)
if [ ${#ONLY_MODULES[@]} -eq 0 ]; then
    labelled apps playbook SepalApps deploy-prepare-sepal-apps.yml --extra-vars "$DEPLOY_VARS" &
    pids+=($!)
    labelled storage playbook SepalStorage deploy-prepare-sepal-storage.yml --extra-vars "$DEPLOY_VARS" &
    pids+=($!)
fi
succeed_all "${pids[@]}"

# Run: only containers change from here, on every host at once
pids=()
labelled main playbook Sepal deploy-run-sepal.yml "${SUBSET_VARS[@]}" &
pids+=($!)
if [ ${#ONLY_MODULES[@]} -eq 0 ]; then
    SWARM_TOKEN="$(cat "$SWARM_TOKEN_FILE")"
    labelled apps playbook SepalApps deploy-run-sepal-apps.yml --extra-vars "swarm_token=$SWARM_TOKEN" &
    pids+=($!)
    labelled storage playbook SepalStorage deploy-run-sepal-storage.yml --extra-vars "swarm_token=$SWARM_TOKEN" &
    pids+=($!)
fi
succeed_all "${pids[@]}"
# The gui last: its start makes the gateway tell browsers running another gui to reload, and their reload must find
# every other module back
labelled main playbook Sepal deploy-run-gui.yml --extra-vars "version=$VERSION" "${SUBSET_VARS[@]}"
