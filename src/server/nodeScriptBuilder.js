// Builds and installs the standalone `mscode-sql-lsp` Node stdio binary for terminal LSP mode.

const SQL_RESOLVE_PREFIX =
  'SQL_PREFIX="$PREFIX"; ' +
  'if [ -z "$SQL_PREFIX" ] || [ "$SQL_PREFIX" = "null" ]; then ' +
    'if [ -w /usr/local ] || [ -w /usr/local/bin ]; then SQL_PREFIX="/usr/local"; ' +
    'else SQL_PREFIX="${HOME:-/tmp}/.local"; fi; ' +
  'fi; ';

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export const SQL_CHECK_CMD =
  '((command -v mscode-sql-lsp >/dev/null 2>&1 && mscode-sql-lsp --mscode-sql-v3 >/dev/null 2>&1) || ' +
  '(test -x /usr/local/bin/mscode-sql-lsp && /usr/local/bin/mscode-sql-lsp --mscode-sql-v3 >/dev/null 2>&1) || ' +
  '( [ -n "$PREFIX" ] && [ "$PREFIX" != "null" ] && test -x "$PREFIX/bin/mscode-sql-lsp" && "$PREFIX/bin/mscode-sql-lsp" --mscode-sql-v3 >/dev/null 2>&1 ) || ' +
  '(test -x "$HOME/.local/bin/mscode-sql-lsp" && "$HOME/.local/bin/mscode-sql-lsp" --mscode-sql-v3 >/dev/null 2>&1))';

export const SQL_SERVER_CMD =
  'sh -c \'BIN="$(command -v mscode-sql-lsp || true)"; ' +
  'if [ -z "$BIN" ] && [ -n "$PREFIX" ] && [ "$PREFIX" != "null" ] && [ -x "$PREFIX/bin/mscode-sql-lsp" ]; then BIN="$PREFIX/bin/mscode-sql-lsp"; fi; ' +
  'if [ -z "$BIN" ] && [ -x /usr/local/bin/mscode-sql-lsp ]; then BIN="/usr/local/bin/mscode-sql-lsp"; fi; ' +
  'if [ -z "$BIN" ] && [ -x "$HOME/.local/bin/mscode-sql-lsp" ]; then BIN="$HOME/.local/bin/mscode-sql-lsp"; fi; ' +
  'exec "$BIN" up --method stdio\'';

export function buildNodeSqlLspScript(assembleEngineSource) {
  return [
    '#!/usr/bin/env node',
    "'use strict';",
    'if (process.argv.includes("--mscode-sql-v3")) { process.stdout.write("3.0.0\\n"); process.exit(0); }',
    'if (process.argv.includes("--version") || process.argv.includes("-v")) { process.stdout.write("mscode-sql-lsp 3.0.0\\n"); process.exit(0); }',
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
    '  if (!rootPath || rootPath === "/" || !fs.existsSync(rootPath)) return;',
    '  const skip = new Set(["node_modules", ".git", "dist", "build", ".next", "coverage", ".cache", "target", "vendor"]);',
    '  let count = 0;',
    '  const walk = (dir, depth) => {',
    '    if (depth > 6 || count >= 150) return;',
    '    let entries;',
    '    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }',
    '    for (const ent of entries) {',
    '      if (count >= 150) break;',
    '      const full = path.join(dir, ent.name);',
    '      if (ent.isDirectory()) {',
    '        if (skip.has(ent.name) || ent.name.startsWith(".")) continue;',
    '        walk(full, depth + 1);',
    '      } else if (/\\.(sql|ddl|dml)$/i.test(ent.name)) {',
    '        try {',
    '          const st = fs.statSync(full);',
    '          if (st.size <= 256 * 1024) {',
    '            ctx.syncFile(fsPathToUri(full), fs.readFileSync(full, "utf8"));',
    '            count++;',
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
  const installNodeCmd =
    `node -e 'const r=require,f=r("fs"),p=r("path");` +
    `const dir=p.join(process.env.SQL_PREFIX||"/usr/local","bin");` +
    `f.mkdirSync(dir,{recursive:true});` +
    `const out=p.join(dir,"mscode-sql-lsp");` +
    `f.writeFileSync(out,Buffer.from("${scriptB64}","base64").toString("utf8"),{mode:0o755});` +
    `f.chmodSync(out,0o755);'`;

  return [
    SQL_RESOLVE_PREFIX +
      'echo "[SQL-ext] Installing mscode-sql-lsp into $SQL_PREFIX/bin…"; ' +
      `SQL_PREFIX="$SQL_PREFIX" ${installNodeCmd} && ` +
      '"$SQL_PREFIX/bin/mscode-sql-lsp" --mscode-sql-v3 >/dev/null 2>&1',
  ];
}
