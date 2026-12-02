#!/usr/bin/env bash
set -e

source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
trap 'report_time $? Provisioned "Provision failed"' EXIT
init provision "$1" "$2"

export AWS_MAX_ATTEMPTS=150
export AWS_POLL_DELAY_SECONDS=60

LOCAL_IP_ADDRESS=$(curl -s api.ipify.org)
PROVISION_VARS="env_file=$CONFIG_HOME/env local_ip_address=$LOCAL_IP_ADDRESS"

# Before any playbook runs, so a missing image or unreachable registry touches no host
find_worker_ami

log "Provisioning Sepal on AWS [\
CONFIG_HOME: $CONFIG_HOME, \
VERSION: $VERSION, \
LOCAL_IP_ADDRESS: $LOCAL_IP_ADDRESS]"
if [ -n "$WORKER_AMI_VERSION" ]; then
    log "Reusing worker AMI $WORKER_AMI_VERSION (hash $WORKER_AMI_HASH)"
fi

# The security groups every instance joins
stamped playbook Sepal provision-common.yml --extra-vars "$PROVISION_VARS"

# Every instance at once, each mounting its volumes once it runs, and the worker AMI beside them, on an instance of
# its own. The instance playbooks run locally, against AWS.
step provision
job main playbook Sepal provision-sepal.yml --extra-vars "$PROVISION_VARS"
job main playbook Sepal mount-ebs.yml --extra-vars "env_file=$CONFIG_HOME/env"
job storage playbook Sepal provision-sepal-storage.yml --extra-vars "$PROVISION_VARS"
job storage playbook SepalStorage mount-ebs-storage.yml
job apps playbook Sepal provision-sepal-apps.yml --extra-vars "$PROVISION_VARS"
if [ -z "$WORKER_AMI_VERSION" ]; then
    job ami ./build-worker-ami.sh "$VERSION" "$CONFIG_HOME"
fi
run

# Once every instance runs: the EFS security group admits the Sepal and Sepal-Storage groups, and configure-efs mounts
# EFS through it
step provision
job main playbook Sepal provision-security-groups.yml --extra-vars "$PROVISION_VARS"
job main playbook Sepal configure-efs.yml --extra-vars "env_file=$CONFIG_HOME/env"
run
