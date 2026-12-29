# 汇能智能 · 在线体验站

综合能源、配电、光伏和储能四个站点共用一个项目中心。客户可以查看历史曲线、站级日报、电费台账、告警和运维记录，在当前标签页内试用业务流程。回放数据来自仿真网关，退出或恢复初始环境后清除临时修改。体验站不连接客户数据库和现场设备。

本仓库维护体验站源码、跨仓版本清单和部署工具。企业官网由 [huineng-site](https://github.com/SAKUSKYS/huineng-site) 单独维护，手机和平板客户端见 [huineng-app](https://github.com/SAKUSKYS/huineng-app)。本仓库的提交不会自动发布到服务器。

## 构建

使用 Git 克隆仓库，保留 Git 历史。准备 Python 3.12、Node.js 24 或更高版本及 npm。在终端中执行以下命令。

```sh
git clone -b dev https://github.com/SAKUSKYS/huineng-demo.git
cd huineng-demo
python -B -X utf8 build.py ../demo-build
```

按提示输入体验站专用口令，非交互构建可用环境变量 `HN_EXPERIENCE_PASSWORD` 指定。登录页会预填「演示账号」及口令，访客可直接点击「登录」。**口令会以明文写入部署包的 `dist/index.html`，任何人都可以查看。** 仅使用可公开的体验专用口令，请勿复用其他密码、放入真实用户数据或现场配置。

构建脚本从 [sources.json](sources.json) 锁定的五个提交提取依赖，安装 npm 锁定版本，运行 Python 和 Node 测试，生成 `../demo-build/huineng-demo.zip`。构建目录须位于本仓库外，每次指定新目录。已有同级分仓时可运行 `python -B -X utf8 build.py ../demo-local --local`，直接读取本地 Git 对象。首次安装 npm 依赖仍需联网。

## 预览与部署

进入构建目录下的「汇能智能」，运行 `node experience/preview.mjs`，打开 [本机预览](http://127.0.0.1:18768/)。完整浏览器检查、目录路由、宝塔配置和回滚步骤见 [部署说明](experience/README.md)。

| 用途 | 配置 |
| --- | --- |
| Web 体验 | 解压部署包，宝塔 HTML 项目绑定 `demo.huinengkj.com`，根目录指向包内 `dist/` |
| Android 体验 | 可选。用宝塔 Node 项目运行包内 `server.mjs`，将同域 `/api/` 转到本机服务 |
| 企业官网 | 独立站点。体验站上线验收后，在支持体验入口的官网版本中单独开启导航 |

## 版本维护

首版的 [体验站源码](experience/) 源自 [平台仓 39a0cd1](https://github.com/SAKUSKYS/huineng-platform/tree/39a0cd14615d2952b7de94987fb788280f2c87ba/experience)。组装脚本只从本仓库的当前提交提取 `experience/`，忽略平台仓同名目录。开发时可先运行 `python -B -X utf8 assemble.py ../demo-work --local`，在试验目录内联调。确认同步时更新体验源码和所需的依赖提交号，检查差异，在新目录重建并验收。工作区中的本地设置、安装包和截图不随源码提交。

© 2026 SAKUSKY · [许可范围](LICENSE) · [非商业使用许可](LICENSES/HSL-NC-1.0.md) · [商业许可](LICENSES/HSL-Commercial-1.0.md) · [第三方声明](THIRD_PARTY_NOTICES.md)
