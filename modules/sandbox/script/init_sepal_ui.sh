#!/bin/bash
set -e

apt-get remove -y python3-blinker # We have conflicts with debian packages
uv pip install --system -r /script/requirements.txt
