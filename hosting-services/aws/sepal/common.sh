# shellcheck shell=bash
# Sourced by the deploy and provision scripts, which init their phase, build and environment: each line they print
# starts with its time and [phase], the script's phase (deploy, provision) or a step's (deploy/prepare). A step runs its
# jobs at once:
#
#   step deploy/prepare
#   job main playbook Sepal deploy-prepare-sepal.yml
#   job apps playbook SepalApps deploy-prepare-sepal-apps.yml
#   run

COMMON_SH=$(realpath "${BASH_SOURCE[0]}")

# Ansible colors only a terminal, and stamped and run pipe the playbooks. A terminal colors the times, and the
# result of a script, too.
if [ -t 1 ]; then
    export SEPAL_COLOR=true
fi
TIME_COLOR='' SUCCESS_COLOR='' FAILURE_COLOR='' COLOR_RESET=''
if [[ ${SEPAL_COLOR:-} == true ]]; then
    export ANSIBLE_FORCE_COLOR=true
    TIME_COLOR=$'\e[36m' SUCCESS_COLOR=$'\e[32m' FAILURE_COLOR=$'\e[31m' COLOR_RESET=$'\e[0m'
fi

# Not on sourcing: each job of a step sources this file too, in the environment the script exported
function init {  # phase version config_home → the script's phase, build and environment, run from this directory
    SEPAL_PHASE=$1
    export VERSION=$2 CONFIG_HOME=$3
    cd "$(dirname "$COMMON_SH")" || return
    # Export all in the environment's env file
    set -a
    source "$CONFIG_HOME/env"
    set +a
    export PRIVATE_KEY=$CONFIG_HOME/certificates/aws.pem
    export ANSIBLE_HOST_KEY_CHECKING=False
    export ANSIBLE_CONFIG=../ansible.cfg
}

# Resolving the hash reads the build's sandbox image from the registry: a missing image fails it
function find_worker_ami {  # → WORKER_AMI_HASH, the content hash of the build's worker AMI, and WORKER_AMI_VERSION,
                            # the build whose AMI has that content, if any
    WORKER_AMI_HASH=$(python3 worker-ami/worker_ami.py hash "$VERSION")
    # shellcheck disable=SC2034 # for the script
    WORKER_AMI_VERSION=$(python3 worker-ami/worker_ami.py lookup "$WORKER_AMI_HASH")
}

function playbook {  # type playbook [ansible-playbook option...] → the playbook run on the hosts of that type
    local type=$1 playbook=$2
    shift 2
    ansible-playbook "$playbook" -i "$(../inventory.sh "$type")" --private-key="$PRIVATE_KEY" "$@"
}

STEP_PHASE='' STEP_LABELS=() STEP_JOBS=()

function step {  # phase → a step in that phase, for job to add to and run to run
    STEP_PHASE=$1 STEP_LABELS=() STEP_JOBS=()
}

# A label's commands form one job, so they run one after the other, beside the jobs of the other labels. parallel
# splits a job at its line breaks: they are joined with && on one line.
function job {  # label command... → the command, labelled, added to the step
    local label=$1 command i
    printf -v command ' %q' "$@"
    for i in "${!STEP_LABELS[@]}"; do
        if [[ ${STEP_LABELS[i]} == "$label" ]]; then
            STEP_JOBS[i]+=" && labelled$command"
            return
        fi
    done
    STEP_LABELS+=("$label")
    STEP_JOBS+=("source $(printf %q "$COMMON_SH") && labelled$command")
}

# Each job runs in a process group of its own, out of reach of Ctrl-C: on Ctrl-C, parallel passes it on and waits for
# the jobs to stop, so an interrupted packer can still remove its builder instance. The jobs write their lines
# straight out (--ungroup), parallel printing none once stopping, and timed writes each line at once, so lines don't
# mix.
# SEPAL_SEQUENTIAL=true (bin/deploy --sequential) runs the jobs one after the other instead, in the order added,
# stopping at the first that fails.
function run {  # → the step's jobs run at once, each output line as it comes; fails once all end, if any did
    local schedule=(--jobs 0 --halt never)
    if [[ ${SEPAL_SEQUENTIAL:-} == true ]]; then
        schedule=(--jobs 1 --halt 'soon,fail=1')
    fi
    SEPAL_PHASE=$STEP_PHASE parallel --will-cite "${schedule[@]}" --ungroup --termseq INT,600000,TERM,5000,KILL,25 \
        ::: "${STEP_JOBS[@]}"
}

function labelled {  # label command... → the command, each line of its output prefixed with the time and the label
    local label=$1 status=0
    shift
    # A script it runs that stamps its own lines leaves them to this one
    (set -o pipefail; SEPAL_TIMED=true "$@" 2>&1 | timed "[$label] ") || status=$?
    # Left running, the other jobs would otherwise go on with no sign the script is about to stop
    if (( status != 0 )) && [[ ${SEPAL_SEQUENTIAL:-} == true ]]; then
        log "[$label] Failed"
    elif (( status != 0 )); then
        log "[$label] Failed: stopping once the rest of this step ends"
    fi
    return $status
}

function stamped {  # command... → the command, each line of its output prefixed with the time
    (set -o pipefail; SEPAL_TIMED=true "$@" 2>&1 | timed)
}

function log {  # message → the message, prefixed with the time
    echo "$1" | timed
}

function timed {  # [prefix] → each line of the input, prefixed with the time, the phase and the prefix, as it comes
    local prefix=${SEPAL_PHASE:+[$SEPAL_PHASE] }${1:-} line
    # Outlives Ctrl-C, to print what the interrupted command says until it ends
    trap '' INT
    if [[ ${SEPAL_TIMED:-} == true ]]; then
        cat
        return
    fi
    while IFS= read -r line || [[ -n $line ]]; do
        printf '%s%(%F %T)T%s %s%s\n' "$TIME_COLOR" -1 "$COLOR_RESET" "$prefix" "$line"
    done
}

function report_time {  # status success failure → the script's time so far, after the message its exit status picks
    local elapsed
    elapsed=$(printf '%dm%02ds' $((SECONDS / 60)) $((SECONDS % 60)))
    if (( $1 == 0 )); then
        log "$SUCCESS_COLOR$2 in $elapsed$COLOR_RESET"
    else
        log "$FAILURE_COLOR$3 after $elapsed$COLOR_RESET"
    fi
}
