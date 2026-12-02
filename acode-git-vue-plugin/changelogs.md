# 更新记录

## 1.1.1

- 修复 `sh: syntax error: unexpected 'do'`：移除环境检测与项目探测里的 shell `for/do` 循环，改为逐条独立命令，测试覆盖。
- 侧栏注册失败时不再中断主面板加载，并在日志里明确提示降级。
- 新增命令面板入口：`Git + Vue Studio: 运行项目`（Ctrl+Alt+R）和 `Git + Vue Studio: 打开浏览器`（Ctrl+Alt+B）。

## 1.1.0

- 新增 Acode 侧栏 Git 面板：分支、变更文件列表、提交框、本地提交、上传云端、拉取、同步、打开/对比文件。
- 新增并排文件 diff 查看器（支持未暂存、已暂存与未跟踪文件）。
- 新增常驻「运行 / 浏览器」按钮：自动识别 Vite、npm scripts 与静态 Web 项目，并从日志自动提取本地 URL。
- 新增跨电脑可移植性支持：Vue 模板加入 `.gitattributes`，初始化/克隆设置 `core.autocrlf=false` 等选项，提供可移植性检查。
- 新增兼容层与「兼容」页：能力探测、缺失 API 降级说明、可移植性报告。
- 卸载时同步清理侧栏、diff WebView 与运行中的进程。

## 1.0.0

- 首个版本。
- 本地 Git：init / status / log / branch / diff / add / commit / pull / push。
- GitHub：PAT 加密存储、仓库列表、新建仓库、克隆、origin 设置、提交并同步。
- 内置 WebView 浏览器：任意 http/https 地址、Vite 预览、静态目录预览。
- Vue 3 + Vite 项目脚手架与 dev server 管理。
- 命令面板入口与卸载清理。
