// Guards the promises in SECURITY.md so a later change cannot quietly break them.
// These tests read the repository as text. They run no part of the shipped code.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const h = require("./helpers.js");

// The listing icon is the one file that is not text. It is set aside here and
// held to its own test below, by its exact bytes.
const ICON = ".claude-plugin/icon.png";
const everyFile = h.filesUnder("");
const all = everyFile.filter((file) => file !== ICON);
// Shipped code: what a skill, a tool or the agent can cause to run.
const serverCode = all.filter((file) => /^server\/(bin|lib)\/.*\.js$/.test(file));
const scriptCode = all.filter((file) => /^skills\/[^/]+\/scripts\/.*\.js$/.test(file));
const shipped = serverCode.concat(scriptCode);
// The one program written for the plugin. It is held to every rule below that a copied script is held to, and to a list of its own.
const DOCTOR = "skills/doctor/scripts/doctor.js";
const TEXT = /\.(js|json|md|yml|yaml|csv|txt)$|(^|\/)(LICENSE|\.gitignore|\.gitattributes)$/;

// Source with its comments removed, for checks about what the code does.
function codeOnly(text) {
  return text.replace(/\/\*[^]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

test("there are no hooks of any kind", () => {
  assert.deepEqual(all.filter((file) => /(^|\/)hooks(\/|\.json$)/i.test(file)), []);
  assert.ok(!h.exists("hooks"));
  const manifest = h.readJson(".claude-plugin/plugin.json");
  const entry = h.readJson(".claude-plugin/marketplace.json").plugins[0];
  [manifest, entry].forEach((object) => ["hooks", "monitors", "experimental", "lspServers", "channels", "commands", "outputStyles", "mcpServers", "dependencies", "settings"].forEach((key) => assert.equal(object[key], undefined, key)));
  ["commands", "monitors", "output-styles", "themes", "bin", "settings.json", ".lsp.json", "CLAUDE.md"].forEach((name) => assert.ok(!h.exists(name), `${name} is not part of this plugin`));
  // No file mentions a hook event as a setting.
  all.filter((file) => /\.json$/.test(file)).forEach((file) => assert.doesNotMatch(h.read(file), /"(SessionStart|PreToolUse|PostToolUse|UserPromptSubmit|Stop|SubagentStop|Notification)"/, file));
});

test("there are no bundled packages, no lock file and no install script", () => {
  assert.deepEqual(all.filter((file) => /(^|\/)node_modules(\/|$)/.test(file)), []);
  assert.deepEqual(all.filter((file) => /(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|\.npmrc)$/.test(file)), []);
  const packages = all.filter((file) => /(^|\/)package\.json$/.test(file));
  assert.deepEqual(packages, ["package.json", "server/package.json"]);
  packages.forEach((file) => {
    const pkg = h.readJson(file);
    ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "bundledDependencies", "bundleDependencies"].forEach((key) => assert.equal(pkg[key], undefined, `${file} ${key}`));
    assert.deepEqual(pkg.scripts, { test: "node --test" }, file);
  });
});

test("the only files are plain text of a few known kinds", () => {
  all.forEach((file) => {
    assert.match(file, TEXT, `${file} is not an expected kind of file`);
    assert.doesNotMatch(file, /\.(mjs|cjs|ts|sh|bash|zsh|ps1|bat|cmd|exe|dll|so|dylib|bin|wasm|node|jar|py|rb|pl|zip|gz|tgz|mcpb|png|jpg)$/i, file);
    const bytes = fs.readFileSync(path.join(h.root, ...file.split("/")));
    assert.ok(!bytes.includes(0), `${file} is binary`);
    assert.ok(bytes.length < 100 * 1024, `${file} is ${bytes.length} bytes`);
  });
  // The only JavaScript outside the tests is the server and the skill scripts.
  assert.deepEqual(all.filter((file) => file.endsWith(".js") && !file.startsWith("test/")).sort(), shipped.slice().sort());
  assert.equal(serverCode.length, 29);
  assert.equal(scriptCode.length, 61);
  // Sixty of those are copies. The one that is not is the doctor.
  assert.deepEqual(Object.entries(h.OWN_SCRIPTS).map(([skill, file]) => `skills/${skill}/scripts/${file}`), [DOCTOR]);
  assert.ok(scriptCode.includes(DOCTOR));
});

test("the icon is the only file that is not text, and it is the picture it should be", () => {
  assert.deepEqual(everyFile.filter((file) => !all.includes(file)), [ICON]);
  const bytes = fs.readFileSync(path.join(h.root, ".claude-plugin", "icon.png"));
  // A PNG starts with these eight bytes, and its first block gives the size.
  assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(bytes.subarray(12, 16).toString("latin1"), "IHDR");
  assert.equal(bytes.readUInt32BE(16), 512);
  assert.equal(bytes.readUInt32BE(20), 512);
  assert.ok(bytes.length < 300 * 1024, `the icon is ${bytes.length} bytes`);
  // Nothing may follow the end of the picture.
  assert.equal(bytes.subarray(bytes.length - 12).toString("hex"), "0000000049454e44ae426082");
  assert.equal(require("node:crypto").createHash("sha256").update(bytes).digest("hex"), "873a8747d47c16cbe1184c58a97d837c544fcc4638987709be6ae58617a27fb1");
});

test("no file hides a long encoded string or code built from text", () => {
  all.forEach((file) => {
    const text = h.read(file);
    assert.doesNotMatch(text, /[A-Za-z0-9+\/]{200,}={0,2}/, `${file} holds a long encoded string`);
    assert.doesNotMatch(text, /\\x[0-9a-f]{2}(\\x[0-9a-f]{2}){20,}|(\\u[0-9a-f]{4}){20,}/i, `${file} holds a long escaped string`);
    if (file.endsWith(".js")) text.split("\n").forEach((line, index) => assert.ok(line.length < 2000, `${file} line ${index + 1} is ${line.length} characters, which reads as minified`));
    if (!file.startsWith("test/")) assert.doesNotMatch(text, /runInThisContext|runInNewContext|node:vm|node:zlib|new Function|\beval\(|atob\(|fromCharCode\([^)]*,[^)]*,[^)]*,/, file);
  });
  // The one file of hashes holds 64 hex characters for each entry and nothing longer.
  Object.values(h.readJson("upstream.json").files).forEach((hash) => assert.match(hash, /^[0-9a-f]{64}$/));
});

test("the shipped code cannot reach the network, run programs, or run text as code", () => {
  const banned = [
    /\bfetch\s*\(/,
    /XMLHttpRequest|WebSocket|EventSource|sendBeacon|navigator\./,
    /node:(http|https|http2|net|tls|dgram|dns|child_process|worker_threads|vm|cluster|inspector|repl|module|os|zlib|crypto|readline|url|v8|wasi)/,
    /["'](http|https|http2|net|tls|dgram|dns|child_process|worker_threads|vm|cluster|inspector|repl|module)["']/,
    /\beval\s*\(/,
    /new\s+Function\b|\bFunction\s*\(/,
    /setTimeout\s*\(\s*["'`]|setInterval\s*\(\s*["'`]/,
    /process\.env/,
    /process\.binding|process\.dlopen|process\.kill|process\.chdir/,
    /\bnew\s+URL\b|\bURL\s*\(/,
    /\bexec(Sync|File|FileSync)?\s*\(\s*["'`]|\bspawn(Sync)?\s*\(|\bfork\s*\(/,
    /WebAssembly|\bimport\s*\(|createRequire|process\.mainModule|module\.constructor/,
  ];
  assert.equal(shipped.length, 90);
  // The doctor loads Node's hashing module on one line, to hold the bundled files to their SHA-256.
  // That one line is taken out before the search, in the doctor and in no other file, and every ban stays.
  const HASH_LINE = 'const crypto = require("node:crypto");';
  shipped.forEach((file) => {
    let code = codeOnly(h.read(file));
    if (file === DOCTOR) {
      assert.equal(code.split(HASH_LINE).length, 2, "the doctor loads the hashing module once");
      code = code.replace(HASH_LINE, "");
    } else assert.ok(!code.includes("crypto"), `${file} names the hashing module`);
    banned.forEach((pattern) => assert.doesNotMatch(code, pattern, `${file} matches ${pattern}`));
  });
});

test("the shipped code loads only the file system, the path module and its own files, and the doctor the hashing module too", () => {
  shipped.forEach((file) => {
    const code = codeOnly(h.read(file));
    const loaded = Array.from(code.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g), (found) => found[1]);
    assert.doesNotMatch(code, /require\(\s*[^"'\s]/, `${file} loads a module by a computed name`);
    loaded.forEach((name) => {
      if (name.startsWith("node:")) {
        assert.ok(["node:fs", "node:path"].concat(file === DOCTOR ? ["node:crypto"] : []).includes(name), `${file} loads ${name}`);
        assert.ok(file === "server/lib/files.js" || path.posix.basename(file) === "common.js" || file === DOCTOR, `${file} loads ${name}`);
        return;
      }
      assert.match(name, /^\.\.?\/[a-z./-]+\.(js|json)$/, `${file} loads ${name}`);
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), name));
      // A skill script loads from its own folder. The server loads from server/.
      // The doctor has no helpers of its own. It loads from the bundled server, and the next test lists what.
      const home = file.startsWith("server/") ? "server/" : file === DOCTOR ? "server/lib/" : path.posix.dirname(file) + "/";
      assert.ok(target.startsWith(home), `${file} loads ${name} from outside ${home}`);
      assert.ok(h.exists(target), `${file} loads ${name}, which is missing`);
    });
  });
});

test("the doctor loads three Node modules and six files of the bundled server, only reads, only hashes, and starts nothing", () => {
  const code = codeOnly(h.read(DOCTOR));
  const loaded = Array.from(code.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g), (found) => found[1]);
  assert.deepEqual(loaded, ["node:fs", "node:path", "node:crypto", "../../../server/lib/common.js", "../../../server/lib/files.js", "../../../server/lib/score.js", "../../../server/lib/routing.js", "../../../server/lib/stdio.js", "../../../server/lib/protocol.js"]);
  assert.equal((code.match(/\brequire\b/g) || []).length, loaded.length + 1, "require is used to load those files and to tell whether it is the program that was started, and for nothing else");
  assert.match(code, /if \(require\.main === module\)/);
  // Its file system calls are two read calls, at six places, and nothing that writes, renames or deletes.
  const calls = Array.from(code.matchAll(/\bfs\s*\.\s*([A-Za-z_$][\w$]*)/g), (found) => found[1]);
  assert.deepEqual(calls, ["readdirSync", "readdirSync", "readFileSync", "readdirSync", "readFileSync", "readFileSync"]);
  assert.doesNotMatch(code, /\bfs\s*\[|fs\.promises|node:fs\/promises/);
  // Every place the name fs appears is one of those six read calls, or the one line that loads the module.
  // So the module is never handed to another name, passed along or indexed by a built-up word.
  const FS_LINE = 'const fs = require("node:fs");';
  assert.equal(code.split(FS_LINE).length, 2, "the file system module is loaded once, into the name fs");
  const uses = code.replace(FS_LINE, "").match(/(?<![\w$])fs(?![\w$])/g) || [];
  const reads = code.match(/(?<![\w$.])fs\.(readdirSync|readFileSync)\(/g) || [];
  assert.equal(reads.length, 6);
  assert.equal(uses.length, reads.length, "the name fs is used for something other than fs.readdirSync( or fs.readFileSync(");
  // The hashing module is held the same way: loaded once, into the name crypto, and used for one thing,
  // crypto.createHash( with SHA-256, at one place. It makes no key, no random number and no cipher.
  const HASH_LINE = 'const crypto = require("node:crypto");';
  assert.equal(code.split(HASH_LINE).length, 2, "the hashing module is loaded once, into the name crypto");
  const hashUses = code.replace(HASH_LINE, "").match(/(?<![\w$])crypto(?![\w$])/g) || [];
  const hashes = code.match(/(?<![\w$.])crypto\.createHash\(/g) || [];
  assert.equal(hashes.length, 1);
  assert.equal(hashUses.length, hashes.length, "the name crypto is used for something other than crypto.createHash(");
  assert.equal((code.match(/crypto\.createHash\("sha256"\)\.update\(/g) || []).length, 1);
  assert.doesNotMatch(code, /\bcrypto\s*\[|webcrypto|subtle|randomBytes|randomUUID|createCipher|createSign|createHmac|generateKey/);
  // Nothing reaches a module, or runs text as code, by another road.
  [/\bprocess\s*\.\s*binding\b/, /\bprocess\s*\[/, /child_process/, /\beval\b/, /\bFunction\s*\(/, /\bimport\s*\(/, /\bglobalThis\b/, /\bglobal\b/, /\bReflect\b/, /\bconstructor\b/, /\bmodule\s*\.\s*(?!exports\b)/, /\brequire\s*\.\s*(?!main\b)/, /\bmainModule\b/, /\bnode:(?!fs"|path"|crypto")/].forEach((pattern) => assert.doesNotMatch(code, pattern, `the doctor matches ${pattern}`));
  [/\b(write|append)File(Sync)?\b/, /\bcreateWriteStream\b/, /\b(mkdir|mkdtemp|rmdir|rm|unlink|rename|copyFile|cp|truncate|chmod|chown|utimes|symlink|link|open)(Sync)?\s*\(/, /flag\s*:\s*["'](w|a|r\+)/].forEach((pattern) => assert.doesNotMatch(code, pattern, `the doctor matches ${pattern}`));
  // What it prints goes to the two standard streams and nowhere else, and it reads no input stream.
  assert.deepEqual(Array.from(new Set(code.match(/\bprocess\s*\.\s*[A-Za-z_$][\w$]*/g))).sort(), ["process.argv", "process.exit", "process.exitCode", "process.stderr", "process.stdout", "process.versions"]);
  // It is not a copy, so it is not in the list of copies, and its folder holds nothing else.
  assert.equal(h.readJson("upstream.json").files[DOCTOR], undefined);
  assert.deepEqual(h.filesUnder("skills/doctor"), ["skills/doctor/SKILL.md", DOCTOR]);
  // The server it loads from is read only, so nothing it reaches can write either.
  loaded.filter((name) => !name.startsWith("node:")).forEach((name) => assert.ok(serverCode.includes(path.posix.normalize(path.posix.join(path.posix.dirname(DOCTOR), name))), name));
  // The oldest Node it accepts is the one the package file names.
  assert.equal(`>=${require("../skills/doctor/scripts/doctor.js").MIN_NODE_MAJOR}`, h.readJson("package.json").engines.node);
  assert.equal(h.readJson("server/package.json").engines.node, h.readJson("package.json").engines.node);
  const security = h.read("SECURITY.md");
  ["It only reads. It has no call that writes, renames or deletes a file, and it changes no setting.", "Its file system calls are two read calls, `readdirSync` and `readFileSync`.", "It loads Node's file system, path and hashing modules, and six files of the bundled server.", "The hashing module is used for one thing, `crypto.createHash` with SHA-256", "It starts no other program and opens no network connection.", "so it is not in `upstream.json`"].forEach((phrase) => assert.ok(security.includes(phrase), phrase));
});

test("the server only reads: its file system calls are six read calls in one file", () => {
  const READS = ["lstatSync", "readFileSync", "readdirSync", "readlinkSync", "realpathSync", "statSync"];
  const writes = [/\b(write|append)File(Sync)?\b/, /\bcreateWriteStream\b/, /\b(mkdir|mkdtemp|rmdir|rm|unlink|rename|copyFile|cp|truncate|chmod|chown|utimes|symlink|link|open)(Sync)?\s*\(/, /flag\s*:\s*["'](w|a|r\+)/];
  serverCode.forEach((file) => {
    const code = codeOnly(h.read(file));
    const calls = Array.from(new Set(Array.from(code.matchAll(/\bfs\s*\.\s*([A-Za-z_$][\w$]*)/g), (found) => found[1]))).sort();
    if (file === "server/lib/files.js") assert.deepEqual(calls, READS);
    else assert.deepEqual(calls, [], `${file} touches the file system`);
    assert.doesNotMatch(code, /\bfs\s*\[|fs\.promises|node:fs\/promises/, file);
    writes.forEach((pattern) => assert.doesNotMatch(code, pattern, `${file} matches ${pattern}`));
  });
});

test("in the skill scripts only common.js touches the file system, and the doctor with its two read calls", () => {
  scriptCode.forEach((file) => {
    const calls = h.read(file).match(/\bfs\.\w+/g) || [];
    if (file === DOCTOR) assert.deepEqual(Array.from(new Set(calls)).sort(), ["fs.readFileSync", "fs.readdirSync"], `${file} does more than read`);
    else if (path.posix.basename(file) !== "common.js") assert.deepEqual(calls, [], `${file} touches the file system`);
  });
});

test("the two question files hold data only: they load nothing, touch nothing, and name only pages of this series", () => {
  const QUESTIONS = ["server/lib/questions.js", "skills/gtm-systems-scorecard/scripts/questions.js"];
  // Beside its script and the two helpers, a scripts folder may hold one more file: the questions, or the math of a calculator.
  const MATH_FILES = Object.entries(h.MATH).map(([skill, file]) => `skills/${skill}/scripts/${file}`);
  // The doctor is the one script that is not in a copied skill, so it is taken out by its full path, not by its name.
  assert.deepEqual(scriptCode.filter((file) => file !== DOCTOR && !["common.js", "csv.js"].concat(Object.values(h.SCRIPTS)).includes(path.posix.basename(file))), MATH_FILES.concat([QUESTIONS[1]]).sort());
  assert.deepEqual(Object.values(h.DATA).flat().sort(), ["capacity-plan.js", "commission-plan.js", "export-diff.js", "ltv-model.js", "questions.js", "renewal-calendar.js"]);
  QUESTIONS.forEach((file) => {
    const code = codeOnly(h.read(file));
    assert.doesNotMatch(code, /\brequire\s*\(|\bimport\s*[({"']|\bprocess\s*\.|\bglobalThis\b|\bfs\s*\.|=>|\bfunction\b|\bnew\s+[A-Z]/, `${file} holds more than data`);
    const links = h.read(file).match(/https?:\/\/[^\s"'`)]+/g) || [];
    assert.ok(links.length > 0, file);
    links.forEach((link) => assert.match(link, /^https:\/\/seankhenry\.com\/tools\/[a-z-]+$/, `${file}: ${link}`));
  });
  // Each is loaded by its scorecard and, in the server, by the tool list. Nothing else loads one.
  const loaders = shipped.filter((file) => /require\(\s*["']\.\/questions\.js["']\s*\)/.test(h.read(file)));
  assert.deepEqual(loaders.sort(), ["server/lib/scorecard.js", "server/lib/tools.js", "skills/gtm-systems-scorecard/scripts/scorecard.js"]);
  // No other shipped file holds a web address outside a comment, so no result can carry one that is not listed above.
  shipped.filter((file) => !QUESTIONS.includes(file)).forEach((file) => assert.doesNotMatch(codeOnly(h.read(file)), /https?:\/\/[a-z0-9]/i, `${file} holds an address`));
});

test("the five math and logic files load nothing and touch nothing, are the same bytes in the server and in the skill, and only their own script and the server's tool list and mapping load them", () => {
  assert.deepEqual(h.MATH, { "sales-capacity": "capacity-plan.js", "cac-payback-ltv": "ltv-model.js", "sales-commission": "commission-plan.js", "snapshot-diff": "export-diff.js", "renewal-calendar": "renewal-calendar.js" });
  // In the server, the three newest are also read by the mapping tool, for the header names each one knows.
  const MAPPED = ["commission-plan.js", "export-diff.js", "renewal-calendar.js"];
  const files = h.readJson("upstream.json").files;
  Object.entries(h.MATH).forEach(([skill, name]) => {
    const inSkill = `skills/${skill}/scripts/${name}`;
    const inServer = `server/lib/${name}`;
    assert.equal(h.read(inSkill), h.read(inServer), name);
    assert.equal(files[inSkill], files[inServer], name);
    const code = codeOnly(h.read(inSkill));
    assert.doesNotMatch(code, /\brequire\s*\(|\bimport\s*[({"']|\bprocess\s*\.|\bglobalThis\b|\bfs\s*\.|\bDate\.now\b|new Date\(\s*\)|Math\.random/, `${name} does more than arithmetic on what it is given`);
    assert.doesNotMatch(h.read(inSkill), /https?:\/\//, `${name} holds an address`);
    const loaders = shipped.filter((file) => new RegExp("require\\(\\s*[\"']\\./" + name.replace(".", "\\.") + "[\"']\\s*\\)").test(h.read(file)));
    assert.deepEqual(loaders.sort(), (MAPPED.includes(name) ? ["server/lib/mapping.js"] : []).concat(["server/lib/tools.js", `skills/${skill}/scripts/${h.SCRIPTS[skill]}`]), name);
  });
});

test("the MCP entry runs only the bundled server, on the folder from the setting", () => {
  const mcp = h.readJson(".mcp.json");
  assert.deepEqual(mcp, {
    mcpServers: {
      gtm: {
        command: "node",
        args: ["${CLAUDE_PLUGIN_ROOT}/server/bin/gtm-mcp.js", "--root", "${user_config.exports_folder}"],
      },
    },
  });
  assert.ok(h.exists("server/bin/gtm-mcp.js"));
  assert.ok(Object.hasOwn(h.readJson(".claude-plugin/plugin.json").userConfig, "exports_folder"));
  assert.deepEqual(all.filter((file) => /(^|\/)\.mcp\.json$|\.mcpb$/.test(file)), [".mcp.json"]);
  assert.match(h.read("server/bin/gtm-mcp.js"), /^#!\/usr\/bin\/env node\n/);
});

test("every copied file matches the recorded SHA-256, and nothing copied is unlisted", () => {
  const upstream = h.readJson("upstream.json");
  ["server", "skills"].forEach((key) => {
    assert.match(upstream.sources[key].commit, /^[0-9a-f]{40}$/);
    assert.match(upstream.sources[key].version, /^\d+\.\d+\.\d+$/);
    assert.match(upstream.sources[key].repository, /^https:\/\/github\.com\/shenrydev\/[a-z-]+$/);
  });
  // Every file in these folders is a copy, apart from the one program written for the plugin, which is named in full.
  const copied = all.filter((file) => /^server\//.test(file) || /^sample\//.test(file) || /^skills\/[^/]+\/(scripts|sample)\//.test(file)).filter((file) => file !== DOCTOR);
  assert.deepEqual(Object.keys(upstream.files), copied, "the list and the folders hold the same files");
  assert.equal(copied.length, 150);
  assert.equal(all.filter((file) => /^skills\/[^/]+\/(scripts|sample)\//.test(file) && !copied.includes(file)).length, 1);
  // The engine shared with the other duplicate tools is the same file as before.
  assert.equal(upstream.files["server/lib/match.js"], "4322a6b5946f3dcd32ba38e8a9a6a0c22cad2eec1c435d824bde3838ec3d54cd");
  assert.deepEqual([upstream.sources.server.version, upstream.sources.server.commit], ["0.7.0", "6a59246e7f38e16a71bfb7942b9ef7338a1e70cc"]);
  assert.deepEqual([upstream.sources.skills.version, upstream.sources.skills.commit], ["0.7.0", "dbc72e8964aa1c8781cbe39956f239324f00ee45"]);
  assert.match(upstream.sources.sample.copied, /holds the sixteen server samples under the same names/);
  copied.forEach((file) => {
    const bytes = fs.readFileSync(path.join(h.root, ...file.split("/")));
    assert.ok(!bytes.includes(13), `${file} has a carriage return, so its hash would differ between systems`);
    assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), upstream.files[file], `${file} is not the recorded copy`);
  });
});

test("the shared helpers are the same in every skill, and the sample folder holds the recorded copies", () => {
  const files = h.readJson("upstream.json").files;
  ["csv.js", "common.js"].forEach((name) => {
    const hashes = new Set(Object.keys(h.SCRIPTS).map((skill) => files[`skills/${skill}/scripts/${name}`]));
    assert.equal(hashes.size, 1, name);
  });
  fs.readdirSync(path.join(h.root, "server", "sample")).forEach((name) => assert.equal(files[`sample/${name}`], files[`server/sample/${name}`], name));
  assert.equal(files["sample/territory-accounts.csv"], files["skills/territory-balance/sample/accounts.csv"]);
  assert.equal(files["sample/closed-deals.csv"], files["skills/win-loss-summary/sample/opportunities.csv"]);
  assert.equal(files["server/sample/crm-accounts.csv"], files["skills/crm-dedupe/sample/accounts.csv"]);
});

test("the sample data is made up: .example domains and 555-01 phone numbers", () => {
  const samples = all.filter((file) => /(^|\/)sample\//.test(file));
  assert.equal(samples.length, 59);
  samples.forEach((file) => {
    const text = h.read(file);
    (text.match(/@[a-z0-9.-]+/gi) || []).forEach((host) => assert.match(host, /\.example$/i, `${file}: ${host}`));
    (text.match(/\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/g) || []).forEach((phone) => assert.match(phone.replace(/\D/g, ""), /^55501\d{5}$/, `${file}: ${phone}`));
    assert.doesNotMatch(text, /\.(com|net|org|io|co|ai)\b/i, file);
  });
});

test("no file contains an em dash or an en dash", () => {
  assert.ok(all.length >= 100);
  const dashes = new RegExp("[" + String.fromCharCode(0x2013, 0x2014, 0x2015) + "]");
  const entities = new RegExp(["&" + "mdash;", "&" + "ndash;", "&#" + "8212;", "&#" + "8211;", "&#x" + "2014;", "&#x" + "2013;"].join("|"), "i");
  all.forEach((file) => {
    const text = h.read(file);
    assert.doesNotMatch(text, dashes, file);
    assert.doesNotMatch(text, entities, file);
  });
});

test("the documents carry no sales language, no markup and only the links they should", () => {
  const docs = ["README.md", "SECURITY.md", "CHANGELOG.md", "agents/revops-analyst.md"].concat(h.SKILLS.map((name) => `skills/${name}/SKILL.md`));
  docs.forEach((file) => {
    const text = h.read(file);
    // Built from pieces so this file does not match itself.
    assert.doesNotMatch(text, new RegExp(["hire" + " me", "book a" + " call", "schedule a" + " demo", "pricing" + " plan", "free" + " trial", "contact" + " sales", "spon" + "sor", "don" + "ate"].join("|"), "i"), file);
    assert.doesNotMatch(text, /<script|<img|<iframe|<a /i, file);
  });
  const allowed = /^https:\/\/(github\.com\/shenrydev\/(RevOpspluginforClaudeCode|gtm-agent-skills|gtmmcpserver|dedupe-cli|GTMMCPserver|Dedupe-CLI|speed-to-lead-calculator|crm-dedupe-auditor|rev-share-payout-calculator|awesome-gtm-engineering|agent-guardrail-starter|GTM-Systems-Scorecard|ICP-account-scorer|reverse-funnel-calculator|pipeline-coverage-calculator|account-research-brief|call-transcript-to-crm-notes|sales-capacity-planner|cac-payback-ltv-calculator|sales-commission-calculator|discount-impact-calculator|outbound-math-calculator)$|seankhenry\.com\/tools\/(speed-to-lead-calculator|crm-dedupe-auditor|rev-share-payout-calculator|dedupe-cli|gtm-agent-skills|gtm-mcp-server|revops-plugin|awesome-gtm-engineering|agent-guardrail-starter|gtm-systems-scorecard|icp-account-scorer|reverse-funnel-calculator|pipeline-coverage-calculator|account-research-brief|call-transcript-to-crm-notes|sales-capacity-planner|cac-payback-ltv-calculator|sales-commission-calculator|discount-impact-calculator|outbound-math-calculator)$)/;
  ["README.md", "SECURITY.md", "CHANGELOG.md"].forEach((file) => (h.read(file).match(/https?:\/\/[^\s)>\]`]+/g) || []).forEach((link) => assert.match(link, allowed, `${file}: ${link}`)));
});

test("the README table of other tools lists every tool in the series but this one, with no count that can go stale", () => {
  const section = h.read("README.md").split("## More free GTM tools")[1].split("\n## ")[0];
  const rows = section.split("\n").filter((line) => /^\| \[/.test(line));
  assert.deepEqual(rows.map((line) => /^\| \[([^\]]+)\]/.exec(line)[1]), [
    "Speed-to-Lead Calculator",
    "CRM Dedupe Auditor",
    "Rev Share and Payout Calculator",
    "Dedupe CLI",
    "GTM Agent Skills",
    "GTM MCP Server",
    "Awesome GTM Engineering",
    "Agent Guardrail Starter",
    "GTM Systems Scorecard",
    "ICP Account Scorer",
    "Reverse Funnel Calculator",
    "Pipeline Coverage Calculator",
    "Account Research Brief",
    "Call Transcript to CRM Notes",
    "Sales Capacity Planner",
    "CAC Payback and LTV Calculator",
    "Sales Commission Calculator",
    "Discount Impact Calculator",
    "Outbound Math Calculator",
  ]);
  // The three newest rows are the last ones, word for word.
  assert.equal(rows[rows.length - 3], "| [Sales Commission Calculator](https://seankhenry.com/tools/sales-commission-calculator) | What each rep is paid on a set of closed deals under a tiered plan, with quota, tiers, a cap and a draw, and the working shown line by line. Runs in the browser. | [Source](https://github.com/shenrydev/sales-commission-calculator) |");
  assert.equal(rows[rows.length - 2], "| [Discount Impact Calculator](https://seankhenry.com/tools/discount-impact-calculator) | What a discount does to margin per deal and how many more deals it takes to make the same total margin, with the working shown line by line. Runs in the browser. | [Source](https://github.com/shenrydev/discount-impact-calculator) |");
  assert.equal(rows[rows.length - 1], "| [Outbound Math Calculator](https://seankhenry.com/tools/outbound-math-calculator) | How many accounts, contacts, replies and touches it takes to hold the meetings you need, from your own rates, with a check against the team's time. Runs in the browser. | [Source](https://github.com/shenrydev/outbound-math-calculator) |");
  // Each row has a page on the site, a plain line and a link to its source. This plugin is not in its own table.
  rows.forEach((line) => assert.match(line, /^\| \[[^\]]+\]\(https:\/\/seankhenry\.com\/tools\/[a-z-]+\) \| [^|]+ \| \[Source\]\(https:\/\/github\.com\/shenrydev\/[A-Za-z-]+\) \|$/, line));
  assert.ok(!rows.some((line) => /revops-plugin|RevOpspluginforClaudeCode/.test(line)));
  assert.equal(new Set(rows.map((line) => /\(https:\/\/seankhenry\.com\/tools\/([a-z-]+)\)/.exec(line)[1])).size, rows.length);
  // No count of the tools, or of another tool's skills or tools, which goes stale when one is added.
  assert.match(section, /This is one of a series of open source tools\./);
  assert.doesNotMatch(section, /\bone of (\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/i);
  assert.doesNotMatch(section, /\b(\d+|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty) (skills|tools|projects)\b/i);
});

test("the security document makes each promise the tests hold, and names how to report a problem", () => {
  const text = h.read("SECURITY.md");
  ["No hooks", "No `node_modules`", "No install or setup script", "No network code", "Nothing downloaded at run time", "One source", "How to check this yourself", "What is not covered", "upstream.json", "Report a vulnerability"].forEach((phrase) => assert.ok(text.includes(phrase), phrase));
  assert.match(text, /The only official copy is `github\.com\/shenrydev\/RevOpspluginforClaudeCode`/);
  assert.match(text, /Open a private report at https:\/\/github\.com\/shenrydev\/RevOpspluginforClaudeCode /);
  // The limits written in the documents are the limits in the code.
  const files = h.read("server/lib/files.js");
  assert.match(files, /MAX_FILE_BYTES = 50 \* 1024 \* 1024/);
  assert.match(files, /MAX_ROWS = 500000/);
  assert.match(files, /MAX_RUBRIC_BYTES = 64 \* 1024/);
  [text, h.read("README.md")].forEach((doc) => {
    assert.match(doc, /50 MB/);
    assert.match(doc, /500,000 rows/);
    assert.match(doc, /64 KB/);
  });
});

test("the test workflow is read only, pinned to a commit, and runs two systems on two Node versions", () => {
  const workflow = h.read(".github/workflows/test.yml");
  assert.deepEqual(h.filesUnder(".github"), [".github/ISSUE_TEMPLATE/bug_report.md", ".github/ISSUE_TEMPLATE/config.yml", ".github/ISSUE_TEMPLATE/feature_request.md", ".github/dependabot.yml", ".github/workflows/test.yml"]);
  assert.match(workflow, /permissions:\s*\n\s*contents: read/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /os: \[ubuntu-latest, windows-latest\]/);
  assert.match(workflow, /node-version: \[20, 22\]/);
  assert.doesNotMatch(workflow, /secrets\.|pull_request_target|npm (install|ci|publish)|write/);
  const uses = workflow.match(/uses: \S+/g) || [];
  assert.equal(uses.length, 2);
  uses.forEach((line) => assert.match(line, /@[0-9a-f]{40}$/, line));
  assert.deepEqual(workflow.match(/^\s+- run: .*$/gm).map((line) => line.trim()), ["- run: node --test"]);
  assert.match(h.read(".github/dependabot.yml"), /package-ecosystem: github-actions/);
});

test("line endings are fixed, the ignore list is short, and the license names its holder and year", () => {
  assert.match(h.read(".gitattributes"), /^\* text=auto eol=lf$/m);
  assert.deepEqual(h.read(".gitignore").split(/\r?\n/).filter(Boolean), ["node_modules/", "*.log"]);
  assert.match(h.read("LICENSE"), /^MIT License\s+Copyright \(c\) 2026 Sean Henry/);
  assert.equal(h.read("LICENSE").replace(/\r\n/g, "\n"), h.read("server/LICENSE").replace(/\r\n/g, "\n"));
});

test("no secrets or private paths are in the repository", () => {
  all.filter((file) => file !== "test/security.test.js").forEach((file) => {
    const text = h.read(file);
    assert.doesNotMatch(text, /BEGIN [A-Z ]*PRIVATE KEY|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-/, file);
    assert.doesNotMatch(text, /\/home\/[a-z]+\/|\/Users\/[A-Za-z]+\/|C:\\Users\\/, file);
  });
});
