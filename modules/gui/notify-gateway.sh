#!/bin/sh
# Runs from /docker-entrypoint.d/ in the nginx-unprivileged runtime image, before nginx starts, so it waits in the
# background for nginx to serve this gui's version, then tells the gateway once. The gateway reads the version from
# here. There is no retry: a gateway that is down reads the version itself when it starts.

(
    for _ in $(seq 60); do
        if wget -q -O /dev/null http://127.0.0.1/version.json; then
            wget -q -O /dev/null --post-data '' http://gateway/gui/started || true
            exit 0
        fi
        sleep 1
    done
) > /dev/null 2>&1 &
