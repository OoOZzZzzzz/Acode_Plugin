# Git + Vue Studio

一个纯本地 Acode 插件：在 Acode 里完成 Git 操作、GitHub 同步、内置浏览器预览和 Vue 项目开发，不依赖任何外部服务器。

## 功能

- **本地 Git**：初始化仓库、`status` / `log` / `branch` / `diff`、暂存、提交、拉取、推送。
- **GitHub 联动**：PAT 登录、仓库列表、新建仓库、克隆、设置 origin、一键「提交并同步」；Token 存进 Acode 加密的 PluginContext。
- **内置浏览器**：基于 Acode WebView API 的全屏浏览器，可打开 GitHub 页面、Vite 开发服务器和任意 http/https 地址。
- **Vue 开发**：一键生成 Vue 3 + Vite 最小项目，安装依赖、启动/停止 dev server、构建 dist、静态目录预览。
- **侧栏 Git 面板**：注册为 Acode 侧栏应用，接近 VS Code 源代码管理体验——分支名、变更文件列表（M/A/D/? 标记）、提交说明输入框、提交到本地、上传云端、拉取、同步；点文件名打开逐行对比，点「打开」用 Acode 编辑器修改原文件。
- **文件对比**：解析 `git diff` 与 `git diff --cached`，渲染左右并排、带行号与增删高亮的对比视图；未跟踪文件按整文件新增显示。
- **一键运行 / 浏览器**：面板顶部常驻「运行」和「浏览器」按钮。自动识别 Vue/Vite、npm 脚本项目与纯静态 Web 项目；从运行日志自动提取本地 URL，浏览器按钮直接打开。
- **可移植性**：生成的 Vue 项目带 `.gitattributes`，初始化/克隆时设置 `core.autocrlf=false`、`core.quotePath=false`、`core.safecrlf=false`；「兼容」页可一键检查 CRLF、属性文件与 Token 泄漏。
- **兼容层**：对 Acode 的 sidebarApps、WebView、ctx、fileBrowser、editorManager、Executor 等 API 做能力探测并优雅降级，结果在「兼容」页可视化。
- **命令面板**：`Git + Vue Studio: 打开面板`（Ctrl+Alt+G）、`Git + Vue Studio: 提交并推送`。

## 安装

1. 打开插件目录，运行 `python build.py`，生成 `dist/acode-git-vue.zip`。
2. 把 zip 复制到手机。
3. Acode → 设置 → 插件 → `+` → **LOCAL** → 选择该 zip。
4. 安装后从「扩展」页签或命令面板打开插件。

也可以用 `python build.py --serve 3000` 在电脑上起一个临时 HTTP 服务，手机用 **REMOTE** 方式输入 `http://电脑IP:3000/acode-git-vue.zip` 安装。改完代码重新构建后，需要卸载插件再重新安装才能加载新版本。

### 通过 GitHub 远程安装

仓库中保留了 `dist/acode-git-vue.zip`，所以推到 GitHub 后可以直接远程安装，不需要先手动复制文件：

- Acode → 设置 → 插件 → `+` → **REMOTE**，填入（注意插件在子目录里）：
  `https://raw.githubusercontent.com/<你的用户名>/<仓库名>/main/acode-git-vue-plugin/dist/acode-git-vue.zip`
- 本机已生成好的真实地址在 `REMOTE_INSTALL.md` 和 `remote-install-url.txt`，可以直接复制。
- 或者把同一个 zip 作为 GitHub Release 附件上传，填入 Release 里的资产直链（更适合稳定版本）。

**Acode 不支持"输入 GitHub 仓库/文件夹地址自动打包安装"。** 官方安装方式只有三种：插件商店、LOCAL 选择本地 zip、REMOTE 填 zip 直链（或已发布到 acode.app 的插件 id）。源码里 REMOTE 把输入直接交给下载器，再交给 JSZip 解压，所以填 `https://github.com/.../tree/main/...` 这类仓库文件夹地址，下载到的是 HTML 页面，必然失败；填不带 `https://` 的路径会被当成插件 id 去商店查，也会失败。最直接的安装方式是把 zip 复制到手机后用 **LOCAL** 选择。

修改源码后重新运行 `python build.py`，提交 `dist/acode-git-vue.zip` 的更新并 push。Acode 不会给 REMOTE 安装的插件自动提示更新；请先在插件管理里卸载旧插件，再用同一个 REMOTE 地址重新安装。

**注意：REMOTE 安装要求这个 zip 直链无需登录就能访问。** 上面的 `raw.githubusercontent.com` 链接只在仓库为 public 时有效；private 仓库的 raw/Release 资产链接会返回 404。如果不想公开源码，有三种做法：

1. 源码仓库保持 private，另建**一个** public 仓库只放各个插件的 `dist/*.zip`（所有插件共用一个，不需要每个插件建仓库）。
2. 把 zip 放到自己的服务器、对象存储或图床等公开直链下，REMOTE 填那个地址。
3. 用 Cloudflare Worker 之类的代理：服务端带 GitHub Token 读取 private 仓库的 zip，对外暴露一个公开 URL。

### 报错 "Can't find end of central directory : is this a zip file? ..."

这条报错来自 Acode 内置的 JSZip，意思是**它下载到的内容不是 zip 文件**，不是你插件包本身坏了。按顺序排查：

1. 用手机浏览器直接打开你填的 URL。正常情况会下载一个约 27 KB 的 zip；如果显示 GitHub 网页、`404: Not Found`、登录页，那 Acode 拿到的就是 HTML，必然报这个错。
2. URL 必须是 **raw** 直链，不是 GitHub 网页链接：
   - 错：`https://github.com/用户/仓库/blob/main/acode-git-vue-plugin/dist/acode-git-vue.zip`
   - 对：`https://raw.githubusercontent.com/用户/仓库/main/acode-git-vue-plugin/dist/acode-git-vue.zip`
