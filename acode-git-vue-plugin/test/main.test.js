"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const api = require("../main.js");

const observed = [];
const originalExecutor = globalThis.Executor;
const originalDocument = globalThis.document;
const originalLocalStorage = globalThis.localStorage;
const originalTerminal = globalThis.Terminal;

function fakeStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    clear: () => data.clear(),
  };
}

function fakePage() {
  const body = {
    innerHTML: "",
    styleNodes: [],
    listeners: {},
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    },
    removeEventListener(type) {
      delete this.listeners[type];
    },
    appendChild(node) {
      this.styleNodes.push(node);
    },
    querySelector(selector) {
      if (selector === ".agv-style") return this.styleNodes[0] || null;
      return null;
    },
  };
  return {
    body,
    shown: false,
    show() {
      this.shown = true;
    },
    hide() {
      this.shown = false;
    },
  };
}

function fakeAcode() {
  const commands = new Map();
  const stack = new Map();
  const notifications = [];
  return {
    commands,
    stack,
    notifications,
    setPluginInit(id, init, settings) {
      this.init = init;
      this.settings = settings;
      this.id = id;
    },
    setPluginUnmount(id, unmount) {
      this.unmount = unmount;
    },
    require(name) {
      if (name === "commands") {
        return {
          addCommand: (descriptor) => commands.set(descriptor.name, descriptor),
          removeCommand: (name) => commands.delete(name),
        };
      }
      if (name === "actionStack") {
        return {
          push: (action) => stack.set(action.id, action),
          remove: (id) => stack.delete(id),
        };
      }
      throw new Error("unexpected module " + name);
    },
    pushNotification(title, message, options) {
      notifications.push({ title, message, options });
    },
  };
}

test.afterEach(() => {
  observed.length = 0;
  if (originalExecutor === undefined) delete globalThis.Executor;
  else globalThis.Executor = originalExecutor;
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
  if (originalLocalStorage === undefined) delete globalThis.localStorage;
  else globalThis.localStorage = originalLocalStorage;
  if (originalTerminal === undefined) delete globalThis.Terminal;
  else globalThis.Terminal = originalTerminal;
});

test("shq escapes single quotes for the shell", () => {
  assert.equal(api.shq("plain"), "'plain'");
  assert.equal(api.shq("it's"), "'it'\\''s'");
  assert.equal(api.shq("a'b'c"), "'a'\\''b'\\''c'");
  assert.equal(api.shq(null), "''");
});

test("base64 encodes UTF-8 consistently", () => {
  assert.equal(api.base64("x-access-token:ghp_test"), "eC1hY2Nlc3MtdG9rZW46Z2hwX3Rlc3Q=");
  assert.equal(api.base64("中文"), "5Lit5paH");
});

test("path helpers reject virtual paths and normalize real ones", () => {
  assert.equal(api.normalizePath("/storage/emulated/0/Projects/"), "/storage/emulated/0/Projects");
  assert.equal(api.normalizePath("  '/sdcard/app' "), "/sdcard/app");
  assert.equal(api.normalizePath("content://com.android.externalstorage/raw"), "");
  assert.equal(api.normalizePath("https://example.com/x"), "");
  assert.equal(api.normalizePath("relative/path"), "");
  assert.equal(api.joinPath("/storage/emulated/0/Projects", "my-app"), "/storage/emulated/0/Projects/my-app");
  assert.equal(api.toFileUrl("/sdcard/app"), "file:///sdcard/app");
});

test("parsePort and isHttpUrl validate inputs", () => {
  assert.equal(api.parsePort("5173", 8080), 5173);
  assert.equal(api.parsePort("0", 8080), 8080);
  assert.equal(api.parsePort("70000", 8080), 8080);
  assert.equal(api.parsePort("abc", 8080), 8080);
  assert.equal(api.isHttpUrl("http://127.0.0.1:5173"), true);
  assert.equal(api.isHttpUrl("https://github.com"), true);
  assert.equal(api.isHttpUrl("file:///sdcard/a.html"), false);
  assert.equal(api.isHttpUrl("not a url"), false);
});

test("parseRepoUrl accepts HTTPS and SSH GitHub remotes", () => {
  assert.deepEqual(api.parseRepoUrl("https://github.com/foo/bar.git"), { owner: "foo", name: "bar" });
  assert.deepEqual(api.parseRepoUrl("https://github.com/foo/bar/"), { owner: "foo", name: "bar" });
  assert.deepEqual(api.parseRepoUrl("git@github.com:foo/bar.git"), { owner: "foo", name: "bar" });
  assert.equal(api.parseRepoUrl("https://gitlab.com/foo/bar.git"), null);
  assert.equal(api.parseRepoUrl(""), null);
});

test("parseCapabilities only accepts known binary flags", () => {
  const caps = api.parseCapabilities("git=1\nnode=0\nnpm=1\npython3=1\nunknown=1\ngarbage\n");
  assert.deepEqual(caps, { git: true, node: false, npm: true, python3: true, busybox: false });
});

