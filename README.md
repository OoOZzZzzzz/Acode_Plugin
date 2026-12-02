# Acode 插件工作区

一个 GitHub 仓库管理多个 Acode 插件，不需要为每个插件单独建仓库。

## 目录结构

```
.
├── acode-git-vue-plugin/    # Git + Vue Studio 插件
│   ├── dist/acode-git-vue.zip
│   ├── main.js
│   ├── plugin.json
│   └── readme.md
├── .gitignore               # 排除 .workbuddy/ 等本地数据
└── .gitattributes           # 统一 LF 换行
```

新增插件时，直接在根目录新建子文件夹，把插件的 `plugin.json`、`main.js`、`dist/*.zip` 放进去即可，共用同一个 Git 仓库。

## 远程安装

把仓库推到 GitHub 后，在 Acode 里用 **REMOTE** 方式安装对应插件的 zip：

```
https://raw.githubusercontent.com/<用户名>/<仓库名>/main/<插件目录>/dist/<插件包名>.zip
```

例如本仓库的 Git + Vue Studio：

```
https://raw.githubusercontent.com/<用户名>/<仓库名>/main/acode-git-vue-plugin/dist/acode-git-vue.zip
```

也可以把 zip 传成 GitHub Release 资产，使用 Release 直链安装稳定版本。

注意：REMOTE 安装发出的是普通 HTTP GET，不会带 GitHub 登录态，所以 **zip 直链必须公开可访问**。源码仓库可以保持 private，只要另建一个 public 仓库（或一个公开静态托管）专门放各插件的 `dist/*.zip` 即可，所有插件共用一个发布仓库。

如果 Acode 报 `is this a zip file?`，说明下载到的是 HTML/404 而不是 zip：先拿手机浏览器打开这个 URL 确认会下载文件；必须是 `raw.githubusercontent.com` 直链，不能用 `github.com/.../blob/...` 或 `tree/...` 网页链接，且分支和文件必须已经 push。

Acode 没有"填 GitHub 仓库/文件夹地址自动安装"的功能。REMOTE 只接受 zip 直链（或 acode.app 商店里的插件 id）；输入仓库文件夹地址会被当成普通网页下载，然后解压失败。最简单的办法是把 zip 复制到手机，用 **LOCAL** 安装。

## 更新插件

1. 进入插件子目录，改源码。
2. 运行 `python build.py` 重新生成 `dist/*.zip`。
3. 在根目录提交源码和 zip。
4. push 后，手机端卸载旧插件，再用同一个 REMOTE 地址重新安装即可更新。Acode 不对 REMOTE 插件自动提示更新。

## 协议

各插件的协议见其子目录 `LICENSE`。本工作区统一使用 LF 换行，避免 Android 与 Windows/GitHub 之间出现整文件 diff。
