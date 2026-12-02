# shellcheck shell=bash
# Sourced by the deploy and provision scripts: each line they print starts with its time and [phase], the phase the
# script exports as SEPAL_PHASE (deploy, provision) or sets for a step (deploy/prepare), and in_parallel runs commands
# at once

COMMON_SH=$(realpath "${BASH_SOURCE[0]}")

# Ansible colors only a terminal, and stamped and in_parallel pipe the playbooks. A terminal colors the times, and the
# result of a script, too.
if [ -t 1 ]; then
    export SEPAL_COLOR=true
fi
TIME_COLOR='' SUCCESS_COLOR='' FAILURE_COLOR='' COLOR_RESET=''
if [[ ${SEPAL_COLOR:-} == true ]]; then
    export ANSIBLE_FORCE_COLOR=true
    TIME_COLOR=$'\e[36m' SUCCESS_COLOR=$'\e[32m' FAILURE_COLOR=$'\e[31m' COLOR_RESET=$'\e[0m'
fi

function playbook {  # type playbook [ansible-playbook option...] → the playbook run on the hosts of that type
    local type=$1 playbook=$2
    shift 2
    ansible-playbook "$playbook" -i "$(../inventory.sh "$type")" --private-key="$PRIVATE_KEY" "$@"
}

# Each job runs in a process group of its own, out of reach of Ctrl-C: on Ctrl-C, parallel passes it on and waits for
# the jobs to stop, so an interrupted packer can still remove its builder instance. The jobs write their lines
# straight out (--ungroup), parallel printing none once stopping, and timed writes each line at once, so lines don't
# mix.
# SEPAL_SEQUENTIAL=true (bin/deploy --sequential) runs the jobs one after the other instead, in the order given,
# stopping at the first that fails.
function in_parallel {  # job... → the jobs run at once, each output line as it comes; fails once all end, if any did
    local schedule=(--jobs 0 --halt never)
    if [[ ${SEPAL_SEQUENTIAL:-} == true ]]; then
        schedule=(--jobs 1 --halt 'soon,fail=1')
    fi
    parallel --will-cite "${schedule[@]}" --ungroup --termseq INT,600000,TERM,5000,KILL,25 ::: "$@"
}

# parallel splits a job at its line breaks: join jobs with && on one line
function job {  # label command... → a job for in_parallel: the command, labelled
    local command
    printf -v command ' %q' "$@"
    echo "source $(printf %q "$COMMON_SH") && labelled$command"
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
