"""Exercise the Compose service with temporary, synthetic inputs only (Python 3.9+)."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import uuid

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / 'tests/python')]
from lab import cabinet, iso


def check(condition, message):
    if not condition:
        raise AssertionError(message)


def exercise(folder, media):
    project = 'xgame-test-' + uuid.uuid4().hex[:12]
    command = ['docker', 'compose', '-p', project, '-f', 'compose.yml']
    env = dict(os.environ, XGAME_PORT='0', XGAME_USER='1000:1000')
    for key in ('DATA', 'AUDIO', 'SAVES'):
        path = folder / key
        path.mkdir()
        path.chmod(0o755)
        env['XGAME_' + key + '_DIR'] = str(path)

    def compose(*args, **opts):
        return subprocess.run(command + list(args), cwd=ROOT, env=env, text=True, **opts)

    data = cabinet()
    source = folder / 'DATA' / ('disc.iso' if media == 'iso' else 'DATA1.CAB')
    source.write_bytes(iso(data) if media == 'iso' else data)
    (folder / 'AUDIO/Track02.wav').write_bytes(b'0123456789')
    (folder / 'SAVES/Lab_0.sav').write_bytes(b'synthetic save')
    for entry in folder.glob('*/*'):
        entry.chmod(0o644)

    try:
        compose('build', check=True)
        # The production image must reject our fake disc before any test override.
        result = compose('run', '--rm', '--no-deps', 'xgame', '--check', capture_output=True)
        check(result.returncode != 0 and 'Unsupported XGame Disc 1 size' in result.stderr,
              'Expected the image to reject the synthetic archive. ' + result.stderr)

        # Change just the expected size and digest in a disposable, read-only bind.
        # The image, entrypoint, command, and repository sources stay untouched.
        fixture = folder / 'disc.py'
        fixture.write_bytes((ROOT / 'disc.py').read_bytes() +
                            ('\nLENGTH = %d\nDIGEST = %r\n' %
                             (len(data), hashlib.sha256(data).hexdigest())).encode('ascii'))
        fixture.chmod(0o644)
        overlay = folder / 'fixture.yml'
        overlay.write_text(json.dumps({'services': {'xgame': {
            'volumes': [str(fixture) + ':/app/disc.py:ro']}}}), encoding='utf-8')
        command.extend(['-f', str(overlay)])
        compose('up', '--no-build', '--wait', '--wait-timeout', '90', check=True)
        ids = compose('ps', '-q', check=True, capture_output=True).stdout.split()
        check(len(ids) == 1, 'Expected a single running container')
        container = json.loads(subprocess.check_output(['docker', 'inspect', ids[0]]))[0]
        mounts = {v['Destination']: v['RW'] for v in container['Mounts']}
        check(container['HostConfig']['ReadonlyRootfs'] and
              all(mounts.get('/app/' + d) is False for d in ('data', 'CD-DA', 'saves')),
              'Expected read-only filesystem and inputs')
        # Inspect the built image without either the fixture or the media mounts.
        subprocess.run(['docker', 'run', '--rm', '--network', 'none', '--read-only',
                        '--entrypoint', 'python3', container['Image'], '-B', '-c',
                        "import os; assert os.getuid() != 0; "
                        "assert not any(os.listdir(d) for d in ('data', 'CD-DA', 'saves'))"],
                       check=True)
        endpoint = compose('port', 'xgame', '19898', check=True, capture_output=True).stdout.strip()
        check(endpoint.startswith('127.0.0.1:'), 'Port must be local only')

        def request(path, code=200, **headers):
            conn = http.client.HTTPConnection(endpoint, timeout=5)
            try:
                conn.request('GET', path, headers=headers)
                response = conn.getresponse()
                check(response.status == code, '%s returned %s' % (path, response.status))
                return response.read()
            finally:
                conn.close()

        check(request('/') == (ROOT / 'web/index.html').read_bytes(), 'Wrong player page')
        expected = compose('exec', '-T', 'xgame', 'node', '--experimental-strip-types',
                           'tools/player.ts', '--stdout',
                           check=True, capture_output=True).stdout.encode('utf-8')
        check(expected and request('/player') == expected, 'TypeScript output mismatch')
        info = json.loads(request('/api/disc'))
        check(info['tracks'] == {'2': ['wav']}, 'Track detection')
        check(request('/res/lab.evx') == b'lab-payload', 'Wrong resource')
        check(request('/cd/2/0', 206, Range='bytes=3-5') == b'345', 'Wrong audio range')
        check(request('/saves/native0.sav') == b'synthetic save', 'Wrong save')
        request('/data/DATA1.CAB', 404)
        request('/', 403, Host='remote.invalid')
        check(list(source.parent.iterdir()) == [source], 'Unexpected data copied to disk')
        print('Compose smoke test passed:', media, source.name, endpoint)
    except Exception:
        compose('logs', '--no-color')
        raise
    finally:
        compose('down', '--rmi', 'local', check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('media', choices=['iso', 'cab'])
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='xgame-compose-') as tmp:
        exercise(Path(tmp).resolve(), args.media)
