#!/usr/bin/env bash
set -e

export VERSION=$1
export CONFIG_HOME=$2
export PRIVATE_KEY=$CONFIG_HOME/certificates/aws.pem
export LOCAL_IP_ADDRESS=$(curl -s api.ipify.org)

# Export all in env file
set -a
source $CONFIG_HOME/env
set +a

cd "$( dirname "${BASH_SOURCE[0]}" )"
export SEPAL_PHASE=provision
source common.sh
trap 'report_time $? Provisioned "Provision failed"' EXIT

# Resolved before any playbook runs, so a missing image or unreachable registry touches no host
WORKER_AMI_HASH=$(python3 worker-ami/worker_ami.py hash "$VERSION")

log "Provisioning Sepal on AWS [\
CONFIG_HOME: $CONFIG_HOME, \
VERSION: $VERSION, \
LOCAL_IP_ADDRESS: $LOCAL_IP_ADDRESS]"

export ANSIBLE_HOST_KEY_CHECKING=False
export ANSIBLE_CONFIG=../ansible.cfg
export AWS_MAX_ATTEMPTS=150
export AWS_POLL_DELAY_SECONDS=60

# KEEP_SHARED_RULES=true provisions beside hosts still serving users: the Sandbox and Sepal-Apps security groups only
# gain rules and the apps record stays, so the current hosts keep their access until the switch
SHARED_RULES="keep_shared_rules=${KEEP_SHARED_RULES:-false}"
PROVISION_VARS="env_file=$CONFIG_HOME/env local_ip_address=$LOCAL_IP_ADDRESS"

WORKER_AMI_VERSION=$(python3 worker-ami/worker_ami.py lookup "$WORKER_AMI_HASH")
if [ -n "$WORKER_AMI_VERSION" ]; then
    log "Reusing worker AMI $WORKER_AMI_VERSION (hash $WORKER_AMI_HASH)"
fi

# The security groups every instance joins
stamped playbook Sepal provision-common.yml --extra-vars "$PROVISION_VARS"

# Every instance at once, each mounting its volumes once it runs, and the worker AMI beside them, on an instance of
# its own. The instance playbooks run locally, against AWS.
main_instance=$(job main playbook Sepal provision-sepal.yml --extra-vars "$PROVISION_VARS")
main_volumes=$(job main playbook Sepal mount-ebs.yml --extra-vars "env_file=$CONFIG_HOME/env")
storage_instance=$(job storage playbook Sepal provision-sepal-storage.yml --extra-vars "$PROVISION_VARS")
storage_volumes=$(job storage playbook SepalStorage mount-ebs-storage.yml)
apps_instance=$(job apps playbook Sepal provision-sepal-apps.yml --extra-vars "$PROVISION_VARS $SHARED_RULES")
jobs=("$main_instance && $main_volumes" "$storage_instance && $storage_volumes" "$apps_instance")
if [ -z "$WORKER_AMI_VERSION" ]; then
    jobs+=("$(job ami ./build-worker-ami.sh "$VERSION" "$CONFIG_HOME")")
fi
in_parallel "${jobs[@]}"

# Once every instance runs: the EFS security group admits the Sepal and Sepal-Storage groups, and configure-efs mounts
# EFS through it
labelled main playbook Sepal provision-security-groups.yml --extra-vars "$PROVISION_VARS $SHARED_RULES"
labelled main playbook Sepal configure-efs.yml --extra-vars "env_file=$CONFIG_HOME/env"
