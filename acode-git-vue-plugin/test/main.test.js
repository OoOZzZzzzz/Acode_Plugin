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

  assert.equal(acode.commands.size, 4);
  assert.ok(acode.commands.has(api.PLUGIN_ID + ".open"));
  assert.ok(acode.commands.has(api.PLUGIN_ID + ".run"));
  assert.ok(acode.commands.has(api.PLUGIN_ID + ".browser"));
  assert.match(page.body.innerHTML, /Git \+ Vue Studio/);
  assert.match(page.body.innerHTML, /agv-tab/);
  // Startup is now side-effect free: dependency checks are manual from the overview page.
  assert.equal(observed.length, 0);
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

test("manifest allows old Acode builds and declares no store dependencies", () => {
  const manifest = JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "plugin.json"), "utf8"));
  assert.ok(manifest.minVersionCode <= 290);
  assert.ok(!manifest.dependencies || manifest.dependencies.length === 0);
  assert.equal(manifest.main, "main.js");
  assert.equal(manifest.license, "MIT");
});

test("environment initialization rebuilds symlinks before any git command", async () => {
  globalThis.localStorage = fakeStorage();
  const script = 'ln -s "$NATIVE_DIR/libtalloc.so" "$PREFIX/libtalloc.so"\nln -s "$NATIVE_DIR/libaxs.so" "$PREFIX/axs"';
  const calls = [];
  globalThis.Terminal = { async isInstalled() { return true; } };
  globalThis.Executor = {
    async execute(command, alpine) {
      calls.push({ command, alpine });
      if (/cat "\$PREFIX\/init-sandbox\.sh"/.test(command)) return script;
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
  assert.equal(calls.filter((call) => /rm -f .* && ln -s /.test(call.command)).length, 2);
  assert.ok(calls.every((call) => call.alpine === false));
  assert.match(plugin.state.log, /符号链接/);
});

test("capability detection falls back to Android when Alpine is missing", async () => {
  globalThis.localStorage = fakeStorage();
  globalThis.document = { createElement: () => ({ className: "", textContent: "" }) };
  globalThis.Terminal = { async isInstalled() { return false; } };
  globalThis.Executor = {
    async execute(command, alpine) {
      if (alpine) throw new Error("alpine not installed");
      return "/system/bin/" + command.split(" ")[1];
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
  assert.equal(plugin.state.caps.npm, true);
  assert.match(plugin.state.log, /Alpine 尚未安装/);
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
