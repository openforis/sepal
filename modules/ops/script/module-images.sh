#!/usr/bin/env bash
# Sourced by build-and-push-images.sh. A module's source hash covers every repo path its image is
# built from, so an image tagged src-<hash> can stand in for a rebuild of the same sources.

MODULE_IMAGES_BUILD_SCRIPT=$(dirname "${BASH_SOURCE[0]}")/build-and-push-images.sh

# Prints the images the build script pushes, one per line: its "push <image>" lines, which the
# registry cleanup reads too.
function published_images {
    awk '$1 == "push" && NF == 2 {print $2}' "$MODULE_IMAGES_BUILD_SCRIPT"
}

# Prints the pushed images that building the module makes, one per line.
function module_images {
    local module=$1 image
    for image in $(published_images); do
        [[ $(image_module "$image") == "$module" ]] && echo "$image"
    done
}

# Prints the module whose compose file builds the image.
function image_module {
    case $1 in
        pgadmin) echo postgres ;;
        *) echo "$1" ;;
    esac
}

# Prints the repo paths the module's image is built from, one per line.
function module_inputs {
    local module=$1
    echo .dockerignore
    echo "modules/$module"
    case $module in
        email|user|storage|app-launcher|app-manager|user-assets|user-files|message|recipe|budget|\
        worker|gui|ceo-gateway|gee|gateway|ssh-gateway|task|task-manager|terminal|scene)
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
