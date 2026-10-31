#!/usr/bin/env python3
"""Pins module images to the registry digest of their build tag.

  images.py env <version> <name>...   prints one <NAME>_IMAGE=<host>/openforis/<name>@<digest> line per name

An image whose content did not change between builds has the same digest, so compose leaves its
container running. Configuration comes from the environment the calling script sources from
$CONFIG_HOME/env.
"""
import os
import sys

MANIFEST_TYPES = [
    'application/vnd.docker.distribution.manifest.v2+json',
    'application/vnd.docker.distribution.manifest.list.v2+json',
    'application/vnd.oci.image.manifest.v1+json',
    'application/vnd.oci.image.index.v1+json',
]


class ImagesError(Exception):
    pass


def main(argv, env, fetch_digest=None):
    if len(argv) < 4 or argv[1] != 'env':
        sys.exit(__doc__)
    version, names = argv[2], argv[3:]
    try:
        fetch_digest = fetch_digest or registry_digest_fetcher(
            env['DOCKER_REGISTRY_HOST'], env['DOCKER_REGISTRY_USERNAME'], env['DOCKER_REGISTRY_PASSWORD'])
        for line in env_lines(version, names, fetch_digest=fetch_digest, registry_host=env['DOCKER_REGISTRY_HOST']):
            print(line)
    except ImagesError as e:
        sys.exit(f'Error: {e}')


def env_name(name):
    return name.upper().replace('-', '_') + '_IMAGE'


def env_lines(version, names, *, fetch_digest, registry_host):
    return [
        f'{env_name(name)}={registry_host}/openforis/{name}@{fetch_digest(name, version)}'
        for name in names
    ]


def registry_digest_fetcher(host, username, password):
    import requests

    def fetch_digest(name, reference):
        url = f'https://{host}/v2/openforis/{name}/manifests/{reference}'
        try:
            response = requests.head(
                url, auth=(username, password), headers={'Accept': ', '.join(MANIFEST_TYPES)}, timeout=60)
        except requests.RequestException as e:
            raise ImagesError(f'Cannot reach registry {host}: {e}')
        if response.status_code == 404:
            raise ImagesError(f'{host}/openforis/{name}:{reference} is not in the registry')
        if response.status_code != 200:
            raise ImagesError(f'Registry {host} answered HTTP {response.status_code} for openforis/{name}:{reference}')
        return response.headers['Docker-Content-Digest']

    return fetch_digest


if __name__ == '__main__':
    main(sys.argv, os.environ)
