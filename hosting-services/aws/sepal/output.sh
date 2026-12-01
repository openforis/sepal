# shellcheck shell=bash
# Sourced by the deploy and provision scripts: each line they print starts with its time

# Ansible colors only a terminal, and stamped pipes the playbooks. The times are cyan on a terminal too.
TIME_COLOR='' TIME_RESET=''
if [ -t 1 ]; then
    export ANSIBLE_FORCE_COLOR=true
    TIME_COLOR=$'\e[36m' TIME_RESET=$'\e[0m'
fi

function stamped {  # command... → the command, each line of its output prefixed with the time
    (set -o pipefail; "$@" 2>&1 | timed)
}

function log {  # message → the message, prefixed with the time
    echo "$1" | timed
}

function timed {  # [prefix] → each line of the input, prefixed with the time and the prefix, as it comes
    local prefix=${1:-} line
    while IFS= read -r line || [[ -n $line ]]; do
        printf '%s%(%F %T)T%s %s%s\n' "$TIME_COLOR" -1 "$TIME_RESET" "$prefix" "$line"
    done
}

function report_time {  # status success failure → the script's time so far, after the message its exit status picks
    local elapsed
    elapsed=$(printf '%dm%02ds' $((SECONDS / 60)) $((SECONDS % 60)))
    if (( $1 == 0 )); then
        log "$2 in $elapsed"
    else
        log "$3 after $elapsed"
    fi
}
