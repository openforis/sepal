#!/usr/bin/env bash
set -e

source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
init deploy "$1" "$2"

# Export all in the aws-common/env all environments share
export AWS_COMMON=${AWS_COMMON:-$CONFIG_HOME/../aws-common}
set -a
source "$AWS_COMMON/env"
set +a

export DOCKER_COMPOSE_VERSION=5.5.1

DEPLOY_VARS="env_file=$CONFIG_HOME/env config_home=$CONFIG_HOME version=$VERSION"
SWARM_TOKEN_FILE=$(mktemp)

find_worker_ami
if [ -z "$WORKER_AMI_VERSION" ]; then
    log "No worker AMI for build $VERSION (hash $WORKER_AMI_HASH): run provision first"
    exit 1
fi

function finish {
    local status=$?
    rm -f "$SWARM_TOKEN_FILE"
    report_time $status Deployed "Deploy failed"
}
trap finish EXIT

log "Deploying Sepal on AWS [\
CONFIG_HOME: $CONFIG_HOME, \
VERSION: $VERSION, \
WORKER_AMI_VERSION: $WORKER_AMI_VERSION]"

# Before anything changes, on every host. YAML results keep the package list readable.
step deploy
job main playbook Sepal amazon-linux-release.yml
job apps playbook SepalApps amazon-linux-release.yml
job storage playbook SepalStorage amazon-linux-release.yml
ANSIBLE_CALLBACK_RESULT_FORMAT=yaml ANSIBLE_CALLBACK_FORMAT_PRETTY=true run

# Prepare
step deploy/prepare
job main playbook Sepal deploy-prepare-sepal.yml \
    --extra-vars "$DEPLOY_VARS worker_ami_version=$WORKER_AMI_VERSION swarm_token_file=$SWARM_TOKEN_FILE"
job apps playbook SepalApps deploy-prepare-sepal-apps.yml --extra-vars "$DEPLOY_VARS"
job storage playbook SepalStorage deploy-prepare-sepal-storage.yml --extra-vars "$DEPLOY_VARS"
run

# Run modules (except gui)
step deploy/run
job main playbook Sepal deploy-run-sepal.yml
job apps playbook SepalApps deploy-run-sepal-apps.yml --extra-vars "swarm_token=$(cat "$SWARM_TOKEN_FILE")"
job storage playbook SepalStorage deploy-run-sepal-storage.yml --extra-vars "swarm_token=$(cat "$SWARM_TOKEN_FILE")"
run

# Run gui
step deploy/run
job main playbook Sepal deploy-run-gui.yml --extra-vars "version=$VERSION"
run
