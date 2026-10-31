#!/usr/bin/env bash
# Sourced by build-and-push-images.sh. A module's source hash covers every repo path its image is
# built from, so an image tagged src-<hash> can stand in for a rebuild of the same sources.

# The modules whose images are pushed to the registry, in the order they are published.
# shellcheck disable=SC2034 # used by the scripts that source this file
PUBLISHED_MODULES=(
    logger email backup rabbitmq user storage user-storage-backup app-launcher app-manager
    user-assets user-files message recipe budget worker gui ceo-gateway mysql mysql-backup gee
    gateway ssh-gateway sandbox task task-manager terminal caddy scene-metadata
)

# Prints the repo paths the module's image is built from, one per line.
function module_inputs {
    local module=$1
    echo .dockerignore
    echo "modules/$module"
    case $module in
        email|user|storage|app-launcher|app-manager|user-assets|user-files|message|recipe|budget|\
        worker|gui|ceo-gateway|gee|gateway|ssh-gateway|task|task-manager|terminal|scene-metadata)
            echo lib/js/shared ;;
    esac
    case $module in
        gee) echo lib/js/ee ;;
        sandbox|task) echo lib/python ;;
    esac
    case $module in
        app-manager|sandbox) echo modules/sandbox-base ;;
    esac
}

# Prints the sha256 of the module's inputs as committed at HEAD of the current work tree.
function source_hash {
    local inputs path tree lines=''
    mapfile -t inputs < <(module_inputs "$1")
    for path in "${inputs[@]}"; do
        if ! tree=$(git rev-parse --verify --quiet "HEAD:$path"); then
            echo "source_hash: $path does not exist at HEAD" >&2
            return 1
        fi
        lines+="$path $tree"$'\n'
    done
    printf '%s' "$lines" | sha256sum | cut -d' ' -f1
}
