#!/bin/bash
set -e
echo
echo "************************************"
echo "*** Installing misc python tools ***"
echo "************************************"
export GDAL_VERSION=$(gdal-config --version)
export NUMPY_VERSION=$(uv pip show numpy|grep 'Version: ' | cut -c10-)

function template {
    local template=$1
    local destination=$2
    envsubst < $template > $destination
}

template /config/requirements.txt /tmp/requirements.txt

uv pip install --system -r /tmp/requirements.txt

# [SECURITY] Patch virtualenv (CVE-2026-115586) without changing the scientific stack's packaging pin.
UV_TOOL_DIR=/opt/uv-tools UV_TOOL_BIN_DIR=/usr/local/bin \
    uv tool install --python /usr/bin/python3 --with 'virtualenv>=21.14.13' --with-executables-from virtualenv pre-commit
