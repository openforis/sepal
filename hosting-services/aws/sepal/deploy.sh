#!/usr/bin/env bash
set -e

export VERSION=$1
export CONFIG_HOME=$2
# Optional: deploy only these main host modules, leave monit stopped and skip the apps and storage hosts
ONLY_MODULES=("${@:3}")
export PRIVATE_KEY=$CONFIG_HOME/certificates/aws.pem
cd "$( dirname "${BASH_SOURCE[0]}" )"
export SEPAL_PHASE=deploy
source common.sh
export AWS_COMMON=$(realpath -m "${AWS_COMMON:-$CONFIG_HOME/../aws-common}")

# Export all in the environment's env file, and in the aws-common/env all environments share
set -a
source $CONFIG_HOME/env
source $AWS_COMMON/env
set +a

export ANSIBLE_HOST_KEY_CHECKING=False
export ANSIBLE_CONFIG=../ansible.cfg

function finish {  # → the deploy's total time, once it ends, successfully or not
    local status=$?
    if [ -n "${SWARM_TOKEN_FILE:-}" ]; then
        rm -f "$SWARM_TOKEN_FILE"
    fi
    report_time $status Deployed "Deploy failed"
}
trap finish EXIT

# Before anything changes, on every host, even for a subset deploy. YAML results keep the package list readable.
export ANSIBLE_CALLBACK_RESULT_FORMAT=yaml ANSIBLE_CALLBACK_FORMAT_PRETTY=true
in_parallel \
    "$(job main playbook Sepal amazon-linux-release.yml)" \
    "$(job apps playbook SepalApps amazon-linux-release.yml)" \
    "$(job storage playbook SepalStorage amazon-linux-release.yml)"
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
jobs=("$(job main playbook Sepal deploy-prepare-sepal.yml \
    --extra-vars "$DEPLOY_VARS worker_ami_version=$WORKER_AMI_VERSION swarm_token_file=$SWARM_TOKEN_FILE" \
    "${SUBSET_VARS[@]}")")
if [ ${#ONLY_MODULES[@]} -eq 0 ]; then
    jobs+=("$(job apps playbook SepalApps deploy-prepare-sepal-apps.yml --extra-vars "$DEPLOY_VARS")")
    jobs+=("$(job storage playbook SepalStorage deploy-prepare-sepal-storage.yml --extra-vars "$DEPLOY_VARS")")
fi
SEPAL_PHASE=deploy/prepare in_parallel "${jobs[@]}"

# Run: only containers change from here, on every host at once
jobs=("$(job main playbook Sepal deploy-run-sepal.yml "${SUBSET_VARS[@]}")")
if [ ${#ONLY_MODULES[@]} -eq 0 ]; then
    SWARM_TOKEN="$(cat "$SWARM_TOKEN_FILE")"
    jobs+=("$(job apps playbook SepalApps deploy-run-sepal-apps.yml --extra-vars "swarm_token=$SWARM_TOKEN")")
    jobs+=("$(job storage playbook SepalStorage deploy-run-sepal-storage.yml --extra-vars "swarm_token=$SWARM_TOKEN")")
fi
SEPAL_PHASE=deploy/run in_parallel "${jobs[@]}"
# The gui last: its start makes the gateway tell browsers running another gui to reload, and their reload must find
# every other module back
SEPAL_PHASE=deploy/run labelled main playbook Sepal deploy-run-gui.yml --extra-vars "version=$VERSION" "${SUBSET_VARS[@]}"
