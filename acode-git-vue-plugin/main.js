/*
 * Acode Git + Vue Studio
 * A local Acode plugin: local Git, GitHub sync, in-app browser and Vue scaffolding.
 *
 * Loaded directly by Acode (no bundler required). Exposed as a CommonJS module
 * under Node so the pure helpers can be unit tested.
 */
(function (root, factory) {
  var api = factory(root);
  root.__ACODE_GIT_VUE__ = api;
  // Always register inside Acode, even if a CommonJS-like `module` global exists.
  if (root.acode) api.register(root.acode);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";

  var PLUGIN_ID = "com.lishi.acode-git-vue";
  var VERSION = "1.3.4";
  var SIDEBAR_ICON_NAME = "agv-git-icon";
  var CONFIG_KEY = PLUGIN_ID + ".config";
  var JOURNAL_KEY = PLUGIN_ID + ".journal";
  var ENV_CACHE_KEY = PLUGIN_ID + ".env";
  var TOKEN_KEY = "github_pat";
  /* Everything the plugin creates on disk lives below PLUGIN_HOME so that the
   * cleanup action can prove a path is ours before removing it. */
  var PLUGIN_HOME = "/storage/emulated/0/.acode-git-vue";
  var TOOL_PACKAGES = ["git", "nodejs", "npm", "python3"];
  var ENV_CACHE_TTL = 10 * 60 * 1000;

  /* ------------------------------------------------------------------ *
   * Pure helpers (exported for tests)
   * ------------------------------------------------------------------ */

  function shq(value) {
    return "'" + String(value == null ? "" : value).replace(/'/g, "'\\''") + "'";
  }

  function base64(value) {
    var text = String(value);
    if (typeof Buffer !== "undefined" && Buffer.from) {
      return Buffer.from(text, "utf8").toString("base64");
    }
    if (typeof btoa === "function") {
      return btoa(unescape(encodeURIComponent(text)));
    }
    throw new Error("当前环境不支持 base64 编码");
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function parseSymlinkPairs(text) {
    var pairs = [];
    var regex = /ln\s+-s(?:f)?\s+([^\s]+)\s+([^\s]+)/g;
    var match;
    while ((match = regex.exec(String(text || ""))) !== null) {
      var source = match[1].replace(/^["']|["']$/g, "");
      var target = match[2].replace(/^["']|["']$/g, "");
      if (source && target) pairs.push([source, target]);
    }
    return pairs;
  }

  function binaryProbeCommands(names) {
    return (names || []).map(function (name) {
      return "command -v " + name;
    });
  }

  function fileProbeCommands(dir, names) {
    var target = normalizePath(dir);
    return (names || []).map(function (name) {
      return "cd " + shq(target) + " && [ -e " + shq(name) + " ] && echo 1 || echo 0";
    });
  }

  function normalizePath(value) {
    var path = String(value == null ? "" : value).trim().replace(/^["']|["']$/g, "");
    if (!path) return "";
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(path)) return "";
    if (path.indexOf("\\") >= 0) path = path.replace(/\\/g, "/");
    if (!path.startsWith("/")) return "";
    if (path.length > 1) path = path.replace(/\/+$/, "");
    return path;
  }

  function joinPath(parent, child) {
    var base = normalizePath(parent);
    var part = String(child == null ? "" : child).replace(/^\/+/, "");
    if (!base || !part) return "";
    return base + "/" + part.replace(/\/+$/, "");
  }

  function toFileUrl(path) {
    var clean = normalizePath(path);
    return clean ? "file://" + clean : "";
  }

  function parsePort(value, fallback) {
    var port = Number(value);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return fallback;
    return port;
  }

  function isHttpUrl(value) {
    try {
      var url = new URL(String(value));
      return url.protocol === "http:" || url.protocol === "https:";
    } catch (error) {
      return false;
    }
  }

  function parseRepoUrl(value) {
    var text = String(value == null ? "" : value).trim();
    var https = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(text);
    if (https) return { owner: https[1], name: https[2] };
    var ssh = /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(text);
    if (ssh) return { owner: ssh[1], name: ssh[2] };
    return null;
  }

  function parseCapabilities(text) {
    var result = { git: false, node: false, npm: false, python3: false, busybox: false };
    String(text == null ? "" : text).split(/\r?\n/).forEach(function (line) {
      var match = /^([A-Za-z0-9_]+)=([01])$/.exec(line.trim());
      if (match && Object.prototype.hasOwnProperty.call(result, match[1])) {
        result[match[1]] = match[2] === "1";
      }
    });
    return result;
  }

  function gitAuthConfig(token) {
    if (!token) return "";
    var basic = base64("x-access-token:" + token);
    return "-c " + shq("http.https://github.com/.extraHeader=Authorization: Basic " + basic);
  }

  function maskSecret(value) {
    var text = String(value || "");
    if (!text) return "未设置";
    if (text.length <= 8) return text.slice(0, 2) + "****";
    return text.slice(0, 4) + "****" + text.slice(-4);
  }

  function buildVueTemplate(name) {
    var appName = String(name || "vue-app").trim() || "vue-app";
    return {
      "package.json":
        '{\n' +
        '  "name": "' + appName.replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase() + '",\n' +
        '  "private": true,\n' +
        '  "version": "0.1.0",\n' +
        '  "type": "module",\n' +
        '  "scripts": {\n' +
        '    "dev": "vite",\n' +
        '    "build": "vite build",\n' +
        '    "preview": "vite preview --host 127.0.0.1"\n' +
        '  },\n' +
        '  "dependencies": {\n' +
        '    "vue": "^3.5.0"\n' +
        '  },\n' +
        '  "devDependencies": {\n' +
        '    "@vitejs/plugin-vue": "^5.2.0",\n' +
        '    "vite": "^6.0.0"\n' +
        '  }\n' +
        '}\n',
      "index.html":
        '<!doctype html>\n' +
        '<html lang="zh-CN">\n' +
        '  <head>\n' +
        '    <meta charset="UTF-8" />\n' +
        '    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />\n' +
        '    <title>' + escapeHtml(appName) + '</title>\n' +
        '  </head>\n' +
        '  <body>\n' +
        '    <div id="app"></div>\n' +
        '    <script type="module" src="/src/main.js"></script>\n' +
        '  </body>\n' +
        '</html>\n',
      "vite.config.js":
        'import { defineConfig } from "vite";\n' +
        'import vue from "@vitejs/plugin-vue";\n\n' +
        'export default defineConfig({\n' +
        '  plugins: [vue()],\n' +
        '  server: {\n' +
        '    host: "127.0.0.1",\n' +
        '    strictPort: true,\n' +
        '  },\n' +
        '});\n',
      "src/main.js":
        'import { createApp } from "vue";\n' +
        'import App from "./App.vue";\n' +
        'import "./style.css";\n\n' +
        'createApp(App).mount("#app");\n',
      "src/App.vue":
        '<script setup>\n' +
        'import { ref } from "vue";\n\n' +
        'const count = ref(0);\n' +
        '</script>\n\n' +
        '<template>\n' +
        '  <main class="page">\n' +
        '    <h1>' + escapeHtml(appName) + '</h1>\n' +
        '    <p>由 Acode Git + Vue Studio 创建</p>\n' +
        '    <button type="button" @click="count++">count is {{ count }}</button>\n' +
        '  </main>\n' +
        '</template>\n\n' +
        '<style scoped>\n' +
        '.page { max-width: 40rem; margin: 0 auto; padding: 3rem 1.25rem; font-family: system-ui, sans-serif; text-align: center; }\n' +
        'button { padding: 0.5rem 1rem; }\n' +
        '</style>\n',
      "src/style.css":
        ':root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }\n' +
        'body { margin: 0; }\n',
      ".gitignore": "node_modules\ndist\n.DS_Store\n*.local\n",
      "README.md":
        "# " + appName + "\n\n" +
        "在 Acode 中使用 Git + Vue Studio 创建。\n\n" +
        "- 在插件的 Vue 页签点击「安装依赖」\n" +
        "- 点击「启动开发服务器」，再到「预览」页签打开\n" +
        "- 提交与推送请在 Git 页签完成\n\n" +
        "构建产物：`npm run build` → `dist/`\n",
      ".gitattributes":
        "* text=auto eol=lf\n" +
        "*.png binary\n" +
        "*.jpg binary\n" +
        "*.jpeg binary\n" +
        "*.gif binary\n" +
        "*.woff binary\n" +
        "*.woff2 binary\n" +
        "*.ico binary\n"
    };
  }

  function parseStatus(text) {
    var result = [];
    String(text == null ? "" : text).split(/\r?\n/).forEach(function (line) {
      if (line.length < 4) return;
      var xy = line.slice(0, 2);
      var path = line.slice(3);
      if (path.indexOf(" -> ") >= 0) path = path.split(" -> ").pop();
      if (/^".*"$/.test(path)) {
        try {
          path = JSON.parse(path);
        } catch (error) {
          path = path.slice(1, -1);
        }
      }
      var code = xy.charAt(0) !== " " ? xy.charAt(0) : xy.charAt(1) !== " " ? xy.charAt(1) : "M";
      result.push({ status: code, raw: xy, path: path });
    });
    return result;
  }

  function parseUnifiedDiff(text) {
    var rows = [];
    var header = "";
    var oldNo = 0;
    var newNo = 0;
    String(text == null ? "" : text).split(/\r?\n/).forEach(function (line) {
      if (line.slice(0, 2) === "@@") {
        var match = /-(\d+)(?:,\d+)? \+(\d+)(?:,\d+)?/.exec(line);
        if (match) {
          oldNo = Number(match[1]);
          newNo = Number(match[2]);
        }
        header = line;
        return;
      }
      if (line.slice(0, 6) === "diff -" || line.slice(0, 4) === "--- " || line.slice(0, 4) === "+++ " || line.slice(0, 6) === "index ") {
        return;
      }
      if (!line || line.charAt(0) === "\\") return;
      var sign = line.charAt(0);
      var content = line.slice(1);
      if (sign === " ") {
        rows.push({ type: "context", text: content, old: oldNo++, now: newNo++ });
      } else if (sign === "-") {
        rows.push({ type: "del", text: content, old: oldNo++, now: null });
      } else if (sign === "+") {
        rows.push({ type: "add", text: content, old: null, now: newNo++ });
      } else {
        rows.push({ type: "context", text: line, old: oldNo++, now: newNo++ });
      }
    });
    return { header: header, rows: rows };
  }

  function buildDiffPairs(rows) {
    var pairs = [];
    var index = 0;
    while (index < rows.length) {
      var row = rows[index];
      if (row.type === "context") {
        pairs.push({ left: row, right: row });
        index += 1;
        continue;
      }
      var deleted = [];
      var added = [];
      while (index < rows.length && rows[index].type === "del") {
        deleted.push(rows[index]);
        index += 1;
      }
      while (index < rows.length && rows[index].type === "add") {
        added.push(rows[index]);
        index += 1;
      }
      var count = Math.max(deleted.length, added.length);
      for (var i = 0; i < count; i += 1) {
        pairs.push({ left: deleted[i] || null, right: added[i] || null });
      }
    }
    return pairs;
  }

  function makeAddedDiff(content) {
    var lines = String(content == null ? "" : content).split(/\r?\n/);
    if (lines.length && lines[lines.length - 1] === "") lines.pop();
    var rows = lines.map(function (line, index) {
      return { type: "add", text: line, old: null, now: index + 1 };
    });
    return { header: "@@ -0,0 +1," + rows.length + " @@", rows: rows };
  }

  function renderDiffHtml(title, diff) {
    var data = diff || { header: "", rows: [] };
    var pairs = buildDiffPairs(data.rows || []);
    function cell(side, isRight) {
      if (!side) return '<td class="agd-num"></td><td class="agd-code"></td>';
      var number = isRight ? (side.now == null ? "" : side.now) : side.old == null ? "" : side.old;
      var cls = side.type === "add" ? "agd-add" : side.type === "del" ? "agd-del" : "";
      return (
        '<td class="agd-num ' + cls + '">' + number + "</td>" +
        '<td class="agd-code ' + cls + '">' + escapeHtml(side.text || "") + "</td>"
      );
    }
    var body = pairs.map(function (pair) {
      return "<tr>" + cell(pair.left, false) + cell(pair.right, true) + "</tr>";
    }).join("");
    if (!body) body = '<tr><td colspan="4" class="agd-empty">没有差异</td></tr>';
    return (
      '<!doctype html><html><head><meta charset="utf-8" />' +
      '<meta name="viewport" content="width=device-width,initial-scale=1" />' +
      "<style>" +
      "body{margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.5}" +
      ".agd-head{padding:8px 10px;border-bottom:1px solid #ddd;font-size:13px;word-break:break-all}" +
      ".agd-hunk{padding:4px 10px;background:#F1EFE8;color:#5F5E5A}" +
      "table{border-collapse:collapse;width:100%;table-layout:fixed}" +
      "th{padding:4px 6px;background:#E6F1FB;color:#0C447C;text-align:left;font-weight:500}" +
      "td{padding:0 6px;vertical-align:top;white-space:pre-wrap;word-break:break-word;border-bottom:1px solid rgba(0,0,0,.05)}" +
      ".agd-num{width:52px;text-align:right;color:#888780;user-select:none;background:rgba(127,127,127,.06)}" +
      ".agd-add{background:#EAF3DE;color:#173404}" +
      ".agd-del{background:#FCEBEB;color:#501313}" +
      ".agd-empty{padding:16px;text-align:center;color:#5F5E5A}" +
      "</style></head><body>" +
      '<div class="agd-head">' + escapeHtml(title) + "</div>" +
      '<div class="agd-hunk">' + escapeHtml(data.header || "") + "</div>" +
      "<table><thead><tr><th colspan=\"2\">旧文件</th><th colspan=\"2\">新文件</th></tr></thead><tbody>" +
      body +
      "</tbody></table></body></html>"
    );
  }

  function detectProjectType(info) {
    var data = info || {};
    if (data.scriptName && data.scripts && data.scripts[data.scriptName]) {
      var script = String(data.scripts[data.scriptName]);
      if (data.hasViteConfig || /vite/.test(script)) return { kind: "vite", script: data.scriptName };
      return { kind: "npm", script: data.scriptName };
    }
    if (data.hasIndexHtml) return { kind: "static", script: "" };
    return { kind: "unknown", script: "" };
  }

  function buildRunCommand(kind, dir, port, script, hasPython3, hasBusybox) {
    var target = normalizePath(dir);
    if (!target) return "";
    if (kind === "vite") {
      return "cd " + shq(target) + " && npm run " + shq(script) + " -- --host 127.0.0.1 --port " + port + " --strictPort";
    }
    if (kind === "npm") {
      return "cd " + shq(target) + " && npm run " + shq(script);
    }
    if (kind === "static") {
      if (hasPython3) {
        return "cd " + shq(target) + " && python3 -m http.server " + port + " --bind 127.0.0.1";
      }
      if (hasBusybox) {
        return "cd " + shq(target) + " && busybox httpd -f -p 127.0.0.1:" + port;
      }
      return "";
    }
    return "";
  }

  function extractLocalUrl(text) {
    var match = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d{2,5})/i.exec(String(text == null ? "" : text));
    return match ? "http://127.0.0.1:" + match[1] : "";
  }

  function portabilityIssues(info) {
    var data = info || {};
    var issues = [];
    if (data.autocrlf && data.autocrlf !== "false" && data.autocrlf !== "") {
      issues.push("core.autocrlf=" + data.autocrlf + "：Windows 检出时会改写换行，建议设为 false");
    }
    if (data.hasCrlf) issues.push("检测到 CRLF 行尾：换到电脑后可能显示整文件改动");
    if (!data.gitattributes) issues.push("缺少 .gitattributes：建议加入 * text=auto eol=lf");
    if (data.remoteHasToken) issues.push("remote URL 中包含 Token：移植到电脑前必须移除");
    return issues;
  }

  /* Monochrome sidebar icon: Acode turns this into a CSS mask, so every
   * shape must be filled with a solid colour and stay readable at 16-24 px. */
  /* ------------------------------------------------------------------ *
   * Environment model (pure)
   * ------------------------------------------------------------------ */

  function parseFlags(text) {
    var result = {};
    String(text == null ? "" : text).split(/\r?\n/).forEach(function (line) {
      var match = /^([A-Za-z0-9_]+)=([01])$/.exec(line.trim());
      if (match) result[match[1]] = match[2] === "1";
    });
    return result;
  }

  function sanitizePackageNames(names) {
    return (names || []).filter(function (name) {
      return typeof name === "string" && /^[a-z0-9][a-z0-9._-]*$/.test(name);
    });
  }

  /* `apk info -e` is the only reliable "is this package installed" probe.
   * One command per package, no shell loops (Acode wraps commands in `sh -c`). */
  /* Alpine keeps apk in /sbin, which is missing from the PATH an Android shell
   * hands to a plugin. Every sandboxed command therefore starts with this
   * prologue, and apk is also callable by absolute path. */
  var ALPINE_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

  function alpinePrologue() {
    /* $PATH and $PREFIX must reach the shell unexpanded, so the dollar signs
     * are assembled at runtime and every literal stays single quoted. */
    var d = "$";
    return 'export PATH="' + ALPINE_PATH + d + '{PREFIX:+:' + d + 'PREFIX/bin}:' + d + 'PATH"; ';
  }

  function apkBinary(apkPath) {
    var value = String(apkPath == null ? "" : apkPath).trim();
    if (!/^\/[A-Za-z0-9._/-]*apk$/.test(value)) return "apk";
    return shq(value);
  }

  function apkPresenceCommand(names, apkPath) {
    var apk = apkBinary(apkPath);
    return sanitizePackageNames(names).map(function (name) {
      return apk + " info -e " + name + " >/dev/null 2>&1 && echo " + name + "=1 || echo " + name + "=0";
    }).join("; ");
  }

  function apkInstallCommand(names, apkPath) {
    var clean = sanitizePackageNames(names);
    if (!clean.length) return "";
    var apk = apkBinary(apkPath);
    return apk + " update && " + apk + " add --no-cache " + clean.join(" ");
  }

  function apkRemoveCommand(names) {
    var clean = sanitizePackageNames(names);
    if (!clean.length) return "";
    return "apk del " + clean.join(" ");
  }

  /* Symbols links declared by Acode's own init-sandbox.sh. Rebuilding them is
   * the single most common reason git/node "disappear" on a fresh Android
   * install, so we inspect before touching anything. */
  function symlinkProbeCommand(pairs) {
    return (pairs || []).map(function (pair, index) {
      var target = pair[1];
      var quoted = '"' + String(target).replace(/"/g, '\"') + '"';
      return "if [ -L " + quoted + " ]; then echo L" + index + "=1; " +
        "elif [ -e " + quoted + " ]; then echo L" + index + "=3; " +
        "else echo L" + index + "=0; fi";
    }).join("; ");
  }

  function planSymlinkRepairs(pairs, probeText) {
    var states = {};
    String(probeText == null ? "" : probeText).split(/\r?\n/).forEach(function (line) {
      var match = /^L(\d+)=([013])$/.exec(line.trim());
      if (match) states[match[1]] = match[2];
    });
    return (pairs || []).map(function (pair, index) {
      var state = states[String(index)];
      var action = state === "1" ? "ok" : state === "0" ? "create" : state === "3" ? "conflict" : "unknown";
      return { source: pair[0], target: pair[1], action: action };
    });
  }

  function repairCommands(plan) {
    /* Double quotes (not single) so / still expand the way
     * Acode's own init-sandbox.sh intends. */
    function dq(value) {
      return '"' + String(value == null ? "" : value).replace(/"/g, '\"') + '"';
    }
    return (plan || []).filter(function (item) {
      return item.action === "create";
    }).map(function (item) {
      return "ln -s " + dq(item.source) + " " + dq(item.target);
    });
  }

  /* Turns raw capability flags into the single line the UI shows. Keeping this
   * pure makes "why is the banner red" answerable in a unit test. */
  function parseKeyValues(text) {
    var out = {};
    String(text == null ? "" : text).split(/\r?\n/).forEach(function (line) {
      var match = /^([A-Za-z0-9_]+)=(.*)$/.exec(line.trim());
      if (match) out[match[1]] = match[2];
    });
    return out;
  }

  /* Turns raw capability flags into the single line the UI shows. Keeping this
   * pure makes "why is the banner red" answerable in a unit test.
   *
   * `action` tells the UI what the primary button must do, because "git is
   * missing" has three very different causes:
   *   install  - the Alpine package is simply not installed (most common)
   *   repair   - package present but the binary is not reachable (links/PATH)
   *   terminal - the Alpine sandbox itself was never initialised
   *   diagnose - none of the above, we need the raw output
   */
  function summarizeEnvironment(input) {
    var data = input || {};
    var caps = data.caps || null;
    var mode = data.mode || "unknown";
    var packages = data.packages || null;
    if (!caps) {
      return {
        level: "unknown",
        headline: "尚未检测环境",
        detail: "首次使用会自动检测，也可手动点「检测环境」",
        missing: [],
        installable: true,
        action: "detect"
      };
    }
    var missing = ["git", "node", "npm"].filter(function (key) { return !caps[key]; });
    if (caps.git && caps.node && caps.npm) {
      return {
        level: "ok",
        headline: "环境就绪 · " + mode,
        detail: caps.python3 ? "git / node / npm / python3 全部可用" : "git / node / npm 可用；静态预览将用 BusyBox",
        missing: [],
        installable: false,
        action: "none"
      };
    }
    if (caps.git) {
      return {
        level: "warn",
        headline: "部分可用 · " + mode,
        detail: "缺少 " + missing.join(" / ") + "，可一键安装工具链",
        missing: missing,
        installable: true,
        action: "install"
      };
    }
    if (packages && packages.git) {
      return {
        level: "blocked",
        headline: "git 已安装但命令不可用",
        detail: "包已存在却找不到 git 可执行文件，通常是 PATH 或符号链接问题：点「修复环境」重建链接，" +
          "仍然失败就点「诊断」把原始输出发出来",
        missing: missing,
        installable: false,
        action: "repair"
      };
    }
    if (packages && packages.apk) {
      return {
        level: "blocked",
        headline: "工具链未安装",
        detail: "Alpine 可用，但 git / node / npm 还没装。点「安装工具链」执行 apk add（首次约 60 MB，需要联网）",
        missing: missing,
        installable: true,
        action: "install"
      };
    }
    if (data.terminalInstalled === false) {
      return {
        level: "blocked",
        headline: "Alpine 终端未初始化",
        detail: "先在 Acode 里打开一次终端，等它完成 Alpine 初始化，再回来安装工具链",
        missing: missing,
        installable: true,
        action: "terminal"
      };
    }
    return {
      level: "blocked",
      headline: "命令行环境不可用",
      detail: mode === "android"
        ? "当前在 Android 系统环境执行；git / node 只存在于 Alpine，请在插件设置里启用 Alpine 沙箱"
        : "找不到 apk（PATH 或 Alpine 初始化问题）。点「一键修好」：先修 PATH，再按绝对路径调用 apk，" +
          "装不上会自动打开终端给你看原始报错",
      missing: missing,
      installable: true,
      action: "diagnose"
    };
  }

  function capabilityText(caps, mode) {
    var data = caps || {};
    function state(flag) {
      return flag ? "就绪" : "缺失";
    }
    return "环境 " + (mode || "未知") + " · git " + state(data.git) +
      " · node " + state(data.node) + " · npm " + state(data.npm) +
      " · python3 " + state(data.python3);
  }

  /* ------------------------------------------------------------------ *
   * Install journal + cleanup planning (pure)
   * ------------------------------------------------------------------ */

  function nowStamp() {
    try {
      return new Date().toISOString();
    } catch (error) {
      return "";
    }
  }

  /* Only paths that live inside the plugin's own directory may ever be removed.
   * Anything else - projects, .git, node_modules, other plugins - is untouchable. */
  function isSafeRemovalPath(path, roots) {
    var clean = normalizePath(path);
    if (!clean) return false;
    if (!/^\/[^\/]+\/[^\/]/.test(clean)) return false;
    if (/[*?\[\]{}]/.test(clean)) return false;
    if (/\.\.(\/|$)/.test(clean)) return false;
    var denied = [
      "/", "/storage", "/storage/emulated", "/storage/emulated/0", "/sdcard",
      "/data", "/data/data", "/data/user", "/data/local", "/system", "/system/bin",
      "/root", "/tmp", "/sdcard/Android"
    ];
    if (denied.indexOf(clean) >= 0) return false;
    var allowed = (roots && roots.length ? roots : [PLUGIN_HOME]).map(normalizePath).filter(Boolean);
    return allowed.some(function (root) {
      return clean === root || clean.indexOf(root + "/") === 0;
    });
  }

  function createJournal() {
    var stamp = nowStamp();
    return { version: 1, createdAt: stamp, updatedAt: stamp, apk: {}, dirs: [], notes: [] };
  }

  function normalizeJournal(raw) {
    var journal = createJournal();
    if (!raw || typeof raw !== "object") return journal;
    journal.createdAt = String(raw.createdAt || journal.createdAt);
    journal.updatedAt = String(raw.updatedAt || journal.updatedAt);
    if (raw.apk && typeof raw.apk === "object") {
      Object.keys(raw.apk).forEach(function (name) {
        if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) return;
        var entry = raw.apk[name] || {};
        journal.apk[name] = {
          preexisting: !!entry.preexisting,
          installedByUs: !!entry.installedByUs,
          at: String(entry.at || "")
        };
      });
    }
    journal.dirs = (Array.isArray(raw.dirs) ? raw.dirs : []).filter(function (dir) {
      return typeof dir === "string" && dir;
    });
    journal.notes = (Array.isArray(raw.notes) ? raw.notes : []).filter(function (note) {
      return typeof note === "string" && note;
    });
    return journal;
  }

  /* Merge a fresh `apk info -e` snapshot into the journal. Packages that were
   * already present are flagged so cleanup never removes someone else's work. */
  function recordApkSnapshot(journal, presence) {
    var next = normalizeJournal(journal);
    var stamp = nowStamp();
    Object.keys(presence || {}).forEach(function (name) {
      if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) return;
      var exists = !!presence[name];
      var entry = next.apk[name] || { preexisting: false, installedByUs: false, at: "" };
      if (exists && !entry.preexisting && !entry.installedByUs) {
        entry.preexisting = true;
        entry.at = entry.at || stamp;
      }
      next.apk[name] = entry;
    });
    next.updatedAt = stamp;
    return next;
  }

  function planCleanup(journalInput, options) {
    var journal = normalizeJournal(journalInput);
    var opts = options || {};
    var owned = Object.keys(journal.apk).filter(function (name) {
      var entry = journal.apk[name];
      return entry.installedByUs && !entry.preexisting;
    }).sort();
    var steps = [
      {
        id: "processes",
        kind: "runtime",
        risk: "low",
        title: "停止插件启动的后台进程",
        detail: "Vite / 静态服务器 / npm install"
      },
      {
        id: "registrations",
        kind: "runtime",
        risk: "low",
        title: "注销侧栏、命令与图标",
        detail: "侧栏应用、命令面板入口、返回键栈、图标注册"
      },
      {
        id: "secrets",
        kind: "secret",
        risk: "low",
        title: "删除 GitHub Token",
        detail: "保存在 Acode 加密 PluginContext 中"
      },
      {
        id: "storage",
        kind: "localStorage",
        risk: "low",
        title: "删除插件配置与安装台账",
        detail: "本地存储里的 3 个键",
        keys: [CONFIG_KEY, JOURNAL_KEY, ENV_CACHE_KEY]
      }
    ];
    if (owned.length) {
      steps.push({
        id: "apk",
        kind: "apk",
        risk: "high",
        title: opts.removeToolchain ? "卸载本插件安装的工具链" : "卸载本插件安装的工具链（默认保留）",
        detail: "apk del " + owned.join(" "),
        packages: owned
      });
    }
    var dirs = journal.dirs.filter(function (dir) { return isSafeRemovalPath(dir); });
    if (dirs.length) {
      steps.push({
        id: "files",
        kind: "files",
        risk: "medium",
        title: "删除插件自建目录",
        detail: dirs.join("\n"),
        paths: dirs
      });
    }
    var keeps = [
      "你的项目目录、git 历史与 node_modules",
      "项目内的 .gitattributes / .gitignore",
      "其他插件与 Acode 自身的数据",
      "Acode 或其他插件原先就装过的 Alpine 包"
    ];
    if (owned.length && !opts.removeToolchain) {
      keeps.unshift("本插件安装的工具链（" + owned.join(" / ") + "）");
    }
    var warnings = [];
    journal.dirs.forEach(function (dir) {
      if (!isSafeRemovalPath(dir)) warnings.push("已跳过不在插件目录内的路径：" + dir);
    });
    return { steps: steps, keeps: keeps, warnings: warnings, packages: owned };
  }

  var SIDEBAR_ICON_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">' +
    '<path d="M6.6 5.2v13.6" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>' +
    '<path d="M6.6 11.4c0 3.3 2.5 5.2 5.7 5.2h3.1c1.3 0 2.1-.8 2.1-2.1" ' +
    'stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>' +
    '<circle cx="6.6" cy="4.4" r="2.5" fill="#fff"/>' +
    '<circle cx="6.6" cy="19.6" r="2.5" fill="#fff"/>' +
    '<circle cx="17.5" cy="4.4" r="2.5" fill="#fff"/>' +
    '<path d="M17.5 6.9v5.2" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>' +
    '</svg>';

  /* ------------------------------------------------------------------ *
   * Runtime state
   * ------------------------------------------------------------------ */

  var defaults = {
    projectDir: "/storage/emulated/0/Projects",
    port: 5173,
    staticPort: 8080,
    alpine: true,
    lastRepo: ""
  };

  function loadConfig() {
    var result = Object.assign({}, defaults);
    try {
      if (typeof localStorage !== "undefined") {
        var raw = localStorage.getItem(CONFIG_KEY);
        if (raw) Object.assign(result, JSON.parse(raw));
      }
    } catch (error) {
      /* ignore unreadable config */
    }
    result.port = parsePort(result.port, defaults.port);
    result.staticPort = parsePort(result.staticPort, defaults.staticPort);
    result.projectDir = normalizePath(result.projectDir) || defaults.projectDir;
    return result;
  }

  function saveConfig(config) {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
      }
    } catch (error) {
      /* ignore unwritable config */
    }
  }

  function createSecrets(ctx) {
    var memory = {};
    var trusted = !!(ctx && typeof ctx.getSecret === "function" && typeof ctx.setSecret === "function");
    return {
      trusted: trusted,
      get: function (key) {
        if (trusted) return ctx.getSecret(key, "");
        return Promise.resolve(memory[key] || "");
      },
      set: function (key, value) {
        if (trusted) return ctx.setSecret(key, value);
        memory[key] = value;
        return Promise.resolve();
      },
      remove: function (key) {
        if (trusted && typeof ctx.deleteSecret === "function") return ctx.deleteSecret(key);
        delete memory[key];
        return Promise.resolve();
      }
    };
  }

  /* ------------------------------------------------------------------ *
   * Plugin
   * ------------------------------------------------------------------ */

  function AcodePlugin() {
    this.acode = null;
    this.page = null;
    this.root = null;
    this.secrets = null;
    this.config = defaults;
    this.state = {
      tab: "home",
      busy: false,
      log: "",
      env: {
        status: "unknown",
        level: "unknown",
        ready: false,
        installed: false,
        terminalInstalled: null,
        mode: "",
        detail: "尚未检测",
        headline: "",
        missing: [],
        links: null,
        checkedAt: 0
      },
      caps: null,
      capsMode: "",
      capsText: "尚未检测",
      repos: [],
      tokenMask: "未设置",
      devUuid: "",
      staticUuid: "",
      runUuid: "",
      runKind: "",
      changed: [],
      branch: "",
      diffView: null,
      webview: null,
      sidebarContainer: null,
      sidebarListeners: [],
      compat: null,
      portability: null,
      diagnostics: null,
      journal: null,
      cleanup: null,
      logOpen: false,
      shown: false,
      form: {},
      lastError: ""
    };
    this.cleanup = [];
  }
  AcodePlugin.prototype.init = function (acode, baseUrl, page, options) {
    this.acode = acode;
    this.baseUrl = String(baseUrl || "").replace(/\/?$/, "/");
    this.page = page;
    this.root = page && page.body ? page.body : page;
    this.secrets = createSecrets(options && options.ctx);
    this.config = loadConfig();
    this.state.form = {
      projectDir: this.config.projectDir,
      port: String(this.config.port),
      staticPort: String(this.config.staticPort),
      cloneUrl: this.config.lastRepo || "",
      commitMessage: "",
      vueName: "my-vue-app",
      browserUrl: "http://127.0.0.1:" + this.config.port,
      newRepoName: "",
      newRepoPrivate: false
    };

    var self = this;
    var commands = acode.require("commands");
    var descriptors = [
      {
        name: PLUGIN_ID + ".open",
        description: "Git + Vue Studio: 打开面板",
        bindKey: { win: "Ctrl-Alt-G", mac: "Command-Alt-G" },
        exec: function () {
          self.open();
          return true;
        }
      },
      {
        name: PLUGIN_ID + ".sync",
        description: "Git + Vue Studio: 提交并推送",
        exec: function () {
          self.open();
          self.act("quickCommitPush");
          return true;
        }
      },
      {
        name: PLUGIN_ID + ".run",
        description: "Git + Vue Studio: 运行项目",
        bindKey: { win: "Ctrl-Alt-R", mac: "Command-Alt-R" },
        exec: function () {
          self.open();
          self.act("smartRun");
          return true;
        }
      },
      {
        name: PLUGIN_ID + ".cleanup",
        description: "Git + Vue Studio: 清除本插件安装的内容",
        exec: function () {
          self.state.tab = "maintenance";
          self.open();
          self.previewCleanup(!!self.state.form.removeToolchain);
          return true;
        }
      },
      {
        name: PLUGIN_ID + ".browser",
        description: "Git + Vue Studio: 打开浏览器",
        bindKey: { win: "Ctrl-Alt-B", mac: "Command-Alt-B" },
        exec: function () {
          self.open();
          self.act("openBrowser");
          return true;
        }
      }
    ];
    descriptors.forEach(function (descriptor) {
      commands.addCommand(descriptor);
    });
    this.cleanup.push(function () {
      descriptors.forEach(function (descriptor) {
        try {
          commands.removeCommand(descriptor.name);
        } catch (error) {
          /* ignore */
        }
      });
    });

    try {
      this.checkCompatibility();
    } catch (error) {
      this.logLine("[兼容] 检测失败：" + (error && error.message ? error.message : error));
    }
    try {
      this.registerSidebar();
    } catch (error) {
      this.logLine("[兼容] 侧栏注册失败：" + (error && error.message ? error.message : error) + "，主面板仍可用");
    }

    if (this.root && typeof this.root.addEventListener === "function") {
      this.onClick = this.onClick.bind(this);
      this.onField = this.onField.bind(this);
      this.onToggle = this.onToggle.bind(this);
      this.root.addEventListener("click", this.onClick);
      this.root.addEventListener("input", this.onField);
      this.root.addEventListener("change", this.onField);
      this.root.addEventListener("toggle", this.onToggle, true);
      this.cleanup.push(function () {
        self.root.removeEventListener("click", self.onClick);
        self.root.removeEventListener("input", self.onField);
        self.root.removeEventListener("change", self.onField);
        self.root.removeEventListener("toggle", self.onToggle, true);
      });
    }

    this.secrets.get(TOKEN_KEY).then(function (token) {
      self.state.tokenMask = maskSecret(token);
    }).catch(function () {
      /* token is optional */
    }).then(function () {
      self.loadJournal();
      self.render();
      /* Quiet startup self-check: the UI stays "unknown" (no warning) while it
       * runs, and the result is cached for 10 minutes. */
      return self.ensureEnvironment(false);
    }).then(function () {
      self.render();
    }).catch(function (error) {
      self.logLine("[环境] 启动自检未完成：" + (error && error.message ? error.message : error));
      self.render();
    });
  };

  AcodePlugin.prototype.destroy = function () {
    var self = this;
    var executor = this.executor();
    ["devUuid", "staticUuid", "runUuid", "installUuid"].forEach(function (key) {
      var uuid = self.state[key];
      if (uuid && executor && typeof executor.stop === "function") {
        try {
          executor.stop(uuid);
        } catch (error) {
          /* ignore */
        }
      }
      self.state[key] = "";
    });
    ["webview", "diffView"].forEach(function (key) {
      var view = self.state[key];
      if (view && typeof view.destroy === "function") {
        try {
          view.destroy();
        } catch (error) {
          /* ignore */
        }
      }
      self.state[key] = null;
    });
    try {
      this.acode.require("actionStack").remove(PLUGIN_ID);
    } catch (error) {
      /* ignore */
    }
    this.cleanup.slice().reverse().forEach(function (fn) {
      try {
        fn();
      } catch (error) {
        /* ignore */
      }
    });
    this.cleanup = [];
    this.state.shown = false;
  };

  /* ---------- infrastructure ---------- */

  AcodePlugin.prototype.executor = function () {
    return root.Executor || (typeof globalThis !== "undefined" ? globalThis.Executor : null);
  };

  AcodePlugin.prototype.safeRequire = function (name) {
    try {
      return this.acode.require(name) || null;
    } catch (error) {
      return null;
    }
  };

  AcodePlugin.prototype.checkCompatibility = function () {
    var executor = this.executor();
    var result = {
      acode: !!this.acode,
      commands: !!this.safeRequire("commands"),
      sidebarApps: !!this.safeRequire("sidebarApps"),
      webview: !!this.safeRequire("webview"),
      fileBrowser: !!this.safeRequire("fileBrowser"),
      fs: !!this.safeRequire("fs"),
      actionStack: !!this.safeRequire("actionStack"),
      editorManager: !!(typeof globalThis !== "undefined" && globalThis.editorManager),
      executor: !!(executor && typeof executor.execute === "function"),
      backgroundExecutor: !!(executor && typeof executor.start === "function"),
      terminal: !!(typeof globalThis !== "undefined" && globalThis.Terminal && typeof globalThis.Terminal.isInstalled === "function"),
      ctx: !!(this.secrets && this.secrets.trusted),
      fetch: typeof fetch === "function"
    };
    this.state.compat = result;
    return result;
  };

  AcodePlugin.prototype.registerSidebar = function () {
    var self = this;
    var sidebarApps = this.safeRequire("sidebarApps");
    if (!sidebarApps || typeof sidebarApps.add !== "function") {
      this.logLine("[兼容] 当前 Acode 没有 sidebarApps API，侧栏不可用；请用主面板操作");
      return;
    }
    if (typeof this.acode.addIcon === "function") {
      try {
        this.acode.addIcon(
          SIDEBAR_ICON_NAME,
          "data:image/svg+xml;utf8," + encodeURIComponent(SIDEBAR_ICON_SVG),
          true
        );
      } catch (error) {
        /* icon is optional */
      }
    }
    sidebarApps.add(
      SIDEBAR_ICON_NAME,
      PLUGIN_ID + ".sidebar",
      "Git + Vue",
      function (container) {
        self.mountSidebar(container);
        return function () {
          self.unmountSidebar();
        };
      },
      false,
      function () {
        self.renderSidebar();
      }
    );
    this.cleanup.push(function () {
      try {
        sidebarApps.remove(PLUGIN_ID + ".sidebar");
      } catch (error) {
        /* ignore */
      }
    });
  };

  AcodePlugin.prototype.mountSidebar = function (container) {
    if (!container) return;
    this.state.sidebarContainer = container;
    container.classList.add("agv-sidebar");
    this.onSidebarClick = this.onSidebarClick.bind(this);
    this.onSidebarField = this.onSidebarField.bind(this);
    container.addEventListener("click", this.onSidebarClick);
    container.addEventListener("input", this.onSidebarField);
    container.addEventListener("change", this.onSidebarField);
    this.renderSidebar();
    var self2 = this;
    this.ensureReady().then(function (ready) {
      if (ready) {
        self2.refreshGit();
      } else {
        self2.logLine("[Git] " + (self2.state.env.detail || "环境未就绪") + "（点「概览 → 检测环境」重试）");
        self2.renderSidebar();
      }
    });
  };

  AcodePlugin.prototype.unmountSidebar = function () {
    var container = this.state.sidebarContainer;
    if (container) {
      if (this.onSidebarClick) container.removeEventListener("click", this.onSidebarClick);
      if (this.onSidebarField) container.removeEventListener("input", this.onSidebarField);
      if (this.onSidebarField) container.removeEventListener("change", this.onSidebarField);
      container.innerHTML = "";
    }
    this.state.sidebarContainer = null;
  };

  AcodePlugin.prototype.onSidebarField = function (event) {
    var element = event.target && event.target.closest ? event.target.closest("[data-sfield]") : null;
    if (!element) return;
    this.state.form[element.getAttribute("data-sfield")] = element.value;
  };

  AcodePlugin.prototype.onSidebarClick = function (event) {
    var button = event.target && event.target.closest ? event.target.closest("[data-saction]") : null;
    if (!button) return;
    var action = button.getAttribute("data-saction");
    var path = button.getAttribute("data-path") || "";
    var self = this;
    var handlers = {
      refresh: function () { return self.refreshGit(); },
      fixEnv: function () { return self.detect(false); },
      oneTapFix: function () { return self.oneTapFix(); },
      installTools: function () { return self.installTools(); },
      localCommit: function () { return self.localCommit(); },
      push: function () { return self.sidebarPush(); },
      pull: function () { return self.sidebarPull(); },
      sync: function () { return self.sidebarSync(); },
      diff: function () { return self.showDiff(path || button.getAttribute("data-file") || ""); },
      "open-file": function () { return self.openFileInEditor(path); },
      smartRun: function () { return self.smartRun(); },
      stopRun: function () { return self.stopRun(); },
      openBrowser: function () { return self.openBrowserFromField(); }
    };
    var handler = handlers[action];
    if (!handler) return;
    var result = handler();
    if (result && typeof result.catch === "function") {
      result.catch(function (error) {
        self.logLine("[错误] " + (error && error.message ? error.message : error));
      });
    }
  };

  AcodePlugin.prototype.renderSidebar = function () {
    var container = this.state.sidebarContainer;
    if (!container || typeof container.innerHTML === "undefined") return;
    var files = this.state.changed.length
      ? this.state.changed.map(function (item) {
          var safe = escapeHtml(item.path);
          return (
            '<div class="ags-file">' +
            '<span class="ags-badge s-' + escapeHtml(item.status) + '">' + escapeHtml(item.status) + "</span>" +
            '<span class="ags-path" data-saction="diff" data-file="' + safe + '">' + safe + "</span>" +
            '<button type="button" data-saction="open-file" data-path="' + safe + '">打开</button>' +
            "</div>"
          );
        }).join("")
      : '<div class="ags-empty">工作区干净，没有改动</div>';
    var env = this.state.env;
    var envLine = !env.ready
      ? '<div class="ags-env">' +
        '<span>' + escapeHtml(env.headline || "环境未就绪") + "</span> " +
        '<button type="button" data-saction="oneTapFix">一键修好</button>' +
        '<button type="button" data-saction="installTools">装工具链</button>' +
        "</div>"
      : "";
    container.innerHTML =
      '<div class="ags">' +
      '<div class="ags-head"><strong>源代码管理</strong>' +
      '<button type="button" data-saction="refresh">刷新</button></div>' +
      envLine +
      '<div class="ags-meta">' +
      '<span class="ags-chip">' + escapeHtml(this.state.branch || "未知分支") + "</span>" +
      '<span class="ags-chip">' + this.state.changed.length + " 处改动</span>" +
      (this.state.runUuid ? '<span class="ags-chip run">运行中</span>' : "") +
      "</div>" +
      '<textarea class="ags-msg" data-sfield="commitMessage" placeholder="提交说明（留空自动生成）">' +
      escapeHtml(this.state.form.commitMessage || "") + "</textarea>" +
      '<div class="ags-actions">' +
      '<button type="button" data-saction="localCommit">提交到本地</button>' +
      '<button type="button" data-saction="push">上传云端</button>' +
      '<button type="button" data-saction="pull">拉取</button>' +
      '<button type="button" data-saction="sync">同步</button>' +
      "</div>" +
      '<div class="ags-section-title">更改 (' + this.state.changed.length + ")</div>" +
      '<div class="ags-files">' + files + "</div>" +
      '<div class="ags-actions">' +
      '<button type="button" data-saction="smartRun">' + (this.state.runUuid ? "重新运行" : "运行项目") + "</button>" +
      '<button type="button" data-saction="stopRun">停止</button>' +
      '<button type="button" data-saction="openBrowser">浏览器</button>' +
      "</div>" +
      '<pre class="ags-log" data-slog>' + escapeHtml(this.state.log) + "</pre>" +
      "</div>";
    var style = container.querySelector(".ags-style");
    if (!style) {
      style = document.createElement("style");
      style.className = "ags-style";
      style.textContent = [
        ".agv-sidebar{padding:8px 9px;font-size:13px;line-height:1.5;color:var(--text-color,inherit);font-family:system-ui,-apple-system,sans-serif}",
        ".ags *{box-sizing:border-box}",
        ".ags-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-size:13px}",
        ".ags button{border:1px solid var(--border-color,rgba(127,127,127,.32));background:transparent;color:inherit;border-radius:999px;padding:5px 10px;font-size:12px;cursor:pointer}",
        ".ags button:hover{background:rgba(127,127,127,.12)}",
        ".ags-meta{display:flex;flex-wrap:wrap;gap:5px;margin:0 0 8px}",
        ".ags-chip{font-size:11px;padding:2px 8px;border-radius:999px;border:1px solid var(--border-color,rgba(127,127,127,.32));opacity:.85;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
        ".ags-chip.run{border-color:rgba(46,158,107,.55);color:#2E9E6B}",
        ".ags-env{margin:0 0 8px;padding:6px 8px;border-radius:9px;font-size:11.5px;border:1px solid rgba(203,81,80,.45);background:rgba(203,81,80,.10)}",
        ".ags-env.warn{border-color:rgba(192,138,46,.45);background:rgba(192,138,46,.10)}",
        ".ags-env button{margin-left:6px;padding:2px 8px;font-size:11px}",
        ".ags-msg{width:100%;min-height:52px;padding:7px 8px;border:1px solid var(--border-color,rgba(127,127,127,.32));border-radius:10px;background:transparent;color:inherit;font-family:inherit;font-size:12.5px;resize:vertical}",
        ".ags-actions{display:flex;flex-wrap:wrap;gap:5px;margin:7px 0}",
        ".ags-section-title{margin:10px 0 4px;font-weight:600;font-size:12px;opacity:.75}",
        ".ags-file{display:flex;align-items:center;gap:6px;padding:5px 0;border-bottom:1px solid rgba(127,127,127,.14)}",
        ".ags-path{flex:1;min-width:0;cursor:pointer;word-break:break-all;font-size:12px}",
        ".ags-badge{flex:0 0 auto;min-width:16px;text-align:center;border-radius:5px;font-size:10.5px;padding:1px 4px;background:rgba(127,127,127,.2)}",
        ".ags-badge.s-M{background:rgba(192,138,46,.20);color:#C08A2E}",
        ".ags-badge.s-A{background:rgba(46,158,107,.20);color:#2E9E6B}",
        ".ags-badge.s-D,.ags-badge.s-?{background:rgba(203,81,80,.20);color:#CB5150}",
        ".ags-empty{padding:8px 2px;opacity:.6;font-size:12px}",
        ".ags-log{max-height:150px;overflow:auto;margin:6px 0 0;padding:8px;border-radius:9px;background:rgba(127,127,127,.12);font-size:11px;line-height:1.45;white-space:pre-wrap;word-break:break-all}"
      ].join("\n");
      container.appendChild(style);
    }
  };

  AcodePlugin.prototype.refreshGit = function () {
    var self = this;
    return this.withBusy(function () {
      return self.git("-c core.quotePath=false status --porcelain=v1").catch(function () {
        return "";
      }).then(function (output) {
        self.state.changed = parseStatus(output);
        return self.git("rev-parse --abbrev-ref HEAD").catch(function () { return ""; });
      }).then(function (branch) {
        self.state.branch = String(branch || "").trim() || "main";
        self.logLine("[Git] 分支 " + self.state.branch + "，改动 " + self.state.changed.length + " 项");
        self.renderSidebar();
      });
    });
  };

  AcodePlugin.prototype.localCommit = function () {
    var self = this;
    var message = String(this.state.form.commitMessage || '').trim() ||
      'chore: mobile sync ' + new Date().toISOString();
    return this.withBusy(function () {
      return self.requireRepo().then(function () {
        return self.git('-c core.quotePath=false status --porcelain=v1');
      }).then(function (status) {
        if (!String(status || '').trim()) {
          self.logLine('[Git] 没有需要提交的改动');
          return self.refreshGit();
        }
        return self.git('add -A').then(function () {
          return self.git('commit -m ' + shq(message));
        }).then(function (output) {
          self.state.form.commitMessage = '';
          self.logLine('[Git] 已提交到本地：' + String(output || '').trim().split(String.fromCharCode(10))[0]);
          return self.refreshGit();
        });
      });
    });
  };

  AcodePlugin.prototype.sidebarPush = function () {
    var self = this;
    return this.push().then(function () {
      return self.refreshGit();
    });
  };

  AcodePlugin.prototype.sidebarPull = function () {
    var self = this;
    return this.pull().then(function () {
      return self.refreshGit();
    });
  };

  AcodePlugin.prototype.sidebarSync = function () {
    var self = this;
    return this.quickCommitPush().then(function () {
      return self.refreshGit();
    });
  };

  AcodePlugin.prototype.showDiff = function (filePath) {
    var self = this;
    var path = String(filePath || "").trim();
    if (!path) return Promise.resolve();
    return this.withBusy(function () {
      var dir = normalizePath(self.state.form.projectDir) || self.config.projectDir;
      var full = joinPath(dir, path);
      var item = null;
      for (var i = 0; i < self.state.changed.length; i += 1) {
        if (self.state.changed[i].path === path) item = self.state.changed[i];
      }
      var chain;
      if (item && item.status === "?") {
        chain = self.run("head -c 200000 " + shq(full) + " 2>/dev/null || cat " + shq(full));
      } else {
        chain = self.git("diff --no-color -- " + shq(path)).then(function (unstaged) {
          return self.git("diff --cached --no-color -- " + shq(path)).then(function (staged) {
            var text = String(staged || "") || String(unstaged || "");
            if (text.trim()) return { diff: text, added: false };
            if (item && item.status === "A") return self.run("head -c 200000 " + shq(full) + " 2>/dev/null || cat " + shq(full)).then(function (content) {
              return { diff: content, added: true };
            });
            return { diff: "", added: false };
          });
        });
      }
      return chain.then(function (result) {
        var diff = result.added ? makeAddedDiff(result.diff) : parseUnifiedDiff(result.diff);
        var html = renderDiffHtml(path + (result.added ? "（新增文件）" : ""), diff);
        return self.openDiffHtml(path, html);
      });
    });
  };

  AcodePlugin.prototype.openDiffHtml = function (title, html) {
    var self = this;
    var webview = this.safeRequire("webview");
    if (!webview || typeof webview.create !== "function") {
      throw new Error("当前 Acode 不支持 WebView API，无法打开对比视图");
    }
    if (this.state.diffView) {
      try {
        this.state.diffView.destroy();
      } catch (error) {
        /* ignore */
      }
      this.state.diffView = null;
    }
    return webview.create({ mode: "fullscreen", title: "对比 · " + title }).then(function (view) {
      self.state.diffView = view;
      return view.loadHTML(html);
    }).then(function () {
      var view = self.state.diffView;
      return view && view.show ? view.show() : null;
    });
  };

  AcodePlugin.prototype.openFileInEditor = function (filePath) {
    var self = this;
    var path = String(filePath || "").trim();
    var editorManager = typeof globalThis !== "undefined" ? globalThis.editorManager : null;
    if (!path) return Promise.resolve();
    if (!editorManager || typeof editorManager.addNewFile !== "function") {
      throw new Error("当前 Acode 没有暴露 editorManager，无法在编辑器打开文件");
    }
    var dir = normalizePath(this.state.form.projectDir) || this.config.projectDir;
    var url = toFileUrl(joinPath(dir, path));
    var name = path.split("/").pop();
    var fsModule = this.safeRequire("fs");
    if (!fsModule) {
      editorManager.addNewFile(name, { uri: url, render: true });
      return Promise.resolve();
    }
    return fsModule(url).readFile("utf8").then(function (text) {
      editorManager.addNewFile(name, { uri: url, text: text, render: true });
      self.logLine("[编辑器] 已打开 " + path);
    }).catch(function () {
      editorManager.addNewFile(name, { uri: url, render: true });
    });
  };

  /* Acode implements `alpine` mode as
   *   sh -c "source $PREFIX/init-sandbox.sh <cmd>"
   * and init-sandbox.sh ends with
   *   $PROOT $ARGS /bin/sh $PREFIX/init-alpine.sh "$@"
   * while init-alpine.sh ends with `exec "$@"`. The command therefore arrives as
   * argv, so a shell line like `command -v git` is looked up as a *program*
   * named `command` and dies with exit code 127. Wrapping it in `sh -c '...'`
   * turns it back into argv = [sh, -c, whole-line]. */
  AcodePlugin.prototype.runWith = function (command, alpine) {
    var executor = this.executor();
    if (!executor || typeof executor.execute !== "function") {
      throw new Error("Acode Executor 不可用：请升级 Acode 或检查终端组件是否启用");
    }
    if (!alpine) return executor.execute(command, false);
    return executor.execute("sh -c " + shq(alpinePrologue() + command), true);
  };

  AcodePlugin.prototype.useAlpine = function () {
    return this.config.alpine !== false && this.state.env.mode === "alpine";
  };

  AcodePlugin.prototype.run = function (command) {
    return this.runWith(command, this.useAlpine());
  };

  AcodePlugin.prototype.start = function (command, onData) {
    var executor = this.executor();
    if (!executor || typeof executor.start !== "function") {
      throw new Error("Acode Executor 不可用：无法启动后台进程");
    }
    var alpine = this.useAlpine();
    var text = alpine ? "sh -c " + shq(alpinePrologue() + command) : command;
    return executor.start(text, onData, alpine);
  };

  AcodePlugin.prototype.logLine = function (line) {
    var text = String(line == null ? "" : line).replace(/\s+$/, "");
    if (!text) return;
    var next = this.state.log + text + "\n";
    var lines = next.split("\n");
    if (lines.length > 400) next = lines.slice(lines.length - 400).join("\n");
    this.state.log = next;
    var pre = this.root && this.root.querySelector ? this.root.querySelector("[data-log]") : null;
    if (pre) {
      pre.textContent = this.state.log;
      pre.scrollTop = pre.scrollHeight;
    }
    var side = this.state.sidebarContainer && this.state.sidebarContainer.querySelector
      ? this.state.sidebarContainer.querySelector("[data-slog]")
      : null;
    if (side) {
      side.textContent = this.state.log;
      side.scrollTop = side.scrollHeight;
    }
  };

  AcodePlugin.prototype.setError = function (error) {
    var message = error && error.message ? error.message : String(error || "未知错误");
    this.state.lastError = message;
    this.logLine("[错误] " + message);
    if (this.acode && this.acode.pushNotification) {
      this.acode.pushNotification("Git + Vue Studio", message, { type: "error" });
    }
  };

  AcodePlugin.prototype.busy = function (busy) {
    this.state.busy = !!busy;
    this.render();
  };

  AcodePlugin.prototype.withBusy = function (fn) {
    var self = this;
    this.state.lastError = "";
    this.busy(true);
    return Promise.resolve()
      .then(fn)
      .catch(function (error) {
        self.setError(error);
      })
      .then(function (result) {
        self.busy(false);
        return result;
      });
  };

  /* ---------- environment ---------- */

  /* The plugin must never gate the UI on a value it has not measured yet.
   * `state.env.status` is a small state machine:
   *   unknown  -> nothing measured, no warning shown
   *   checking -> a probe is running
   *   ready    -> git+node+npm usable (mode tells which shell)
   *   partial  -> some tools missing, still usable for git
   *   blocked  -> commands cannot run at all
   */
  AcodePlugin.prototype.readEnvCache = function () {
    try {
      if (typeof localStorage === "undefined") return null;
      var raw = localStorage.getItem(ENV_CACHE_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      if (!data || typeof data !== "object" || !data.caps) return null;
      if (!data.checkedAt || Date.now() - Number(data.checkedAt) > ENV_CACHE_TTL) return null;
      return data;
    } catch (error) {
      return null;
    }
  };

  AcodePlugin.prototype.writeEnvCache = function () {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem(ENV_CACHE_KEY, JSON.stringify({
        checkedAt: this.state.env.checkedAt || Date.now(),
        mode: this.state.env.mode || "",
        installed: !!this.state.env.installed,
        caps: this.state.caps || null
      }));
    } catch (error) {
      /* cache is best effort */
    }
  };

  AcodePlugin.prototype.terminalInstalled = function () {
    var terminal = typeof globalThis !== "undefined" ? globalThis.Terminal : null;
    if (!terminal || typeof terminal.isInstalled !== "function") return Promise.resolve(true);
    return Promise.resolve().then(function () {
      return terminal.isInstalled();
    }).catch(function () {
      return true;
    });
  };

  AcodePlugin.prototype.setEnvState = function (patch) {
    var env = this.state.env;
    Object.keys(patch || {}).forEach(function (key) {
      env[key] = patch[key];
    });
    var summary = summarizeEnvironment({
      caps: this.state.caps,
      mode: env.mode,
      terminalInstalled: env.terminalInstalled,
      packages: (this.state.diagnostics && this.state.diagnostics.packages) || null
    });
    if (summary.level !== "unknown") {
      env.level = summary.level;
      env.headline = summary.headline;
      env.detail = summary.detail;
      env.missing = summary.missing;
      env.action = summary.action || "none";
      env.ready = summary.level === "ok" || summary.level === "warn";
    }
    return summary;
  };

  AcodePlugin.prototype.probeCapabilities = function (mode) {
    var self = this;
    var executor = this.executor();
    var names = ["git", "node", "npm", "python3", "busybox"];
    var command = names.map(function (name) {
      return "command -v " + name + " >/dev/null 2>&1 && echo " + name + "=1 || echo " + name + "=0";
    }).join("; ");

    function attempt(alpine) {
      return Promise.resolve().then(function () {
        return self.runWith(command, alpine);
      }).then(function (text) {
        return parseCapabilities(text);
      }).catch(function (error) {
        self.logLine("[探测] " + (alpine ? "Alpine" : "Android") + " 执行失败：" +
          (error && error.message ? error.message : error));
        return null;
      });
    }

    return attempt(mode === "alpine").then(function (caps) {
      if (!caps) return { caps: parseCapabilities(""), mode: mode };
      if (mode !== "alpine") return { caps: caps, mode: mode };
      var hasTool = caps.git || caps.node;
      if (hasTool) return { caps: caps, mode: mode };
      return attempt(false).then(function (fallback) {
        if (fallback && (fallback.git || fallback.node)) {
          self.logLine("[探测] Alpine 里没有 git/node，降级到 Android 环境");
          return { caps: fallback, mode: "android" };
        }
        return { caps: caps, mode: mode };
      });
    });
  };

  /* Rebuild only the symlinks that Acode's own init-sandbox.sh declares and that
   * are actually missing. Never remove anything: a plain file in the way is a
   * conflict for the user to look at, not ours to delete. */
  AcodePlugin.prototype.repairSandboxLinks = function (stats) {
    var self = this;
    var executor = this.executor();
    return Promise.resolve().then(function () {
      return executor.execute('cat "$PREFIX/init-sandbox.sh"', false);
    }).catch(function (error) {
      self.logLine("[环境] 读不到 Alpine 初始化脚本：" + (error && error.message ? error.message : error));
      return "";
    }).then(function (text) {
      var pairs = parseSymlinkPairs(text);
      if (!pairs.length) return stats;
      self.logLine("[环境] 初始化脚本声明 " + pairs.length + " 个符号链接，开始校验");
      return Promise.resolve().then(function () {
        return executor.execute(symlinkProbeCommand(pairs), false);
      }).then(function (probe) {
        var plan = planSymlinkRepairs(pairs, probe);
        var commands = repairCommands(plan);
        var created = 0;
        var conflicts = 0;
        plan.forEach(function (item) {
          if (item.action === "ok") stats.ok += 1;
          if (item.action === "conflict" || item.action === "unknown") conflicts += 1;
        });
        return commands.reduce(function (chain, command) {
          return chain.then(function () {
            return Promise.resolve().then(function () {
              return executor.execute(command, false);
            }).then(function () {
              created += 1;
            }).catch(function (error) {
              conflicts += 1;
              self.logLine("[环境] 链接创建失败：" + command + " → " + (error && error.message ? error.message : error));
            });
          });
        }, Promise.resolve()).then(function () {
          stats.created += created;
          stats.conflict += conflicts;
          self.logLine("[环境] 链接校验完成：已存在 " + stats.ok + "，新建 " + created +
            (conflicts ? "，跳过 " + conflicts : ""));
          return stats;
        });
      });
    });
  };

  AcodePlugin.prototype.ensureEnvironment = function (force) {
    var self = this;
    if (!force && this._envPromise) return this._envPromise;
    if (!force && (this.state.env.ready || this.state.env.status === "checking")) {
      return Promise.resolve(this.state.env.ready);
    }
    if (!force) {
      var cached = this.readEnvCache();
      if (cached) {
        this.state.caps = cached.caps;
        this.state.capsMode = cached.mode || "";
        this.state.capsText = capabilityText(cached.caps, cached.mode);
        this.setEnvState({
          status: cached.caps.git ? "ready" : cached.caps.node ? "partial" : "blocked",
          installed: !!cached.installed,
          terminalInstalled: !!cached.installed,
          mode: cached.mode || "",
          checkedAt: Number(cached.checkedAt) || 0
        });
        this.logLine("[环境] 复用 " + Math.round((Date.now() - cached.checkedAt) / 60000) +
          " 分钟前的检测结果（「概览」页可强制重测）");
        return Promise.resolve(this.state.env.ready);
      }
    }

    this.setEnvState({ status: "checking", detail: "正在检测环境…" });
    var executor = this.executor();
    var links = { ok: 0, created: 0, conflict: 0 };

    this._envPromise = this.terminalInstalled().then(function (installed) {
      self.state.env.installed = !!installed;
      self.state.env.terminalInstalled = !!installed;
      if (!executor || typeof executor.execute !== "function") {
        self.state.caps = null;
        self.setEnvState({
          status: "blocked",
          mode: "",
          detail: "Acode Executor 不可用：请确认已安装终端组件，或升级 Acode"
        });
        return false;
      }
      var mode = installed && self.config.alpine !== false ? "alpine" : "android";
      var prepare = mode === "alpine" ? self.repairSandboxLinks(links) : Promise.resolve(links);
      return prepare.then(function () {
        return self.probeCapabilities(mode);
      }).then(function (result) {
        self.state.caps = result.caps;
        self.state.capsMode = result.mode;
        self.state.capsText = capabilityText(result.caps, result.mode);
        /* A missing binary has three causes (not installed / broken link / no
         * sandbox). Ask apk before blaming anything, so the banner says the
         * truth and the button does the right thing. */
        var refine = (!result.caps.git && result.mode === "alpine")
          ? self.diagnoseEnvironment()
          : Promise.resolve(null);
        return refine.then(function () {
          self.setEnvState({
            status: result.caps.git ? "ready" : result.caps.node ? "partial" : "blocked",
            mode: result.mode,
            links: links,
            checkedAt: Date.now()
          });
          self.writeEnvCache();
          self.logLine("[环境] " + self.state.env.headline + " · " + self.state.env.detail);
          if (links.created) self.logLine("[环境] 已补建 " + links.created + " 个符号链接");
          if (links.conflict) self.logLine("[环境] " + links.conflict + " 个链接被普通文件占用，已跳过（未删除任何文件）");
          return self.state.env.ready;
        });
      });
    }).catch(function (error) {
      self.state.caps = null;
      self.setEnvState({
        status: "blocked",
        detail: "环境检测失败：" + (error && error.message ? error.message : error)
      });
      self.logLine("[环境] " + self.state.env.detail);
      return false;
    });

    return this._envPromise;
  };

  /* Called by every command path so the first real action self-heals instead of
   * telling the user to go press a button in another tab. */
  AcodePlugin.prototype.ensureReady = function () {
    if (this.state.env.ready) return Promise.resolve(true);
    if (this.state.env.status === "checking" && this._envPromise) return this._envPromise;
    return this.ensureEnvironment(false);
  };

  AcodePlugin.prototype.detect = function (announce) {
    var self = this;
    return this.withBusy(function () {
      return self.ensureEnvironment(true).then(function (ready) {
        if (announce && self.acode && typeof self.acode.pushNotification === "function") {
          self.acode.pushNotification("环境检测完成", self.state.env.headline + " · " + self.state.env.detail, {
            type: self.state.env.level === "ok" ? "success" : "warning"
          });
        }
        self.render();
        return ready;
      });
    });
  };

  /* ---------- capability & toolchain ---------- */

  /* Raw ground truth for when a probe disagrees with reality. Nothing here is
   * inferred: the exact PREFIX, PATH and apk state are printed so a user can
   * paste the output instead of guessing. */
  AcodePlugin.prototype.diagnoseEnvironment = function () {
    var self = this;
    var executor = this.executor();
    if (!executor || typeof executor.execute !== "function") {
      this.state.diagnostics = { raw: "", error: "Executor 不可用", packages: {}, at: Date.now() };
      return Promise.resolve(this.state.diagnostics);
    }
    /* Alpine ships apk in /sbin; an Android PATH often lacks it, so probe by
     * absolute path as well and keep whichever answers first. */
    var command =
      "echo PREFIX=$PREFIX; echo PATH=$PATH; " +
      "if command -v apk >/dev/null 2>&1; then echo APK=$(command -v apk); " +
      "elif [ -x /sbin/apk ]; then echo APK=/sbin/apk; " +
      "elif [ -x /usr/bin/apk ]; then echo APK=/usr/bin/apk; " +
      "else echo APK=; fi; " +
      "command -v git >/dev/null 2>&1 && echo gitbin=1 || echo gitbin=0; " +
      apkPresenceCommand(TOOL_PACKAGES);
    return Promise.resolve().then(function () {
      return self.runWith(command, self.state.env.mode !== "android");
    }).then(function (text) {
      var flags = parseFlags(text);
      var values = parseKeyValues(text);
      var apkPath = values.APK || "";
      flags.apk = !!apkPath;
      var diagnostics = {
        raw: String(text || ""),
        prefix: values.PREFIX || "",
        path: values.PATH || "",
        apkPath: apkPath,
        packages: flags,
        at: Date.now()
      };
      self.state.diagnostics = diagnostics;
      return diagnostics;
    }).catch(function (error) {
      self.state.diagnostics = {
        raw: "",
        error: error && error.message ? error.message : String(error),
        packages: {},
        at: Date.now()
      };
      return self.state.diagnostics;
    });
  };

  /* The docs recommend a visible terminal for anything long-running, so the
   * install path offers both: streaming via Executor, and a real terminal tab
   * where the user can watch apk and answer prompts. */
  AcodePlugin.prototype.openInstallTerminal = function () {
    var self = this;
    var terminal = this.safeRequire("terminal");
    var command = apkInstallCommand(TOOL_PACKAGES);
    function open() {
      if (terminal && typeof terminal.createServer === "function") {
        return terminal.createServer({ name: "Git + Vue 安装" });
      }
      if (terminal && typeof terminal.create === "function") {
        return terminal.create({ name: "Git + Vue 安装", serverMode: true });
      }
      if (self.acode && typeof self.acode.exec === "function") {
        self.acode.exec("new-terminal");
        return null;
      }
      throw new Error("当前 Acode 没有 Terminal API，请手动打开终端并粘贴：\n" + command);
    }
    self.logLine("[安装] 在可见终端里执行：" + command);
    return Promise.resolve().then(open).then(function (instance) {
      var id = instance && (instance.id || (instance.file && instance.file.id));
      if (id == null) return null;
      if (terminal && typeof terminal.write === "function") {
        return terminal.write(String(id), command + "\r");
      }
      return null;
    }).catch(function (error) {
      self.logLine("[安装] 打开终端失败：" + (error && error.message ? error.message : error));
      throw error;
    });
  };

  AcodePlugin.prototype.logDiagnostics = function () {
    var diagnostics = this.state.diagnostics;
    if (!diagnostics) {
      this.logLine("[诊断] 还没有数据，先点「诊断」");
      return;
    }
    this.logLine("[诊断] PREFIX=" + (diagnostics.prefix || "(空)"));
    this.logLine("[诊断] PATH=" + (diagnostics.path || "(空)"));
    if (diagnostics.error) this.logLine("[诊断] 错误：" + diagnostics.error);
    Object.keys(diagnostics.packages || {}).forEach(function (name) {
      this.logLine("[诊断] " + name + "=" + (diagnostics.packages[name] ? "1" : "0"));
    }, this);
    if (diagnostics.raw) {
      this.logLine("[诊断] 原始输出：");
      this.logLine(diagnostics.raw.trim());
    }
  };

  AcodePlugin.prototype.installTools = function () {
    var self = this;
    return this.withBusy(function () {
      var executor = self.executor();
      if (!executor || typeof executor.start !== "function") {
        throw new Error("Acode Executor 不可用：无法安装工具链");
      }
      return self.ensureEnvironment(true).then(function () {
        if (self.state.env.mode !== "alpine") {
          throw new Error("Alpine 尚未初始化：请先在 Acode 里打开一次终端完成初始化，再回来安装");
        }
        self.logLine("> 读取已安装的包，避免把原本就有的当成自己装的");
        return self.diagnoseEnvironment().then(function (diagnostics) {
          var apkPath = diagnostics && diagnostics.apkPath;
          var packages = (diagnostics && diagnostics.packages) || {};
          if (!apkPath) {
            throw new Error("找不到 apk：点「在终端中安装」手动执行，或确认 Alpine 已完成初始化");
          }
          var presence = {};
          TOOL_PACKAGES.forEach(function (name) {
            presence[name] = !!packages[name];
          });
          var known = Object.keys(packages).length;
          if (!known) {
            throw new Error("无法读取 apk 包状态，已取消安装以免误删。可点「在终端中安装」手动执行");
          }
          var journal = recordApkSnapshot(self.readJournal(), presence);
          var missing = TOOL_PACKAGES.filter(function (name) { return !presence[name]; });
          TOOL_PACKAGES.forEach(function (name) {
            if (presence[name]) return;
            var entry = journal.apk[name] || { preexisting: false, installedByUs: false, at: "" };
            entry.installedByUs = true;
            journal.apk[name] = entry;
          });
          self.state.journal = journal;
          self.writeJournal(journal);
          if (!missing.length) {
            self.logLine("[工具链] 包已全部安装，重新检测");
            return self.detect(false);
          }
          self.logLine("[工具链] 待安装：" + missing.join(" ") + "（已登记到安装台账，「维护」页可一键清除）");
          return Promise.resolve().then(function () {
            /* init-alpine.sh tries to install its own requirements on every
             * sandboxed command; installing them once keeps later runs fast.
             * They are deliberately NOT journaled: Acode's terminal needs them. */
            var command = apkInstallCommand(missing, apkPath) +
              "; " + apkBinary(apkPath) + " add --no-cache bash command-not-found tzdata wget || true";
            return self.start(command, function (type, data) {
              if (type === "exit") {
                var code = String(data).trim();
                self.logLine("[工具链] apk 退出码 " + code);
                if (code === "0") {
                  self.detect(false);
                } else {
                  self.logLine("[工具链] 安装失败（退出码 " + code + "），正在打开可见终端复现该命令，方便看完整报错");
                  Promise.resolve(self.openInstallTerminal()).catch(function (error) {
                    self.logLine("[工具链] 无法自动打开终端：" + (error && error.message ? error.message : error));
                  });
                }
                return;
              }
              self.logLine(String(data));
            });
          }).then(function (uuid) {
            self.state.installUuid = uuid;
            self.logLine("[工具链] 安装进行中，完成后会自动重新检测；若失败请用「在终端中安装」查看原因");
          });
        });
      });
    });
  };

  /* One button for the user. It never asks them to choose a cause: it checks the
   * sandbox, repairs links, finds apk by absolute path, installs what is missing
   * and re-detects. If nothing can run, it opens a terminal with the command. */
  AcodePlugin.prototype.oneTapFix = function () {
    var self = this;
    return this.withBusy(function () {
      return self.terminalInstalled().then(function (installed) {
        if (!installed) {
          self.logLine("[一键修好] Alpine 还没装好：打开终端触发 Acode 的安装流程");
          return self.openInstallTerminal().then(function () {
            self.setEnvState({
              status: "blocked",
              detail: "已打开终端：等 Alpine 初始化完成后，再点一次「一键修好」"
            });
            self.render();
            return null;
          });
        }
        return self.ensureEnvironment(true).then(function () {
          self.logDiagnostics();
          var caps = self.state.caps || {};
          if (caps.git && caps.node && caps.npm) {
            self.logLine("[一键修好] 工具链已就绪，无需处理");
            return null;
          }
          var diagnostics = self.state.diagnostics || {};
          if (!diagnostics.apkPath) {
            self.logLine("[一键修好] 找不到 apk：打开终端，请在其中查看 apk 的真实报错");
            return self.openInstallTerminal();
          }
          self.logLine("[一键修好] 使用 " + diagnostics.apkPath + " 安装缺少的包");
          return self.installTools();
        });
      });
    });
  };

  AcodePlugin.prototype.diagnosticsSummary = function () {
    var diagnostics = this.state.diagnostics;
    if (!diagnostics) return "";
    var lines = [
      "PREFIX=" + (diagnostics.prefix || "(空)"),
      "PATH=" + (diagnostics.path || "(空)"),
      "apk=" + (diagnostics.apkPath || "找不到"),
      "gitbin=" + ((diagnostics.packages && diagnostics.packages.gitbin) ? "有" : "无")
    ];
    TOOL_PACKAGES.forEach(function (name) {
      lines.push(name + "=" + (diagnostics.packages && diagnostics.packages[name] ? "1" : "0"));
    });
    return lines.join(String.fromCharCode(10));
  };

  /* ---------- maintenance: install journal + one-click cleanup ---------- */

  /* Acode has no uninstall hook, so the plugin ships its own removal routine.
   * The rule is simple: we may only remove what we can prove we created.
   * `state.journal` records every Alpine package we installed, and a package is
   * always first probed with `apk info -e` so pre-existing tools are never
   * touched. Everything else (projects, node_modules, other plugins) is kept. */

  AcodePlugin.prototype.readJournal = function () {
    try {
      if (typeof localStorage === "undefined") return createJournal();
      return normalizeJournal(JSON.parse(localStorage.getItem(JOURNAL_KEY) || "null"));
    } catch (error) {
      return createJournal();
    }
  };

  AcodePlugin.prototype.writeJournal = function (journal) {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(JOURNAL_KEY, JSON.stringify(normalizeJournal(journal)));
      }
    } catch (error) {
      /* ignore */
    }
  };

  AcodePlugin.prototype.loadJournal = function () {
    var journal = this.readJournal();
    this.state.journal = journal;
    return journal;
  };

  AcodePlugin.prototype.cleanupPlan = function (removeToolchain) {
    var plan = planCleanup(this.readJournal(), { removeToolchain: !!removeToolchain });
    this.state.cleanup = {
      plan: plan,
      removeToolchain: !!removeToolchain,
      armedAt: 0,
      report: []
    };
    return plan;
  };

  /* Two-step confirmation without depending on Acode's dialog API: the first
   * tap builds a dry-run plan, the second one inside 15 s executes it. */
  /* "生成清理计划" only ever previews; it arms the confirm button for 15 s. */
  AcodePlugin.prototype.previewCleanup = function (removeToolchain) {
    var plan = this.cleanupPlan(removeToolchain);
    this.state.cleanup.armedAt = Date.now();
    this.logLine("[维护] 已生成清理计划，确认无误后在 15 秒内点「确认清除」");
    this.render();
    return plan;
  };

  AcodePlugin.prototype.armCleanup = function (removeToolchain) {
    var current = this.state.cleanup;
    var wanted = !!removeToolchain;
    var fresh = !!(current && current.armedAt && Date.now() - current.armedAt < 15000 &&
      current.removeToolchain === wanted);
    if (fresh) return this.runCleanup();
    this.previewCleanup(wanted);
    return Promise.resolve(this.state.cleanup.plan);
  };

  AcodePlugin.prototype.runCleanup = function () {
    var self = this;
    var cleanup = this.state.cleanup;
    if (!cleanup) return Promise.resolve(null);
    var plan = cleanup.plan;
    var executor = this.executor();
    var journalBackup = this.readJournal();
    var report = [];
    var failed = 0;

    function note(message) {
      report.push(message);
      self.logLine(message);
    }

    var order = { processes: 1, registrations: 2, secrets: 3, apk: 4, files: 5, storage: 9 };
    var steps = plan.steps.slice().sort(function (a, b) {
      return (order[a.id] || 6) - (order[b.id] || 6);
    });

    return this.withBusy(function () {
      return steps.reduce(function (chain, step) {
        return chain.then(function () {
          if (step.id === "processes") {
            var uuids = ["runUuid", "devUuid", "staticUuid", "installUuid"].map(function (key) {
              return self.state[key];
            }).filter(Boolean);
            self.state.runUuid = "";
            self.state.devUuid = "";
            self.state.staticUuid = "";
            self.state.installUuid = "";
            if (!uuids.length) {
              note("· 没有正在运行的后台进程");
              return null;
            }
            if (!executor || typeof executor.stop !== "function") {
              failed += 1;
              note("· 无法停止进程：Executor 不可用");
              return null;
            }
            return uuids.reduce(function (inner, uuid) {
              return inner.then(function () {
                return Promise.resolve().then(function () {
                  return executor.stop(uuid);
                }).then(function () {
                  note("· 已停止进程 " + uuid);
                }).catch(function () {
                  note("· 进程 " + uuid + " 已退出（忽略）");
                });
              });
            }, Promise.resolve());
          }

          if (step.id === "registrations") {
            try {
              var sidebarApps = self.acode.require("sidebarApps");
              if (sidebarApps && typeof sidebarApps.remove === "function") {
                sidebarApps.remove(PLUGIN_ID + ".sidebar");
                note("· 侧栏应用已注销");
              }
            } catch (error) {
              /* already gone */
            }
            try {
              var commands = self.acode.require("commands");
              ["open", "sync", "run", "browser", "cleanup"].forEach(function (name) {
                if (commands && typeof commands.removeCommand === "function") {
                  commands.removeCommand(PLUGIN_ID + "." + name);
                }
              });
              note("· 命令面板入口已注销");
            } catch (error) {
              /* already gone */
            }
            try {
              self.acode.require("actionStack").remove(PLUGIN_ID);
              note("· 返回键栈已清理");
            } catch (error) {
              /* already gone */
            }
            try {
              if (typeof self.acode.removeIcon === "function") {
                self.acode.removeIcon(SIDEBAR_ICON_NAME);
                note("· 侧栏图标已注销");
              }
            } catch (error) {
              /* icon API is optional */
            }
            ["webview", "diffView"].forEach(function (key) {
              var view = self.state[key];
              if (view && typeof view.destroy === "function") {
                try {
                  view.destroy();
                } catch (error) {
                  /* ignore */
                }
              }
              self.state[key] = null;
            });
            self.state.shown = false;
            return null;
          }

          if (step.id === "secrets") {
            return Promise.resolve().then(function () {
              return self.secrets.remove(TOKEN_KEY);
            }).then(function () {
              self.state.tokenMask = "未设置";
              note("· GitHub Token 已删除");
            }).catch(function (error) {
              failed += 1;
              note("· Token 删除失败：" + (error && error.message ? error.message : error));
            });
          }

          if (step.id === "apk") {
            if (!cleanup.removeToolchain) {
              note("· 工具链保留（" + (step.packages || []).join(" ") + "）；需要时可勾选「连同工具链一起卸载」");
              return null;
            }
            if (!executor || typeof executor.execute !== "function") {
              failed += 1;
              note("· 无法卸载工具链：Executor 不可用");
              return null;
            }
            var command = apkRemoveCommand(step.packages);
            if (!command) return null;
            return Promise.resolve().then(function () {
              return executor.execute(command, self.useAlpine());
            }).then(function (output) {
              var last = String(output || "").trim().split("\n").pop();
              note("· 已卸载本插件安装的包：" + step.packages.join(" ") + (last ? "（" + last + "）" : ""));
            }).catch(function (error) {
              failed += 1;
              note("· 卸载工具链失败：" + (error && error.message ? error.message : error) + "，可稍后重试");
            });
          }

          if (step.id === "files") {
            var paths = (step.paths || []).filter(function (path) {
              return isSafeRemovalPath(path);
            });
            if (!paths.length) {
              note("· 没有需要删除的插件目录");
              return null;
            }
            if (!executor || typeof executor.execute !== "function") {
              failed += 1;
              note("· 无法删除插件目录：Executor 不可用");
              return null;
            }
            return paths.reduce(function (inner, path) {
              return inner.then(function () {
                return Promise.resolve().then(function () {
                  return executor.execute("rm -rf " + shq(path), self.useAlpine());
                }).then(function () {
                  note("· 已删除插件目录 " + path);
                }).catch(function (error) {
                  failed += 1;
                  note("· 删除失败 " + path + "：" + (error && error.message ? error.message : error));
                });
              });
            }, Promise.resolve());
          }

          if (step.id === "storage") {
            var removed = 0;
            (step.keys || []).forEach(function (key) {
              try {
                if (typeof localStorage !== "undefined") {
                  localStorage.removeItem(key);
                  removed += 1;
                }
              } catch (error) {
                /* ignore */
              }
            });
            note("· 已删除 " + removed + " 项本地配置与台账");
            return null;
          }
          return null;
        });
      }, Promise.resolve()).then(function () {
        if (failed) {
          self.writeJournal(journalBackup);
          note("[维护] " + failed + " 步未完成，安装台账已保留，可直接再次清理重试");
        } else {
          note("[维护] 清理完成，插件未留下可追踪的残留");
        }
        cleanup.report = report;
        cleanup.armedAt = 0;
        self.state.log = "";
        self.render();
        return report;
      });
    });
  };

  /* ---------- hook ordering ---------- */

  AcodePlugin.prototype.pickFolder = function () {
    var self = this;
    return this.withBusy(function () {
      var fileBrowser = self.acode.require("fileBrowser");
      return fileBrowser("folder", "选择项目所在目录", true, [
        { name: "Projects", url: self.config.projectDir }
      ]).then(function (selected) {
        if (!selected || selected.type !== "folder") return;
        var path = normalizePath(selected.url);
        if (!path) {
          throw new Error("该目录无法在 Alpine 中访问（SAF content:// 路径不受支持），请选择真实文件路径");
        }
        self.config.projectDir = path;
        self.state.form.projectDir = path;
        saveConfig(self.config);
        self.logLine("[项目目录] " + path);
      });
    });
  };

  /* ---------- GitHub ---------- */

  AcodePlugin.prototype.ghFetch = function (path, token, options) {
    var opts = options || {};
    var headers = Object.assign(
      {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28"
      },
      opts.headers || {}
    );
    if (token) headers.Authorization = "Bearer " + token;
    if (opts.body && typeof opts.body !== "string") {
      headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(opts.body);
    }
    return fetch("https://api.github.com" + path, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body
    }).then(function (response) {
      return response.text().then(function (text) {
        var data = text;
        try {
          data = text ? JSON.parse(text) : null;
        } catch (error) {
          /* keep raw text */
        }
        if (!response.ok) {
          var message = data && data.message ? data.message : "GitHub API " + response.status;
          throw new Error(message);
        }
        return data;
      });
    });
  };

  AcodePlugin.prototype.saveToken = function () {
    var self = this;
    return this.withBusy(function () {
      var token = String(self.state.form.token || "").trim();
      if (!token) throw new Error("请先填写 GitHub Personal Access Token");
      return self.secrets.set(TOKEN_KEY, token).then(function () {
        self.state.form.token = "";
        return self.secrets.get(TOKEN_KEY);
      }).then(function (saved) {
        self.state.tokenMask = maskSecret(saved);
        if (!self.secrets.trusted) {
          self.logLine("[警告] 当前 Acode 未提供加密 ctx，Token 仅保存在本次会话内存中");
        }
        self.logLine("[GitHub] Token 已保存 " + self.state.tokenMask);
      });
    });
  };

  AcodePlugin.prototype.verifyToken = function () {
    var self = this;
    return this.withBusy(function () {
      return self.secrets.get(TOKEN_KEY).then(function (token) {
        if (!token) throw new Error("尚未保存 GitHub Token");
        return self.ghFetch("/user", token).then(function (user) {
          self.logLine("[GitHub] 已登录 " + (user.login || "未知用户"));
          if (self.acode.pushNotification) {
            self.acode.pushNotification("GitHub 连接成功", "@" + user.login, { type: "success" });
          }
        });
      });
    });
  };

  AcodePlugin.prototype.clearToken = function () {
    var self = this;
    return this.withBusy(function () {
      return self.secrets.remove(TOKEN_KEY).then(function () {
        self.state.tokenMask = "未设置";
        self.logLine("[GitHub] Token 已清除");
      });
    });
  };

  AcodePlugin.prototype.listRepos = function () {
    var self = this;
    return this.withBusy(function () {
      return self.secrets.get(TOKEN_KEY).then(function (token) {
        if (!token) throw new Error("尚未保存 GitHub Token");
        return self.ghFetch("/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member", token)
          .then(function (repos) {
            self.state.repos = Array.isArray(repos) ? repos : [];
            self.logLine("[GitHub] 已载入 " + self.state.repos.length + " 个仓库");
          });
      });
    });
  };

  AcodePlugin.prototype.createRepo = function () {
    var self = this;
    return this.withBusy(function () {
      var name = String(self.state.form.newRepoName || "").trim();
      if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error("仓库名只能包含字母、数字、点、下划线和连字符");
      var isPrivate = !!self.state.form.newRepoPrivate;
      return self.secrets.get(TOKEN_KEY).then(function (token) {
        if (!token) throw new Error("尚未保存 GitHub Token");
        return self.ghFetch("/user/repos", token, {
          method: "POST",
          body: { name: name, private: isPrivate, auto_init: false }
        });
      }).then(function (repo) {
        self.logLine("[GitHub] 已创建 " + repo.full_name);
        self.state.form.cloneUrl = repo.clone_url;
        self.state.form.newRepoName = "";
        return self.listRepos();
      });
    });
  };

  AcodePlugin.prototype.cloneRepo = function () {
    var self = this;
    return this.withBusy(function () {
      var url = String(self.state.form.cloneUrl || "").trim();
      var parsed = parseRepoUrl(url);
      if (!parsed) throw new Error("请输入 GitHub 仓库地址，例如 https://github.com/user/repo.git");
      var parent = normalizePath(self.state.form.projectDir) || self.config.projectDir;
      var target = joinPath(parent, parsed.name);
      return self.secrets.get(TOKEN_KEY).then(function (token) {
        var command =
          "mkdir -p " + shq(parent) + " && " +
          "if [ -e " + shq(target) + " ]; then echo '__EXISTS__'; else " +
          "git " + gitAuthConfig(token) + " clone " + shq(url) + " " + shq(target) + "; fi";
        return self.requireTools(["git"]).then(function () {
          return self.run(command);
        });
      }).then(function (output) {
        if (String(output).indexOf("__EXISTS__") >= 0) {
          throw new Error("目标目录已存在：" + target + "，换一个目录或先手动删除");
        }
        self.config.lastRepo = url;
        saveConfig(self.config);
        self.state.form.browserUrl = "http://127.0.0.1:" + self.config.port;
        self.logLine("[Git] 克隆完成：" + target);
        self.logLine(String(output || "").trim());
        self.state.form.projectDir = target;
        self.config.projectDir = target;
        saveConfig(self.config);
        return self.hardenRepo().then(function () {
          self.logLine("[Git] 已设置换行与路径兼容选项（autocrlf=false, quotePath=false）");
        });
      });
    });
  };

  AcodePlugin.prototype.openGithub = function () {
    var self = this;
    return this.withBusy(function () {
      var url = String(self.state.form.cloneUrl || "").trim();
      var parsed = parseRepoUrl(url);
      if (!parsed) throw new Error("请先在仓库页填写有效的 GitHub 仓库地址");
      var target = "https://github.com/" + encodeURIComponent(parsed.owner) + "/" + encodeURIComponent(parsed.name);
      return self.openBrowser(target, "GitHub · " + parsed.name);
    });
  };

  /* ---------- local git ---------- */

  AcodePlugin.prototype.gitCommand = function (argumentsText) {
    var self = this;
    return this.ensureReady().then(function (ready) {
      if (!ready) {
        throw new Error("Git 不可用：" + (self.state.env.detail || "请先点「检测环境」") +
          "。可在「概览」页点「修复环境 / 安装工具链」。");
      }
      var dir = normalizePath(self.state.form.projectDir) || self.config.projectDir;
      return self.secrets.get(TOKEN_KEY).then(function (token) {
        return "cd " + shq(dir) + " && git " + gitAuthConfig(token) + " " + argumentsText;
      });
    });
  };

  AcodePlugin.prototype.git = function (argumentsText) {
    var self = this;
    return this.gitCommand(argumentsText).then(function (command) {
      return self.run(command);
    });
  };

  AcodePlugin.prototype.gitShow = function (title, argumentsText) {
    var self = this;
    return this.withBusy(function () {
      self.logLine("> git " + argumentsText);
      return self.git(argumentsText).then(function (output) {
        self.logLine("[" + title + "]");
        self.logLine(String(output || "").trim() || "(无输出)");
      });
    });
  };

  AcodePlugin.prototype.requireRepo = function () {
    var dir = normalizePath(this.state.form.projectDir) || this.config.projectDir;
    return this.run("[ -d " + shq(dir + "/.git") + " ] && echo 1 || echo 0").then(function (output) {
      if (String(output).trim() !== "1") {
        throw new Error("当前项目目录不是 Git 仓库：" + dir + "（先在 Git 页签点击「初始化仓库」）");
      }
      return true;
    });
  };

  AcodePlugin.prototype.currentBranch = function () {
    return this.git("rev-parse --abbrev-ref HEAD").then(function (output) {
      return String(output || "").trim() || "main";
    });
  };

  AcodePlugin.prototype.initRepo = function () {
    var self = this;
    var dir = normalizePath(this.state.form.projectDir) || this.config.projectDir;
    return this.withBusy(function () {
      var command =
        "mkdir -p " + shq(dir) + " && cd " + shq(dir) + " && " +
        "if [ -d .git ]; then echo '__INITIALIZED__'; else git init && git symbolic-ref HEAD refs/heads/main; fi";
      return self.requireTools(["git"]).then(function () {
        return self.run(command);
      }).then(function (output) {
        if (String(output).indexOf("__INITIALIZED__") >= 0) {
          self.logLine("[Git] 该目录已经是 Git 仓库");
          return;
        }
        self.logLine("[Git] 已初始化仓库（main 分支）");
        self.logLine(String(output || "").trim());
        return self.hardenRepo().then(function () {
          self.logLine("[Git] 已设置换行与路径兼容选项（autocrlf=false, quotePath=false）");
        });
      });
    });
  };

  AcodePlugin.prototype.setRemote = function () {
    var self = this;
    return this.withBusy(function () {
      var url = String(self.state.form.cloneUrl || "").trim();
      if (!parseRepoUrl(url)) throw new Error("请先填写有效的 GitHub 仓库地址");
      return self.requireRepo().then(function () {
        return self.git("remote remove origin >/dev/null 2>&1 || true");
      }).then(function () {
        return self.git("remote add origin " + shq(url));
      }).then(function () {
        self.config.lastRepo = url;
        saveConfig(self.config);
        self.logLine("[Git] origin 已指向 " + url);
      });
    });
  };

  AcodePlugin.prototype.stageAll = function () {
    return this.gitShow("已暂存", "add -A");
  };

  AcodePlugin.prototype.commit = function () {
    var self = this;
    return this.withBusy(function () {
      var message = String(self.state.form.commitMessage || '').trim();
      if (!message) throw new Error('请填写提交说明');
      return self.requireRepo().then(function () {
        return self.git('-c core.quotePath=false status --porcelain=v1');
      }).then(function (status) {
        if (!String(status || '').trim()) {
          self.logLine('[Git] 没有需要提交的改动');
          return null;
        }
        return self.git('add -A').then(function () {
          return self.git('commit -m ' + shq(message));
        }).then(function (output) {
          self.state.form.commitMessage = '';
          self.logLine('[Git] 提交完成');
          self.logLine(String(output || '').trim());
          return null;
        });
      }).then(function () {
        return self.refreshGit();
      });
    });
  };

  AcodePlugin.prototype.push = function () {
    var self = this;
    return this.withBusy(function () {
      return self.requireRepo().then(function () {
        return self.currentBranch();
      }).then(function (branch) {
        self.logLine("> git push -u origin " + branch);
        return self.git("push -u origin " + shq(branch));
      }).then(function (output) {
        self.logLine("[Git] 推送完成");
        self.logLine(String(output || "").trim());
      });
    });
  };

  AcodePlugin.prototype.pull = function () {
    var self = this;
    return this.withBusy(function () {
      return self.requireRepo().then(function () {
        return self.currentBranch();
      }).then(function (branch) {
        self.logLine("> git pull --no-rebase origin " + branch);
        return self.git("pull --no-rebase origin " + shq(branch));
      }).then(function (output) {
        self.logLine("[Git] 拉取完成");
        self.logLine(String(output || "").trim());
      });
    });
  };

  AcodePlugin.prototype.quickCommitPush = function () {
    var self = this;
    var message = String(this.state.form.commitMessage || '').trim() || 'mobile sync ' + new Date().toISOString();
    return this.withBusy(function () {
      var branch = '';
      return self.requireRepo().then(function () {
        return self.git('-c core.quotePath=false status --porcelain=v1');
      }).then(function (status) {
        if (!String(status || '').trim()) {
          self.logLine('[Git] 没有需要提交的改动，直接同步');
          return null;
        }
        return self.git('add -A').then(function () {
          return self.git('commit -m ' + shq(message));
        }).then(function (commitOutput) {
          self.state.form.commitMessage = '';
          self.logLine('[Git] 提交完成：' + String(commitOutput || '').trim().split(String.fromCharCode(10))[0]);
          return null;
        });
      }).then(function () {
        return self.currentBranch();
      }).then(function (name) {
        branch = name;
        return self.git('remote get-url origin').catch(function () {
          return '';
        });
      }).then(function (remote) {
        if (!String(remote || '').trim()) {
          self.logLine('[Git] 还没有绑定远程仓库，本次只做本地提交');
          return null;
        }
        return self.git('pull --no-rebase origin ' + shq(branch)).catch(function (error) {
          self.logLine('[提示] pull 未完成：' + (error && error.message ? error.message : error));
          return null;
        }).then(function () {
          return self.git('push -u origin ' + shq(branch));
        }).then(function (output) {
          self.logLine('[Git] 同步完成');
          self.logLine(String(output || '').trim());
          return null;
        });
      }).then(function () {
        return self.refreshGit();
      });
    });
  };

  /* ---------- Vue ---------- */

  AcodePlugin.prototype.fs = function () {
    return this.acode.require("fs");
  };

  AcodePlugin.prototype.ensureDirectory = function (path) {
    var self = this;
    var fs = this.fs();
    var segments = normalizePath(path).split("/").filter(Boolean);
    var current = "";
    var chain = Promise.resolve();
    segments.forEach(function (segment) {
      var parent = current;
      current = current + "/" + segment;
      chain = chain.then(function () {
        return fs(toFileUrl(current)).exists().then(function (exists) {
          if (exists) return null;
          return fs(toFileUrl(parent)).createDirectory(segment);
        });
      });
    });
    return chain.catch(function () {
      return self.run("mkdir -p " + shq(path));
    }).then(function () {
      return current;
    });
  };

  AcodePlugin.prototype.writeTextFile = function (path, content) {
    var fs = this.fs();
    var url = toFileUrl(path);
    var self = this;
    var name = path.split("/").pop();
    var parent = path.slice(0, path.length - name.length - 1);
    return this.ensureDirectory(parent).then(function () {
      return fs(url).exists();
    }).then(function (exists) {
      if (exists) return fs(url).writeFile(content);
      return fs(toFileUrl(parent)).createFile(name, content);
    }).catch(function (error) {
      throw new Error("写入文件失败 " + path + "：" + (error && error.message ? error.message : error));
    });
  };

  AcodePlugin.prototype.createVueProject = function () {
    var self = this;
    return this.withBusy(function () {
      var name = String(self.state.form.vueName || "").trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
        throw new Error("项目名只能以字母或数字开头，且只包含字母、数字、点、下划线和连字符");
      }
      var parent = normalizePath(self.state.form.projectDir) || self.config.projectDir;
      var target = joinPath(parent, name);
      return self.run("[ -e " + shq(target) + " ] && echo 1 || echo 0").then(function (output) {
        if (String(output).trim() === "1") throw new Error("目录已存在：" + target);
        var template = buildVueTemplate(name);
        var files = Object.keys(template);
        return files.reduce(function (chain, file) {
          return chain.then(function () {
            return self.writeTextFile(joinPath(target, file), template[file]);
          });
        }, Promise.resolve()).then(function () {
          self.config.projectDir = target;
          self.state.form.projectDir = target;
          self.state.form.browserUrl = "http://127.0.0.1:" + self.config.port;
          saveConfig(self.config);
          self.logLine("[Vue] 已创建项目 " + target + "（" + files.length + " 个文件）");
          self.logLine("[Vue] 下一步：点击「安装依赖」，然后「启动开发服务器」");
        });
      });
    });
  };

  AcodePlugin.prototype.requireTools = function (names) {
    var self = this;
    return this.ensureReady().then(function (ready) {
      var caps = self.state.caps || {};
      var missing = (names || []).filter(function (name) {
        return !caps[name];
      });
      if (!ready || missing.length) {
        throw new Error("需要先安装工具链：" + (missing.join(" / ") || "git") +
          "。到「概览」页点「一键安装工具链」。");
      }
      return true;
    });
  };

  AcodePlugin.prototype.npmInstall = function () {
    var self = this;
    return this.withBusy(function () {
      var dir = normalizePath(self.state.form.projectDir) || self.config.projectDir;
      return self.requireTools(["node", "npm"]).then(function () {
        self.logLine("> npm install --no-fund --no-audit（" + dir + "）");
        return self.start("cd " + shq(dir) + " && npm install --no-fund --no-audit", function (type, data) {
          if (type === "exit") {
            self.logLine("[npm install] 退出码 " + data);
            return;
          }
          self.logLine(String(data));
        });
      }).then(function (uuid) {
        self.state.installUuid = uuid;
      });
    });
  };

  AcodePlugin.prototype.startDev = function () {
    var self = this;
    return this.withBusy(function () {
      if (self.state.devUuid) throw new Error("开发服务器已在运行，请先停止");
      var dir = normalizePath(self.state.form.projectDir) || self.config.projectDir;
      var port = parsePort(self.state.form.port, self.config.port);
      return self.requireTools(["node", "npm"]).then(function () {
        self.config.port = port;
        saveConfig(self.config);
        self.logLine("> npm run dev -- --host 127.0.0.1 --port " + port);
        return self.start(
          "cd " + shq(dir) + " && npm run dev -- --host 127.0.0.1 --port " + port + " --strictPort",
          function (type, data) {
            if (type === "exit") {
              self.state.devUuid = "";
              self.logLine("[Vite] 已退出，退出码 " + data);
              return;
            }
            var line = String(data);
            var url = extractLocalUrl(line);
            if (url && url !== self.state.form.browserUrl) {
              self.state.form.browserUrl = url;
              self.logLine("[自动识别] 本地地址 " + url);
            }
            self.logLine(line);
          }
        );
      }).then(function (uuid) {
        self.state.devUuid = uuid;
        self.state.runUuid = uuid;
        self.state.runKind = "vite";
        self.state.form.browserUrl = "http://127.0.0.1:" + port;
        self.logLine("[Vite] 已启动，前往「预览」页签打开");
      });
    });
  };

  AcodePlugin.prototype.stopDev = function () {
    var self = this;
    return this.withBusy(function () {
      var executor = self.executor();
      if (!self.state.devUuid || !executor) throw new Error("没有正在运行的开发服务器");
      return executor.stop(self.state.devUuid).then(function () {
        self.state.devUuid = "";
        self.state.runUuid = "";
        self.state.runKind = "";
        self.logLine("[Vite] 已停止");
      });
    });
  };

  AcodePlugin.prototype.buildVue = function () {
    var self = this;
    return this.withBusy(function () {
      var dir = normalizePath(self.state.form.projectDir) || self.config.projectDir;
      return self.requireTools(["node", "npm"]).then(function () {
        self.logLine("> npm run build");
        return self.start("cd " + shq(dir) + " && npm run build", function (type, data) {
          if (type === "exit") {
            self.logLine("[build] 退出码 " + data);
            return;
          }
          self.logLine(String(data));
        });
      });
    });
  };

  /* ---------- browser ---------- */

  /* ---------- one-click Vue ---------- */

  AcodePlugin.prototype.waitFor = function (check, timeoutMs, intervalMs) {
    var deadline = Date.now() + (timeoutMs || 30000);
    function loop() {
      return Promise.resolve().then(check).then(function (ok) {
        if (ok) return true;
        if (Date.now() > deadline) return false;
        return new Promise(function (resolve) {
          setTimeout(resolve, intervalMs || 2000);
        }).then(loop);
      });
    }
    return loop();
  };

  /* Vite prints its URL before the port accepts connections, so poll the port
   * itself instead of trusting the log line order. */
  AcodePlugin.prototype.waitForHttp = function (url, timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 45000);
    function attempt() {
      return Promise.resolve().then(function () {
        return fetch(url, { mode: "no-cors", cache: "no-store" });
      }).then(function () {
        return true;
      }).catch(function () {
        if (Date.now() > deadline) return false;
        return new Promise(function (resolve) {
          setTimeout(resolve, 1000);
        }).then(attempt);
      });
    }
    return attempt();
  };

  /* Install dependencies only when they are missing, start the dev server, wait
   * until the port answers, then open the preview. One button, no babysitting. */
  AcodePlugin.prototype.oneClickVue = function () {
    var self = this;
    return this.withBusy(function () {
      var dir = normalizePath(self.state.form.projectDir) || self.config.projectDir;
      var port = parsePort(self.state.form.port, self.config.port);
      return self.requireTools(["node", "npm"]).then(function () {
        return self.run("[ -f " + shq(joinPath(dir, "package.json")) + " ] && echo 1 || echo 0");
      }).then(function (output) {
        if (String(output || "").trim() !== "1") {
          throw new Error("当前目录没有 package.json：先创建 Vue 项目，或把项目目录切到项目根目录");
        }
        return self.run("[ -d " + shq(joinPath(dir, "node_modules")) + " ] && echo 1 || echo 0");
      }).then(function (output) {
        if (String(output || "").trim() === "1") return true;
        self.logLine("[一键启动] 未发现 node_modules，先安装依赖（首次较慢，请保持前台）");
        return self.npmInstall().then(function () {
          return self.waitFor(function () {
            return self.run("[ -d " + shq(joinPath(dir, "node_modules")) + " ] && echo 1 || echo 0")
              .then(function (value) { return String(value || "").trim() === "1"; })
              .catch(function () { return false; });
          }, 600000, 3000);
        });
      }).then(function (installed) {
        if (installed !== true) {
          throw new Error("依赖安装超时（10 分钟）：请到「在终端中安装」或终端里手动执行 npm install");
        }
        return self.state.devUuid ? Promise.resolve(true) : self.startDev();
      }).then(function () {
        var url = "http://127.0.0.1:" + port;
        self.logLine("[一键启动] 等待 " + url + " 响应…");
        return self.waitForHttp(url, 60000).then(function (ready) {
          if (!ready) {
            self.logLine("[一键启动] 端口 60 秒内没有响应：可能端口被占用或 Vite 启动失败，看下方日志");
          } else {
            self.logLine("[一键启动] 服务已就绪");
          }
          self.state.form.browserUrl = url;
          return self.openBrowser(url, "Vite 预览");
        });
      });
    });
  };

  AcodePlugin.prototype.openBrowser = function (url, title) {
    var self = this;
    var webview = this.acode.require("webview");
    var target = String(url || "").trim();
    if (!isHttpUrl(target)) throw new Error("内置浏览器只支持 http:// 或 https:// 地址");
    var chain = this.state.webview ? Promise.resolve(this.state.webview) : webview.create({
      mode: "fullscreen",
      title: title || "Git + Vue 浏览器",
      allowNavigation: true
    });
    return chain.then(function (view) {
      self.state.webview = view;
      return view.loadURL(target);
    }).then(function () {
      return self.state.webview.show ? self.state.webview.show() : null;
    }).then(function () {
      self.logLine("[浏览器] " + target);
    });
  };

  AcodePlugin.prototype.reloadBrowser = function () {
    var self = this;
    return this.withBusy(function () {
      if (!self.state.webview) throw new Error("请先打开内置浏览器");
      return self.state.webview.reload();
    });
  };

  AcodePlugin.prototype.openBrowserFromField = function () {
    var self = this;
    return this.withBusy(function () {
      return self.openBrowser(self.state.form.browserUrl, "Git + Vue 浏览器");
    });
  };

  AcodePlugin.prototype.startStatic = function () {
    var self = this;
    return this.withBusy(function () {
      if (self.state.staticUuid) throw new Error("静态服务器已在运行，请先停止");
      var dir = normalizePath(self.state.form.projectDir) || self.config.projectDir;
      var port = parsePort(self.state.form.staticPort, self.config.staticPort);
      return self.ensureReady().then(function (ready) {
        var caps = self.state.caps || { python3: false, busybox: false };
        if (!ready || (!caps.python3 && !caps.busybox)) {
          throw new Error("静态预览需要 python3 或 busybox：到「概览」页安装工具链后重试");
        }
        self.config.staticPort = port;
        saveConfig(self.config);
        var command = caps.python3
          ? "cd " + shq(dir) + " && python3 -m http.server " + port + " --bind 127.0.0.1"
          : "cd " + shq(dir) + " && busybox httpd -f -p 127.0.0.1:" + port;
        self.logLine("> " + command);
        return self.start(command, function (type, data) {
          if (type === "exit") {
            self.state.staticUuid = "";
            self.logLine("[静态服务] 已退出，退出码 " + data);
            return;
          }
          self.logLine(String(data));
        });
      }).then(function (uuid) {
        self.state.staticUuid = uuid;
        self.state.runUuid = uuid;
        self.state.runKind = "static";
        self.state.form.browserUrl = "http://127.0.0.1:" + port;
        self.logLine("[静态服务] http://127.0.0.1:" + port);
      });
    });
  };

  AcodePlugin.prototype.stopStatic = function () {
    var self = this;
    return this.withBusy(function () {
      var executor = self.executor();
      if (!self.state.staticUuid || !executor) throw new Error("没有正在运行的静态服务器");
      return executor.stop(self.state.staticUuid).then(function () {
        self.state.staticUuid = "";
        self.state.runUuid = "";
        self.state.runKind = "";
        self.logLine("[静态服务] 已停止");
      });
    });
  };

  AcodePlugin.prototype.detectProject = function () {
    var self = this;
    var dir = normalizePath(this.state.form.projectDir) || this.config.projectDir;
    var names = ["package.json", "vite.config.js", "vite.config.ts", "vue.config.js", "index.html"];
    var commands = fileProbeCommands(dir, names);
    return Promise.all(commands.map(function (command) {
      return self.run(command).then(function (output) {
        return String(output || "").trim() === "1" ? "1" : "0";
      }).catch(function () { return "0"; });
    })).then(function (values) {
      var flags = {};
      names.forEach(function (name, index) {
        flags[name] = values[index] === "1";
      });
      if (!flags["package.json"]) {
        return {
          kind: flags["index.html"] ? "static" : "unknown",
          script: "",
          dir: dir
        };
      }
      return self.run("cd " + shq(dir) + " && cat package.json").then(function (text) {
        var pkg = {};
        try {
          pkg = JSON.parse(String(text || ""));
        } catch (error) {
          throw new Error("package.json 不是合法 JSON，无法判断如何运行");
        }
        var scripts = pkg.scripts || {};
        var scriptName = "";
        ["dev", "start", "serve", "preview"].some(function (name) {
          if (typeof scripts[name] === "string") {
            scriptName = name;
            return true;
          }
          return false;
        });
        var info = detectProjectType({
          scripts: scripts,
          scriptName: scriptName,
          hasViteConfig: !!(flags["vite.config.js"] || flags["vite.config.ts"]),
          hasIndexHtml: !!flags["index.html"]
        });
        info.dir = dir;
        return info;
      });
    });
  };

  AcodePlugin.prototype.smartRun = function () {
    var self = this;
    return this.withBusy(function () {
      var stopFirst = self.state.runUuid
        ? self.stopRun().catch(function () { return null; })
        : Promise.resolve();
      return stopFirst.then(function () {
        return self.ensureReady();
      }).then(function (ready) {
        if (!ready) {
          throw new Error("命令行环境不可用：" + (self.state.env.detail || "请先检测环境"));
        }
        return self.detectProject();
      }).then(function (info) {
        if (info.kind === "unknown") {
          throw new Error("未找到 package.json 或 index.html，无法判断如何运行。请先把项目目录切到项目根目录");
        }
        var caps = self.state.caps || { python3: false, busybox: false };
        var port = parsePort(self.state.form.port, self.config.port);
        var command = buildRunCommand(info.kind, info.dir, port, info.script, caps.python3, caps.busybox);
        if (!command) {
          throw new Error(info.kind === "static"
            ? "静态预览需要 python3 或 busybox httpd，请先安装工具链"
            : "无法构造运行命令");
        }
        self.logLine("> " + command);
        return self.start(command, function (type, data) {
          if (type === "exit") {
            self.state.runUuid = "";
            self.state.runKind = "";
            self.state.devUuid = "";
            self.state.staticUuid = "";
            self.logLine("[运行] 进程已退出，退出码 " + data);
            self.renderSidebar();
            return;
          }
          var line = String(data);
          var url = extractLocalUrl(line);
          if (url && url !== self.state.form.browserUrl) {
            self.state.form.browserUrl = url;
            self.logLine("[自动识别] 本地地址 " + url);
            self.renderSidebar();
          }
          self.logLine(line);
        }).then(function (uuid) {
          self.state.runUuid = uuid;
          self.state.runKind = info.kind;
          if (info.kind === "static") self.state.staticUuid = uuid;
          else {
            self.state.devUuid = uuid;
            self.state.form.browserUrl = "http://127.0.0.1:" + port;
          }
          self.logLine("[运行] 已启动 " + info.kind + "，点「浏览器」打开");
          self.renderSidebar();
        });
      });
    });
  };

  AcodePlugin.prototype.stopRun = function () {
    var self = this;
    return this.withBusy(function () {
      var executor = self.executor();
      var uuid = self.state.runUuid || self.state.devUuid || self.state.staticUuid;
      if (!uuid || !executor) throw new Error("没有正在运行的进程");
      return executor.stop(uuid).then(function () {
        self.state.runUuid = "";
        self.state.runKind = "";
        self.state.devUuid = "";
        self.state.staticUuid = "";
        self.logLine("[运行] 已停止");
        self.renderSidebar();
      });
    });
  };

  AcodePlugin.prototype.hardenRepo = function () {
    var dir = normalizePath(this.state.form.projectDir) || this.config.projectDir;
    return this.run(
      "cd " + shq(dir) + " && git config --local core.autocrlf false && " +
      "git config --local core.quotePath false && git config --local core.safecrlf false"
    );
  };

  AcodePlugin.prototype.checkPortability = function () {
    var self = this;
    return this.withBusy(function () {
      var dir = normalizePath(self.state.form.projectDir) || self.config.projectDir;
      return Promise.all([
        self.git("config --get core.autocrlf").catch(function () { return ""; }),
        self.run("cd " + shq(dir) + " && [ -e .gitattributes ] && echo 1 || echo 0"),
        self.git("ls-files --eol").catch(function () { return ""; }),
        self.git("remote -v").catch(function () { return ""; }),
        self.secrets.get(TOKEN_KEY)
      ]).then(function (results) {
        var autocrlf = String(results[0] || "").trim();
        var hasAttributes = String(results[1] || "").trim() === "1";
        var eol = String(results[2] || "");
        var remote = String(results[3] || "");
        var token = String(results[4] || "");
        var tokenLeak = !!(token && remote.indexOf(token) >= 0) ||
          /gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}/.test(remote);
        var issues = portabilityIssues({
          autocrlf: autocrlf,
          hasCrlf: /w\/crlf/.test(eol),
          gitattributes: hasAttributes,
          remoteHasToken: tokenLeak
        });
        self.state.portability = issues;
        self.logLine("[可移植性] " + (issues.length ? "发现 " + issues.length + " 个问题" : "检查通过"));
        issues.forEach(function (issue) {
          self.logLine("  - " + issue);
        });
        self.render();
      });
    });
  };

  AcodePlugin.prototype.previewVue = function () {
    var self = this;
    return this.withBusy(function () {
      var port = parsePort(self.state.form.port, self.config.port);
      var start = self.state.devUuid ? Promise.resolve() : self.startDev();
      return start.then(function () {
        return self.openBrowser("http://127.0.0.1:" + port, "Vite 预览");
      }).then(function () {
        self.logLine("[预览] 若页面白屏，说明 Vite 还在启动，点「刷新」即可");
      });
    });
  };

  AcodePlugin.prototype.previewStatic = function () {
    var self = this;
    return this.withBusy(function () {
      var port = parsePort(self.state.form.staticPort, self.config.staticPort);
      var start = self.state.staticUuid ? Promise.resolve() : self.startStatic();
      return start.then(function () {
        return self.openBrowser("http://127.0.0.1:" + port, "静态预览");
      });
    });
  };

  /* ---------- UI ---------- */

  AcodePlugin.prototype.open = function () {
    if (!this.page || !this.page.show) return;
    if (!this.state.shown) {
      this.acode.require("actionStack").push({
        id: PLUGIN_ID,
        action: this.hide.bind(this)
      });
      this.state.shown = true;
    }
    this.render();
    this.page.show();
  };

  AcodePlugin.prototype.hide = function () {
    if (this.page && this.page.hide) this.page.hide();
    this.acode.require("actionStack").remove(PLUGIN_ID);
    this.state.shown = false;
  };

  AcodePlugin.prototype.onField = function (event) {
    var element = event.target && event.target.closest ? event.target.closest("[data-field]") : null;
    if (!element) return;
    var key = element.getAttribute("data-field");
    if (!key) return;
    this.state.form[key] = element.type === "checkbox" ? element.checked : element.value;
    if (key === "port") {
      this.config.port = parsePort(element.value, this.config.port);
      saveConfig(this.config);
    }
    if (key === "staticPort") {
      this.config.staticPort = parsePort(element.value, this.config.staticPort);
      saveConfig(this.config);
    }
  };

  /* The log panel is a <details> element; remembering its open state keeps it
   * from collapsing on every re-render. */
  AcodePlugin.prototype.onToggle = function (event) {
    var target = event && event.target;
    if (!target || !target.classList || !target.classList.contains("agv-logbox")) return;
    this.state.logOpen = !!target.open;
  };

  AcodePlugin.prototype.onClick = function (event) {
    var button = event.target && event.target.closest ? event.target.closest("[data-action]") : null;
    if (!button) return;
    var action = button.getAttribute("data-action");
    if (action === "tab") {
      this.state.tab = button.getAttribute("data-tab") || "home";
      this.render();
      return;
    }
    if (action === "hide") {
      this.hide();
      return;
    }
    this.act(action);
  };

  AcodePlugin.prototype.act = function (action) {
    var map = {
      detect: function (self) { return self.detect(true); },
      fixEnv: function (self) {
        return self.withBusy(function () {
          return self.ensureEnvironment(true).then(function (ready) {
            self.logLine(ready ? "[环境] 修复完成" : "[环境] 修复失败：" + self.state.env.detail);
            self.render();
          });
        });
      },
      installTools: function (self) { return self.installTools(); },
      oneTapFix: function (self) { return self.oneTapFix(); },
      installInTerminal: function (self) {
        return self.withBusy(function () {
          return self.openInstallTerminal().then(function () {
            self.logLine("[安装] 终端里 apk 结束后，回「概览」点「检测环境」");
          });
        });
      },
      diagnose: function (self) {
        return self.withBusy(function () {
          return self.diagnoseEnvironment().then(function () {
            self.logDiagnostics();
            self.render();
          });
        });
      },
      oneClickVue: function (self) { return self.oneClickVue(); },
      dismissError: function (self) { self.state.lastError = ""; self.render(); return Promise.resolve(); },
      reloadJournal: function (self) {
        self.loadJournal();
        self.logLine("[维护] 台账已刷新");
        self.render();
        return Promise.resolve();
      },
      planCleanup: function (self) {
        self.previewCleanup(!!self.state.form.removeToolchain);
        return Promise.resolve(self.state.cleanup.plan);
      },
      confirmCleanup: function (self) {
        var current = self.state.cleanup;
        var wanted = !!self.state.form.removeToolchain;
        // A plan goes stale after 15 s or when the toolchain option changes.
        var fresh = !!(current && current.armedAt && Date.now() - current.armedAt < 15000 &&
          current.removeToolchain === wanted);
        if (!fresh) {
          self.previewCleanup(wanted);
          self.logLine("[维护] 计划已刷新，请核对后再点一次「确认清除」");
          return Promise.resolve(null);
        }
        return self.runCleanup();
      },
      pickFolder: function (self) { return self.pickFolder(); },
      saveToken: function (self) { return self.saveToken(); },
      verifyToken: function (self) { return self.verifyToken(); },
      clearToken: function (self) { return self.clearToken(); },
      listRepos: function (self) { return self.listRepos(); },
      createRepo: function (self) { return self.createRepo(); },
      cloneRepo: function (self) { return self.cloneRepo(); },
      openGithub: function (self) { return self.openGithub(); },
      initRepo: function (self) { return self.initRepo(); },
      setRemote: function (self) { return self.setRemote(); },
      status: function (self) { return self.gitShow("工作区状态", "status --short --branch"); },
      log: function (self) { return self.gitShow("最近提交", "log --oneline --decorate -n 20"); },
      branches: function (self) { return self.gitShow("分支", "branch -a"); },
      diff: function (self) { return self.gitShow("差异统计", "diff --stat"); },
      stageAll: function (self) { return self.stageAll(); },
      commit: function (self) { return self.commit(); },
      push: function (self) { return self.push(); },
      pull: function (self) { return self.pull(); },
      quickCommitPush: function (self) { return self.quickCommitPush(); },
      createVueProject: function (self) { return self.createVueProject(); },
      npmInstall: function (self) { return self.npmInstall(); },
      startDev: function (self) { return self.startDev(); },
      stopDev: function (self) { return self.stopDev(); },
      buildVue: function (self) { return self.buildVue(); },
      openBrowser: function (self) { return self.openBrowserFromField(); },
      reloadBrowser: function (self) { return self.reloadBrowser(); },
      smartRun: function (self) { return self.smartRun(); },
      stopRun: function (self) { return self.stopRun(); },
      localCommit: function (self) { return self.localCommit(); },
      refreshGit: function (self) { return self.refreshGit(); },
      checkCompat: function (self) { self.checkCompatibility(); self.render(); return Promise.resolve(); },
      checkPortability: function (self) { return self.checkPortability(); },
      previewVue: function (self) { return self.previewVue(); },
      previewStatic: function (self) { return self.previewStatic(); },
      startStatic: function (self) { return self.startStatic(); },
      stopStatic: function (self) { return self.stopStatic(); },
      useRepo: function (self) {
        var select = self.root && self.root.querySelector ? self.root.querySelector('[data-field="repoPick"]') : null;
        var url = select && select.value ? select.value : "";
        if (!url) return Promise.resolve();
        self.state.form.cloneUrl = url;
        self.render();
        self.logLine("[GitHub] 已选择 " + url);
        return Promise.resolve();
      }
    };
    var fn = map[action];
    if (!fn) return;
    var result = fn(this);
    if (result && typeof result.catch === "function") {
      result.catch(function (error) {
        console.error("[GitVueStudio]", error);
      });
    }
  };

  AcodePlugin.prototype.field = function (name, label, type, extra) {
    var options = extra || {};
    var value = this.state.form[name] == null ? "" : this.state.form[name];
    var attrs =
      'data-field="' + escapeHtml(name) + '" ' +
      (options.placeholder ? 'placeholder="' + escapeHtml(options.placeholder) + '" ' : "") +
      (options.test ? 'data-testid="' + escapeHtml(options.test) + '" ' : "") +
      (type === "password" ? 'autocomplete="off" ' : "");
    var input;
    if (type === "checkbox") {
      input =
        '<label class="agv-check"><input type="checkbox" ' + attrs + (value ? " checked" : "") + ' /> ' +
        escapeHtml(label) + "</label>";
    } else {
      input =
        '<label class="agv-field"><span>' + escapeHtml(label) + "</span>" +
        '<input type="' + escapeHtml(type || "text") + '" ' + attrs +
        ' value="' + escapeHtml(value) + '" /></label>';
    }
    return input;
  };

  /* ---------- UI ---------- */

  var UI_STYLE = [
    ".agv{--agv-accent:var(--primary-color,#185FA5);--agv-fg:var(--text-color,#e6e8ea);--agv-border:var(--border-color,rgba(128,128,128,.26));--agv-soft:rgba(128,128,128,.10);--agv-ok:#2E9E6B;--agv-warn:#C08A2E;--agv-bad:#CB5150;color:var(--agv-fg);font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:14px;line-height:1.55;padding:6px 6px 28px}",
    ".agv *{box-sizing:border-box}",
    ".agv-head{display:flex;align-items:center;gap:8px;padding:2px 6px 8px}",
    ".agv-title{flex:1;min-width:0;font-size:15px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".agv-title small{font-weight:400;opacity:.55;font-size:11px;margin-left:6px}",
    ".agv-head-actions{display:flex;gap:6px;flex:0 0 auto}",
    ".agv-btn{appearance:none;border:1px solid var(--agv-border);background:transparent;color:inherit;border-radius:999px;padding:6px 12px;font-size:12.5px;line-height:1.2;cursor:pointer;transition:background .15s,border-color .15s,opacity .15s}",
    ".agv-btn:hover{background:var(--agv-soft)}",
    ".agv-btn.primary{background:var(--agv-accent);border-color:var(--agv-accent);color:#fff}",
    ".agv-btn.primary:hover{filter:brightness(1.08)}",
    ".agv-btn.danger{border-color:rgba(203,81,80,.55);color:#CB5150}",
    ".agv-btn.danger.armed{background:#CB5150;border-color:#CB5150;color:#fff}",
    ".agv-btn.ghost{border-color:transparent;opacity:.75;padding:6px 9px}",
    ".agv-btn:disabled{opacity:.4;cursor:default}",
    ".agv-tabs{display:flex;gap:2px;overflow-x:auto;padding:0 4px 10px;scrollbar-width:none}",
    ".agv-tabs::-webkit-scrollbar{display:none}",
    ".agv-tab{flex:0 0 auto;border:0;background:transparent;color:inherit;opacity:.6;border-radius:8px;padding:7px 11px;font-size:13px;cursor:pointer}",
    ".agv-tab.active{opacity:1;background:var(--agv-soft);box-shadow:inset 0 -2px 0 var(--agv-accent)}",
    ".agv-body{padding:0 4px}",
    ".agv-card{border:1px solid var(--agv-border);border-radius:14px;padding:12px 13px;margin:0 0 10px;background:var(--agv-soft)}",
    ".agv-card>h3{margin:0 0 10px;font-size:13px;font-weight:600;letter-spacing:.02em;opacity:.9}",
    ".agv-card>h3 .agv-h3tip{font-weight:400;opacity:.55;font-size:11.5px;margin-left:6px}",
    ".agv-status{display:flex;gap:9px;align-items:flex-start;padding:9px 10px;border-radius:11px;border:1px solid var(--agv-border);margin-bottom:10px}",
    ".agv-status.ok{border-color:rgba(46,158,107,.45);background:rgba(46,158,107,.10)}",
    ".agv-status.warn{border-color:rgba(192,138,46,.45);background:rgba(192,138,46,.10)}",
    ".agv-status.bad{border-color:rgba(203,81,80,.45);background:rgba(203,81,80,.10)}",
    ".agv-dot{flex:0 0 auto;width:8px;height:8px;border-radius:50%;margin-top:6px;background:var(--agv-warn)}",
    ".agv-dot.ok{background:var(--agv-ok)}.agv-dot.bad{background:var(--agv-bad)}.agv-dot.idle{background:#8a8a8a}",
    ".agv-status-text{flex:1;min-width:0}",
    ".agv-status-text b{display:block;font-size:13px;font-weight:600}",
    ".agv-status-text span{display:block;font-size:12px;opacity:.75;word-break:break-word}",
    ".agv-caps{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-bottom:10px}",
    ".agv-cap{border:1px solid var(--agv-border);border-radius:10px;padding:7px 4px;text-align:center;font-size:11.5px}",
    ".agv-cap strong{display:block;font-size:11px;font-weight:600;opacity:.7}",
    ".agv-cap span{display:block;margin-top:2px;font-size:11px}",
    ".agv-cap.ok span{color:var(--agv-ok)}.agv-cap.missing span{color:var(--agv-bad)}",
    ".agv-field{display:block;margin:0 0 10px}",
    ".agv-field>span{display:block;margin-bottom:5px;font-size:12px;opacity:.72}",
    ".agv-field input,.agv-field select{width:100%;padding:9px 10px;border:1px solid var(--agv-border);border-radius:10px;background:transparent;color:inherit;font-size:13px;font-family:inherit}",
    ".agv-field input:focus,.agv-field select:focus{outline:none;border-color:var(--agv-accent)}",
    ".agv-check{display:flex;align-items:center;gap:8px;margin:0 0 10px;font-size:12.5px}",
    ".agv-actions{display:flex;flex-wrap:wrap;gap:6px}",
    ".agv-hint{margin:8px 0 0;font-size:11.5px;opacity:.62;word-break:break-word}",
    ".agv-hint.mono{font-family:ui-monospace,Menlo,Consolas,monospace}",
    ".agv-rows{display:flex;flex-direction:column;gap:6px}",
    ".agv-row{display:flex;align-items:center;gap:8px;font-size:12.5px}",
    ".agv-row .k{flex:1;min-width:0;opacity:.8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".agv-row .v{flex:0 0 auto;opacity:.6;font-variant-numeric:tabular-nums}",
    ".agv-badge{flex:0 0 auto;font-size:10.5px;padding:1px 6px;border-radius:999px;border:1px solid var(--agv-border);opacity:.85}",
    ".agv-badge.ok{color:var(--agv-ok);border-color:rgba(46,158,107,.5)}",
    ".agv-badge.warn{color:var(--agv-warn);border-color:rgba(192,138,46,.5)}",
    ".agv-badge.bad{color:var(--agv-bad);border-color:rgba(203,81,80,.5)}",
    ".agv-plan{list-style:none;margin:10px 0 0;padding:0;display:flex;flex-direction:column;gap:8px}",
    ".agv-plan li{border:1px solid var(--agv-border);border-radius:10px;padding:8px 10px}",
    ".agv-plan b{font-size:12.5px;font-weight:600}",
    ".agv-plan p{margin:2px 0 0;font-size:11.5px;opacity:.68;white-space:pre-wrap;word-break:break-word}",
    ".agv-plan li.high{border-color:rgba(203,81,80,.45)}",
    ".agv-keeps{list-style:none;margin:6px 0 0;padding:0;font-size:11.5px;opacity:.7}",
    ".agv-keeps li{padding:1px 0 1px 12px;position:relative}",
    ".agv-keeps li:before{content:'·';position:absolute;left:2px}",
    ".agv-error{margin:8px 0;padding:9px 10px;border-radius:10px;border:1px solid rgba(203,81,80,.45);background:rgba(203,81,80,.12);font-size:12px;word-break:break-word}",
    ".agv-busy{margin:0 0 8px;font-size:11.5px;opacity:.7;display:flex;align-items:center;gap:7px}",
    ".agv-spin{width:11px;height:11px;border-radius:50%;border:2px solid var(--agv-accent);border-top-color:transparent;animation:agvspin .8s linear infinite}",
    "@keyframes agvspin{to{transform:rotate(360deg)}}",
    ".agv-logbox{margin:6px 0 0}",
    ".agv-logbox summary{cursor:pointer;font-size:12px;opacity:.7;padding:4px 0;list-style:none}",
    ".agv-logbox summary::-webkit-details-marker{display:none}",
    ".agv-log{margin:6px 0 0;max-height:240px;overflow:auto;padding:9px 10px;border:1px solid var(--agv-border);border-radius:10px;background:rgba(127,127,127,.08);font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11px;line-height:1.5;white-space:pre-wrap;word-break:break-all}"
  ].join("\n");

  AcodePlugin.prototype.renderTabs = function () {
    var tabs = [
      ["home", "概览"],
      ["repo", "仓库"],
      ["git", "Git"],
      ["vue", "Vue"],
      ["preview", "预览"],
      ["maintenance", "维护"],
      ["compat", "兼容"]
    ];
    var self = this;
    return (
      '<div class="agv-tabs" role="tablist">' +
      tabs.map(function (tab) {
        return (
          '<button type="button" role="tab" data-action="tab" data-tab="' + tab[0] + '" ' +
          'aria-selected="' + (self.state.tab === tab[0] ? "true" : "false") + '" ' +
          'class="agv-tab ' + (self.state.tab === tab[0] ? "active" : "") + '">' +
          escapeHtml(tab[1]) +
          "</button>"
        );
      }).join("") +
      "</div>"
    );
  };

  AcodePlugin.prototype.envStatusCard = function () {
    var env = this.state.env;
    var cls = env.status === "checking" ? "idle" : env.level === "ok" ? "ok" : env.level === "blocked" ? "bad" : "warn";
    return (
      '<div class="agv-status ' + (cls === "ok" ? "ok" : cls === "bad" ? "bad" : "warn") + '">' +
      '<i class="agv-dot ' + cls + '"></i>' +
      '<div class="agv-status-text"><b>' +
      escapeHtml(env.status === "checking" ? "正在检测环境…" : env.headline || "尚未检测环境") +
      "</b><span>" + escapeHtml(env.detail || "首次使用会自动检测") + "</span></div></div>"
    );
  };

  AcodePlugin.prototype.renderHome = function () {
    var caps = this.state.caps || {};
    var cells = [
      ["git", "Git"],
      ["node", "Node"],
      ["npm", "npm"],
      ["python3", "Python"]
    ];
    var journal = this.state.journal || this.readJournal();
    var owned = Object.keys(journal.apk).filter(function (name) {
      return journal.apk[name].installedByUs && !journal.apk[name].preexisting;
    });
    return (
      '<section class="agv-card">' +
      '<h3>运行环境</h3>' +
      this.envStatusCard() +
      '<div class="agv-caps">' +
      cells.map(function (cell) {
        var ok = !!caps[cell[0]];
        return (
          '<div class="agv-cap ' + (ok ? "ok" : "missing") + '">' +
          "<strong>" + escapeHtml(cell[1]) + "</strong><span>" + (ok ? "就绪" : "缺失") + "</span></div>"
        );
      }).join("") +
      "</div>" +
      '<div class="agv-actions">' +
      '<button type="button" class="agv-btn primary" data-action="oneTapFix">一键修好</button>' +
      '<button type="button" class="agv-btn" data-action="detect">重新检测</button>' +
      '<button type="button" class="agv-btn" data-action="installInTerminal">在终端中安装</button>' +
      '<button type="button" class="agv-btn" data-action="fixEnv">只修链接</button>' +
      '<button type="button" class="agv-btn" data-action="diagnose">诊断</button>' +
      "</div>" +
      '<p class="agv-hint">git / node / npm 装在 Acode 的 Alpine 终端里。若四项全缺，先在 Acode 终端打开一次完成初始化，再回来安装。' +
      (owned.length ? "本插件已登记安装：" + escapeHtml(owned.join(" / ")) + "。" : "") +
      "</p>" +
      '<p class="agv-hint mono">' + escapeHtml(this.state.capsText || "") + "</p>" +
      (this.state.env.status === "blocked" && this.state.diagnostics
        ? '<details class="agv-logbox"><summary>诊断数据（点开看原始事实）</summary>' +
          '<pre class="agv-log">' + escapeHtml(this.diagnosticsSummary()) + "</pre></details>"
        : "") +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>项目目录</h3>" +
      this.field("projectDir", "Alpine 中的绝对路径", "text", { placeholder: "/storage/emulated/0/Projects", test: "project-dir" }) +
      '<div class="agv-actions"><button type="button" class="agv-btn" data-action="pickFolder">从文件管理器选择</button></div>' +
      '<p class="agv-hint">SAF 的 content:// 目录无法在 Alpine 里访问，请选 /storage/emulated/0/... 下的真实路径。</p>' +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>常用入口</h3>" +
      '<div class="agv-actions">' +
      '<button type="button" class="agv-btn primary" data-action="quickCommitPush">提交并同步</button>' +
      '<button type="button" class="agv-btn" data-action="smartRun">运行项目</button>' +
      '<button type="button" class="agv-btn" data-action="openBrowser">打开浏览器</button>' +
      "</div>" +
      '<p class="agv-hint">快捷键：Ctrl+Alt+G 打开面板 · Ctrl+Alt+R 运行 · Ctrl+Alt+B 浏览器</p>' +
      "</section>"
    );
  };

  AcodePlugin.prototype.renderRepo = function () {
    var self = this;
    var options = ['<option value="">-- 选择一个仓库 --</option>'];
    this.state.repos.forEach(function (repo) {
      options.push(
        '<option value="' + escapeHtml(repo.clone_url) + '"' +
        (self.state.form.cloneUrl === repo.clone_url ? " selected" : "") + ">" +
        escapeHtml(repo.full_name) + (repo.private ? " (私有)" : "") +
        "</option>"
      );
    });
    return (
      '<section class="agv-card">' +
      "<h3>GitHub 身份</h3>" +
      '<div class="agv-row"><span class="k">Token</span><span class="v">' + escapeHtml(this.state.tokenMask) + "</span></div>" +
      this.field("token", "Personal Access Token（只需 repo 权限）", "password", { placeholder: "ghp_...", test: "token" }) +
      '<div class="agv-actions">' +
      '<button type="button" class="agv-btn" data-action="saveToken">保存</button>' +
      '<button type="button" class="agv-btn" data-action="verifyToken">验证</button>' +
      '<button type="button" class="agv-btn danger" data-action="clearToken">清除</button>' +
      "</div>" +
      '<p class="agv-hint">Token 存在 Acode 加密的 PluginContext 里；旧版 Acode 缺该 API 时只保存在本次会话内存。</p>' +
      "</section>" +
      '<section class="agv-card">' +
      '<h3>仓库列表<span class="agv-h3tip">' + this.state.repos.length + " 个</span></h3>" +
      '<div class="agv-actions">' +
      '<button type="button" class="agv-btn" data-action="listRepos">载入我的仓库</button>' +
      "</div>" +
      '<label class="agv-field"><span>从列表选择</span><select data-field="repoPick" data-testid="repo-pick">' +
      options.join("") +
      "</select></label>" +
      '<div class="agv-actions"><button type="button" class="agv-btn" data-action="useRepo">使用选中仓库</button></div>' +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>克隆</h3>" +
      this.field("cloneUrl", "仓库 URL", "text", { placeholder: "https://github.com/user/repo.git", test: "clone-url" }) +
      '<div class="agv-actions">' +
      '<button type="button" class="agv-btn primary" data-action="cloneRepo">克隆到项目目录</button>' +
      '<button type="button" class="agv-btn" data-action="openGithub">在浏览器打开</button>' +
      "</div>" +
      '<p class="agv-hint">克隆目标为项目目录下的同名文件夹；已存在的目录不会被覆盖。</p>' +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>新建仓库</h3>" +
      this.field("newRepoName", "仓库名", "text", { placeholder: "my-vue-app", test: "new-repo" }) +
      this.field("newRepoPrivate", "私有仓库", "checkbox", { test: "new-private" }) +
      '<div class="agv-actions"><button type="button" class="agv-btn" data-action="createRepo">创建仓库</button></div>' +
      "</section>"
    );
  };

  AcodePlugin.prototype.renderGit = function () {
    return (
      '<section class="agv-card">' +
      "<h3>本地仓库</h3>" +
      '<div class="agv-rows">' +
      '<div class="agv-row"><span class="k">目录</span><span class="v mono">' + escapeHtml(this.state.form.projectDir || "") + "</span></div>" +
      '<div class="agv-row"><span class="k">分支</span><span class="v">' + escapeHtml(this.state.branch || "未知") + "</span></div>" +
      '<div class="agv-row"><span class="k">改动</span><span class="v">' + this.state.changed.length + " 个文件</span></div>" +
      "</div>" +
      '<div class="agv-actions" style="margin-top:10px">' +
      '<button type="button" class="agv-btn" data-action="initRepo">初始化仓库</button>' +
      '<button type="button" class="agv-btn" data-action="setRemote">设置 origin</button>' +
      '<button type="button" class="agv-btn" data-action="refreshGit">刷新状态</button>' +
      "</div>" +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>查看</h3>" +
      '<div class="agv-actions">' +
      '<button type="button" class="agv-btn" data-action="status">状态</button>' +
      '<button type="button" class="agv-btn" data-action="log">提交记录</button>' +
      '<button type="button" class="agv-btn" data-action="branches">分支</button>' +
      '<button type="button" class="agv-btn" data-action="diff">差异统计</button>' +
      "</div>" +
      '<p class="agv-hint">输出写在下方「运行日志」里。</p>' +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>提交与同步</h3>" +
      this.field("commitMessage", "提交说明", "text", { placeholder: "fix: 移动端调整", test: "commit-message" }) +
      '<div class="agv-actions">' +
      '<button type="button" class="agv-btn" data-action="stageAll">暂存全部</button>' +
      '<button type="button" class="agv-btn" data-action="commit">提交</button>' +
      '<button type="button" class="agv-btn" data-action="pull">拉取</button>' +
      '<button type="button" class="agv-btn" data-action="push">推送</button>' +
      '<button type="button" class="agv-btn primary" data-action="quickCommitPush">提交并同步</button>' +
      "</div>" +
      '<p class="agv-hint">没有改动时不会产生空提交；没有配置远程仓库时只做本地提交。</p>' +
      "</section>"
    );
  };

  AcodePlugin.prototype.renderVue = function () {
    var caps = this.state.caps;
    var ready = !!(caps && caps.node && caps.npm);
    return (
      '<section class="agv-card">' +
      "<h3>创建 Vue + Vite 项目</h3>" +
      this.field("vueName", "项目名", "text", { placeholder: "my-vue-app", test: "vue-name" }) +
      '<p class="agv-hint">会创建在当前项目目录（' + escapeHtml(this.state.form.projectDir || "") + "）下，目录已存在时不覆盖。</p>" +
      '<div class="agv-actions"><button type="button" class="agv-btn primary" data-action="createVueProject">创建项目</button></div>' +
      "</section>" +
      '<section class="agv-card">' +
      '<h3>依赖与运行' +
      '<span class="agv-h3tip">' + (ready ? "node 工具链就绪" : "需要 node + npm") + "</span></h3>" +
      (ready ? "" :
        '<div class="agv-status warn"><i class="agv-dot"></i><div class="agv-status-text"><b>缺少 node 或 npm</b>' +
        "<span>安装依赖与启动 dev server 都需要它们，先到「概览」页一键安装工具链</span></div></div>") +
      this.field("port", "开发服务器端口", "number", { placeholder: "5173", test: "port" }) +
      '<div class="agv-actions">' +
      '<button type="button" class="agv-btn primary" data-action="oneClickVue">一键启动</button>' +
      '<button type="button" class="agv-btn" data-action="npmInstall">安装依赖</button>' +
      '<button type="button" class="agv-btn primary" data-action="startDev">启动开发服务器</button>' +
      '<button type="button" class="agv-btn" data-action="stopDev">停止</button>' +
      '<button type="button" class="agv-btn" data-action="buildVue">构建 dist</button>' +
      "</div>" +
      '<p class="agv-hint">' +
      (this.state.devUuid ? "开发服务器：运行中" : "开发服务器：未运行") +
      " · 端口占用时 Vite 会直接报错退出（strictPort）" +
      "</p>" +
      "</section>"
    );
  };

  AcodePlugin.prototype.renderPreview = function () {
    var caps = this.state.caps;
    var hasStatic = !!(caps && (caps.python3 || caps.busybox));
    var hasNode = !!(caps && caps.node && caps.npm);
    return (
      '<section class="agv-card">' +
      "<h3>内置浏览器</h3>" +
      this.field("browserUrl", "地址", "url", { placeholder: "http://127.0.0.1:5173", test: "browser-url" }) +
      '<div class="agv-actions">' +
      '<button type="button" class="agv-btn primary" data-action="openBrowser">打开</button>' +
      '<button type="button" class="agv-btn" data-action="reloadBrowser">刷新</button>' +
      "</div>" +
      '<p class="agv-hint">只支持 http:// 与 https://。手机浏览器与 Acode WebView 都能访问 127.0.0.1。</p>' +
      "</section>" +
      '<section class="agv-card">' +
      '<h3>Vite 开发服务器<span class="agv-h3tip">需要 node + npm</span></h3>' +
      (hasNode
        ? '<div class="agv-status ok"><i class="agv-dot ok"></i><div class="agv-status-text"><b>Node 工具链就绪</b><span>' +
          (this.state.devUuid ? "开发服务器正在运行" : "点击下方按钮启动开发服务器") + "</span></div></div>"
        : '<div class="agv-status warn"><i class="agv-dot"></i><div class="agv-status-text"><b>缺少 node 或 npm</b><span>' +
          "Vite 预览需要 node + npm，先到「概览」页安装工具链；Git 与静态预览不受影响</span></div></div>") +
      this.field("port", "端口", "number", { placeholder: "5173", test: "port" }) +
      '<div class="agv-actions">' +
      '<button type="button" class="agv-btn primary" data-action="oneClickVue">一键启动并预览</button>' +
      '<button type="button" class="agv-btn" data-action="previewVue">仅启动并预览</button>' +
      '<button type="button" class="agv-btn" data-action="startDev">仅启动</button>' +
      '<button type="button" class="agv-btn" data-action="stopDev">停止</button>' +
      "</div>" +
      "</section>" +
      '<section class="agv-card">' +
      '<h3>当前目录静态预览<span class="agv-h3tip">需要 python3 或 busybox</span></h3>' +
      (hasStatic
        ? '<div class="agv-status ok"><i class="agv-dot ok"></i><div class="agv-status-text"><b>' +
          (caps.python3 ? "将使用 python3 -m http.server" : "将使用 busybox httpd") + "</b><span>" +
          (this.state.staticUuid ? "静态服务器正在运行" : "未运行") + "</span></div></div>"
        : '<div class="agv-status warn"><i class="agv-dot"></i><div class="agv-status-text"><b>缺少 python3 与 busybox</b><span>' +
          "静态预览依赖二者之一，安装工具链后即可使用</span></div></div>") +
      this.field("staticPort", "端口", "number", { placeholder: "8080", test: "static-port" }) +
      '<div class="agv-actions">' +
      '<button type="button" class="agv-btn primary" data-action="previewStatic">启动并预览</button>' +
      '<button type="button" class="agv-btn" data-action="startStatic">仅启动</button>' +
      '<button type="button" class="agv-btn" data-action="stopStatic">停止</button>' +
      "</div>" +
      "</section>"
    );
  };

  AcodePlugin.prototype.renderMaintenance = function () {
    var journal = this.state.journal || this.readJournal();
    var packages = Object.keys(journal.apk).sort();
    var cleanup = this.state.cleanup;
    var armed = !!(cleanup && cleanup.armedAt);
    var rows = packages.length
      ? packages.map(function (name) {
          var entry = journal.apk[name];
          var badge = entry.preexisting
            ? '<span class="agv-badge warn">原有</span>'
            : entry.installedByUs
              ? '<span class="agv-badge bad">本插件安装</span>'
              : '<span class="agv-badge">已记录</span>';
          return '<div class="agv-row"><span class="k">' + escapeHtml(name) + "</span>" + badge + "</div>";
        }).join("")
      : '<div class="agv-row"><span class="k">台账为空：尚未通过本插件安装任何 Alpine 包</span></div>';
    var planHtml = "";
    if (cleanup && cleanup.plan) {
      planHtml =
        '<ul class="agv-plan">' +
        cleanup.plan.steps.map(function (step) {
          return (
            '<li class="' + (step.risk === "high" ? "high" : "") + '">' +
            "<b>" + escapeHtml(step.title) + "</b>" +
            '<span class="agv-badge ' + (step.risk === "high" ? "bad" : "ok") + '">' + escapeHtml(step.risk) + "</span>" +
            "<p>" + escapeHtml(step.detail) + "</p></li>"
          );
        }).join("") +
        "</ul>" +
        '<p class="agv-hint">不会删除：</p><ul class="agv-keeps">' +
        cleanup.plan.keeps.map(function (keep) {
          return "<li>" + escapeHtml(keep) + "</li>";
        }).join("") +
        "</ul>" +
        (cleanup.plan.warnings.length
          ? '<p class="agv-hint">' + cleanup.plan.warnings.map(escapeHtml).join("<br />") + "</p>"
          : "");
      planHtml += cleanup.report && cleanup.report.length
        ? '<pre class="agv-log">' + escapeHtml(cleanup.report.join("\n")) + "</pre>"
        : "";
    }
    return (
      '<section class="agv-card">' +
      "<h3>安装台账</h3>" +
      '<p class="agv-hint">记录本插件通过 apk 安装的包，并标记哪些是设备上原本就有的。卸载插件前先在这里清除，工具链不会被留给系统，也不会波及别人的包。</p>' +
      '<div class="agv-rows">' + rows + "</div>" +
      '<div class="agv-actions" style="margin-top:10px">' +
      '<button type="button" class="agv-btn" data-action="reloadJournal">刷新台账</button>' +
      "</div>" +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>一键清除</h3>" +
      '<p class="agv-hint">先点「生成清理计划」预览，再点一次「确认清除」（15 秒内有效）才会真正执行。两步确认避免误触。</p>' +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>清理计划</h3>" +
      this.field("removeToolchain", "连同本插件安装的工具链一起卸载", "checkbox") +
      '<div class="agv-actions">' +
      '<button type="button" class="agv-btn" data-action="planCleanup">生成清理计划</button>' +
      '<button type="button" class="agv-btn danger ' + (armed ? "armed" : "") + '" data-action="confirmCleanup">' +
      (armed ? "确认清除（再点一次）" : "确认清除") +
      "</button>" +
      "</div>" +
      planHtml +
      "</section>"
    );
  };

  AcodePlugin.prototype.renderCompat = function () {
    var self = this;
    var compat = this.state.compat || this.checkCompatibility();
    var rows = Object.keys(compat).map(function (key) {
      var ok = !!compat[key];
      return (
        '<div class="agv-cap ' + (ok ? "ok" : "missing") + '">' +
        "<strong>" + escapeHtml(key) + "</strong><span>" + (ok ? "可用" : "不可用") + "</span></div>"
      );
    }).join("");
    var issues = this.state.portability;
    var portabilityText = issues === null || issues === undefined
      ? "尚未检查"
      : issues.length
        ? issues.map(function (issue) { return "· " + escapeHtml(issue); }).join("<br />")
        : "全部通过：换行、属性文件与远程地址均符合跨平台要求";
    return (
      '<section class="agv-card">' +
      "<h3>Acode API 兼容性</h3>" +
      '<div class="agv-caps" style="grid-template-columns:repeat(3,minmax(0,1fr))">' + rows + "</div>" +
      '<p class="agv-hint">缺失的 API 会自动降级；侧栏不可用时主面板功能保留。</p>' +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>Git 可移植性</h3>" +
      '<p class="agv-hint">' + portabilityText + "</p>" +
      '<div class="agv-actions">' +
      '<button type="button" class="agv-btn" data-action="checkCompat">重新检测 API</button>' +
      '<button type="button" class="agv-btn" data-action="checkPortability">检查项目可移植性</button>' +
      "</div>" +
      '<p class="agv-hint">生成的 Vue 项目带 .gitattributes，并把 core.autocrlf 设为 false；整个仓库复制到电脑后无需改配置即可提交。</p>' +
      "</section>"
    );
  };

  /* Shown above the content on EVERY tab until the environment is truly ready.
   * A user should never have to guess where the install button lives. */
  AcodePlugin.prototype.envActionBar = function () {
    var env = this.state.env || {};
    if (env.status === "ready" && env.level === "ok") return "";
    var bad = env.status === "blocked";
    var checking = env.status === "checking";
    var title = checking ? "正在检测环境…" : env.headline || "尚未检测环境";
    var detail = checking
      ? "几秒后自动完成"
      : env.detail || "点「一键修好」会依次检查 Alpine、修复链接、定位 apk 并安装缺少的包";
    var buttons =
      '<button type="button" class="agv-btn primary" data-action="oneTapFix">一键修好</button>' +
      '<button type="button" class="agv-btn" data-action="installTools">安装工具链</button>' +
      '<button type="button" class="agv-btn" data-action="diagnose">诊断</button>' +
      '<button type="button" class="agv-btn" data-action="installInTerminal">在终端中安装</button>';
    return (
      '<div class="agv-status ' + (bad ? "bad" : "warn") + '" style="margin:0 4px 10px;flex-wrap:wrap">' +
      '<i class="agv-dot ' + (bad ? "bad" : "") + '"></i>' +
      '<div class="agv-status-text"><b>' + escapeHtml(title) + "</b><span>" +
      escapeHtml(detail).replace(/\n/g, "<br />") + "</span></div>" +
      '<div class="agv-actions" style="margin:0;flex:0 0 auto">' + buttons + "</div></div>"
    );
  };

  AcodePlugin.prototype.render = function () {
    if (!this.root || typeof this.root.innerHTML === "undefined") return;
    var content = {
      home: this.renderHome(),
      repo: this.renderRepo(),
      git: this.renderGit(),
      vue: this.renderVue(),
      preview: this.renderPreview(),
      maintenance: this.renderMaintenance(),
      compat: this.renderCompat()
    }[this.state.tab] || "";
    var env = this.state.env;
    /* Only a measured, real blockage gets a banner. "unknown" and "checking"
     * stay silent so a fresh install never opens on a scary red bar. */
    var banner = this.envActionBar();
    this.root.innerHTML =
      '<div class="agv">' +
      '<div class="agv-head"><div class="agv-title">Git + Vue Studio<small>v' + VERSION + "</small></div>" +
      '<span class="agv-head-actions">' +
      '<button type="button" class="agv-btn primary" data-action="smartRun">运行</button>' +
      '<button type="button" class="agv-btn" data-action="openBrowser">浏览器</button>' +
      '<button type="button" class="agv-btn ghost" data-action="hide" aria-label="关闭">✕</button>' +
      "</span></div>" +
      this.renderTabs() +
      banner +
      (this.state.busy ? '<div class="agv-busy"><i class="agv-spin"></i>执行中…</div>' : "") +
      '<div class="agv-body">' + content + "</div>" +
      (this.state.lastError
        ? '<div class="agv-error">' + escapeHtml(this.state.lastError) +
          ' <button type="button" class="agv-btn ghost" data-action="dismissError">知道了</button></div>'
        : "") +
      '<details class="agv-logbox"' + (this.state.logOpen ? " open" : "") + '>' +
      '<summary>运行日志（' + this.state.log.split("\n").filter(Boolean).length + " 行）</summary>" +
      '<pre class="agv-log" data-log>' + escapeHtml(this.state.log) + "</pre>" +
      "</details>" +
      "</div>";
    var style = this.root.querySelector(".agv-style");
    if (!style) {
      style = document.createElement("style");
      style.className = "agv-style";
      style.textContent = UI_STYLE;
      this.root.appendChild(style);
    }
  };

  /* ------------------------------------------------------------------ *
   * Registration
   * ------------------------------------------------------------------ */

  function register(acode) {
    if (!acode || typeof acode.setPluginInit !== "function") return;
    var plugin = new AcodePlugin();
    acode.setPluginInit(
      PLUGIN_ID,
      function (baseUrl, page, options) {
        plugin.init(acode, baseUrl, page, options || {});
      },
      {
        list: [
          { key: "alpine", text: "使用 Alpine 沙箱执行命令", checkbox: true, value: true },
          {
            key: "projectDir",
            text: "默认项目目录",
            prompt: "输入 Alpine 中的绝对路径",
            value: defaults.projectDir,
            promptOptions: { capitalize: false }
          },
          { key: "port", text: "Vite 端口", prompt: "Vite 端口", promptType: "number", value: defaults.port }
        ],
        cb: function (key, value) {
          plugin.config[key] = key === "alpine" ? !!value : key === "port" ? parsePort(value, defaults.port) : normalizePath(value) || defaults.projectDir;
          plugin.state.form[key] = String(plugin.config[key]);
          saveConfig(plugin.config);
        }
      }
    );
    acode.setPluginUnmount(PLUGIN_ID, function () {
      plugin.destroy();
    });
  }

  return {
    PLUGIN_ID: PLUGIN_ID,
    VERSION: VERSION,
    register: register,
    AcodePlugin: AcodePlugin,
    shq: shq,
    base64: base64,
    escapeHtml: escapeHtml,
    normalizePath: normalizePath,
    parseSymlinkPairs: parseSymlinkPairs,
    binaryProbeCommands: binaryProbeCommands,
    fileProbeCommands: fileProbeCommands,
    joinPath: joinPath,
    toFileUrl: toFileUrl,
    parsePort: parsePort,
    isHttpUrl: isHttpUrl,
    parseRepoUrl: parseRepoUrl,
    parseCapabilities: parseCapabilities,
    parseFlags: parseFlags,
    capabilityText: capabilityText,
    summarizeEnvironment: summarizeEnvironment,
    sanitizePackageNames: sanitizePackageNames,
    alpinePrologue: alpinePrologue,
    ALPINE_PATH: ALPINE_PATH,
    apkPresenceCommand: apkPresenceCommand,
    apkInstallCommand: apkInstallCommand,
    apkRemoveCommand: apkRemoveCommand,
    symlinkProbeCommand: symlinkProbeCommand,
    planSymlinkRepairs: planSymlinkRepairs,
    repairCommands: repairCommands,
    isSafeRemovalPath: isSafeRemovalPath,
    createJournal: createJournal,
    normalizeJournal: normalizeJournal,
    recordApkSnapshot: recordApkSnapshot,
    planCleanup: planCleanup,
    CONFIG_KEY: CONFIG_KEY,
    JOURNAL_KEY: JOURNAL_KEY,
    ENV_CACHE_KEY: ENV_CACHE_KEY,
    PLUGIN_HOME: PLUGIN_HOME,
    TOOL_PACKAGES: TOOL_PACKAGES,
    gitAuthConfig: gitAuthConfig,
    maskSecret: maskSecret,
    buildVueTemplate: buildVueTemplate,
    parseStatus: parseStatus,
    parseUnifiedDiff: parseUnifiedDiff,
    buildDiffPairs: buildDiffPairs,
    makeAddedDiff: makeAddedDiff,
    renderDiffHtml: renderDiffHtml,
    detectProjectType: detectProjectType,
    buildRunCommand: buildRunCommand,
    extractLocalUrl: extractLocalUrl,
    portabilityIssues: portabilityIssues,
    SIDEBAR_ICON_SVG: SIDEBAR_ICON_SVG,
    loadConfig: loadConfig,
    saveConfig: saveConfig,
    createSecrets: createSecrets
  };
});
