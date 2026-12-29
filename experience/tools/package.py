"""Create a local deployment zip from a tested experience build, never a source checkout."""
import argparse
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
from time import localtime
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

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


def write_archive(output, entries):
    output.parent.mkdir(exist_ok=True, parents=True)
    names = set()
    stamp = localtime()[:6]
    with ZipFile(output, 'x', compression=ZIP_DEFLATED) as bundle:
        for name, data in entries:
            if name in names:
                raise ValueError(f'重复文件 {name}')
            names.add(name)
            # Default writestr(str, ...) metadata can leave root-owned pages at 0600.
            entry = ZipInfo(name, stamp)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            bundle.writestr(entry, data, compress_type=ZIP_DEFLATED)
    with ZipFile(output) as bundle:
        if (bundle.testzip() is not None or set(bundle.namelist()) != names
                or any(i.create_system != 3 or i.external_attr >> 16 != 0o100644
                       for i in bundle.infolist())):
            raise ValueError('部署包内容或静态文件权限校验失败')
    print(output, len(names), output.stat().st_size)


def patch(output, previous, current):
    with ZipFile(previous) as old, ZipFile(current) as new:
        for bundle in (old, new):
            if 'dist/index.html' not in bundle.namelist() or len(bundle.namelist()) != len(set(bundle.namelist())):
                raise ValueError('请提供两个未修改的完整部署包')
        if new.read('server.mjs') != old.read('server.mjs'):
            raise ValueError('服务端有变动，请升级完整部署包')
        baseline = set(old.namelist())
        changed = []
        for name in new.namelist():
            if name in ('README.md', 'server.mjs'):
                continue
            path = name.removeprefix('dist/')
            if (path == name or '\\' in path or ':' in path or Path(path).suffix not in ALLOWED
                    or any(not p or p.startswith('.') or '.local.' in p for p in path.split('/'))):
                raise ValueError(f'非法静态文件 {name}')
            if name not in baseline or new.read(name) != old.read(name):
                changed.append(path)
        if not changed:
            raise ValueError('两个版本的静态文件相同')
        changed.sort(key=lambda p: (p.endswith('.html'), p))
        write_archive(output, ((path, new.read('dist/' + path)) for path in changed))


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
    write_archive(output, ((name, path.read_bytes()) for name, path in sorted(files.items())))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    parser.add_argument('--diff', nargs=2, type=Path, metavar=('OLD_ZIP', 'NEW_ZIP'),
                        help='比较前后两个完整部署包，生成直接覆盖 dist 的静态增量包')
    args = parser.parse_args()
    if args.diff:
        patch(args.output, *args.diff)
    else:
        package(args.output)