3. 确认 `main` 分支和 zip 文件**已经 push 上去**。只 commit 没 push，或仓库刚建好还是空的，raw 链接都是 404。
4. 路径要完整包含 `acode-git-vue-plugin/dist/acode-git-vue.zip`，目录大小写和文件名必须一致。
5. 仓库或 zip 不是公开可访问时，按上面三种方案换成公开直链。
6. 校验方式：解压后 `main.js` 的 SHA-256 应为 `149234f63b75dce5ba64842da8478f3dd02e968ac357bffee7ec86055be0b500`。如果对不上，说明 URL 指错了地方或下载到了旧版本。

本仓库使用 MIT 协议，详见 `LICENSE`。

## 首次使用

1. 插件安装后**不会自动下载任何东西，也不会在启动时报错**。打开插件 → **概览**，由你手动点「修复环境」「检测环境」「一键安装工具链」。
2. 如显示 git/node/npm 缺失，先确认已在 Acode 里打开过终端并完成 Alpine 初始化（原生环境里没有 git/node/npm）。然后点「一键安装工具链」（在 Alpine 里执行 `apk update && apk add --no-cache git nodejs npm python3`），完成后再点「检测环境」。检测失败时日志区会打印具体命令和错误。
   - 主面板标题会显示插件内置版本号，例如 `Git + Vue Studio v1.2.2`；插件列表显示的版本来自安装时复制的 `plugin.json`，只有卸载重装才会更新。
3. 点「从文件管理器选择」设置项目目录。**必须选 `/storage/emulated/0/...` 下的真实路径**；SAF 的 `content://` 路径在 Alpine 里不可用。
4. 到 **仓库** 页填写 GitHub Personal Access Token（只需 `repo` 权限），点「保存 Token」→「验证」。
5. 需要克隆就填仓库 URL 点「克隆」；已有本地仓库就把项目目录切到仓库根目录。
6. 到 **Git** 页提交/推送；到 **Vue** 页创建项目、安装依赖、启动 dev server；到 **预览** 页打开 `http://127.0.0.1:5173`。
7. 日常操作推荐直接用侧栏 Git 图标：写提交说明 →「提交到本地」→「上传云端」；点变更文件看 diff，点「打开」改文件。
8. 任意页面点顶部「运行」：Vite 项目会带 `--host/--port` 启动，普通 npm 项目跑选中的脚本，只有 `index.html` 的目录会起静态服务器；再点「浏览器」即可预览。

## 移植到电脑

插件不会把 Token 写进 `.git/config`，生成的 Vue 项目使用 LF 换行并带 `.gitattributes`。把整个项目目录（含 `.git`）复制到电脑后，直接 `git status` / `git add` / `git commit` / `git push` 即可。

如果之前在别的工具里配置过 `core.autocrlf=true`，到「兼容」页点「检查项目可移植性」，按提示修正；建议电脑上保持 `.gitattributes` 的 `eol=lf` 设置。

## 目录约定

插件把「项目目录」当作当前工作目录：

- Git 命令全部在它里面执行；
- 「创建 Vue 项目」会在它下面新建一个子目录，并自动把项目目录切到该子目录；
- 静态预览和 Vite 都从这个目录启动。

## Token 安全

- 优先使用 Acode 的 `PluginContext` 加密存储（`ctx.getSecret` / `ctx.setSecret`），按插件 id 隔离。
- 旧版 Acode 若没有 `ctx`，Token 只保存在本次会话内存里，不会写入 localStorage，重启后需重新输入。
- Git 操作通过 `git -c 'http.https://github.com/.extraHeader=Authorization: Basic ...'` 临时注入认证头，不写 `~/.git-credentials`，日志里也不会打印 Token。
- 任何情况下都不要把 Token 复制到提交信息、issue 或插件日志中。

## 已知限制

1. 依赖 Acode 自带的 Alpine/proot 终端环境；第一次安装工具链需要联网。
2. Alpine 里的 `/sdcard` 与 Android 侧 `/storage/emulated/0` 指向同一存储，但 SAF 虚拟路径不能用。
3. WebView 的 `loadURL()` 只接受 `http://` / `https://`，因此本地 HTML 要通过「静态服务器」以 HTTP 方式预览，不能直接 `file://` 打开。
4. `npm install` 和 `apk add` 耗时较长，插件用前台 Executor 跑并在日志区实时输出；退出 Acode 可能中断。
5. 手机内存有限，大型 Vue 项目的 HMR 可能卡顿；正式项目建议 SSH 连电脑或云服务器开发，本插件做移动评审与简单修改。
6. 项目模板固定使用 Vue 3 + Vite 6 + `@vitejs/plugin-vue` 5，需要更新版本时直接编辑生成后的 `package.json`。
7. 侧栏依赖 Acode 的 `sidebarApps` API（较新版本才有）。缺失时侧栏不会出现，但主面板、命令面板与全部按钮仍可用；「兼容」页会明确列出缺失项。
8. 一键运行针对 Vite 与标准 npm scripts 做了优化；使用 Next/Nuxt/Angular 等特殊框架时，插件按 npm 脚本原样启动并从日志识别地址，必要时可在项目里自定义脚本。

## 卸载

Acode 设置 → 插件 → 该插件 → 卸载。卸载时插件会停止 dev server / 静态服务器并销毁 WebView，不会删除项目文件。
