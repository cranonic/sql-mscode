// Builds and installs the standalone `mscode-sql-lsp` Node stdio binary for terminal LSP mode.

const SQL_RESOLVE_PREFIX =
  'SQL_PREFIX="$PREFIX"; ' +
  'if [ -z "$SQL_PREFIX" ] || [ "$SQL_PREFIX" = "null" ]; then ' +
    'if [ -w /usr/local ] || [ -w /usr/local/bin ]; then SQL_PREFIX="/usr/local"; ' +
    'else SQL_PREFIX="${HOME:-/tmp}/.local"; fi; ' +
  'fi; ';

const SQL_RESOLVE_TMP =
  'SQL_TMP="/tmp"; ' +
  'if [ ! -d /tmp ] || [ ! -w /tmp ]; then ' +
    'SQL_TMP="${TMPDIR:-${HOME:-/data/local/tmp}/.tmp}"; ' +
  'fi; ' +
  'mkdir -p "$SQL_TMP"; ';

const SQL_FIND_BIN =
  'BIN=""; ' +
  'for _c in "$(command -v mscode-sql-lsp 2>/dev/null || true)" ' +
    '"/usr/local/bin/mscode-sql-lsp" ' +
    '"${PREFIX:+$PREFIX/bin/mscode-sql-lsp}" ' +
    '"${HOME:+$HOME/.local/bin/mscode-sql-lsp}"; do ' +
    'if [ -n "$_c" ] && [ -f "$_c" ]; then BIN="$_c"; break; fi; ' +
  'done; ';

const SQL_RUN_WITH_NODE_EXPR =
  'NODE_BIN="$(command -v node 2>/dev/null || true)"; ' +
  'if [ "${MSCODE_EXEC_MODE:-}" = "proot" ]; then ' +
    'NODE_BIN="${NODE_BIN:-/usr/bin/node}"; ' +
  'elif [ -n "$PREFIX" ] && [ "$PREFIX" != "null" ] && [ -f "$PREFIX/bin/node" ]; then ' +
    '_L="${MSCODE_LINKER:-/system/bin/linker64}"; ' +
    '[ -x "$_L" ] || _L="/system/bin/linker"; ' +
    'if [ -x "$_L" ]; then NODE_EXEC="$_L $PREFIX/bin/node"; fi; ' +
  'fi; ';

const SQL_VERSION_TAG = 'MSCODE_SQL_LSP_V3_1';

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

// IMPORTANT: Check marker with grep BEFORE running node so older mscode-sql-lsp
// installs (which ignore unknown flags and block forever reading stdin) never hang.
export const SQL_CHECK_CMD =
  '(' +
  SQL_FIND_BIN +
  'test -n "$BIN" && grep -q "' + SQL_VERSION_TAG + '" "$BIN" 2>/dev/null && (' +
    'NODE_BIN="$(command -v node 2>/dev/null || true)"; ' +
    'if [ "${MSCODE_EXEC_MODE:-}" = "proot" ]; then ' +
      '"${NODE_BIN:-/usr/bin/node}" "$BIN" --version </dev/null >/dev/null 2>&1; ' +
    'elif [ -n "$PREFIX" ] && [ "$PREFIX" != "null" ] && [ -f "$PREFIX/bin/node" ]; then ' +
      '_L="${MSCODE_LINKER:-/system/bin/linker64}"; [ -x "$_L" ] || _L="/system/bin/linker"; ' +
      'if [ -x "$_L" ]; then "$_L" "$PREFIX/bin/node" "$BIN" --version </dev/null >/dev/null 2>&1; ' +
      'else "$PREFIX/bin/node" "$BIN" --version </dev/null >/dev/null 2>&1; fi; ' +
    'else ' +
      '"${NODE_BIN:-node}" "$BIN" --version </dev/null >/dev/null 2>&1; ' +
    'fi' +
  '))';

export const SQL_SERVER_CMD =
  'sh -c \'' +
  SQL_FIND_BIN +
  'if [ -z "$BIN" ]; then echo "[mscode-sql-lsp] binary not found" >&2; exit 127; fi; ' +
  SQL_RUN_WITH_NODE_EXPR +
  'if [ -n "${NODE_EXEC:-}" ]; then ' +
    '_L="${MSCODE_LINKER:-/system/bin/linker64}"; [ -x "$_L" ] || _L="/system/bin/linker"; ' +
    'exec "$_L" "$PREFIX/bin/node" "$BIN" up --method stdio; ' +
  'fi; ' +
  'exec "${NODE_BIN:-node}" "$BIN" up --method stdio\'';

