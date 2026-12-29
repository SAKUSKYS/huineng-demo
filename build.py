"""组装独立体验站、执行单元测试并生成宝塔部署包。"""
import argparse
from getpass import getpass
import os
from pathlib import Path
import shutil
import subprocess
import sys

from assemble import ROOT, assemble


def build(target, local):
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm or not shutil.which("node"):
        raise ValueError("请安装 Node.js 和 npm")
    password = os.environ.pop("HN_EXPERIENCE_PASSWORD", None)
    if password is None:
        if not sys.stdin.isatty():
            raise ValueError("非交互构建请设置 HN_EXPERIENCE_PASSWORD")
        password = getpass("体验专用口令会公开预填到登录页，请输入至少 8 位，切勿复用其他密码：")
    if len(password) < 8:
        raise ValueError("体验站口令至少 8 位")

    assemble(target, local)
    app = target / "汇能智能"
    python = [sys.executable, "-B", "-X", "utf8"]

    def run(*args, **env):
        subprocess.run(args, cwd=app, check=True, env={**os.environ, "PYTHON": sys.executable, **env})

    run(npm, "ci", "--prefer-offline", "--ignore-scripts", "--no-audit", "--no-fund")
    run(*python, "-m", "unittest", "experience.tools.test_replay", "experience.tools.test_package")
    tests = sorted((app / "experience/tools").glob("test-*.mjs"))
    if not tests:
        raise ValueError("缺少体验站测试")
    run("node", "--test", *tests)
    run("node", "experience/build.mjs", HN_EXPERIENCE_PASSWORD=password)
    run(*python, "experience/tools/package.py", target / "huineng-demo.zip")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="新的构建目录，必须位于仓库外")
    parser.add_argument("--local", nargs="?", type=Path, const=ROOT.parent, metavar="DIR",
                        help="从现有 Git 分仓读取依赖，默认使用同级目录")
    args = parser.parse_args()
    try:
        dest = args.output.resolve()
        if dest.is_relative_to(ROOT):
            raise ValueError("请将构建目录放在仓库外")
        build(dest, args.local)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"构建失败：{exc}\n")
