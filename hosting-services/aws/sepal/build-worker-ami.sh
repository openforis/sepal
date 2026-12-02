#!/usr/bin/env bash
set -e

source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
trap 'report_time $? "Built the worker AMI" "Worker AMI build failed"' EXIT
init provision "$1" "$2"

# Packer replaces an AMI of the same name, and the worker keeps launching from the AMI id it resolved
# at startup: rebuilding the current AMI under its own build would break every launch until a restart.
find_worker_ami
if [ "$WORKER_AMI_VERSION" = "$VERSION" ]; then
    log "The worker AMI of build $VERSION is the current one for its content. Rebuild it under a newer build,"
    log "then deploy that build so the worker switches to it."
    exit 1
fi

log "Building worker AMI [\
VERSION: $VERSION, \
CONTENT_HASH: $WORKER_AMI_HASH]"

export AWS_MAX_ATTEMPTS=150
export AWS_POLL_DELAY_SECONDS=60

stamped packer build \
  --var AWS_ACCESS_KEY_ID="$AWS_ACCESS_KEY_ID" \
  --var AWS_SECRET_ACCESS_KEY="$AWS_SECRET_ACCESS_KEY" \
  --var AWS_REGION="$AWS_REGION" \
  --var AWS_WORKER_AMI="$AWS_WORKER_AMI" \
  --var VERSION="$VERSION" \
  --var CONFIG_HOME="$CONFIG_HOME" \
  --var CONTENT_HASH="$WORKER_AMI_HASH" \
  worker-ami/packer.json
