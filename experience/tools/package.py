"""Create a local deployment zip from a tested experience build, never a source checkout."""
import argparse
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
ALLOWED = {'.html', '.js', '.mjs', '.json', '.css', '.mp4', '.webp', '.jpg', '.png', '.svg', '.woff2', '.ttf', '.webm'}


class LoginPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.fields = {}
        self.scripts = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'input' and attrs.get('id') in ('username', 'password'):
            self.fields[attrs['id']] = attrs
        if tag == 'script' and attrs.get('src'):
            self.scripts.append(attrs['src'])


def package(output):
    files = {'server.mjs': ROOT/'server.mjs', 'README.md': ROOT/'README.md'}
    dist = ROOT/'dist'
    for path in dist.rglob('*'):
        if path.is_symlink() or not path.resolve().is_relative_to(dist.resolve()):
            raise ValueError(path)
        if not path.is_file():
            continue
        name = path.relative_to(ROOT)
        if path.suffix not in ALLOWED or any(p.startswith('.') or '.local.' in p for p in name.parts):
            raise ValueError(name)
        files[name.as_posix()] = path
    for page in ('', 'enterprise/', 'power/', 'solar/', 'storage/', 'manage/', 'status/', 'control/'):
        assert 'dist/'+page+'index.html' in files
    # The Node API imports replay.mjs from disk. Browsers only load .js.
    assert 'dist/replay.mjs' in files
    login = LoginPage()
    login.feed(files['dist/index.html'].read_text(encoding='utf8'))
    login.close()
    access = json.loads(files['dist/data/access.json'].read_text(encoding='utf8'))
    password = login.fields['password']
    if (login.fields['username'].get('value') != access['user'] or password.get('type') != 'password'
            or not password.get('value') or sha256(password['value'].encode()).hexdigest() != access['digest']):
        raise ValueError('体验登录页未正确预填账号和口令，请重新构建')
    if '/center.js' not in login.scripts or any('.mjs' in src for src in login.scripts):
        raise ValueError('体验登录页脚本路径错误，请重新构建')
    for path in ('dist/center.js', 'dist/manage/experience.js'):
        if '.mjs' in files[path].read_text(encoding='utf8'):
            raise ValueError(f'{path} 仍引用 .mjs，请重新构建页面脚本')
    for site in ('enterprise', 'power', 'solar', 'storage'):
        def data(key):
            return json.loads(files['dist/data/'+key+'.json'].read_text(encoding='utf8'))
        assert data(site)['telemetry']['source'] == 'simulation'
        assert data(site+'-history')['source'] == 'simulation'
        assert data(site+'-reports')['items']
        assert data(site+'-activity')['events']
    output.parent.mkdir(exist_ok=True,parents=True)
    with ZipFile(output, 'x', compression=ZIP_DEFLATED) as bundle:
        for name,path in sorted(files.items()):
            bundle.write(path,name)
    with ZipFile(output) as bundle:
        assert bundle.testzip() is None and set(bundle.namelist()) == set(files)
    print(output, len(files), output.stat().st_size)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    package(parser.parse_args().output)
