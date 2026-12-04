# Git + Vue Studio

一个纯本地 Acode 插件：在 Acode 里完成 Git 操作、GitHub 同步、内置浏览器预览和 Vue 项目开发，不依赖任何外部服务器。

## 直接安装（复制这一行）

```
https://raw.githubusercontent.com/OoOZzZzzzz/Acode_Plugin/main/acode-git-vue-plugin/dist/acode-git-vue.zip
```

Acode → 设置 → 插件 → `+` → **REMOTE** → 粘贴上面这行 → 安装。

- 当前版本：**1.3.4**（安装后插件标题栏会显示内置版本号，可对照）
- 更新方式：手机端**先卸载旧插件**，再用同一个地址重装（Acode 对 REMOTE 安装的插件不提示更新）
- 卸载前请先进插件的「维护」页执行一次清理，否则本插件装过的 Alpine 包会留在系统里
- 该链接要求仓库 public；private 仓库请用下文的 LOCAL 安装或公开静态托管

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

### 方式一：REMOTE（推荐）

Acode → 设置 → 插件 → `+` → **REMOTE**，粘贴：

```
https://raw.githubusercontent.com/OoOZzZzzzz/Acode_Plugin/main/acode-git-vue-plugin/dist/acode-git-vue.zip
```

### 方式二：LOCAL zip

1. 打开插件目录，运行 `python build.py`：重新生成 `icon.png`（512×512）和 `dist/acode-git-vue.zip`。只想校验不改文件就用 `python build.py --check`（检查 manifest、版本号是否与 `main.js` 一致、图标尺寸）。
2. 把 `dist/acode-git-vue.zip` 复制到手机。
3. Acode → 设置 → 插件 → `+` → **LOCAL** → 选择该 zip。
4. 安装后从「扩展」页签或命令面板打开插件。

### 方式三：电脑起临时服务

`python build.py --serve 3000` 会构建并在电脑上起一个 HTTP 服务，手机用 **REMOTE** 填 `http://电脑IP:3000/acode-git-vue.zip` 安装。改完代码重新构建后，需要卸载插件再重新安装才能加载新版本。

### 地址来源

- 仓库：`https://github.com/OoOZzZzzzz/Acode_Plugin`（`git remote get-url origin`）
- 分支：`main` · 文件：`acode-git-vue-plugin/dist/acode-git-vue.zip`
- 仓库根目录的 `REMOTE_INSTALL.md` 里有同一地址和修改仓库名后重新生成地址的命令。

### 通过 GitHub 远程安装

仓库中保留了 `dist/acode-git-vue.zip`，所以 push 后可以直接远程安装，不需要先手动复制文件：

- Acode → 设置 → 插件 → `+` → **REMOTE**，填入（注意插件在子目录里）：
  `https://raw.githubusercontent.com/OoOZzZzzzz/Acode_Plugin/main/acode-git-vue-plugin/dist/acode-git-vue.zip`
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
6. 校验方式：解压后 `main.js` 的 SHA-256 应为 `fc1cc3440e894bcd282bc76ee12c437442d103ab45ec1109cd8a05803486e43e`。如果对不上，说明 URL 指错了地方或下载到了旧版本。

本仓库使用 MIT 协议，详见 `LICENSE`。

## 首次使用

1. 装好后直接打开插件：启动时会**静默自检**一次环境（一次批量探测，结果缓存 10 分钟），不会弹出错误、不会自动下载任何东西。顶部只有在你真正无法执行命令时才出现红色横幅，并带「修复 / 安装」按钮。
2. 如果概览页显示 git/node/npm 缺失：先确认在 Acode 里打开过一次终端完成 Alpine 初始化，再点「一键安装工具链」（`apk update && apk add --no-cache git nodejs npm python3`）。安装前插件会用 `apk info -e` 探测哪些包原本就有，并写进安装台账 —— 以后清除时不会误删别人的包。
   - 主面板标题显示插件内置版本号，例如 `Git + Vue Studio v1.3.0`；插件列表里的版本来自安装时复制的 `plugin.json`，只有卸载重装才更新。
