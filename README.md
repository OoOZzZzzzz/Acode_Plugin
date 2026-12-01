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

## 更新插件

1. 进入插件子目录，改源码。
2. 运行 `python build.py` 重新生成 `dist/*.zip`。
3. 在根目录提交源码和 zip。
4. push 后，手机端在插件列表点 reload 即可更新。

## 协议

各插件的协议见其子目录 `LICENSE`。本工作区统一使用 LF 换行，避免 Android 与 Windows/GitHub 之间出现整文件 diff。
