"""Audit the Git index and build a deterministic, source-only release (Python 3.9+)."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
LIST = ROOT / 'tools/public-files.txt'
DIST = ROOT / 'dist'
PREFIX = 'XGame-Web-GitHub/'
PRIVATE = {'data', 'saves', 'CD-DA'}
EXTENSIONS = {'.ts', '.js', '.cjs', '.py', '.md', '.txt', '.html', '.css', '.svg',
              '.command', '.bat', '.yml'}
LOCAL_PATH = re.compile(r'(?:/(?:Users|home)/[^/\s]+/|[a-z]:[\\/]Users[\\/]|file:/{2})', re.I)
TOKEN = re.compile(r'(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)')


def require(ok, message):
    if not ok:
        raise ValueError(message)


def manifest():
    names = LIST.read_text(encoding='utf-8').splitlines()
    require(names == sorted(set(names)), 'Sort the public file list and remove duplicates')
    for name in names:
        parts = name.split('/')
        require(all(p not in ('', '.', '..', '.git') for p in parts)
                and '\\' not in name and ':' not in name, 'Invalid archive path')
        if parts[0] in PRIVATE:
            require(parts[1:] == ['README.txt'], 'Runtime data is private')
        suffix = Path(name).suffix
        require(suffix in EXTENSIONS or name in (
            '.dockerignore', '.gitattributes', '.gitignore', 'Dockerfile', 'package.json', 'package-lock.json'
        ), 'Unexpected file type in public list')
    return names


def audit_index(names):
    def git(*args):
        return subprocess.check_output(['git', *args], cwd=ROOT)
    require(Path(os.fsdecode(git('rev-parse', '--show-toplevel').strip())).resolve() == ROOT,
            'Run audit in the project Git repository')
    index = set(git('ls-files', '--cached', '-z').decode('utf-8').split('\0')[:-1])
    require(index == set(names), 'Git index differs from public-files.txt (%d extra, %d missing)' %
            (len(index-set(names)), len(set(names)-index)))
    for entry in git('ls-files', '--stage', '-z').split(b'\0')[:-1]:
        mode, path = entry.split(b'\t', 1)
        expected = b'100755' if path.decode('utf-8') == '启动.command' else b'100644'
        require(mode.split()[0] == expected, 'Unexpected file mode or symlink in Git index')
    require(subprocess.call(['git','diff','--quiet','--'],cwd=ROOT) == 0,
            'Unstaged changes detected. Review and stage the intended public files first.')


def sources(names):
    result = {}
    for name in names:
        path = ROOT / name
        require(path.resolve() == path and path.is_file(), 'Missing or linked file: '+name)
        require(0 < path.stat().st_size <= 512*1024, 'Unexpected source size: '+name)
        data = path.read_bytes()
        text = data.decode('utf-8')
        require('\0' not in text and not LOCAL_PATH.search(text) and not TOKEN.search(text),
                'Unexpected binary data, local path or credential in '+name)
        data = data.replace(b'\r\n',b'\n')
        if name.endswith('.bat'):
            data = data.replace(b'\n',b'\r\n')
        result[name] = data
    return result


def archive(files):
    out = io.BytesIO()
    # Stored entries keep bytes stable across zlib versions and host platforms.
    with zipfile.ZipFile(out, 'w') as package:
        for name, data in files.items():
            entry = zipfile.ZipInfo(PREFIX+name, (2000,1,1,0,0,0))
            entry.create_system = 3
            entry.external_attr = (0o100755 if name == '启动.command' else 0o100644) << 16
            package.writestr(entry, data)
    return out.getvalue()


def verify(blob, files):
    require(blob == archive(sources(manifest())), 'Non-reproducible build')
    with tempfile.TemporaryDirectory(prefix='xgame-package-') as temp:
        with zipfile.ZipFile(io.BytesIO(blob)) as package:
            require(package.namelist() == [PREFIX+n for n in files], 'Unexpected archive entries')
            for name, data in files.items():
                require(package.read(PREFIX+name) == data, 'Damaged entry: '+name)
            package.extractall(temp)
        release = Path(temp)/PREFIX
        npm = shutil.which('npm')
        require(npm, 'Install npm to verify the extracted package')
        env = dict(os.environ, PYTHON=sys.executable)
        env.pop('XGAME_TYPESCRIPT', None)
        for args in [['ci','--ignore-scripts','--no-audit','--no-fund'], ['test']]:
            subprocess.run([npm]+args, cwd=release, env=env, check=True)
        # Exercise both live and prebuilt paths through the actual launcher.
        subprocess.run([sys.executable, '-B', '-c',
                        "import start,sys; sys.exit(start.js('js') != start.js('ts'))"],
                       cwd=release, env=dict(env,XGAME_NODE=shutil.which('node')), check=True)
        require(all([f.name for f in (release/name).iterdir()] == ['README.txt']
                    for name in PRIVATE), 'Tests wrote into a runtime directory')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['audit','package','verify'])
    action = parser.parse_args().action
    names = manifest()
    if action == 'audit' or (ROOT/'.git').exists():
        audit_index(names)
    files = sources(names)
    print('Validated %d public text files.' % len(files), flush=True)
    if action == 'audit':
        return
    version = json.loads(files['package.json'])['version']
    require(re.fullmatch(r'\d+\.\d+\.\d+',version), 'Expected a numeric release version')
    blob = archive(files)
    if action == 'verify':
        verify(blob,files)
    filename = 'XGame-Web-'+version+'.zip'
    digest = hashlib.sha256(blob).hexdigest()+'  '+filename+'\n'
    DIST.mkdir(exist_ok=True)
    require(DIST.resolve() == DIST, 'Refusing linked output directory')
    for name, data in [(filename,blob), (filename+'.sha256',digest.encode('ascii'))]:
        path = DIST/name
        require(not path.is_symlink(), 'Refusing linked output file')
        path.write_bytes(data)
    print(digest.strip())


if __name__ == '__main__':
    main()