export function buildNodeSqlLspScript(assembleEngineSource) {
  return [
    '#!/usr/bin/env node',
    "'use strict';",
    `// ${SQL_VERSION_TAG}`,
    `if (process.argv.includes("--mscode-sql-v3")) { process.stdout.write("${SQL_VERSION_TAG} 3.1.0\\n"); process.exit(0); }`,
    'if (process.argv.includes("--version") || process.argv.includes("-v")) { process.stdout.write("mscode-sql-lsp 3.1.0\\n"); process.exit(0); }',
    'const _req = require;',
    'const fs = _req("fs");',
    'const path = _req("path");',
    'const toErr = (...a) => { try { process.stderr.write(a.map(String).join(" ") + "\\n"); } catch {} };',
    'console.log = toErr; console.info = toErr; console.warn = toErr; console.debug = toErr;',
    'const engineFn = ' + assembleEngineSource() + ';',
    'function uriToFsPath(uri) {',
    '  if (!uri || typeof uri !== "string") return "";',
    '  let p = uri.startsWith("file://") ? uri.slice(7) : uri;',
    '  try { p = decodeURIComponent(p); } catch {}',
    '  if (!fs.existsSync(p)) {',
    '    const sd = p.replace(/^\\/storage\\/emulated\\/0/i, "/sdcard");',
    '    if (sd !== p && fs.existsSync(sd)) return sd;',
    '    const em = p.replace(/^\\/sdcard/i, "/storage/emulated/0");',
    '    if (em !== p && fs.existsSync(em)) return em;',
    '  }',
    '  return p;',
    '}',
    'function fsPathToUri(p) {',
    '  const norm = String(p).replace(/\\\\/g, "/");',
    '  return "file://" + (norm.startsWith("/") ? norm : "/" + norm);',
    '}',
    'function scanSqlWorkspace(rootPath, ctx) {',
    '  if (!rootPath || rootPath === "/" || rootPath === "/sdcard" || rootPath === "/storage/emulated/0" || !fs.existsSync(rootPath)) return;',
    '  const skip = new Set(["node_modules", ".git", "dist", "build", ".next", "coverage", ".cache", "target", "vendor", "Android", "DCIM", "Pictures", "Music", "Movies", "WhatsApp", "Telegram"]);',
    '  let fileCount = 0;',
    '  let dirCount = 0;',
    '  const deadline = Date.now() + 1200;',
    '  const walk = (dir, depth) => {',
    '    if (depth > 4 || fileCount >= 100 || dirCount >= 250 || Date.now() > deadline) return;',
    '    dirCount++;',
    '    let entries;',
    '    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }',
    '    for (const ent of entries) {',
    '      if (fileCount >= 100 || dirCount >= 250 || Date.now() > deadline) break;',
    '      const full = path.join(dir, ent.name);',
    '      if (ent.isDirectory()) {',
    '        if (skip.has(ent.name) || ent.name.startsWith(".")) continue;',
    '        walk(full, depth + 1);',
    '      } else if (/\\.(sql|ddl|dml)$/i.test(ent.name)) {',
    '        try {',
    '          const st = fs.statSync(full);',
    '          if (st.size <= 256 * 1024) {',
    '            ctx.syncFile(fsPathToUri(full), fs.readFileSync(full, "utf8"));',
    '            fileCount++;',
    '          }',
    '        } catch {}',
    '      }',
    '    }',
    '  };',
    '  walk(rootPath, 0);',
    '  try {',
    '    const cfgPath = path.join(rootPath, ".sqllsrc.json");',
    '    if (fs.existsSync(cfgPath)) {',
    '      const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));',
    '      if (cfg && cfg.adapter === "json" && cfg.filename) {',
    '        const sf = path.isAbsolute(cfg.filename) ? cfg.filename : path.join(rootPath, cfg.filename);',
    '        if (fs.existsSync(sf)) {',
    '          const schemaData = JSON.parse(fs.readFileSync(sf, "utf8"));',
    '          if (Array.isArray(schemaData?.tables)) ctx.registerExternalSchema(schemaData.tables);',
    '        }',
    '      }',
    '    }',
    '  } catch {}',
    '}',
    'let handler = null;',
    'function writeMsg(obj) {',
    '  const body = JSON.stringify(obj);',
    '  const header = "Content-Length: " + Buffer.byteLength(body, "utf8") + "\\r\\n\\r\\n";',
    '  process.stdout.write(header + body);',
    '}',
    'engineFn({',
    '  post: writeMsg,',
    '  bind: (fn) => { handler = fn; },',
    '  close: () => { process.exit(0); },',
    '  onInitialize: (params, ctx) => {',
    '    const rawRoot = params?.rootPath || params?.rootUri || params?.workspaceFolders?.[0]?.uri || "";',
    '    const fsRoot = uriToFsPath(rawRoot);',
    '    if (fsRoot) scanSqlWorkspace(fsRoot, ctx);',
    '  },',
    '});',
    'let inBuf = Buffer.alloc(0);',
    'process.stdin.on("data", (chunk) => {',
    '  inBuf = Buffer.concat([inBuf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);',
    '  while (true) {',
    '    let hdrEnd = inBuf.indexOf("\\r\\n\\r\\n");',
    '    let sepLen = 4;',
    '    if (hdrEnd === -1) {',
    '      const lfEnd = inBuf.indexOf("\\n\\n");',
    '      if (lfEnd === -1) break;',
    '      hdrEnd = lfEnd;',
    '      sepLen = 2;',
    '    }',
    '    const hdrStr = inBuf.slice(0, hdrEnd).toString("ascii");',
    '    const m = /Content-Length:\\s*(\\d+)/i.exec(hdrStr);',
    '    const bodyStart = hdrEnd + sepLen;',
    '    if (!m) { inBuf = inBuf.slice(bodyStart); continue; }',
    '    const len = parseInt(m[1], 10);',
    '    if (inBuf.length < bodyStart + len) break;',
    '    const jsonText = inBuf.slice(bodyStart, bodyStart + len).toString("utf8");',
    '    inBuf = inBuf.slice(bodyStart + len);',
    '    try {',
    '      const msg = JSON.parse(jsonText);',
    '      if (handler) handler(msg);',
    '    } catch (e) { toErr("[mscode-sql-lsp] parse error:", e && e.message ? e.message : e); }',
    '  }',
    '});',
    'process.stdin.on("end", () => process.exit(0));',
    'process.stdin.resume();',
    '',
  ].join('\n');
}