test("gitAuthConfig never exposes the raw token and stays shell safe", () => {
  const token = "ghp_abc'123";
  const config = api.gitAuthConfig(token);
  assert.ok(config.includes("-c 'http.https://github.com/.extraHeader=Authorization: Basic "));
  assert.ok(!config.includes(token));
  assert.equal((config.match(/'/g) || []).length % 2, 0);
  assert.equal(api.gitAuthConfig(""), "");
});

test("maskSecret hides the middle of a token", () => {
  assert.equal(api.maskSecret(""), "未设置");
  assert.equal(api.maskSecret("ghp_abcdefghijklmnop"), "ghp_****mnop");
});

test("Vue template is complete and syntactically useful", () => {
  const template = api.buildVueTemplate("my demo");
  const required = [
    "package.json",
    "index.html",
    "vite.config.js",
    "src/main.js",
    "src/App.vue",
    "src/style.css",
    ".gitignore",
    "README.md",
  ];
  for (const name of required) assert.ok(template[name], "missing " + name);
  const pkg = JSON.parse(template["package.json"]);
  assert.equal(pkg.type, "module");
  assert.ok(pkg.dependencies.vue);
  assert.ok(pkg.devDependencies.vite);
  assert.equal(pkg.scripts.dev, "vite");
  assert.match(template["index.html"], /src="\/src\/main\.js"/);
  assert.match(template["src/App.vue"], /<script setup>/);
  assert.match(template["src/App.vue"], /<template>/);
});

test("config persists non-secret values through localStorage", () => {
  globalThis.localStorage = fakeStorage();
  api.saveConfig({ projectDir: "/sdcard/work", port: 4321, staticPort: 9000, alpine: false, lastRepo: "x" });
  const loaded = api.loadConfig();
  assert.equal(loaded.projectDir, "/sdcard/work");
  assert.equal(loaded.port, 4321);
  assert.equal(loaded.alpine, false);
  assert.equal(loaded.lastRepo, "x");
});

test("secrets prefer the native ctx and fall back to memory", async () => {
  const ctx = {
    values: { github_pat: "native-token" },
    async getSecret(key, fallback) {
      return this.values[key] ?? fallback;
    },
    async setSecret(key, value) {
      this.values[key] = value;
    },
    async deleteSecret(key) {
      delete this.values[key];
    },
  };
  const trusted = api.createSecrets(ctx);
  assert.equal(trusted.trusted, true);
  assert.equal(await trusted.get("github_pat"), "native-token");
  await trusted.set("github_pat", "updated");
  assert.equal(ctx.values.github_pat, "updated");

  const fallback = api.createSecrets(null);
  assert.equal(fallback.trusted, false);
  await fallback.set("k", "v");
  assert.equal(await fallback.get("k"), "v");
  await fallback.remove("k");
  assert.equal(await fallback.get("k"), "");
});

test("registration wires lifecycle, commands, UI and capability detection", async () => {
  globalThis.localStorage = fakeStorage();
  globalThis.document = { createElement: () => ({ className: "", textContent: "" }) };
  globalThis.Executor = {
    async execute(command, alpine) {
      observed.push({ command, alpine });
      return "git=1\nnode=1\nnpm=1\npython3=1\nbusybox=1";
    },
    async start() {
      return "uuid";
    },
    async stop() {
      return "ok";
    },
  };

  const acode = fakeAcode();
  api.register(acode);
  assert.equal(acode.id, api.PLUGIN_ID);
  assert.equal(acode.commands.size, 0); // commands are registered when init runs


  const page = fakePage();
  await acode.init("file:///plugin/dir/", page, { ctx: null, firstInit: true });
  await new Promise((resolve) => setImmediate(resolve)); // init schedules detection asynchronously

  assert.equal(acode.commands.size, 5);
  assert.ok(acode.commands.has(api.PLUGIN_ID + ".open"));
  assert.ok(acode.commands.has(api.PLUGIN_ID + ".run"));
  assert.ok(acode.commands.has(api.PLUGIN_ID + ".browser"));
  assert.ok(acode.commands.has(api.PLUGIN_ID + ".cleanup"));
  assert.match(page.body.innerHTML, /Git \+ Vue Studio/);
  assert.match(page.body.innerHTML, /agv-tab/);
  // Startup now runs one quiet, batched probe instead of leaving env unknown.
  const probes = observed.filter((call) => /command -v /.test(call.command));
  assert.equal(probes.length, 1);
  assert.match(probes[0].command, /command -v git/);
  assert.doesNotMatch(probes[0].command, /\bfor\b|\bdo\b/);
  assert.equal(acode.notifications.length, 0);
  assert.ok(acode.settings.list.length >= 3);

  acode.unmount();
  assert.equal(acode.commands.size, 0);
});

test("parseStatus handles staged, untracked, deleted and renamed files", () => {
  const text = [
    " M src/App.vue",
    "A  src/main.js",
    "?? new-file.txt",
    " D gone.js",
    "R  old.js -> new.js",
    '?? "\\346\\226\\207\\344\\273\\266.txt"',
  ].join("\n");
  const result = api.parseStatus(text);
  assert.equal(result.length, 6);
  assert.deepEqual(
    result.map((item) => item.status),
    ["M", "A", "?", "D", "R", "?"]
  );
  assert.equal(result[4].path, "new.js");
  assert.ok(result[5].path.length > 0);
});

test("unified diff is parsed into side-by-side pairs", () => {
  const diff = [
    "diff --git a/src/a.js b/src/a.js",
    "--- a/src/a.js",
    "+++ b/src/a.js",
    "@@ -1,3 +1,3 @@",
    " const a = 1;",
    "-const b = 2;",
    "+const b = 3;",
    " export default a;",
  ].join("\n");
  const parsed = api.parseUnifiedDiff(diff);
  assert.equal(parsed.rows.length, 4);
  const pairs = api.buildDiffPairs(parsed.rows);
  assert.equal(pairs.length, 3);
  assert.equal(pairs[0].left.type, "context");
  assert.equal(pairs[1].left.type, "del");
  assert.equal(pairs[1].right.type, "add");
  assert.equal(pairs[1].left.text, "const b = 2;");
  assert.equal(pairs[1].right.text, "const b = 3;");
  const html = api.renderDiffHtml("src/a.js", parsed);
  assert.match(html, /agd-del/);
  assert.match(html, /agd-add/);
  assert.match(html, /旧文件/);
});

test("untracked files become an all-added diff", () => {
  const diff = api.makeAddedDiff("hello\nworld");
  assert.equal(diff.rows.length, 2);
  assert.ok(diff.rows.every((row) => row.type === "add"));
  assert.equal(diff.rows[1].now, 2);
  assert.match(api.renderDiffHtml("new.txt", diff), /hello/);
});

test("project type detection picks the correct runner", () => {
  assert.deepEqual(
    api.detectProjectType({
      scripts: { dev: "vite" },
      scriptName: "dev",
      hasViteConfig: true,
      hasIndexHtml: true,
    }),
    { kind: "vite", script: "dev" }
  );
  assert.deepEqual(
    api.detectProjectType({ scripts: { start: "node server.js" }, scriptName: "start" }),
    { kind: "npm", script: "start" }
  );
  assert.deepEqual(api.detectProjectType({ hasIndexHtml: true }), { kind: "static", script: "" });
  assert.deepEqual(api.detectProjectType({}), { kind: "unknown", script: "" });
});

test("run commands are shell-safe and framework aware", () => {
  const vite = api.buildRunCommand("vite", "/sdcard/demo", 5173, "dev", true, true);
  assert.match(vite, /^cd '\/sdcard\/demo' && npm run 'dev' -- --host 127\.0\.0\.1 --port 5173 --strictPort$/);
  const npm = api.buildRunCommand("npm", "/sdcard/demo", 3000, "start", true, true);
  assert.match(npm, /npm run 'start'$/);
  assert.match(api.buildRunCommand("static", "/sdcard/site", 8080, "", true, true), /python3 -m http\.server 8080 --bind 127\.0\.0\.1/);
  assert.match(api.buildRunCommand("static", "/sdcard/site", 8080, "", false, true), /busybox httpd/);
  assert.equal(api.buildRunCommand("static", "/sdcard/site", 8080, "", false, false), "");
  assert.equal(api.buildRunCommand("unknown", "/sdcard/site", 8080, "", true, true), "");
});

test("local URLs are extracted from server logs", () => {
  assert.equal(api.extractLocalUrl("  ➜  Local:   http://localhost:5173/"), "http://127.0.0.1:5173");
  assert.equal(api.extractLocalUrl("http://127.0.0.1:3000 ready"), "http://127.0.0.1:3000");
  assert.equal(api.extractLocalUrl("no address here"), "");
});

test("portability issues flag CRLF, missing attributes and token leakage", () => {
  const issues = api.portabilityIssues({
    autocrlf: "true",
    hasCrlf: true,
    gitattributes: false,
    remoteHasToken: true,
  });
  assert.equal(issues.length, 4);
  assert.deepEqual(api.portabilityIssues({ autocrlf: "false", hasCrlf: false, gitattributes: true, remoteHasToken: false }), []);
});

test("capability and file probes never emit shell for/do loops", () => {
  const binaries = api.binaryProbeCommands(["git", "node", "npm"]);
  assert.deepEqual(binaries, ["command -v git", "command -v node", "command -v npm"]);
  const files = api.fileProbeCommands("/sdcard/demo", ["package.json", "index.html"]);
  assert.equal(files.length, 2);
  files.forEach((cmd) => {
    assert.match(cmd, /^cd '\/sdcard\/demo' && \[ -e '/);
    assert.doesNotMatch(cmd, /\bfor\b|\bdo\b/);
  });
  binaries.forEach((cmd) => assert.doesNotMatch(cmd, /\bfor\b|\bdo\b/));
});

test("sidebar registration failure does not break the main panel", async () => {
  globalThis.localStorage = fakeStorage();
  globalThis.document = { createElement: () => ({ className: "", textContent: "" }) };
  globalThis.Executor = {
    async execute() { return ""; },
    async start() { return "uuid"; },
    async stop() { return "ok"; },
  };
  const acode = fakeAcode();
  const originalRequire = acode.require;
  acode.require = (name) => {
    if (name === "sidebarApps") {
      return {
        add() { throw new Error("sidebar unavailable"); },
        remove() {},
      };
    }
    return originalRequire(name);
  };
  api.register(acode);
  const page = fakePage();
  await acode.init("file:///plugin/", page, { ctx: null });
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(page.body.innerHTML, /Git \+ Vue Studio/);
  assert.ok(acode.commands.has(api.PLUGIN_ID + ".run"));
});

test("the env banner only appears for a measured blockage", () => {
  const plugin = new api.AcodePlugin();
  plugin.root = { querySelector() { return null; }, appendChild() {}, innerHTML: "" };
  globalThis.document = { createElement: () => ({ className: "", textContent: "" }) };
  plugin.state.tab = "preview";

  // fresh install: nothing measured yet, so no scary red bar on any tab
  plugin.state.env = { status: "unknown", level: "unknown", ready: false, detail: "尚未检测", headline: "", missing: [] };
  plugin.render();
  assert.doesNotMatch(plugin.root.innerHTML, /agv-status bad/);

  // a real, measured failure does show one, with a fix action
  plugin.state.env = { status: "blocked", level: "blocked", ready: false, detail: "git 不可用", headline: "命令行环境不可用", missing: ["git"] };
  plugin.render();
  assert.match(plugin.root.innerHTML, /agv-status bad/);
  assert.match(plugin.root.innerHTML, /data-action="oneTapFix"/);
  assert.match(plugin.root.innerHTML, /data-action="installInTerminal"/);
  assert.match(plugin.root.innerHTML, /data-action="diagnose"/);

  // ready: no banner either
  plugin.state.env = { status: "ready", level: "ok", ready: true, detail: "ok", headline: "环境就绪 · alpine", missing: [] };
  plugin.render();
  assert.doesNotMatch(plugin.root.innerHTML, /agv-status bad/);
});

test("manifest allows old Acode builds and declares no store dependencies", () => {
  const manifest = JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "plugin.json"), "utf8"));
  assert.ok(manifest.minVersionCode <= 290);
  assert.ok(!manifest.dependencies || manifest.dependencies.length === 0);
  assert.equal(manifest.main, "main.js");
  assert.equal(manifest.license, "MIT");
});

test("environment initialization repairs only missing symlinks and never deletes files", async () => {
  globalThis.localStorage = fakeStorage();
  const script = 'ln -s "$NATIVE_DIR/libtalloc.so" "$PREFIX/libtalloc.so"\nln -s "$NATIVE_DIR/libaxs.so" "$PREFIX/axs"';
  const calls = [];
  globalThis.Terminal = { async isInstalled() { return true; } };
  globalThis.Executor = {
    async execute(command, alpine) {
      calls.push({ command, alpine });
      if (/cat "\$PREFIX\/init-sandbox\.sh"/.test(command)) return script;
      // first link already present, second one is blocked by a regular file
      if (/echo L0/.test(command)) return "L0=1\nL1=3";
      if (/command -v git/.test(command)) return "git=1\nnode=1\nnpm=1\npython3=1\nbusybox=1";
      return "ok";
    },
    async start() { return "uuid"; },
    async stop() { return "ok"; },
  };
  const plugin = new api.AcodePlugin();
  plugin.root = { querySelector() { return null; } };
  plugin.secrets = { get: async () => "", set: async () => {}, remove: async () => {} };
  plugin.render = () => {};
  plugin.renderSidebar = () => {};
  const ready = await plugin.ensureEnvironment();
  assert.equal(ready, true);
  assert.equal(plugin.state.env.ready, true);
  assert.equal(plugin.state.env.mode, "alpine");
  assert.equal(plugin.state.env.links.ok, 1);
  assert.equal(plugin.state.env.links.conflict, 1);
  // nothing is removed, no conflicting file is overwritten
  assert.equal(calls.filter((call) => /\brm /.test(call.command)).length, 0);
  assert.equal(calls.filter((call) => /ln -s /.test(call.command)).length, 0);
  assert.match(plugin.state.log, /已跳过/);
});

test("capability detection falls back to Android when Alpine is missing", async () => {
  globalThis.localStorage = fakeStorage();
  globalThis.document = { createElement: () => ({ className: "", textContent: "" }) };
  globalThis.Terminal = { async isInstalled() { return false; } };
  globalThis.Executor = {
    async execute(command, alpine) {
      if (alpine) throw new Error("alpine not installed");
      if (/command -v git/.test(command)) return "git=1\nnode=0\nnpm=0\npython3=0\nbusybox=1";
      return "";
    },
    async start() { return "uuid"; },
    async stop() { return "ok"; },
  };
  const plugin = new api.AcodePlugin();
  plugin.acode = { pushNotification() {} };
  plugin.root = { querySelector() { return null; } };
  plugin.secrets = { get: async () => "", set: async () => {}, remove: async () => {} };
  plugin.render = () => {};
  plugin.renderSidebar = () => {};
  await plugin.detect(false);
  assert.equal(plugin.state.capsMode, "android");
  assert.equal(plugin.state.caps.git, true);
  assert.equal(plugin.state.caps.npm, false);
  assert.equal(plugin.state.env.level, "warn");
  assert.equal(plugin.state.env.ready, true);
});

test("sidebar app is registered and removed through the official API", async () => {
  globalThis.localStorage = fakeStorage();
  globalThis.document = { createElement: () => ({ className: "", textContent: "" }) };
  globalThis.Executor = {
    async execute() {
      return "git=1\nnode=1\nnpm=1\npython3=1\nbusybox=1";
    },
    async start() { return "uuid"; },
    async stop() { return "ok"; },
  };
  const acode = fakeAcode();
  const originalRequire = acode.require;
  const sidebar = { added: [], removed: [] };
  acode.require = (name) => {
    if (name === "sidebarApps") {
      return {
        add: (...args) => sidebar.added.push(args),
        remove: (id) => sidebar.removed.push(id),
      };
    }
    return originalRequire(name);
  };
  acode.addIcon = () => {};

  api.register(acode);
  const page = fakePage();
  await acode.init("file:///plugin/", page, { ctx: null });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(sidebar.added.length, 1);
  assert.equal(sidebar.added[0][1], api.PLUGIN_ID + ".sidebar");
  assert.equal(typeof sidebar.added[0][3], "function");
  const container = {
    innerHTML: "",
    listeners: {},
    classList: { add() {} },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    removeEventListener(type) { delete this.listeners[type]; },
    appendChild() {},
    querySelector() { return null; },
  };
  const cleanup = sidebar.added[0][3](container);
  assert.match(container.innerHTML, /源代码管理/);
  assert.match(container.innerHTML, /提交到本地/);
  assert.ok(container.listeners.click);
  cleanup();
  assert.equal(container.innerHTML, "");

  acode.unmount();
  assert.deepEqual(sidebar.removed, [api.PLUGIN_ID + ".sidebar"]);
});

test("git commands are separate shell invocations with auth injected", async () => {
  globalThis.localStorage = fakeStorage();
  const plugin = new api.AcodePlugin();
  plugin.config = { ...plugin.config, alpine: true };
  plugin.state.form.projectDir = "/storage/emulated/0/Projects/demo";
  plugin.state.env = { installed: true, ready: true, mode: "alpine", detail: "ok" };
  plugin.secrets = {
    get: async () => "ghp_secret",
    set: async () => {},
    remove: async () => {},
    trusted: true,
  };
  plugin.run = async (command) => {
    observed.push(command);
    return "ok";
  };

  const command = await plugin.gitCommand("status --short");
  assert.match(command, /^cd '\/storage\/emulated\/0\/Projects\/demo' && git -c '/);
  assert.ok(command.includes("status --short"));
  assert.ok(!command.includes("ghp_secret"));

  await plugin.git("add -A");
  await plugin.git("commit -m 'fix: message'");
  assert.equal(observed.length, 2);
  assert.match(observed[0], /add -A$/);
  assert.match(observed[1], /commit -m 'fix: message'$/);
});

test("environment summary distinguishes unknown, partial and blocked", () => {
  assert.equal(api.summarizeEnvironment({}).level, "unknown");
  const ok = api.summarizeEnvironment({ caps: { git: true, node: true, npm: true, python3: true }, mode: "alpine" });
  assert.equal(ok.level, "ok");
  assert.equal(ok.installable, false);
  const partial = api.summarizeEnvironment({ caps: { git: true, node: false, npm: false }, mode: "alpine" });
  assert.equal(partial.level, "warn");
  assert.deepEqual(partial.missing, ["node", "npm"]);
  assert.equal(partial.installable, true);
  const blocked = api.summarizeEnvironment({ caps: {}, mode: "alpine", terminalInstalled: true });
  assert.equal(blocked.level, "blocked");
  // no package data yet: ask for a diagnosis rather than guessing
  assert.equal(blocked.action, "diagnose");

  // the real-world case this plugin got wrong: package simply not installed
  const notInstalled = api.summarizeEnvironment({
    caps: {},
    mode: "alpine",
    terminalInstalled: true,
    packages: { apk: true, git: false, nodejs: false, npm: false }
  });
  assert.equal(notInstalled.action, "install");
  assert.equal(notInstalled.installable, true);
  assert.match(notInstalled.detail, /apk add/);

  // package installed but the binary is unreachable: links / PATH
  const linkBroken = api.summarizeEnvironment({
    caps: {},
    mode: "alpine",
    terminalInstalled: true,
    packages: { apk: true, git: true, nodejs: true }
  });
  assert.equal(linkBroken.action, "repair");
  assert.equal(linkBroken.installable, false);
  assert.match(linkBroken.detail, /PATH/);

  const noTerminal = api.summarizeEnvironment({ caps: {}, mode: "", terminalInstalled: false });
  assert.equal(noTerminal.action, "terminal");
  assert.match(noTerminal.detail, /Alpine 初始化|打开一次终端/);
});

test("capability text reports every tool", () => {
  assert.equal(
    api.capabilityText({ git: true, node: false, npm: false, python3: true }, "alpine"),
    "环境 alpine · git 就绪 · node 缺失 · npm 缺失 · python3 就绪"
  );
});

test("apk helpers sanitise names and avoid shell loops", () => {
  assert.deepEqual(api.sanitizePackageNames(["git", "nodejs; rm -rf /", "../evil", "npm"]), ["git", "npm"]);
  const presence = api.apkPresenceCommand(["git", "npm"]);
  assert.match(presence, /apk info -e git/);
  assert.match(presence, /echo npm=0/);
  assert.doesNotMatch(presence, /\bfor\b|\bdo\b|; rm/);
  assert.equal(api.apkInstallCommand([]), "");
  assert.equal(api.apkInstallCommand(["git"]), "apk update && apk add --no-cache git");
  assert.equal(api.apkRemoveCommand(["git", "nodejs"]), "apk del git nodejs");
  assert.equal(api.apkRemoveCommand(["; reboot"]), "");
});

test("symlink probe results plan create / ok / conflict without deleting", () => {
  const pairs = [["$N/liba.so", "$PREFIX/a"], ["$N/libb.so", "$PREFIX/b"], ["$N/libc.so", "$PREFIX/c"]];
  const plan = api.planSymlinkRepairs(pairs, "L0=0\nL1=1\nL2=3");
  assert.deepEqual(plan.map((item) => item.action), ["create", "ok", "conflict"]);
  const commands = api.repairCommands(plan);
  assert.equal(commands.length, 1);
  assert.match(commands[0], /^ln -s "\$N\/liba\.so" "\$PREFIX\/a"$/);
  assert.doesNotMatch(commands[0], /\brm\b/);
  // double quotes keep $PREFIX expandable, single quotes would freeze it
  assert.doesNotMatch(commands[0], /'/);
  assert.match(api.symlinkProbeCommand(pairs), /\[ -L "\$PREFIX\/a" \]/);
});

test("cleanup never touches paths outside the plugin home", () => {
  const home = api.PLUGIN_HOME;
  assert.equal(api.isSafeRemovalPath(home + "/logs", [home]), true);
  assert.equal(api.isSafeRemovalPath(home, [home]), true);
  assert.equal(api.isSafeRemovalPath("/storage/emulated/0/Projects/demo", [home]), false);
  assert.equal(api.isSafeRemovalPath("/storage/emulated/0", [home]), false);
  assert.equal(api.isSafeRemovalPath("/", [home]), false);
  assert.equal(api.isSafeRemovalPath(home + "/../Projects", [home]), false);
  assert.equal(api.isSafeRemovalPath(home + "/*", [home]), false);
  assert.equal(api.isSafeRemovalPath("", [home]), false);
});

test("journal records pre-existing packages so cleanup keeps them", () => {
  let journal = api.recordApkSnapshot(api.createJournal(), { git: true, nodejs: false });
  assert.equal(journal.apk.git.preexisting, true);
  assert.equal(journal.apk.nodejs.preexisting, false);
  journal.apk.nodejs.installedByUs = true;
  journal = api.recordApkSnapshot(journal, { git: true, nodejs: true });
  assert.equal(journal.apk.git.preexisting, true);
  assert.equal(journal.apk.git.installedByUs, false);
  assert.equal(journal.apk.nodejs.preexisting, false);

  const plan = api.planCleanup(journal, { removeToolchain: true });
  assert.deepEqual(plan.packages, ["nodejs"]);
  const apkStep = plan.steps.find((step) => step.id === "apk");
  assert.deepEqual(apkStep.packages, ["nodejs"]);
  assert.equal(apkStep.risk, "high");
  assert.ok(plan.keeps.some((keep) => /其他插件/.test(keep)));
});

test("cleanup plan skips unsafe directories and explains what stays", () => {
  const journal = api.createJournal();
  journal.apk = { git: { preexisting: false, installedByUs: true, at: "" } };
  journal.dirs = [api.PLUGIN_HOME + "/logs", "/storage/emulated/0/Projects"];
  const keepAll = api.planCleanup(journal, { removeToolchain: false });
  assert.equal(keepAll.steps.some((step) => step.id === "apk"), true);
  assert.equal(keepAll.steps.find((step) => step.id === "files").paths.length, 1);
  assert.equal(keepAll.warnings.length, 1);
  assert.ok(keepAll.keeps.some((keep) => /工具链/.test(keep)));
  assert.equal(api.planCleanup(null, {}).packages.length, 0);
});

test("normalizeJournal drops junk and keeps valid entries", () => {
  const journal = api.normalizeJournal({
    apk: { git: { preexisting: true, installedByUs: true }, "bad name": {}, "../x": {} },
    dirs: [api.PLUGIN_HOME + "/logs", 42, ""],
    notes: ["ok", null],
    createdAt: "2024-01-01T00:00:00.000Z"
  });
  assert.deepEqual(Object.keys(journal.apk), ["git"]);
  assert.equal(journal.apk.git.preexisting, true);
  assert.deepEqual(journal.dirs, [api.PLUGIN_HOME + "/logs"]);
  assert.deepEqual(journal.notes, ["ok"]);
  assert.equal(journal.createdAt, "2024-01-01T00:00:00.000Z");
});

function fakeMaintenancePlugin() {
  const store = fakeStorage();
  globalThis.localStorage = store;
  globalThis.document = { createElement: () => ({ className: "", textContent: "" }) };
  const calls = [];
  globalThis.Executor = {
    async execute(command) {
      calls.push(command);
      return "";
    },
    async start() {
      return "uuid";
    },
    async stop() {
      calls.push("stop:ok");
      return "ok";
    }
  };
  const acode = fakeAcode();
  acode.removeIcon = (name) => calls.push("removeIcon:" + name);
  const plugin = new api.AcodePlugin();
  plugin.acode = acode;
  plugin.root = { querySelector: () => null, appendChild() {}, innerHTML: "" };
  plugin.secrets = {
    get: async () => "",
    set: async () => {},
    remove: async () => calls.push("removeSecret")
  };
  plugin.state.form = { projectDir: "/storage/emulated/0/Projects", removeToolchain: true };
  plugin.state.tab = "maintenance";
  return { plugin, calls, store, acode };
}

test("one-click cleanup removes only what the plugin created", async () => {
  const { plugin, calls, store } = fakeMaintenancePlugin();
  const journal = api.createJournal();
  journal.apk = {
    git: { preexisting: true, installedByUs: false, at: "" },
    nodejs: { preexisting: false, installedByUs: true, at: "" },
    npm: { preexisting: false, installedByUs: true, at: "" }
  };
  journal.dirs = [api.PLUGIN_HOME + "/logs", "/storage/emulated/0/Projects/demo"];
  store.setItem(api.JOURNAL_KEY, JSON.stringify(journal));
  store.setItem(api.CONFIG_KEY, "{}");
  store.setItem(api.ENV_CACHE_KEY, "{}");

  const plan = await plugin.armCleanup(true);
  assert.ok(plan.steps.some((step) => step.id === "storage"));
  assert.equal(calls.filter((call) => /apk del/.test(call)).length, 0, "arm only builds a plan");

  const report = await plugin.armCleanup(true);
  assert.ok(Array.isArray(report));
  const apkDel = calls.filter((call) => /apk del/.test(call));
  assert.equal(apkDel.length, 1);
  assert.match(apkDel[0], /apk del nodejs npm/);
  assert.doesNotMatch(apkDel[0], /git/);
  const removals = calls.filter((call) => /rm -rf/.test(call));
  assert.equal(removals.length, 1);
  assert.match(removals[0], /\.acode-git-vue\/logs/);
  assert.equal(store.getItem(api.JOURNAL_KEY), null);
  assert.equal(store.getItem(api.CONFIG_KEY), null);
  assert.ok(calls.includes("removeSecret"));
  assert.ok(calls.some((call) => /removeIcon:agv-git-icon/.test(call)));
});

test("cleanup keeps the journal when a step fails so it can be retried", async () => {
  const { plugin, calls, store } = fakeMaintenancePlugin();
  const journal = api.createJournal();
  journal.apk = { nodejs: { preexisting: false, installedByUs: true, at: "" } };
  store.setItem(api.JOURNAL_KEY, JSON.stringify(journal));
  globalThis.Executor.execute = async (command) => {
    calls.push(command);
    if (/apk del/.test(command)) throw new Error("apk busy");
    return "";
  };
  plugin.state.form.removeToolchain = true;
  await plugin.armCleanup(true);
  const report = await plugin.armCleanup(true);
  assert.ok(report.some((line) => /未完成|重试/.test(line)));
  const restored = JSON.parse(store.getItem(api.JOURNAL_KEY));
  assert.ok(restored.apk.nodejs.installedByUs);
});

test("committing with a clean tree is a no-op instead of an error", async () => {
  const { plugin } = fakeMaintenancePlugin();
  plugin.state.tab = "git";
  plugin.secrets.get = async () => "";
  plugin.state.env = { status: "ready", level: "ok", ready: true, detail: "ok", mode: "alpine" };
  plugin.state.caps = { git: true, node: true, npm: true, python3: true };
  const commands = [];
  plugin.git = async (args) => {
    commands.push(args);
    return "";
  };
  plugin.requireRepo = async () => true;
  plugin.refreshGit = async () => true;
  plugin.state.form.commitMessage = "test";
  await plugin.commit();
  assert.equal(commands.some((args) => /^commit /.test(args)), false);
  assert.match(plugin.state.log, /没有需要提交的改动/);
  assert.equal(plugin.state.lastError, "");
});

test("plugin icon and sidebar icon are well formed", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const png = fs.readFileSync(path.join(__dirname, "..", "icon.png"));
  assert.deepEqual([...png.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 512);
  assert.equal(png.readUInt32BE(20), 512);
  assert.equal(png[24], 8, "8 bit depth");
  assert.equal(png[25], 6, "RGBA");
  assert.ok(api.SIDEBAR_ICON_SVG.startsWith("<svg"));
  assert.match(api.SIDEBAR_ICON_SVG, /viewBox="0 0 24 24"/);
  assert.match(api.SIDEBAR_ICON_SVG, /fill="#fff"/);
});

test("generating a cleanup plan never executes it", async () => {
  const { plugin, calls, store } = fakeMaintenancePlugin();
  const journal = api.createJournal();
  journal.apk = { nodejs: { preexisting: false, installedByUs: true, at: "" } };
  store.setItem(api.JOURNAL_KEY, JSON.stringify(journal));
  plugin.state.form.removeToolchain = true;

  await plugin.previewCleanup(true);
  await plugin.previewCleanup(true);
  assert.equal(calls.filter((call) => /apk del|rm -rf/.test(call)).length, 0);
  assert.ok(store.getItem(api.JOURNAL_KEY));
  assert.match(plugin.state.log, /已生成清理计划/);
});

test("a stale plan only re-previews instead of deleting", async () => {
  const { plugin, calls, store } = fakeMaintenancePlugin();
  const journal = api.createJournal();
  journal.apk = { nodejs: { preexisting: false, installedByUs: true, at: "" } };
  store.setItem(api.JOURNAL_KEY, JSON.stringify(journal));
  plugin.state.form.removeToolchain = true;

  plugin.previewCleanup(true);
  plugin.state.cleanup.armedAt = Date.now() - 20000; // pretend 20 s passed
  await plugin.act("confirmCleanup");
  assert.equal(calls.filter((call) => /apk del/.test(call)).length, 0);
  assert.ok(store.getItem(api.JOURNAL_KEY));
  assert.match(plugin.state.log, /计划已刷新/);
});

test("every tab and the sidebar render without throwing", () => {
  const store = fakeStorage();
  globalThis.localStorage = store;
  globalThis.document = { createElement: () => ({ className: "", textContent: "" }) };
  const plugin = new api.AcodePlugin();
  const nodes = [];
  plugin.root = {
    querySelector: () => null,
    appendChild: (node) => nodes.push(node),
    innerHTML: ""
  };
  plugin.state.form = {
    projectDir: "/storage/emulated/0/Projects",
    browserUrl: "http://127.0.0.1:5173",
    port: "5173",
    staticPort: "8080",
    vueName: "demo",
    commitMessage: "",
    cloneUrl: "",
    newRepoName: ""
  };
  plugin.state.env = { status: "unknown", level: "unknown", ready: false, detail: "尚未检测", headline: "", missing: [] };
  for (const tab of ["home", "repo", "git", "vue", "preview", "maintenance", "compat"]) {
    plugin.state.tab = tab;
    assert.doesNotThrow(() => plugin.render(), tab + " tab must render");
    assert.match(plugin.root.innerHTML, /agv-card/, tab + " should have cards");
  }
  // with detected capabilities, the preview tab must advertise what it can do
  plugin.state.caps = { git: true, node: true, npm: true, python3: true, busybox: true };
  plugin.state.capsMode = "alpine";
  plugin.state.env = { status: "ready", level: "ok", ready: true, detail: "ok", headline: "环境就绪 · alpine", missing: [] };
  plugin.state.tab = "preview";
  plugin.render();
  assert.match(plugin.root.innerHTML, /Node 工具链就绪/);
  assert.match(plugin.root.innerHTML, /python3 -m http\.server/);

  // sidebar
  const listeners = {};
  const container = {
    innerHTML: "",
    classList: { add() {} },
    addEventListener(type, fn) { listeners[type] = fn; },
    removeEventListener(type) { delete listeners[type]; },
    appendChild() {},
    querySelector() { return null; }
  };
  plugin.state.sidebarContainer = container;
  assert.doesNotThrow(() => plugin.renderSidebar());
  assert.match(container.innerHTML, /源代码管理/);
  assert.match(container.innerHTML, /运行项目/);
  assert.ok(nodes.length >= 1, "style node injected once");
});

function fakeEnvPlugin(executorExecute) {
  const store = fakeStorage();
  globalThis.localStorage = store;
  globalThis.document = { createElement: () => ({ className: "", textContent: "" }) };
  globalThis.Terminal = { async isInstalled() { return true; } };
  const calls = [];
  globalThis.Executor = {
    async execute(command, alpine) {
      calls.push({ command, alpine });
      return executorExecute(command, alpine);
    },
    async start() { return "uuid"; },
    async stop() { return "ok"; }
  };
  const plugin = new api.AcodePlugin();
  plugin.root = { querySelector: () => null, appendChild() {}, innerHTML: "" };
  plugin.secrets = { get: async () => "", set: async () => {}, remove: async () => {} };
  plugin.render = () => {};
  plugin.renderSidebar = () => {};
  return { plugin, calls };
}

test("a missing apk package is reported as 'not installed', not as a broken link", async () => {
  const { plugin } = fakeEnvPlugin((command) => {
    if (/cat "\$PREFIX\/init-sandbox\.sh"/.test(command)) return 'ln -s "/n/a.so" "$PREFIX/a.so"';
    if (/echo L0/.test(command)) return "L0=1";
    if (/echo PREFIX=/.test(command)) {
      return "PREFIX=/data/user/0/acode/files/usr\nPATH=/usr/bin:/bin\nAPK=/sbin/apk\n" +
        "gitbin=0\ngit=0\nnodejs=0\nnpm=0\npython3=0";
    }
    if (/command -v git/.test(command)) return "git=0\nnode=0\nnpm=0\npython3=0\nbusybox=1";
    if (/apk info -e/.test(command)) {
      return "PREFIX=/data/user/0/acode/files/usr\nPATH=/usr/bin:/bin\napk=1\ngitbin=0\ngit=0\nnodejs=0\nnpm=0\npython3=0";
    }
    return "";
  });
  await plugin.ensureEnvironment();
  assert.equal(plugin.state.env.action, "install");
  assert.equal(plugin.state.env.headline, "工具链未安装");
  assert.equal(plugin.state.diagnostics.packages.apk, true);
  assert.equal(plugin.state.diagnostics.prefix, "/data/user/0/acode/files/usr");

  plugin.state.tab = "home";
  delete plugin.render;
  plugin.render();
  assert.match(plugin.root.innerHTML, /data-action="oneTapFix"/);
  assert.match(plugin.root.innerHTML, /data-action="diagnose"/);
  // "go repair the links" must no longer be the primary path
  assert.doesNotMatch(plugin.root.innerHTML, /class="agv-btn primary" data-action="fixEnv"/);
});

test("a package that exists but has no binary is reported as a link/PATH problem", async () => {
  const { plugin } = fakeEnvPlugin((command) => {
    if (/cat "\$PREFIX\/init-sandbox\.sh"/.test(command)) return 'ln -s "/n/a.so" "$PREFIX/a.so"';
    if (/echo L0/.test(command)) return "L0=1";
    if (/echo PREFIX=/.test(command)) return "PREFIX=/data/x\nPATH=/usr/bin\nAPK=/sbin/apk\ngitbin=0\ngit=1\nnodejs=1\nnpm=1\npython3=1";
    if (/command -v git/.test(command)) return "git=0\nnode=0\nnpm=0\npython3=0\nbusybox=1";
    if (/apk info -e/.test(command)) return "apk=1\ngitbin=0\ngit=1\nnodejs=1\nnpm=1\npython3=1";
    return "";
  });
  await plugin.ensureEnvironment();
  assert.equal(plugin.state.env.action, "repair");
  assert.match(plugin.state.env.detail, /PATH/);
  plugin.state.tab = "home";
  delete plugin.render;
  plugin.render();
  assert.match(plugin.root.innerHTML, /data-action="oneTapFix"/);
  assert.match(plugin.root.innerHTML, /data-action="fixEnv"/);
});

test("diagnostics never invent data and print the raw probe output", async () => {
  const { plugin } = fakeEnvPlugin((command) => {
    if (/echo PREFIX/.test(command)) {
      return "PREFIX=/data/x\nPATH=/usr/bin\napk=1\ngitbin=0\ngit=1\nnodejs=0\nnpm=0\npython3=0";
    }
    return "";
  });
  plugin.state.env.mode = "alpine";
  const diag = await plugin.diagnoseEnvironment();
  assert.equal(diag.prefix, "/data/x");
  assert.equal(diag.packages.git, true);
  assert.equal(diag.packages.nodejs, false);
  plugin.logDiagnostics();
  assert.match(plugin.state.log, /PREFIX=\/data\/x/);
  assert.match(plugin.state.log, /git=1/);
});

test("one-click install opens a visible terminal and types the apk command", async () => {
  const { plugin } = fakeEnvPlugin(() => "");
  const written = [];
  let created = null;
  plugin.acode = {
    require: (name) => {
      if (name === "terminal") {
        return {
          createServer: async (options) => {
            created = options;
            return { id: "term-1" };
          },
          write: async (id, data) => {
            written.push({ id, data });
            return "ok";
          }
        };
      }
      throw new Error("unexpected " + name);
    }
  };
  await plugin.openInstallTerminal();
  assert.equal(created.name, "Git + Vue 安装");
  assert.equal(written.length, 1);
  assert.equal(written[0].id, "term-1");
  assert.match(written[0].data, /^apk update && apk add --no-cache git nodejs npm python3\r$/);
});

test("the sandbox prologue keeps shell variables unexpanded", () => {
  const prologue = api.alpinePrologue();
  assert.match(prologue, /^export PATH="/);
  assert.ok(prologue.includes("${PREFIX:+:$PREFIX/bin}"), "must expand PREFIX in the sandbox");
  assert.ok(prologue.includes("$PATH"), "must append the sandbox PATH");
  assert.ok(prologue.includes(api.ALPINE_PATH), "must include the standard sbin dirs");
  // a host PATH leaking in would mean the template got evaluated too early
  assert.doesNotMatch(prologue, /[A-Za-z]:\\|[Cc]:\/|\/c\/Users/);
});

test("apk helpers accept an absolute binary but reject injected paths", () => {
  assert.match(api.apkPresenceCommand(["git"], "/sbin/apk"), /^'\/sbin\/apk' info -e git /);
  assert.match(api.apkInstallCommand(["git"], "/sbin/apk"), /^'\/sbin\/apk' update && '\/sbin\/apk' add --no-cache git$/);
  const injected = api.apkInstallCommand(["git"], "/sbin/apk; rm -rf /");
  assert.match(injected, /^apk update/);
  assert.doesNotMatch(injected, /rm -rf/);
});

test("one-tap fix repairs, installs with the discovered apk and records it", async () => {
  const store = fakeStorage();
  globalThis.localStorage = store;
  globalThis.document = { createElement: () => ({ className: "", textContent: "" }) };
  globalThis.Terminal = { async isInstalled() { return true; } };
  const executed = [];
  const started = [];
  globalThis.Executor = {
    async execute(command) {
      executed.push(command);
      if (/cat "\$PREFIX\/init-sandbox\.sh"/.test(command)) return 'ln -s "/n/a.so" "$PREFIX/a.so"';
      if (/echo L0/.test(command)) return "L0=1";
      if (/echo PREFIX=/.test(command)) {
        return "PREFIX=/data/x\nPATH=/usr/bin\nAPK=/sbin/apk\ngitbin=0\ngit=0\nnodejs=0\nnpm=0\npython3=0";
      }
      if (/command -v git/.test(command)) return "git=0\nnode=0\nnpm=0\npython3=0\nbusybox=1";
      return "";
    },
    async start(command) {
      started.push(command);
      return "uuid-1";
    },
    async stop() { return "ok"; }
  };
  const plugin = new api.AcodePlugin();
  plugin.acode = { require: () => ({ add() {}, remove() {} }), pushNotification() {} };
  plugin.root = { querySelector: () => null, appendChild() {}, innerHTML: "" };
  plugin.secrets = { get: async () => "", set: async () => {}, remove: async () => {} };
  plugin.render = () => {};
  plugin.renderSidebar = () => {};

  await plugin.oneTapFix();
  assert.equal(started.length, 1);
  // Acode's alpine mode execs the command as argv, so it must arrive as one
  // argument to `sh -c`; anything else dies with exit code 127.
  assert.match(started[0], /^sh -c '/);
  assert.ok(started[0].includes("add --no-cache git nodejs npm python3"));
  assert.ok(started[0].includes("/sbin/apk"));
  const journal = JSON.parse(store.getItem(api.JOURNAL_KEY));
  assert.equal(journal.apk.git.installedByUs, true);
  assert.equal(journal.apk.git.preexisting, false);
});

test("one-tap fix falls back to a visible terminal when apk is missing", async () => {
  const store = fakeStorage();
  globalThis.localStorage = store;
  globalThis.document = { createElement: () => ({ className: "", textContent: "" }) };
  globalThis.Terminal = { async isInstalled() { return true; } };
  globalThis.Executor = {
    async execute(command) {
      if (/cat "\$PREFIX\/init-sandbox\.sh"/.test(command)) return 'ln -s "/n/a.so" "$PREFIX/a.so"';
      if (/echo L0/.test(command)) return "L0=1";
      if (/echo PREFIX=/.test(command)) return "PREFIX=/data/x\nPATH=/usr/bin\nAPK=\ngitbin=0\ngit=0\nnodejs=0\nnpm=0\npython3=0";
      if (/command -v git/.test(command)) return "git=0\nnode=0\nnpm=0\npython3=0\nbusybox=1";
      return "";
    },
    async start() { return "uuid"; },
    async stop() { return "ok"; }
  };
  const written = [];
  let opened = 0;
  const plugin = new api.AcodePlugin();
  plugin.acode = {
    require: (name) => {
      if (name === "terminal") {
        return {
          createServer: async () => { opened += 1; return { id: "t1" }; },
          write: async (id, data) => { written.push(data); return "ok"; }
        };
      }
      return { add() {}, remove() {} };
    }
  };
  plugin.root = { querySelector: () => null, appendChild() {}, innerHTML: "" };
  plugin.secrets = { get: async () => "", set: async () => {}, remove: async () => {} };
  plugin.render = () => {};
  plugin.renderSidebar = () => {};

  await plugin.oneTapFix();
  assert.equal(opened, 1);
  assert.equal(written.length, 1);
  assert.match(written[0], /apk update && apk add --no-cache git nodejs npm python3\r/);
});

test("diagnostics summary is human readable and shows the apk path", async () => {
  const plugin = new api.AcodePlugin();
  plugin.state.diagnostics = {
    prefix: "/data/x",
    path: "/usr/bin",
    apkPath: "/sbin/apk",
    packages: { apk: true, git: false, gitbin: false, nodejs: false }
  };
  const text = plugin.diagnosticsSummary();
  assert.match(text, /PREFIX=\/data\/x/);
  assert.match(text, /apk=\/sbin\/apk/);
  assert.match(text, /git=0/);
  assert.equal(plugin.diagnosticsSummary !== undefined, true);
});

test("sandboxed commands are wrapped for Acode's argv-style alpine exec", async () => {
  const calls = [];
  globalThis.Executor = {
    async execute(command, alpine) {
      calls.push({ command, alpine });
      return "ok";
    },
    async start(command, _onData, alpine) {
      calls.push({ command, alpine, started: true });
      return "uuid";
    },
    async stop() { return "ok"; }
  };
  const plugin = new api.AcodePlugin();
  plugin.state.env = { status: "ready", level: "ok", ready: true, mode: "alpine", detail: "ok" };

  await plugin.runWith("command -v git && echo git=1", true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].alpine, true);
  assert.match(calls[0].command, /^sh -c '/);
  assert.ok(calls[0].command.includes("command -v git && echo git=1"));
  assert.ok(calls[0].command.includes("export PATH="));
  // exactly one closing quote at the end: the inner command must be one argv
  assert.ok(calls[0].command.endsWith("'"));
  assert.equal((calls[0].command.match(/^sh -c '/).length || 0), 1);

  // host commands stay untouched
  await plugin.runWith("ls /sdcard", false);
  assert.equal(calls[1].command, "ls /sdcard");
  assert.equal(calls[1].alpine, false);

  // long-running processes go through the same wrapper
  await plugin.start("npm run dev", function () {});
  assert.equal(calls[2].alpine, true);
  assert.match(calls[2].command, /^sh -c '/);
  assert.ok(calls[2].command.includes("npm run dev"));
});
