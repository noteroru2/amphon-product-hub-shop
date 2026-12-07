from pathlib import Path
import argparse
import hashlib
import json
import os
import secrets
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent
NODE = 'docker.io/library/node@sha256:7702d8aa4d5910871692af4480eb3ba86f23047a6417a44d857d06c95d060d3f'
POSTGRES = 'docker.io/library/postgres@sha256:00bc86618629af00d2937fdc5a5d63db3ff8450acf52f0636ec813c7f4902929'
DOCKER = ['docker', '--host', 'unix:///var/run/docker.sock']
INPUTS = {
    'fixtures/rank-ledger-base.sql': '7378247d830e44c9c2c6748b6f850eb7594eef0dc6e8906c8d1bd1b2b6792408',
    'fixtures/rank-ledger-unstable.sql': '29cae3332967c480cef36c3c0ae393f261461c606420e2e7a638a7fbbaeb820f',
    'fixtures/rank-ledger-bangkok.sql': '355cad5fdaa56155d6812f54f0c6ee650837e43bca633082a6bb135477796d1d',
    'fixtures/rank-ledger-acl.sql': '15d59e5a70d74eddd1aebee4b6f5dd63a23f083b34284376c2523aea4b0f3057',
    'package-lock.json': 'dababa47dc92977da223f7d7c9b341560018c6110e39e5b94f56f14f315a475b',
    'package.json': 'cfd8dd58c474ae9d5bef5f15dfcb04de908103cf0dbf0bacbfcb1948d91f5af1',
    'pg-rank-transport.mjs': '547b5715858616e9e2ed81a70d94d5109edd79cbad8a3b51e337f3376691e019',
    'rank-writer-server-draft.mjs': '4e15b561959b8594a5c7f1477224c01ef07ad3ba13393d3fa921d0a3e88c30cb',
    'runtime-acceptance.mjs': 'cffe56e19bfd9c22cd5ec3d44e8fdda61ba853378f94a52996c956efb096683a',
    'rank-import-recovery.mjs': '554061e194baa4a2e60c3afe8a2206bfaad337ea7bec71b6b5c8c1afd9bec44e',
    'transaction-plan.mjs': '28722e804871cbf534cdaf00f6071d38e01a33af0e4258de33732c2bb9f6dd7a',
    'rank-time.mjs': '618f6cbebfe022c7bb386224d5bfc9c46c104e6d0fdcfbd76c257bb8bd0888ce',
    'rank-project-registration.json': 'a7c1f74c27ab62b9be75b485933a8e94df5a970ff0f5c59eece10682ce6b6e3b',
}


def docker(*args, body=None, timeout=35):
    return subprocess.run(
        [*DOCKER, *args], input=body, capture_output=True, check=True,
        timeout=timeout,
    ).stdout


def validate_inputs():
    for path, expected in INPUTS.items():
        actual = hashlib.sha256((HERE / path).read_bytes()).hexdigest()
        if actual != expected:
            raise RuntimeError(f'Sealed input mismatch: {path}')
    lock = json.loads((HERE / 'package-lock.json').read_text())
    if lock['packages']['node_modules/pg']['version'] != '8.23.1':
        raise RuntimeError('Unexpected pg version')


def require_hosted_runner():
    if (sys.platform != 'linux' or os.environ.get('GITHUB_ACTIONS') != 'true'
            or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted'
            or os.environ.get('GITHUB_EVENT_NAME') != 'workflow_dispatch'
            or os.environ.get('GITHUB_REPOSITORY') != 'noteroru2/amphon-product-hub-shop'):
        raise RuntimeError('Requires the approved manual GitHub-hosted job')


def prepare():
    docker('pull', NODE, timeout=150)
    docker('pull', POSTGRES, timeout=150)
    docker('run', '--rm', '--pull=never', '--user', f'{os.getuid()}:{os.getgid()}',
           '-e', 'HOME=/tmp', '--mount', f'type=bind,source={HERE},target=/work',
           '-w', '/work', NODE, 'npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund',
           '--registry=https://registry.npmjs.org', '--fetch-retries=0', timeout=100)


def acceptance():
    name = 'r6-hosted-synthetic-' + secrets.token_hex(8)
    docker('run', '--rm', '-d', '--pull=never', '--network', 'none', '--name', name,
           '--label', 'com.example.rank-lab=synthetic', '-e', 'POSTGRES_PASSWORD=synthetic-only',
           '-e', 'POSTGRES_DB=synthetic_rank_lab', POSTGRES)

    def sql(statement):
        return docker('exec', '-i', name, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1',
                      '-h', '/var/run/postgresql', '-U', 'postgres', '-d', 'synthetic_rank_lab',
                      body=statement.encode()).decode().strip()

    try:
        [actual] = json.loads(docker('inspect', name))
        host = actual['HostConfig']
        if (host['NetworkMode'] != 'none' or host['PortBindings']
                or any(m['Type'] == 'bind' for m in actual['Mounts'])):
            raise RuntimeError('Synthetic database isolation guard failed')

        for _ in range(25):
            if b'init process complete' in docker('logs', name):
                try:
                    identity = sql("select current_setting('server_version_num') || ':' || current_database();")
                    if identity == '170006:synthetic_rank_lab':
                        break
                except subprocess.CalledProcessError:
                    pass
            time.sleep(1)
        else:
            raise RuntimeError('Synthetic PostgreSQL readiness timeout')

        sql("CREATE ROLE lab_anon NOLOGIN; CREATE ROLE lab_authenticated NOLOGIN; "
            "CREATE ROLE lab_gateway NOLOGIN NOINHERIT; CREATE ROLE lab_legacy_writer NOLOGIN BYPASSRLS; "
            "CREATE TABLE public.lab_sites(id text primary key); "
            "INSERT INTO public.lab_sites VALUES ('lab-site-01');")
        for fixture in [f for f in INPUTS if f.startswith('fixtures/')]:
            sql((HERE / fixture).read_text(encoding='utf-8-sig'))
        sql("CREATE ROLE lab_rank_writer_login LOGIN NOINHERIT PASSWORD 'synthetic-local-rank'; "
            "GRANT lab_rank_writer TO lab_rank_writer_login WITH INHERIT FALSE, SET TRUE, ADMIN FALSE;")
        result = json.loads(docker('run', '--rm', '--pull=never', '--network', 'container:' + name,
                                   '--mount', f'type=bind,source={HERE},target=/work,readonly',
                                   '-w', '/work', NODE, 'node', 'runtime-acceptance.mjs', timeout=70))
        print(json.dumps(result, indent=2))
        if result['status'] != 'PASS':
            raise RuntimeError('Synthetic suite failed')
    finally:
        docker('stop', '--time', '2', name)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    phases = parser.add_mutually_exclusive_group(required=True)
    for mode in ('preflight', 'prepare', 'acceptance'):
        phases.add_argument('--' + mode, action='store_true')
    args = parser.parse_args()
    validate_inputs()
    if args.preflight:
        print(f'{len(INPUTS)} sealed inputs verified')
    else:
        require_hosted_runner()
        (prepare if args.prepare else acceptance)()
