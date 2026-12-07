"""Fingerprint Jenkins test inputs and keep a shared history of passes."""

import hashlib
import json
import os
import sqlite3
import subprocess
import sys
from contextlib import closing
from pathlib import Path


def fingerprint(run_args):
    config = json.load(sys.stdin)
    services = config['services']
    images = sorted({service['image'] for service in services.values()})
    inspected = subprocess.check_output(
        ['docker', 'image', 'inspect', '--format', '{{.Id}}', *images],
        text=True,
    )
    image_ids = dict(zip(images, inspected.splitlines()))
    for service in services.values():
        service['image'] = image_ids[service['image']]
        service.pop('build', None)

    # Compose retains top-level YAML extensions even when they are unrelated to the selected services.
    runtime = {name: value for name, value in config.items() if not name.startswith('x-')}
    inputs = json.dumps([run_args, runtime], sort_keys=True)
    return hashlib.sha256(inputs.encode()).hexdigest()


def contains(path, suite, digest):
    try:
        path = path.resolve()
        if not os.access(path, os.W_OK) or not os.access(path.parent, os.W_OK | os.X_OK):
            return False
        with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as db:
            return db.execute(
                'SELECT 1 FROM passes WHERE suite = ? AND fingerprint = ?', (suite, digest)
            ).fetchone() is not None
    except (OSError, sqlite3.Error):
        return False


def record(path, suite, digest):
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS passes (
            suite TEXT NOT NULL,
            fingerprint BLOB NOT NULL,
            PRIMARY KEY (suite, fingerprint)
        ) WITHOUT ROWID""")
        db.execute('INSERT OR IGNORE INTO passes VALUES (?, ?)', (suite, digest))


def discard(path, suite, digest):
    if path.exists():
        with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=rw', uri=True)) as db, db:
            db.execute('DELETE FROM passes WHERE suite = ? AND fingerprint = ?', (suite, digest))


def main():
    command, *args = sys.argv[1:]
    if command == 'fingerprint':
        print(fingerprint(args))
        return 0

    filename, suite, fingerprint_hex = args
    path = Path(filename)
    digest = bytes.fromhex(fingerprint_hex)
    if command == 'contains':
        return 0 if contains(path, suite, digest) else 1
    if command == 'record':
        record(path, suite, digest)
        return 0
    if command == 'discard':
        discard(path, suite, digest)
        return 0
    raise ValueError(f'Unknown test cache command {command}')


if __name__ == '__main__':
    sys.exit(main())