export function buildSqlPostInstall(assembleEngineSource) {
  const scriptB64 = utf8ToBase64(buildNodeSqlLspScript(assembleEngineSource));
  const CHUNK_SIZE = 12000;
  const cmds = [];

  for (let i = 0, part = 0; i < scriptB64.length; i += CHUNK_SIZE, part++) {
    const slice = scriptB64.slice(i, i + CHUNK_SIZE);
    const op = part === 0 ? '>' : '>>';
    const prefix = part === 0
      ? SQL_RESOLVE_TMP + 'rm -f "$SQL_TMP/mscode_sql_lsp.b64"; '
      : SQL_RESOLVE_TMP;
    cmds.push(`${prefix}printf '%s' '${slice}' ${op} "$SQL_TMP/mscode_sql_lsp.b64"`);
  }

  const decodeExpr =
    'const r=require,f=r("fs"),p=r("path");' +
    'const dir=p.join(process.env.SQL_PREFIX||"/usr/local","bin");' +
    'f.mkdirSync(dir,{recursive:true});' +
    'const out=p.join(dir,"mscode-sql-lsp");' +
    'const raw=f.readFileSync(process.env.SQL_B64_FILE,"utf8").trim();' +
    'f.writeFileSync(out,Buffer.from(raw,"base64").toString("utf8"),{mode:0o755});' +
    'f.chmodSync(out,0o755);' +
    'try{f.unlinkSync(process.env.SQL_B64_FILE);}catch{}';

  cmds.push(
    SQL_RESOLVE_PREFIX +
      SQL_RESOLVE_TMP +
      'SQL_B64_FILE="$SQL_TMP/mscode_sql_lsp.b64"; ' +
      'export SQL_PREFIX SQL_B64_FILE; ' +
      'echo "[SQL-ext] Installing mscode-sql-lsp into $SQL_PREFIX/bin…"; ' +
      `node -e '${decodeExpr}' && ` +
      'node "$SQL_PREFIX/bin/mscode-sql-lsp" --version </dev/null >/dev/null 2>&1',
  );

  return cmds;
}
