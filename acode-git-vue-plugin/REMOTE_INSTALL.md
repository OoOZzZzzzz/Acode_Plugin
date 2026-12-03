# 远程安装地址（可直接复制）

## 直接复制这一行

```
https://raw.githubusercontent.com/OoOZzZzzzz/Acode_Plugin/main/acode-git-vue-plugin/dist/acode-git-vue.zip
```

同一个地址也写进了 `acode-git-vue-plugin/readme.md` 顶部（插件详情页可直接复制）以及打包后的 zip 内。

## Acode 操作步骤

1. 在根目录执行 `git push -u origin main`（`dist/acode-git-vue.zip` 已纳入版本控制，push 后即可用）。
2. 手机 Acode → 设置 → 插件 → `+` → **REMOTE**。
3. 粘贴上面的地址 → 确认安装。
4. 如果更新了插件：重新 `python build.py` → 提交 zip → push → 手机端 **卸载旧插件**，再用同一个 REMOTE 地址重新安装。Acode 对 REMOTE/本地 zip 安装的插件不会自动提示更新，也没有可靠的"原地更新"按钮，卸载重装是最稳的方式。

## 地址来源

- 仓库：`https://github.com/OoOZzZzzzz/Acode_Plugin`（来自本机 `git remote get-url origin`）
- 分支：`main`
- 文件：`acode-git-vue-plugin/dist/acode-git-vue.zip`

## 如果以后改了仓库名或用户名

在仓库根目录运行下面这条命令，会打印新的可复制地址：

```bash
python -c "import subprocess; u=subprocess.check_output(['git','remote','get-url','origin'],text=True).strip().removesuffix('.git'); p=u.split('github.com/',1)[1]; print('https://raw.githubusercontent.com/'+p+'/main/acode-git-vue-plugin/dist/acode-git-vue.zip')"
```

注意 `raw.githubusercontent.com` 链接要求仓库是 public；private 仓库请改用公开静态托管或专门的 public 发布仓库。
