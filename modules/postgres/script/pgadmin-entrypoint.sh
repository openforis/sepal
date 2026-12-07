#!/bin/sh
set -e

# Names each server after the deploy environment, so connections to test and prod are told apart
/venv/bin/python3 - /pgadmin4/servers.template.json "$PGADMIN_SERVER_JSON_FILE" <<'EOF'
import json, os, sys

template, target = sys.argv[1:]
with open(template) as f:
    config = json.load(f)
name = os.environ.get('DEPLOY_ENVIRONMENT')
if name:
    for server in config['Servers'].values():
        server['Name'] = name
with open(target, 'w') as f:
    json.dump(config, f, indent=4)
EOF

exec /entrypoint.sh "$@"