3. 点「从文件管理器选择」设置项目目录。**必须选 `/storage/emulated/0/...` 下的真实路径**；SAF 的 `content://` 路径在 Alpine 里不可用。
4. 到 **仓库** 页填写 GitHub Personal Access Token（只需 `repo` 权限），点「保存」→「验证」。
5. 需要克隆就填仓库 URL 点「克隆」；已有本地仓库就把项目目录切到仓库根目录。
6. 到 **Git** 页提交/推送；到 **Vue** 页创建项目、安装依赖、启动 dev server；到 **预览** 页打开 `http://127.0.0.1:5173` 或当前目录静态预览。
7. 日常操作推荐直接用侧栏 Git 图标：写提交说明 →「提交到本地」→「上传云端」；点变更文件看 diff，点「打开」改文件。
8. 任意页面点顶部「运行」：Vite 项目会带 `--host/--port` 启动，普通 npm 项目跑选中的脚本，只有 `index.html` 的目录会起静态服务器；再点「浏览器」即可预览。

### 环境状态怎么看

概览页的状态卡只有四种：`尚未检测`（灰）、`正在检测`（转圈）、`部分可用`（黄，缺 node/npm）、`命令行环境不可用`（红）。「预览」页不会拿 Git 环境来卡你：Vite 预览只看 node+npm，静态预览只看 python3/busybox，缺什么就在那张卡片里写清楚。

红色提示条现在**每个页签顶部都有**（只要环境未就绪），不用去「概览」找按钮。主按钮：**一键修好**；旁边是「安装工具链」（同一个动作）、「诊断」、「在终端中安装」。它会依次检查 Alpine 是否装好 → 重建缺失符号链接 → 找 `apk`（先 `command -v apk`，再 `/sbin/apk`、`/usr/bin/apk`）→ 安装缺少的包 → 自动重测；彻底没戏时会自动打开可见终端，把报错暴露出来。

横幅标题仍会告诉你卡在哪一层，只是**不再需要你判断该按哪个**：

| 横幅标题 | 真实原因 |
| --- | --- |
| `工具链未安装` | Alpine 正常，`git` 包没装 |
| `git 已安装但命令不可用` | 包在，二进制找不到（符号链接 / PATH） |
| `Alpine 终端未初始化` | 还没打开过 Acode 终端，沙箱没建好 |

「概览」卡片里还有一个默认收起的「诊断数据」：`PREFIX`、`PATH`、`apk` 实际路径、四个包的状态。所有命令执行前都会先注入标准 `PATH`（含 `/sbin`，因为 Alpine 的 `apk` 在 `/sbin/apk`），所以即使系统 `PATH` 不完整，`apk` 和 `git` 也能找到。

### “命令环境不可用 / Command exited with code: 127”

127 不是“git 没装”，而是 Acode 的 `alpine` 执行模式把命令当**参数**传给 `init-alpine.sh`，最后一行是 `exec "$@"` —— 一条 shell 命令行会被当成程序名去找，直接 127。终端不受影响，因为终端走的是交互 shell。1.3.4 起所有 Alpine 命令都包在 `sh -c '...'` 里，这个问题不再出现；若你在终端里手动装过 git/node，装 1.3.4 后直接「一键修好」就能接管。

### 一键启动 Vue

Vue / 预览页的「一键启动」会自己完成：检查 `package.json` → 没有 `node_modules` 就先 `npm install` → 启动 dev server → **轮询端口真的能访问** → 打开内置预览。端口 60 秒没反应会在日志里说明原因（端口被占或 Vite 报错）。

修复符号链接时插件只补建缺失的链接，不会删除任何已存在的文件；被普通文件占住的目标会计入「冲突跳过」，交由你判断。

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

Acode **没有提供插件卸载钩子**，所以清除动作必须由你在卸载前手动执行，否则本插件装过的 Alpine 包会留在系统里：

1. 打开插件 → **维护** 页 → 确认「安装台账」里列出的包名和来源标记（`原有` / `本插件安装`）。
2. 需要连工具链一起清掉就勾选「连同本插件安装的工具链一起卸载」，然后点「生成清理计划」——这一步只预览，不动任何东西。
3. 核对计划里的删除项与「不会删除」清单后，15 秒内再点一次「确认清除」。

清理范围：

- **会删**：本插件启动的后台进程与 WebView、侧栏/命令/图标注册、GitHub Token、本地配置与安装台账、台账里标为「本插件安装」的 Alpine 包、插件自建目录（仅 `/storage/emulated/0/.acode-git-vue/...`）。
- **不会删**：项目目录、`.git` 历史、`node_modules`、`.gitattributes` / `.gitignore`、其他插件的数据、Acode 或别的插件原本就装过的 Alpine 包。
- 任何一步失败都会保留台账并提示重试，不会留下「删一半」的糊涂状态。

清完后再去 Acode 设置 → 插件 → 卸载。插件自身的文件由 Acode 删除，不需要也无法由脚本处理。
