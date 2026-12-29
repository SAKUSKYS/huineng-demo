"""按 sources.json 组装汇能智能体验版构建目录。只读取已提交的 Git 对象。"""
import argparse
from io import BytesIO
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parent
# 仅选取体验构建及测试所需的组件。平台仓旧版 experience、内嵌官网等均不导入。
PARTS = {
    "huineng-platform": [
        "package.json", "package-lock.json", "tsconfig.json", "src", "public", "seed.json",
        "projects/*/project.json", "projects/scene-modules.json", "projects/enterprise-demo/src",
        "alarm_capture.py", "calculated_points.py", "customer_accounts.py", "gateway_receiver.py",
        "feeder_review.py", "circuit_diagnostics.py",
        "history_statistics.py", "monitoring.py", "operations.py", "received_samples.py",
        "service_health.py", "station_rules.py",
    ],
    "huineng-edge": ["gateway"],
    "huineng-ops": ["provider/site", "control/site"],
    "huineng-models": ["src/twin", "public/patrol", "public/twin-preview", "public/twin-tiles"],
    "huineng-site": ["public/assets/img/mark-180.png"],
}


def git(repo, *args):
    return subprocess.check_output(["git", "--no-replace-objects", "-C", repo, *args])


def commit(repo, ref):
    return git(repo, "rev-parse", "--verify", ref + "^{commit}").decode().strip()


def export(repo, sha, paths, dest, licenses):
    # git archive 不触碰工作树，避免带入本地配置、生成物或未提交的修改。
    notices = git(repo, "ls-tree", "--name-only", sha, "--",
                  "LICENSE", "LICENSES", "THIRD_PARTY_NOTICES.md").decode().splitlines()
    data = git(repo, "archive", "--format=zip", "-0", sha, "--", *paths, *notices)
    with ZipFile(BytesIO(data)) as archive:
        for item in archive.infolist():
            if item.is_dir():
                continue
            name = Path(item.filename)
            base = licenses if name.parts[0] in notices else dest
            if name.is_absolute() or name.drive or ".." in name.parts or (base / name).exists():
                raise ValueError(f"文件路径不安全或重复 {name}")
            archive.extract(item, base)


def assemble(out, local):
    if out.exists() or out.is_symlink():
        raise ValueError(f"请选择尚不存在的新目录 {out}")
    pins = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))
    if pins.keys() != PARTS.keys() or not all(re.fullmatch("[0-9a-f]{40}", s) for s in pins.values()):
        raise ValueError("请核对 sources.json 中的仓库与完整提交号")
    if local:
        os.environ["GIT_NO_LAZY_FETCH"] = "1"
    demo = commit(ROOT, "HEAD")
    out.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=out.parent) as tmp:
        stage = Path(tmp) / "build"
        app = stage / "汇能智能"
        licenses = app / "许可文件"
        print("huineng-demo", demo, flush=True)
        export(ROOT, demo, ["experience"], app, licenses / "huineng-demo")
        for name, paths in PARTS.items():
            sha = pins[name]
            print(name, sha, flush=True)
            repo = (local or Path(tmp)) / name
            if local:
                ref = sha
            else:
                repo.mkdir()
                git(repo, "init", "--quiet", "--bare")
                git(repo, "fetch", "--quiet", "--no-tags", "--depth=1",
                    f"https://github.com/SAKUSKYS/{name}.git", sha)
                ref = "FETCH_HEAD"
            if commit(repo, ref) != sha:
                raise ValueError(f"{name} 提交号不符")
            dest = stage / "huineng-website" if name == "huineng-site" else app
            export(repo, sha, paths, dest, app if name == "huineng-platform" else licenses / name)
        stage.rename(out)
    print(f"组装完成，请进入 {out / '汇能智能'} 安装依赖并构建。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="尚不存在的输出目录")
    parser.add_argument("--local", type=Path, nargs="?", const=ROOT.parent, metavar="DIR",
                        help="从本地 Git 仓库离线读取，默认使用本仓库的同级目录")
    args = parser.parse_args()
    try:
        assemble(args.output, args.local)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"组装失败：{exc}\n")
