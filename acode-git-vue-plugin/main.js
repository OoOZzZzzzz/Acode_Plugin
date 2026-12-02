/*
 * Acode Git + Vue Studio
 * A local Acode plugin: local Git, GitHub sync, in-app browser and Vue scaffolding.
 *
 * Loaded directly by Acode (no bundler required). Exposed as a CommonJS module
 * under Node so the pure helpers can be unit tested.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.__ACODE_GIT_VUE__ = api;
    if (root.acode) api.register(root.acode);
  }
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";

  var PLUGIN_ID = "com.lishi.acode-git-vue";
  var VERSION = "1.2.0";
  var SIDEBAR_ICON_NAME = "agv-git-icon";
  var CONFIG_KEY = PLUGIN_ID + ".config";
  var TOKEN_KEY = "github_pat";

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

  var SIDEBAR_ICON_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
    '<path d="M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm0 2a1 1 0 1 1 0 2 1 1 0 0 1 0-2z' +
    'M6 9v6a3 3 0 0 0 3 3h6a3 3 0 1 0 0-6h-6V9H6zm9 5a1 1 0 1 1 0 2 1 1 0 0 1 0-2z' +
    'M18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm0 2a1 1 0 1 1 0 2 1 1 0 0 1 0-2z"/></svg>';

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
      env: { installed: false, ready: false, mode: "", detail: "尚未检查" },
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
      this.root.addEventListener("click", this.onClick);
      this.root.addEventListener("input", this.onField);
      this.root.addEventListener("change", this.onField);
      this.cleanup.push(function () {
        self.root.removeEventListener("click", self.onClick);
        self.root.removeEventListener("input", self.onField);
        self.root.removeEventListener("change", self.onField);
      });
    }

    this.secrets.get(TOKEN_KEY).then(function (token) {
      self.state.tokenMask = maskSecret(token);
      self.render();
      return self.ensureEnvironment();
    }).then(function () {
      return self.detect(false);
    }).catch(function (error) {
      self.logLine("[启动] " + (error && error.message ? error.message : error));
      self.render();
    });
  };

  AcodePlugin.prototype.destroy = function () {
    var self = this;
    var executor = this.executor();
    ["devUuid", "staticUuid", "runUuid"].forEach(function (key) {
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
          { monochrome: true }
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
    this.refreshGit();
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
    var self = this;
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
    container.innerHTML =
      '<div class="ags">' +
      '<div class="ags-head"><strong>源代码管理</strong>' +
      '<button type="button" data-saction="refresh">刷新</button></div>' +
      '<div class="ags-branch">分支 <b>' + escapeHtml(this.state.branch || "未知") + "</b></div>" +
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
        ".agv-sidebar{padding:8px;font-size:13px;line-height:1.5}",
        ".ags-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}",
        ".ags-head button,.ags-actions button,.ags-file button{padding:5px 8px;border:1px solid rgba(127,127,127,.35);border-radius:7px;background:transparent;color:inherit;font-size:12px}",
        ".ags-branch{margin-bottom:6px;opacity:.8;word-break:break-all}",
        ".ags-msg{width:100%;box-sizing:border-box;min-height:48px;padding:6px;border:1px solid rgba(127,127,127,.35);border-radius:8px;background:transparent;color:inherit;font-family:inherit}",
        ".ags-actions{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0}",
        ".ags-section-title{margin:8px 0 4px;font-weight:500;opacity:.8}",
        ".ags-file{display:flex;align-items:center;gap:6px;padding:4px 0;border-bottom:1px solid rgba(127,127,127,.15)}",
        ".ags-path{flex:1;cursor:pointer;word-break:break-all}",
        ".ags-badge{min-width:18px;text-align:center;border-radius:4px;font-size:11px;padding:1px 3px;background:rgba(127,127,127,.2)}",
        ".ags-badge.s-M{background:#FAEEDA;color:#854F0B}",
        ".ags-badge.s-A{background:#EAF3DE;color:#3B6D11}",
        ".ags-badge.s-D,.ags-badge.s-?{background:#FCEBEB;color:#A32D2D}",
        ".ags-empty{padding:8px;opacity:.65;font-size:12px}",
        ".ags-log{max-height:150px;overflow:auto;padding:6px;border-radius:8px;background:rgba(127,127,127,.1);font-size:11px;white-space:pre-wrap;word-break:break-all}"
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
    var message = String(this.state.form.commitMessage || "").trim() ||
      "chore: mobile sync " + new Date().toISOString();
    return this.withBusy(function () {
      return self.requireRepo().then(function () {
        return self.git("add -A");
      }).then(function () {
        return self.git("commit -m " + shq(message));
      }).then(function (output) {
        self.state.form.commitMessage = "";
        self.logLine("[Git] 已提交到本地：" + String(output || "").trim().split("\n")[0]);
        return self.refreshGit();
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
        chain = self.run("cat " + shq(full));
      } else {
        chain = self.git("diff --no-color -- " + shq(path)).then(function (unstaged) {
          return self.git("diff --cached --no-color -- " + shq(path)).then(function (staged) {
            var text = String(staged || "") || String(unstaged || "");
            if (text.trim()) return { diff: text, added: false };
            if (item && item.status === "A") return self.run("cat " + shq(full)).then(function (content) {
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

  AcodePlugin.prototype.runWith = function (command, alpine) {
    var executor = this.executor();
    if (!executor || typeof executor.execute !== "function") {
      throw new Error("Acode Executor 不可用：请升级 Acode 或检查终端组件是否启用");
    }
    return executor.execute(command, !!alpine);
  };

  AcodePlugin.prototype.useAlpine = function () {
    return !!(this.state.env && this.state.env.ready && this.config.alpine !== false);
  };

  AcodePlugin.prototype.run = function (command) {
    return this.runWith(command, this.useAlpine());
  };

  AcodePlugin.prototype.start = function (command, onData) {
    var executor = this.executor();
    if (!executor || typeof executor.start !== "function") {
      throw new Error("Acode Executor 不可用：无法启动后台进程");
    }
    return executor.start(command, onData, this.useAlpine());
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

  AcodePlugin.prototype.ensureEnvironment = function (force) {
    if (this._envPromise && !force) return this._envPromise;
    var self = this;
    var executor = this.executor();
    var terminal = typeof globalThis !== "undefined" ? globalThis.Terminal : null;
    var check = terminal && typeof terminal.isInstalled === "function"
      ? terminal.isInstalled()
      : Promise.resolve(true);

    this._envPromise = check.catch(function () { return true; }).then(function (installed) {
      self.state.env.installed = !!installed;
      if (!installed) {
        self.state.env.ready = false;
        self.state.env.mode = "android";
        self.state.env.detail = "Alpine 未安装：请先在 Acode 中打开一次终端完成初始化";
        self.logLine("[环境] " + self.state.env.detail);
        return false;
      }
      if (!executor || typeof executor.execute !== "function") {
        self.state.env.ready = false;
        self.state.env.detail = "Acode Executor 不可用";
        self.logLine("[环境] " + self.state.env.detail);
        return false;
      }
      self.logLine("[环境] 读取 Alpine 初始化脚本，检查符号链接...");
      return executor.execute('cat "$PREFIX/init-sandbox.sh"', false).then(function (text) {
        var pairs = parseSymlinkPairs(text);
        if (!pairs.length) {
          self.state.env.ready = true;
          self.state.env.mode = "alpine";
          self.state.env.detail = "Alpine 脚本无符号链接冲突";
          self.logLine("[环境] " + self.state.env.detail);
          return true;
        }
        self.logLine("[环境] 初始化脚本含 " + pairs.length + " 个符号链接，正在校验并重建");
        var results = [];
        return pairs.reduce(function (chain, pair) {
          return chain.then(function () {
            var command = "rm -f " + pair[1] + " && ln -s " + pair[0] + " " + pair[1];
            return executor.execute(command, false).then(function () { results.push(true); }).catch(function (error) {
              self.logLine("[环境] 链接重建失败 " + pair[1] + " → " +
                (error && error.message ? error.message : error));
              results.push(false);
            });
          });
        }, Promise.resolve()).then(function () {
          var failed = results.filter(function (value) { return !value; }).length;
          self.state.env.ready = failed === 0;
          self.state.env.mode = failed === 0 ? "alpine" : "android";
          self.state.env.detail = failed === 0
            ? "Alpine 环境就绪（" + pairs.length + " 个链接已校验）"
            : failed + " 个符号链接重建失败，已降级到 Android 环境";
          self.logLine("[环境] " + self.state.env.detail);
          return self.state.env.ready;
        });
      }).catch(function (error) {
        self.state.env.ready = false;
        self.state.env.mode = "android";
        self.state.env.detail = "读取初始化脚本失败：" + (error && error.message ? error.message : error);
        self.logLine("[环境] " + self.state.env.detail);
        return false;
      });
    });
    return this._envPromise;
  };

  /* ---------- capability & toolchain ---------- */

  AcodePlugin.prototype.detect = function (announce) {
    var self = this;
    return this.withBusy(function () {
      self.logLine("> 检测工具链...");
      var names = ["git", "node", "npm", "python3", "busybox"];
      var commands = binaryProbeCommands(names);
      var terminal = typeof globalThis !== "undefined" ? globalThis.Terminal : null;
      var check = terminal && typeof terminal.isInstalled === "function"
        ? terminal.isInstalled()
        : Promise.resolve(true);

      function probe(alpine) {
        return Promise.all(commands.map(function (command) {
          return self.runWith(command, alpine).then(function () {
            return "1";
          }).catch(function (error) {
            self.logLine("[探测失败] " + (alpine ? "Alpine" : "Android") + " " + command +
              " → " + (error && error.message ? error.message : error));
            return "0";
          });
        }));
      }

      return check.catch(function () { return true; }).then(function (installed) {
        if (!installed) {
          self.logLine("[环境] Alpine 尚未安装。请先打开 Acode 终端完成初始化，再点「一键安装工具链」。");
        }
        var preferAlpine = installed && self.config.alpine !== false;
        return probe(preferAlpine).then(function (values) {
          if (preferAlpine && values.every(function (value) { return value === "0"; })) {
            self.logLine("[环境] Alpine 探测全部失败，改用 Android 环境复核。");
            return probe(false).then(function (fallback) {
              return { values: fallback, mode: "android" };
            });
          }
          return { values: values, mode: preferAlpine ? "alpine" : "android" };
        });
      }).then(function (result) {
        var output = names.map(function (name, index) {
          return name + "=" + result.values[index];
        }).join("\n");
        self.state.caps = parseCapabilities(output);
        self.state.capsMode = result.mode;
        var caps = self.state.caps;
        self.state.capsText =
          "环境 " + result.mode +
          " · git " + (caps.git ? "就绪" : "缺失") +
          " · node " + (caps.node ? "就绪" : "缺失") +
          " · npm " + (caps.npm ? "就绪" : "缺失") +
          " · python3 " + (caps.python3 ? "就绪" : "缺失");
        self.logLine("[环境] " + self.state.capsText);
        if (announce && self.acode.pushNotification) {
          self.acode.pushNotification("环境检测完成", self.state.capsText, {
            type: caps.git && caps.node && caps.npm ? "success" : "warning"
          });
        }
      });
    });
  };

  AcodePlugin.prototype.installTools = function () {
    var self = this;
    return this.withBusy(function () {
      var executor = self.executor();
      if (!executor || typeof executor.start !== "function") {
        throw new Error("Acode Executor 不可用：无法安装工具链");
      }
      self.logLine("> 先校验环境，再安装 Alpine 工具链");
      return self.ensureEnvironment(true).then(function (ready) {
        if (!ready) throw new Error("环境未就绪：" + self.state.env.detail);
        self.logLine("> apk update && apk add --no-cache git nodejs npm python3");
        return executor.start("apk update && apk add --no-cache git nodejs npm python3", function (type, data) {
          if (type === "exit") {
            self.logLine("[安装结束] 退出码 " + data);
            return;
          }
          self.logLine(String(data));
        }, true);
      }).then(function (uuid) {
        self.state.installUuid = uuid;
        self.logLine("[提示] 安装进行中，完成后请再次点击「检测环境」");
      });
    });
  };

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
        return self.run(command);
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
    if (!this.useAlpine()) {
      throw new Error("Git 环境未就绪：" + (this.state.env.detail || "请先检测环境") +
        "。请在概览页点「检测环境」或「修复环境」。");
    }
    var dir = normalizePath(this.state.form.projectDir) || this.config.projectDir;
    return this.secrets.get(TOKEN_KEY).then(function (token) {
      return "cd " + shq(dir) + " && git " + gitAuthConfig(token) + " " + argumentsText;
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
      return self.run(command).then(function (output) {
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
      var message = String(self.state.form.commitMessage || "").trim();
      if (!message) throw new Error("请填写提交说明");
      return self.requireRepo().then(function () {
        return self.git("add -A");
      }).then(function () {
        return self.git("commit -m " + shq(message));
      }).then(function (output) {
        self.state.form.commitMessage = "";
        self.logLine("[Git] 提交完成");
        self.logLine(String(output || "").trim());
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
    var message = String(this.state.form.commitMessage || "").trim() || "mobile sync " + new Date().toISOString();
    return this.withBusy(function () {
      return self.requireRepo().then(function () {
        return self.git("add -A");
      }).then(function () {
        return self.git("commit -m " + shq(message));
      }).then(function (commitOutput) {
        self.logLine("[Git] 提交完成：" + String(commitOutput || "").trim().split("\n")[0]);
        return self.currentBranch();
      }).then(function (branch) {
        return self.git("pull --no-rebase origin " + shq(branch)).catch(function (error) {
          self.logLine("[提示] pull 未完成：" + (error && error.message ? error.message : error));
        });
      }).then(function () {
        return self.currentBranch();
      }).then(function (branch) {
        return self.git("push -u origin " + shq(branch));
      }).then(function (output) {
        self.logLine("[Git] 同步完成");
        self.logLine(String(output || "").trim());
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

  AcodePlugin.prototype.npmInstall = function () {
    var self = this;
    return this.withBusy(function () {
      var dir = normalizePath(self.state.form.projectDir) || self.config.projectDir;
      self.logLine("> npm install（" + dir + "）");
      return self.start("cd " + shq(dir) + " && npm install", function (type, data) {
        if (type === "exit") {
          self.logLine("[npm install] 退出码 " + data);
          return;
        }
        self.logLine(String(data));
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
          self.logLine(String(data));
        }
      ).then(function (uuid) {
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
      self.logLine("> npm run build");
      return self.start("cd " + shq(dir) + " && npm run build", function (type, data) {
        if (type === "exit") {
          self.logLine("[build] 退出码 " + data);
          return;
        }
        self.logLine(String(data));
      });
    });
  };

  /* ---------- browser ---------- */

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
      self.config.staticPort = port;
      saveConfig(self.config);
      var caps = self.state.caps || { python3: false, busybox: false };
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
      if (self.state.runUuid) {
        self.logLine("[运行] 已有进程在运行，先停止再重新启动");
      }
      return self.detectProject().then(function (info) {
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
      var start = self.state.devUuid ? Promise.resolve() : self.startDev();
      return start.then(function () {
        return self.openBrowser("http://127.0.0.1:" + self.config.port, "Vite 预览");
      });
    });
  };

  AcodePlugin.prototype.previewStatic = function () {
    var self = this;
    return this.withBusy(function () {
      var start = self.state.staticUuid ? Promise.resolve() : self.startStatic();
      return start.then(function () {
        return self.openBrowser("http://127.0.0.1:" + self.config.staticPort, "静态预览");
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

  AcodePlugin.prototype.renderTabs = function () {
    var tabs = [
      ["home", "概览"],
      ["repo", "仓库"],
      ["git", "Git"],
      ["vue", "Vue"],
      ["preview", "预览"],
      ["compat", "兼容"]
    ];
    var self = this;
    return (
      '<div class="agv-tabs">' +
      tabs.map(function (tab) {
        return (
          '<button type="button" data-action="tab" data-tab="' + tab[0] + '" ' +
          'class="agv-tab ' + (self.state.tab === tab[0] ? "active" : "") + '">' +
          escapeHtml(tab[1]) +
          "</button>"
        );
      }).join("") +
      "</div>"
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
    var self = this;
    return (
      '<section class="agv-card">' +
      '<h3>环境</h3>' +
      '<div class="agv-caps">' +
      cells.map(function (cell) {
        var ok = !!caps[cell[0]];
        return (
          '<div class="agv-cap ' + (ok ? "ok" : "missing") + '">' +
          "<strong>" + escapeHtml(cell[1]) + "</strong><span>" + (ok ? "就绪" : "缺失") + "</span></div>"
        );
      }).join("") +
      "</div>" +
      '<p class="agv-hint">' + escapeHtml(this.state.env.detail || "尚未检查") + "</p>" +
      '<p class="agv-hint">' + escapeHtml(this.state.capsText) + "</p>" +
      (this.state.capsMode === "android" || !this.state.caps || !this.state.caps.git
        ? '<p class="agv-hint">git/node/npm 在 Alpine 里，不在 Android 系统环境。若全部显示缺失，请先打开 Acode 终端初始化 Alpine，再点「一键安装工具链」。</p>'
        : "") +
      '<div class="agv-actions">' +
      '<button type="button" data-action="fixEnv">修复 Alpine 环境</button>' +
      '<button type="button" data-action="detect">检测环境</button>' +
      '<button type="button" data-action="installTools">一键安装工具链</button>' +
      "</div>" +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>项目目录</h3>" +
      this.field("projectDir", " Alpine 中的绝对路径", "text", { placeholder: "/storage/emulated/0/Projects", test: "project-dir" }) +
      '<div class="agv-actions"><button type="button" data-action="pickFolder">从文件管理器选择</button></div>' +
      '<p class="agv-hint">SAF 的 content:// 目录无法在 Alpine 中使用，请选择 /storage/emulated/0/... 下的真实路径。</p>' +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>常用入口</h3>" +
      '<div class="agv-actions">' +
      '<button type="button" data-action="quickCommitPush">提交并同步到 GitHub</button>' +
      '<button type="button" data-action="openBrowser">打开内置浏览器</button>' +
      "</div>" +
      '<p class="agv-hint">命令面板：Git + Vue Studio: 打开 / 提交并推送（Ctrl+Alt+G）</p>' +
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
      '<p class="agv-hint">Token：' + escapeHtml(this.state.tokenMask) + "</p>" +
      this.field("token", "Personal Access Token（仅勾选 repo）", "password", { placeholder: "ghp_...", test: "token" }) +
      '<div class="agv-actions">' +
      '<button type="button" data-action="saveToken">保存 Token</button>' +
      '<button type="button" data-action="verifyToken">验证</button>' +
      '<button type="button" data-action="clearToken">清除</button>' +
      "</div>" +
      '<p class="agv-hint">Token 存于 Acode 加密 PluginContext；老版本仅保存在本次会话内存中。</p>' +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>仓库</h3>" +
      '<div class="agv-actions">' +
      '<button type="button" data-action="listRepos">载入我的仓库</button>' +
      "</div>" +
      '<label class="agv-field"><span>从列表选择</span><select data-field="repoPick" data-testid="repo-pick">' +
      options.join("") +
      "</select></label>" +
      '<div class="agv-actions"><button type="button" data-action="useRepo">使用选中仓库</button></div>' +
      this.field("cloneUrl", "仓库 URL", "text", { placeholder: "https://github.com/user/repo.git", test: "clone-url" }) +
      '<div class="agv-actions">' +
      '<button type="button" data-action="cloneRepo">克隆</button>' +
      '<button type="button" data-action="openGithub">在浏览器打开</button>' +
      "</div>" +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>新建仓库</h3>" +
      this.field("newRepoName", "仓库名", "text", { placeholder: "my-vue-app", test: "new-repo" }) +
      this.field("newRepoPrivate", "私有仓库", "checkbox", { test: "new-private" }) +
      '<div class="agv-actions"><button type="button" data-action="createRepo">创建仓库</button></div>' +
      "</section>"
    );
  };

  AcodePlugin.prototype.renderGit = function () {
    return (
      '<section class="agv-card">' +
      "<h3>本地仓库</h3>" +
      '<p class="agv-hint">' + escapeHtml(this.state.form.projectDir) + "</p>" +
      '<div class="agv-actions">' +
      '<button type="button" data-action="initRepo">初始化仓库</button>' +
      '<button type="button" data-action="setRemote">设置 origin</button>' +
      "</div>" +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>查看</h3>" +
      '<div class="agv-actions">' +
      '<button type="button" data-action="status">状态</button>' +
      '<button type="button" data-action="log">提交记录</button>' +
      '<button type="button" data-action="branches">分支</button>' +
      '<button type="button" data-action="diff">差异统计</button>' +
      "</div>" +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>提交与同步</h3>" +
      this.field("commitMessage", "提交说明", "text", { placeholder: "fix: 移动端调整", test: "commit-message" }) +
      '<div class="agv-actions">' +
      '<button type="button" data-action="stageAll">暂存全部</button>' +
      '<button type="button" data-action="commit">提交</button>' +
      '<button type="button" data-action="pull">拉取</button>' +
      '<button type="button" data-action="push">推送</button>' +
      '<button type="button" data-action="quickCommitPush" class="primary">提交并同步</button>' +
      "</div>" +
      "</section>"
    );
  };

  AcodePlugin.prototype.renderVue = function () {
    return (
      '<section class="agv-card">' +
      "<h3>创建 Vue + Vite 项目</h3>" +
      this.field("vueName", "项目名", "text", { placeholder: "my-vue-app", test: "vue-name" }) +
      '<p class="agv-hint">创建在下面的项目目录内（当前：' + escapeHtml(this.state.form.projectDir) + "）</p>" +
      '<div class="agv-actions"><button type="button" data-action="createVueProject">创建项目</button></div>' +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>运行</h3>" +
      this.field("port", "开发服务器端口", "number", { placeholder: "5173", test: "port" }) +
      '<div class="agv-actions">' +
      '<button type="button" data-action="npmInstall">安装依赖</button>' +
      '<button type="button" data-action="startDev" class="primary">启动开发服务器</button>' +
      '<button type="button" data-action="stopDev">停止</button>' +
      '<button type="button" data-action="buildVue">构建 dist</button>' +
      "</div>" +
      '<p class="agv-hint">' +
      (this.state.devUuid ? "开发服务器：运行中" : "开发服务器：未运行") +
      "</p>" +
      "</section>"
    );
  };

  AcodePlugin.prototype.renderPreview = function () {
    return (
      '<section class="agv-card">' +
      "<h3>内置浏览器</h3>" +
      this.field("browserUrl", "地址", "url", { placeholder: "http://127.0.0.1:5173", test: "browser-url" }) +
      '<div class="agv-actions">' +
      '<button type="button" data-action="openBrowser" class="primary">打开</button>' +
      '<button type="button" data-action="reloadBrowser">刷新</button>' +
      '<button type="button" data-action="previewVue">一键预览 Vue</button>' +
      '<button type="button" data-action="previewStatic">一键预览当前目录</button>' +
      "</div>" +
      '<p class="agv-hint">Vite 的 5173 端口与静态服务器端口都属于 127.0.0.1，手机浏览器/Acode WebView 可直接访问。</p>' +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>静态目录预览</h3>" +
      this.field("staticPort", "端口", "number", { placeholder: "8080", test: "static-port" }) +
      '<div class="agv-actions">' +
      '<button type="button" data-action="startStatic">启动静态服务器</button>' +
      '<button type="button" data-action="stopStatic">停止</button>' +
      "</div>" +
      '<p class="agv-hint">' +
      (this.state.staticUuid ? "静态服务器：运行中" : "静态服务器：未运行") +
      "</p>" +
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
    var portabilityText = issues === null
      ? "尚未检查"
      : issues.length
        ? issues.map(function (issue) { return "· " + escapeHtml(issue); }).join("<br />")
        : "全部通过：换行、属性文件与远程地址均符合跨平台要求";
    return (
      '<section class="agv-card">' +
      "<h3>Acode API 兼容性</h3>" +
      '<div class="agv-caps">' + rows + "</div>" +
      '<p class="agv-hint">缺失的 API 会自动降级；侧栏在缺少 sidebarApps 时不可用，但主面板功能保留。</p>' +
      "</section>" +
      '<section class="agv-card">' +
      "<h3>Git 可移植性</h3>" +
      '<p class="agv-hint">' + portabilityText + "</p>" +
      '<div class="agv-actions">' +
      '<button type="button" data-action="checkCompat">重新检测 API</button>' +
      '<button type="button" data-action="checkPortability">检查项目可移植性</button>' +
      "</div>" +
      '<p class="agv-hint">生成的 Vue 项目包含 .gitattributes，并把 core.autocrlf 设为 false，复制整个仓库到电脑后无需改配置即可 commit / push。</p>' +
      "</section>"
    );
  };

  AcodePlugin.prototype.render = function () {
    if (!this.root || typeof this.root.innerHTML === "undefined") return;
    var self = this;
    var content = {
      home: this.renderHome(),
      repo: this.renderRepo(),
      git: this.renderGit(),
      vue: this.renderVue(),
      preview: this.renderPreview(),
      compat: this.renderCompat()
    }[this.state.tab] || "";
    this.root.innerHTML =
      '<div class="agv">' +
      '<div class="agv-head"><strong>Git + Vue Studio v' + VERSION + "</strong>" +
      '<span class="agv-head-actions">' +
      '<button type="button" data-action="smartRun" class="primary">运行</button>' +
      '<button type="button" data-action="openBrowser">浏览器</button>' +
      '<button type="button" data-action="hide" aria-label="关闭">关闭</button>' +
      "</span></div>" +
      this.renderTabs() +
      '<div class="agv-body">' + content + "</div>" +
      (this.state.lastError ? '<div class="agv-error">' + escapeHtml(this.state.lastError) + "</div>" : "") +
      (this.state.busy ? '<div class="agv-busy">执行中…</div>' : "") +
      '<pre class="agv-log" data-log>' + escapeHtml(this.state.log) + "</pre>" +
      "</div>";
    var style = this.root.querySelector(".agv-style");
    if (!style) {
      style = document.createElement("style");
      style.className = "agv-style";
      style.textContent = [
        ".agv{font-family:system-ui,-apple-system,sans-serif;font-size:14px;line-height:1.5;padding:8px 4px 24px}",
        ".agv-head{display:flex;align-items:center;justify-content:space-between;padding:4px 10px 10px}",
        ".agv-head button{padding:4px 10px}",
        ".agv-head-actions{display:flex;gap:4px;align-items:center}",
        ".agv-tabs{display:flex;gap:4px;overflow-x:auto;padding:0 8px 8px}",
        ".agv-tab{flex:0 0 auto;padding:6px 12px;border:1px solid var(--color-border-tertiary,#ddd);background:transparent;color:inherit;border-radius:8px}",
        ".agv-tab.active{background:#185FA5;color:#fff;border-color:#185FA5}",
        ".agv-body{padding:0 8px}",
        ".agv-card{padding:12px;margin:8px 0;border:1px solid var(--color-border-tertiary,#ddd);border-radius:12px;background:rgba(127,127,127,.05)}",
        ".agv-card h3{margin:0 0 8px;font-size:15px;font-weight:500}",
        ".agv-field{display:block;margin:8px 0}",
        ".agv-field span{display:block;margin-bottom:4px;opacity:.8}",
        ".agv-field input,.agv-field select{width:100%;box-sizing:border-box;padding:8px;border:1px solid var(--color-border-tertiary,#ddd);border-radius:8px;background:transparent;color:inherit}",
        ".agv-check{display:flex;align-items:center;gap:6px;margin:8px 0}",
        ".agv-actions{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}",
        ".agv-actions button{padding:7px 11px;border:1px solid var(--color-border-tertiary,#ddd);border-radius:8px;background:transparent;color:inherit}",
        ".agv-actions button.primary{background:#185FA5;color:#fff;border-color:#185FA5}",
        ".agv-hint{margin:6px 0;font-size:12px;opacity:.75;word-break:break-all}",
        ".agv-caps{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}",
        ".agv-cap{padding:8px 4px;text-align:center;border-radius:8px;border:1px solid var(--color-border-tertiary,#ddd)}",
        ".agv-cap strong,.agv-cap span{display:block}",
        ".agv-cap.ok span{color:#0F6E56}",
        ".agv-cap.missing span{color:#A32D2D}",
        ".agv-error{margin:8px;padding:8px;border-radius:8px;background:#FCEBEB;color:#791F1F}",
        ".agv-busy{margin:8px;padding:6px 8px;font-size:12px;opacity:.75}",
        ".agv-log{max-height:220px;overflow:auto;margin:8px;padding:8px;border-radius:8px;background:rgba(127,127,127,.1);font-size:12px;white-space:pre-wrap;word-break:break-all}"
      ].join("\n");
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
