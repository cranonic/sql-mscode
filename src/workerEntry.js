// Self-contained SQL JSON-RPC 2.0 Web Worker LSP Engine.
// Supports PostgreSQL, MySQL, SQLite, and ANSI SQL with workspace schema resolution.

export function sqlLspWorkerMain() {
  'use strict';

  const docs = new Map();
  const workspaceDocs = new Map();
  let settings = {
    dialect: 'postgresql',
    requireWhereOnWrite: true,
    warnSelectStar: true,
    checkSchema: true,
    keywordCase: 'upper',
    indentSize: 2,
    inlayColumnTypes: true,
  };

  function post(msg) {
    self.postMessage(msg);
  }
  function sendNotification(method, params) {
    post({ jsonrpc: '2.0', method, params });
  }
  function sendResult(id, result) {
    post({ jsonrpc: '2.0', id, result });
  }
  function sendError(id, code, message) {
    post({ jsonrpc: '2.0', id, error: { code, message } });
  }

  function buildLineOffsets(text) {
    const offsets = [0];
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) offsets.push(i + 1);
    }
    return offsets;
  }

  function offsetToPos(offsets, offset) {
    const clamped = Math.max(0, offset);
    let lo = 0;
    let hi = offsets.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid] <= clamped) lo = mid + 1;
      else hi = mid - 1;
    }
    const line = Math.max(0, hi);
    return { line, character: Math.max(0, clamped - offsets[line]) };
  }

  function posToOffset(offsets, textLength, pos) {
    const line = Math.max(0, Math.min((pos && pos.line) || 0, offsets.length - 1));
    const lineStart = offsets[line];
    const lineEnd = line + 1 < offsets.length ? offsets[line + 1] - 1 : textLength;
    return Math.min(lineStart + Math.max(0, (pos && pos.character) || 0), lineEnd);
  }

  function makeRange(offsets, start, end) {
    return {
      start: offsetToPos(offsets, start),
      end: offsetToPos(offsets, Math.max(start, end)),
    };
  }

  const SQL_KEYWORDS = new Set([
    'SELECT', 'DISTINCT', 'FROM', 'WHERE', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER', 'ON', 'USING',
    'GROUP', 'BY', 'HAVING', 'ORDER', 'ASC', 'DESC', 'NULLS', 'FIRST', 'LAST', 'LIMIT', 'OFFSET', 'FETCH',
    'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'MERGE', 'RETURNING', 'CONFLICT', 'DO', 'NOTHING',
    'CREATE', 'ALTER', 'DROP', 'TRUNCATE', 'TABLE', 'VIEW', 'INDEX', 'TRIGGER', 'FUNCTION', 'PROCEDURE', 'SCHEMA',
    'DATABASE', 'IF', 'NOT', 'EXISTS', 'PRIMARY', 'KEY', 'FOREIGN', 'REFERENCES', 'UNIQUE', 'CHECK', 'DEFAULT',
    'CONSTRAINT', 'CASCADE', 'RESTRICT', 'ADD', 'COLUMN', 'RENAME', 'TO', 'WITH', 'RECURSIVE', 'AS', 'UNION',
    'ALL', 'INTERSECT', 'EXCEPT', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'AND', 'OR', 'IN', 'IS', 'NULL', 'TRUE',
    'FALSE', 'LIKE', 'ILIKE', 'SIMILAR', 'BETWEEN', 'OVER', 'PARTITION', 'ROWS', 'RANGE', 'BEGIN', 'COMMIT',
    'ROLLBACK', 'TRANSACTION', 'EXPLAIN', 'ANALYZE', 'PRAGMA', 'AUTOINCREMENT', 'AUTO_INCREMENT', 'SERIAL', 'ENGINE',
  ]);

  const SQL_TYPES = [
    'INTEGER', 'INT', 'BIGINT', 'SMALLINT', 'DECIMAL', 'NUMERIC', 'REAL', 'DOUBLE', 'FLOAT', 'BOOLEAN', 'BOOL',
    'VARCHAR', 'CHAR', 'TEXT', 'DATE', 'TIME', 'TIMESTAMP', 'TIMESTAMPTZ', 'INTERVAL', 'UUID', 'JSON', 'JSONB', 'BYTEA', 'BLOB',
  ];

  const SQL_FUNCTIONS = {
    COUNT: { sig: 'COUNT(expression | *) -> BIGINT', params: ['expression'], doc: 'Counts the number of non-null rows matched.' },
    SUM: { sig: 'SUM(expression) -> NUMERIC', params: ['expression'], doc: 'Computes the sum of non-null numeric values.' },
    AVG: { sig: 'AVG(expression) -> NUMERIC', params: ['expression'], doc: 'Computes the arithmetic mean of non-null numeric values.' },
    MIN: { sig: 'MIN(expression) -> T', params: ['expression'], doc: 'Returns the minimum value across rows.' },
    MAX: { sig: 'MAX(expression) -> T', params: ['expression'], doc: 'Returns the maximum value across rows.' },
    COALESCE: { sig: 'COALESCE(value1, value2, ...)', params: ['value1', 'value2', '...more'], doc: 'Returns the first non-null argument.' },
    NULLIF: { sig: 'NULLIF(expr1, expr2)', params: ['expr1', 'expr2'], doc: 'Returns NULL if expr1 equals expr2, otherwise returns expr1.' },
    CAST: { sig: 'CAST(expression AS data_type)', params: ['expression AS data_type'], doc: 'Converts an expression to the target SQL type.' },
    LOWER: { sig: 'LOWER(text) -> TEXT', params: ['text'], doc: 'Converts text to lower case.' },
    UPPER: { sig: 'UPPER(text) -> TEXT', params: ['text'], doc: 'Converts text to upper case.' },
    TRIM: { sig: 'TRIM([chars FROM] text) -> TEXT', params: ['text'], doc: 'Removes leading/trailing whitespace or specified characters.' },
    SUBSTRING: { sig: 'SUBSTRING(text, start, length) -> TEXT', params: ['text', 'start', 'length'], doc: 'Extracts a substring starting at a 1-based position.' },
    CONCAT: { sig: 'CONCAT(val1, val2, ...) -> TEXT', params: ['val1', 'val2'], doc: 'Concatenates values into a single string.' },
    REPLACE: { sig: 'REPLACE(text, from, to) -> TEXT', params: ['text', 'from', 'to'], doc: 'Replaces all occurrences of a substring.' },
    ROUND: { sig: 'ROUND(number, digits) -> NUMERIC', params: ['number', 'digits'], doc: 'Rounds a numeric value to the specified decimal places.' },
    DATE_TRUNC: { sig: "DATE_TRUNC('unit', timestamp) -> TIMESTAMP", params: ['unit', 'timestamp'], doc: 'Truncates a date/timestamp to the specified precision (PostgreSQL).' },
    EXTRACT: { sig: 'EXTRACT(field FROM source) -> NUMERIC', params: ['field FROM source'], doc: 'Extracts a date/time field such as YEAR, MONTH, or DAY.' },
    ROW_NUMBER: { sig: 'ROW_NUMBER() OVER (PARTITION BY ... ORDER BY ...)', params: [], doc: 'Assigns a sequential integer to each row in a window partition.' },
    RANK: { sig: 'RANK() OVER (PARTITION BY ... ORDER BY ...)', params: [], doc: 'Computes the rank with gaps for ties in an ordered partition.' },
    LAG: { sig: 'LAG(expression, offset, default) OVER (...)', params: ['expression', 'offset', 'default'], doc: 'Accesses a row prior to the current row in the window partition.' },
    LEAD: { sig: 'LEAD(expression, offset, default) OVER (...)', params: ['expression', 'offset', 'default'], doc: 'Accesses a row following the current row in the window partition.' },
    JSON_BUILD_OBJECT: { sig: 'JSON_BUILD_OBJECT(key1, val1, ...) -> JSON', params: ['key1', 'val1'], doc: 'Builds a JSON object from alternating key/value pairs (PostgreSQL).' },
    IFNULL: { sig: 'IFNULL(expr1, expr2)', params: ['expr1', 'expr2'], doc: 'Returns expr1 if not null, otherwise expr2 (MySQL/SQLite).' },
  };

  function tokenizeSql(text) {
    const tokens = [];
    const n = text.length;
    let i = 0;
    while (i < n) {
      const ch = text[i];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        i++;
        continue;
      }
      if (ch === '-' && text[i + 1] === '-') {
        const start = i;
        while (i < n && text[i] !== '\n') i++;
        tokens.push({ type: 'comment', value: text.slice(start, i), start, end: i });
        continue;
      }
      if (ch === '/' && text[i + 1] === '*') {
        const start = i;
        i += 2;
        let closed = false;
        while (i < n) {
          if (text[i] === '*' && text[i + 1] === '/') {
            i += 2;
            closed = true;
            break;
          }
          i++;
        }
        tokens.push({ type: 'comment', value: text.slice(start, i), start, end: i, unclosed: !closed });
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        const start = i;
        const q = ch;
        i++;
        let closed = false;
        while (i < n) {
          if (text[i] === q && text[i + 1] === q) {
            i += 2;
            continue;
          }
          if (text[i] === '\\' && q !== "'") {
            i += 2;
            continue;
          }
          if (text[i] === q) {
            i++;
            closed = true;
            break;
          }
          i++;
        }
        const tokType = q === "'" ? 'string' : 'quotedIdent';
        tokens.push({ type: tokType, value: text.slice(start, i), start, end: i, unclosed: !closed });
        continue;
      }
      if (/[0-9]/.test(ch)) {
        const start = i++;
        while (i < n && /[0-9.]/.test(text[i])) i++;
        tokens.push({ type: 'number', value: text.slice(start, i), start, end: i });
        continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        const start = i++;
        while (i < n && /[A-Za-z0-9_$]/.test(text[i])) i++;
        const raw = text.slice(start, i);
        const upper = raw.toUpperCase();
        tokens.push({
          type: SQL_KEYWORDS.has(upper) ? 'keyword' : 'ident',
          value: raw,
          upper,
          start,
          end: i,
        });
        continue;
      }
      const two = text.slice(i, i + 2);
      if (['<>', '!=', '<=', '>=', '||', '::', '->>', '->'].includes(two)) {
        tokens.push({ type: 'punct', value: two, start: i, end: i + 2 });
        i += 2;
        continue;
      }
      tokens.push({ type: 'punct', value: ch, start: i, end: i + 1 });
      i++;
    }
    return tokens;
  }

  function cleanIdent(tok) {
    if (!tok) return '';
    if (tok.type === 'quotedIdent') return tok.value.slice(1, -1);
    return tok.value;
  }

  function extractSchemaFromTokens(uri, text, tokens, offsets) {
    const tables = new Map(); // lowerName -> { name, uri, start, end, columns: Map<lower, {name, type, nullable, pk}>, kind }
    const code = tokens.filter((t) => t.type !== 'comment');
    const parens = new Map();
    const stack = [];
    for (let i = 0; i < code.length; i++) {
      if (code[i].value === '(') stack.push(i);
      else if (code[i].value === ')' && stack.length) parens.set(stack.pop(), i);
    }

    for (let i = 0; i < code.length; i++) {
      const t = code[i];
      // CREATE [OR REPLACE] [TEMP|TEMPORARY] TABLE|VIEW [IF NOT EXISTS] name (...)
      if (t.upper === 'CREATE') {
        let j = i + 1;
        while (j < code.length && ['OR', 'REPLACE', 'TEMP', 'TEMPORARY'].includes(code[j].upper)) j++;
        const objKind = code[j]?.upper;
        if (objKind === 'TABLE' || objKind === 'VIEW') {
          j++;
          if (code[j]?.upper === 'IF' && code[j + 1]?.upper === 'NOT' && code[j + 2]?.upper === 'EXISTS') j += 3;
          let nameTok = code[j];
          if (code[j + 1]?.value === '.' && code[j + 2]) nameTok = code[j + 2];
          if (nameTok) {
            const tblName = cleanIdent(nameTok);
            const tblKey = tblName.toLowerCase();
            const cols = new Map();
            let scanParen = j + 1;
            while (scanParen < code.length && code[scanParen].value !== '(' && code[scanParen].value !== ';' && code[scanParen].upper !== 'AS') {
              scanParen++;
            }
            if (code[scanParen]?.value === '(' && parens.has(scanParen)) {
              const closeIdx = parens.get(scanParen);
              let k = scanParen + 1;
              while (k < closeIdx) {
                const colStart = k;
                let depth = 0;
                while (k < closeIdx && !(code[k].value === ',' && depth === 0)) {
                  if (code[k].value === '(') depth++;
                  else if (code[k].value === ')') depth = Math.max(0, depth - 1);
                  k++;
                }
                const slice = code.slice(colStart, k);
                if (slice.length >= 2 && !['PRIMARY', 'FOREIGN', 'UNIQUE', 'CONSTRAINT', 'CHECK', 'INDEX'].includes(slice[0].upper)) {
                  const colName = cleanIdent(slice[0]);
                  const typeParts = [];
                  let ti = 1;
                  while (ti < slice.length) {
                    const u = slice[ti].upper;
                    if (['NOT', 'NULL', 'PRIMARY', 'KEY', 'UNIQUE', 'DEFAULT', 'REFERENCES', 'CHECK', 'AUTO_INCREMENT', 'AUTOINCREMENT', 'GENERATED'].includes(u)) break;
                    typeParts.push(slice[ti].value);
                    ti++;
                  }
                  const upperRest = slice.map((x) => x.upper).join(' ');
                  cols.set(colName.toLowerCase(), {
                    name: colName,
                    type: typeParts.join('') || 'ANY',
                    pk: upperRest.includes('PRIMARY KEY'),
                    nullable: !upperRest.includes('NOT NULL') && !upperRest.includes('PRIMARY KEY'),
                    start: slice[0].start,
                    end: slice[0].end,
                  });
                }
                k++; // skip comma
              }
            }
            tables.set(tblKey, {
              name: tblName,
              kind: objKind === 'VIEW' ? 'view' : 'table',
              uri,
              start: nameTok.start,
              end: nameTok.end,
              range: makeRange(offsets, nameTok.start, nameTok.end),
              columns: cols,
            });
          }
        }
      }

      // ALTER TABLE name ADD [COLUMN] col type
      if (t.upper === 'ALTER' && code[i + 1]?.upper === 'TABLE' && code[i + 2]) {
        const tblTok = code[i + 2];
        const tblKey = cleanIdent(tblTok).toLowerCase();
        const tbl = tables.get(tblKey);
        if (tbl && code[i + 3]?.upper === 'ADD') {
          let ci = i + 4;
          if (code[ci]?.upper === 'COLUMN') ci++;
          if (code[ci] && code[ci + 1]) {
            const cName = cleanIdent(code[ci]);
            tbl.columns.set(cName.toLowerCase(), {
              name: cName,
              type: code[ci + 1].value,
              pk: false,
              nullable: true,
              start: code[ci].start,
              end: code[ci].end,
            });
          }
        }
      }

      // WITH [RECURSIVE] cte AS (...)
      if (t.upper === 'WITH') {
        let wi = i + 1;
        if (code[wi]?.upper === 'RECURSIVE') wi++;
        while (wi < code.length) {
          const cteTok = code[wi];
          if (!cteTok || (cteTok.type !== 'ident' && cteTok.type !== 'quotedIdent')) break;
          const cteName = cleanIdent(cteTok);
          let asi = wi + 1;
          while (asi < code.length && code[asi].upper !== 'AS' && code[asi].value !== ';') asi++;
          if (code[asi]?.upper === 'AS' && code[asi + 1]?.value === '(' && parens.has(asi + 1)) {
            const cOpen = asi + 1;
            const cClose = parens.get(cOpen);
            const cteCols = new Map();
            // Extract selected projection names from CTE
            if (code[cOpen + 1]?.upper === 'SELECT') {
              let pi = cOpen + 2;
              while (pi < cClose && code[pi].upper !== 'FROM') {
                if (code[pi].upper === 'AS' && code[pi + 1]) {
                  const cn = cleanIdent(code[pi + 1]);
                  cteCols.set(cn.toLowerCase(), { name: cn, type: 'CTE', pk: false, nullable: true });
                } else if (code[pi].value === ',' || code[pi + 1]?.value === ',' || code[pi + 1]?.upper === 'FROM') {
                  if (code[pi].type === 'ident') {
                    const cn = cleanIdent(code[pi]);
                    cteCols.set(cn.toLowerCase(), { name: cn, type: 'CTE', pk: false, nullable: true });
                  }
                }
                pi++;
              }
            }
            tables.set(cteName.toLowerCase(), {
              name: cteName,
              kind: 'cte',
              uri,
              start: cteTok.start,
              end: cteTok.end,
              range: makeRange(offsets, cteTok.start, cteTok.end),
              columns: cteCols,
            });
            wi = cClose + 1;
            if (code[wi]?.value === ',') {
              wi++;
              continue;
            }
          }
          break;
        }
      }
    }
    return tables;
  }

  function getMergedSchema(activeAnalysis) {
    const merged = new Map();
    for (const [wsUri, wsText] of workspaceDocs.entries()) {
      if (wsUri === activeAnalysis.uri) continue;
      const wsOff = buildLineOffsets(wsText);
      const wsToks = tokenizeSql(wsText);
      const wsTbls = extractSchemaFromTokens(wsUri, wsText, wsToks, wsOff);
      for (const [k, v] of wsTbls.entries()) merged.set(k, v);
    }
    for (const [k, v] of activeAnalysis.localTables.entries()) merged.set(k, v);
    return merged;
  }

  function analyzeSql(uri, text) {
    const offsets = buildLineOffsets(text);
    const allTokens = tokenizeSql(text);
    const codeTokens = allTokens.filter((t) => t.type !== 'comment');
    const localTables = extractSchemaFromTokens(uri, text, allTokens, offsets);
    const diagnostics = [];
    const outlineTree = [];
    const aliases = new Map(); // aliasLower -> { tableLower, start, end }
    const blockRanges = [];
    const references = new Map();

    for (const tok of allTokens) {
      if (tok.unclosed) {
        diagnostics.push({
          severity: 1,
          source: 'sql',
          code: tok.type === 'comment' ? 'unterminated_comment' : 'unterminated_string',
          message: tok.type === 'comment' ? 'Unterminated block comment /* ... */.' : 'Unterminated string or quoted identifier.',
          range: makeRange(offsets, tok.start, tok.end),
        });
      }
      if (tok.type === 'ident' || tok.type === 'quotedIdent') {
        const key = cleanIdent(tok).toLowerCase();
        if (!references.has(key)) references.set(key, []);
        references.get(key).push({ start: tok.start, end: tok.end, raw: cleanIdent(tok) });
      }
    }

    // Paren matching
    const parenStack = [];
    for (const t of codeTokens) {
      if (t.value === '(') parenStack.push(t);
      else if (t.value === ')') {
        if (!parenStack.length) {
          diagnostics.push({
            severity: 1,
            source: 'sql',
            code: 'unexpected_paren',
            message: "Unexpected closing ')'.",
            range: makeRange(offsets, t.start, t.end),
          });
        } else {
          const open = parenStack.pop();
          blockRanges.push({ start: open.start, end: t.end });
        }
      }
    }
    for (const unclosed of parenStack) {
      diagnostics.push({
        severity: 1,
        source: 'sql',
        code: 'unclosed_paren',
        message: "Unclosed '(' parenthesis.",
        range: makeRange(offsets, unclosed.start, unclosed.end),
      });
    }

    // Build outline symbols
    for (const tbl of localTables.values()) {
      const children = [];
      for (const col of tbl.columns.values()) {
        if (col.start != null) {
          children.push({
            name: col.name,
            detail: col.type,
            kind: 8,
            range: makeRange(offsets, col.start, col.end),
            selectionRange: makeRange(offsets, col.start, col.end),
          });
        }
      }
      outlineTree.push({
        name: tbl.name,
        detail: tbl.kind.toUpperCase(),
        kind: tbl.kind === 'view' ? 11 : tbl.kind === 'cte' ? 23 : 5,
        range: tbl.range,
        selectionRange: tbl.range,
        children,
      });
    }

    // Collect aliases from FROM / JOIN
    for (let i = 0; i < codeTokens.length - 1; i++) {
      if (codeTokens[i].upper === 'FROM' || codeTokens[i].upper === 'JOIN' || codeTokens[i].upper === 'UPDATE' || codeTokens[i].upper === 'INTO') {
        const tblTok = codeTokens[i + 1];
        if (!tblTok || (tblTok.type !== 'ident' && tblTok.type !== 'quotedIdent')) continue;
        const tblName = cleanIdent(tblTok).toLowerCase();
        aliases.set(tblName, { tableLower: tblName, start: tblTok.start, end: tblTok.end });
        let ai = i + 2;
        if (codeTokens[ai]?.upper === 'AS') ai++;
        const alTok = codeTokens[ai];
        if (alTok && alTok.type === 'ident' && !SQL_KEYWORDS.has(alTok.upper)) {
          aliases.set(cleanIdent(alTok).toLowerCase(), {
            tableLower: tblName,
            start: alTok.start,
            end: alTok.end,
          });
        }
      }
    }

    // Split statements by ';' at paren depth 0
    const stmts = [];
    let sStart = 0;
    let d = 0;
    for (let i = 0; i < codeTokens.length; i++) {
      if (codeTokens[i].value === '(') d++;
      else if (codeTokens[i].value === ')') d = Math.max(0, d - 1);
      else if (codeTokens[i].value === ';' && d === 0) {
        if (i > sStart) stmts.push(codeTokens.slice(sStart, i));
        sStart = i + 1;
      }
    }
    if (sStart < codeTokens.length) stmts.push(codeTokens.slice(sStart));

    const tempAnalysis = { uri, text, offsets, localTables };
    const fullSchema = getMergedSchema(tempAnalysis);

    for (const stmt of stmts) {
      if (!stmt.length) continue;
      const head = stmt[0].upper;
      if (head === 'SELECT' && settings.warnSelectStar) {
        let fromPos = stmt.findIndex((x) => x.upper === 'FROM');
        const starIdx = stmt.findIndex((x, idx) => x.value === '*' && (fromPos === -1 || idx < fromPos) && (idx === 0 || stmt[idx - 1].value !== '('));
        if (starIdx !== -1) {
          const fromTblTok = fromPos !== -1 ? stmt[fromPos + 1] : null;
          const tblName = fromTblTok ? cleanIdent(fromTblTok).toLowerCase() : '';
          diagnostics.push({
            severity: 3,
            source: 'sql',
            code: 'select_star',
            data: { tableLower: tblName },
            message: 'Avoid SELECT *; specify explicit columns for clearer queries and safer schema evolution.',
            range: makeRange(offsets, stmt[starIdx].start, stmt[starIdx].end),
          });
        }
      }

      if ((head === 'UPDATE' || head === 'DELETE') && settings.requireWhereOnWrite) {
        const hasWhere = stmt.some((x) => x.upper === 'WHERE');
        if (!hasWhere) {
          diagnostics.push({
            severity: 2,
            source: 'sql',
            code: 'missing_where',
            data: { head },
            message: head + ' statement without a WHERE clause will affect every row in the table.',
            range: makeRange(offsets, stmt[0].start, stmt[Math.min(2, stmt.length - 1)].end),
          });
        }
      }

      // Check alias.column against schema when schema defines tables
      if (settings.checkSchema && fullSchema.size > 0) {
        for (let ti = 0; ti < stmt.length - 2; ti++) {
          if (stmt[ti + 1].value === '.' && (stmt[ti].type === 'ident' || stmt[ti].type === 'quotedIdent') && (stmt[ti + 2].type === 'ident' || stmt[ti + 2].type === 'quotedIdent')) {
            const left = cleanIdent(stmt[ti]).toLowerCase();
            const col = cleanIdent(stmt[ti + 2]);
            const colLower = col.toLowerCase();
            const aliasTarget = aliases.get(left)?.tableLower || left;
            const tblDef = fullSchema.get(aliasTarget);
            if (tblDef && tblDef.columns.size > 0 && !tblDef.columns.has(colLower)) {
              diagnostics.push({
                severity: 2,
                source: 'sql',
                code: 'unknown_column',
                message: "Column '" + col + "' does not exist on table '" + tblDef.name + "'.",
                range: makeRange(offsets, stmt[ti + 2].start, stmt[ti + 2].end),
              });
            }
          }
        }
      }
    }

    return {
      uri,
      text,
      offsets,
      allTokens,
      codeTokens,
      localTables,
      fullSchema,
      aliases,
      diagnostics,
      outlineTree,
      blockRanges,
      references,
    };
  }

  function getAnalysis(uri) {
    const doc = docs.get(uri);
    if (!doc) return null;
    if (!doc.analysis) doc.analysis = analyzeSql(uri, doc.text);
    return doc.analysis;
  }

  function analyzeAndPublish(uri) {
    const doc = docs.get(uri);
    if (!doc) return;
    doc.analysis = analyzeSql(uri, doc.text);
    sendNotification('textDocument/publishDiagnostics', {
      uri,
      diagnostics: doc.analysis.diagnostics,
    });
  }

  function wordAtOffset(text, offset) {
    let start = offset;
    let end = offset;
    while (start > 0 && /[A-Za-z0-9_$]/.test(text[start - 1])) start--;
    while (end < text.length && /[A-Za-z0-9_$]/.test(text[end])) end++;
    return { word: text.slice(start, end), start, end };
  }

  function handleCompletion(params) {
    const analysis = getAnalysis(params?.textDocument?.uri);
    if (!analysis) return { isIncomplete: false, items: [] };
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const before = analysis.text.slice(0, offset);

    // Qualified alias.column completion
    const dotMatch = before.match(/([A-Za-z_"`][A-Za-z0-9_$"`.]*)\.\s*([A-Za-z0-9_$]*)$/);
    if (dotMatch) {
      const rec = dotMatch[1].replace(/["`]/g, '').toLowerCase();
      const targetTable = analysis.aliases.get(rec)?.tableLower || rec;
      const tbl = analysis.fullSchema.get(targetTable);
      if (tbl) {
        const items = [];
        for (const col of tbl.columns.values()) {
          items.push({
            label: col.name,
            kind: 5,
            detail: tbl.name + '.' + col.name + ' : ' + col.type,
            documentation: col.pk ? 'PRIMARY KEY' : col.nullable ? 'NULLABLE' : 'NOT NULL',
          });
        }
        return { isIncomplete: false, items };
      }
    }

    const items = [];
    const seen = new Set();

    // Tables & CTEs
    for (const tbl of analysis.fullSchema.values()) {
      if (seen.has(tbl.name.toLowerCase())) continue;
      seen.add(tbl.name.toLowerCase());
      items.push({
        label: tbl.name,
        kind: tbl.kind === 'view' ? 11 : 7,
        detail: tbl.kind.toUpperCase() + ' (' + tbl.columns.size + ' columns)',
      });
    }

    // Columns from active FROM/JOIN tables
    for (const al of analysis.aliases.values()) {
      const tbl = analysis.fullSchema.get(al.tableLower);
      if (!tbl) continue;
      for (const col of tbl.columns.values()) {
        if (seen.has('col:' + col.name.toLowerCase())) continue;
        seen.add('col:' + col.name.toLowerCase());
        items.push({
          label: col.name,
          kind: 5,
          detail: col.type + ' (' + tbl.name + ')',
        });
      }
    }

    for (const [fnName, fnInfo] of Object.entries(SQL_FUNCTIONS)) {
      items.push({
        label: fnName,
        kind: 3,
        detail: fnInfo.sig,
        documentation: { kind: 'markdown', value: fnInfo.doc },
        insertText: fnName + '($1)',
        insertTextFormat: 2,
      });
    }

    for (const typ of SQL_TYPES) {
      items.push({ label: typ, kind: 25, detail: 'SQL Data Type' });
    }

    for (const kw of SQL_KEYWORDS) {
      const label = settings.keywordCase === 'lower' ? kw.toLowerCase() : kw;
      items.push({ label, kind: 14, detail: 'SQL Keyword' });
    }

    return { isIncomplete: false, items };
  }

  function handleHover(params) {
    const analysis = getAnalysis(params?.textDocument?.uri);
    if (!analysis) return null;
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const { word, start, end } = wordAtOffset(analysis.text, offset);
    if (!word) return null;
    const upper = word.toUpperCase();
    const lower = word.toLowerCase();
    const range = makeRange(analysis.offsets, start, end);

    const beforeChar = analysis.text.slice(0, start).trimEnd();
    if (beforeChar.endsWith('.')) {
      const m = beforeChar.slice(0, -1).match(/([A-Za-z_"`][A-Za-z0-9_$"`]*)\s*$/);
      if (m) {
        const alias = m[1].replace(/["`]/g, '').toLowerCase();
        const tblName = analysis.aliases.get(alias)?.tableLower || alias;
        const tbl = analysis.fullSchema.get(tblName);
        const col = tbl?.columns.get(lower);
        if (col) {
          return {
            contents: {
              kind: 'markdown',
              value: '```sql\n' + tbl.name + '.' + col.name + ' ' + col.type + '\n```\n' + (col.pk ? 'Primary key' : col.nullable ? 'Nullable' : 'Not Null'),
            },
            range,
          };
        }
      }
    }

    const tblKey = analysis.aliases.get(lower)?.tableLower || lower;
    const tbl = analysis.fullSchema.get(tblKey);
    if (tbl) {
      const colsPreview = [...tbl.columns.values()]
        .map((c) => '  ' + c.name + ' ' + c.type + (c.pk ? ' PRIMARY KEY' : ''))
        .join(',\n');
      return {
        contents: {
          kind: 'markdown',
          value: '```sql\n-- ' + tbl.kind.toUpperCase() + '\n' + tbl.name + (colsPreview ? ' (\n' + colsPreview + '\n)' : '') + '\n```',
        },
        range,
      };
    }

    if (SQL_FUNCTIONS[upper]) {
      return {
        contents: { kind: 'markdown', value: '```sql\n' + SQL_FUNCTIONS[upper].sig + '\n```\n\n' + SQL_FUNCTIONS[upper].doc },
        range,
      };
    }

    if (SQL_KEYWORDS.has(upper)) {
      return {
        contents: { kind: 'markdown', value: '**SQL Keyword** `' + upper + '` (' + settings.dialect + ')' },
        range,
      };
    }

    return null;
  }

  function handleSignatureHelp(params) {
    const analysis = getAnalysis(params?.textDocument?.uri);
    if (!analysis) return null;
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    let depth = 0;
    let commas = 0;
    let openPos = -1;
    for (let i = offset - 1; i >= 0; i--) {
      const ch = analysis.text[i];
      if (ch === ')') depth++;
      else if (ch === '(') {
        if (depth === 0) {
          openPos = i;
          break;
        }
        depth--;
      } else if (ch === ',' && depth === 0) commas++;
    }
    if (openPos === -1) return null;
    const fnMatch = analysis.text.slice(0, openPos).trimEnd().match(/([A-Za-z_][A-Za-z0-9_]*)$/);
    if (!fnMatch) return null;
    const fnInfo = SQL_FUNCTIONS[fnMatch[1].toUpperCase()];
    if (!fnInfo) return null;
    return {
      signatures: [
        {
          label: fnInfo.sig,
          documentation: { kind: 'markdown', value: fnInfo.doc },
          parameters: fnInfo.params.map((p) => ({ label: p })),
        },
      ],
      activeSignature: 0,
      activeParameter: Math.min(commas, Math.max(0, fnInfo.params.length - 1)),
    };
  }

  function handleDefinition(params) {
    const analysis = getAnalysis(params?.textDocument?.uri);
    if (!analysis) return null;
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const { word } = wordAtOffset(analysis.text, offset);
    if (!word) return null;
    const lower = word.toLowerCase();
    const tblKey = analysis.aliases.get(lower)?.tableLower || lower;
    const tbl = analysis.fullSchema.get(tblKey);
    if (tbl) return { uri: tbl.uri, range: tbl.range };
    return null;
  }

  function handleReferences(params) {
    const analysis = getAnalysis(params?.textDocument?.uri);
    if (!analysis) return [];
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const { word } = wordAtOffset(analysis.text, offset);
    if (!word) return [];
    const refs = analysis.references.get(word.toLowerCase()) || [];
    return refs.map((r) => ({ uri: analysis.uri, range: makeRange(analysis.offsets, r.start, r.end) }));
  }

  function handleDocumentHighlight(params) {
    const analysis = getAnalysis(params?.textDocument?.uri);
    if (!analysis) return [];
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const { word } = wordAtOffset(analysis.text, offset);
    if (!word) return [];
    return (analysis.references.get(word.toLowerCase()) || []).map((r) => ({
      range: makeRange(analysis.offsets, r.start, r.end),
      kind: 1,
    }));
  }

  function handleRename(params) {
    const analysis = getAnalysis(params?.textDocument?.uri);
    if (!analysis || !params.newName) return null;
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const { word } = wordAtOffset(analysis.text, offset);
    if (!word || SQL_KEYWORDS.has(word.toUpperCase())) return null;
    const refs = analysis.references.get(word.toLowerCase()) || [];
    return {
      changes: {
        [analysis.uri]: refs.map((r) => ({ range: makeRange(analysis.offsets, r.start, r.end), newText: params.newName })),
      },
    };
  }

  function handleCodeAction(params) {
    const uri = params?.textDocument?.uri;
    const analysis = getAnalysis(uri);
    if (!analysis) return [];
    const actions = [];
    for (const d of params?.context?.diagnostics || []) {
      if (d.code === 'select_star' && d.data?.tableLower) {
        const tbl = analysis.fullSchema.get(d.data.tableLower);
        if (tbl && tbl.columns.size > 0) {
          const cols = [...tbl.columns.values()].map((c) => c.name).join(', ');
          actions.push({
            title: 'Expand SELECT * to columns of ' + tbl.name,
            kind: 'quickfix',
            isPreferred: true,
            edit: { changes: { [uri]: [{ range: d.range, newText: cols }] } },
          });
        }
      } else if (d.code === 'missing_where') {
        const pos = d.range.end;
        actions.push({
          title: 'Add WHERE condition guard',
          kind: 'quickfix',
          edit: {
            changes: {
              [uri]: [{ range: { start: pos, end: pos }, newText: ' WHERE id = /* condition */' }],
            },
          },
        });
      }
    }
    return actions;
  }

  function formatSqlText(text) {
    const tokens = tokenizeSql(text);
    const kwTransform = (kw) =>
      settings.keywordCase === 'lower'
        ? kw.toLowerCase()
        : settings.keywordCase === 'upper'
          ? kw.toUpperCase()
          : kw;
    const clauseBreaks = new Set(['SELECT', 'FROM', 'WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET', 'UNION', 'VALUES', 'SET', 'RETURNING', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'JOIN']);
    const unit = ' '.repeat(Math.max(2, settings.indentSize || 2));
    const lines = [];
    let cur = '';
    let parenDepth = 0;

    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.type === 'comment') {
        if (cur.trim()) {
          lines.push(unit.repeat(parenDepth) + cur.trim());
          cur = '';
        }
        lines.push(unit.repeat(parenDepth) + t.value.trim());
        continue;
      }
      if (t.type === 'keyword' && clauseBreaks.has(t.upper) && parenDepth === 0 && cur.trim()) {
        // Don't break inside LEFT JOIN / GROUP BY etc.
        const prev = tokens[i - 1]?.upper;
        if (!(t.upper === 'JOIN' && ['INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS'].includes(prev))) {
          lines.push(cur.trim());
          cur = '';
        }
      }
      const val = t.type === 'keyword' ? kwTransform(t.value) : t.value;
      if (t.value === '(') {
        cur = cur.trimEnd() + ' (';
        parenDepth++;
        if (tokens[i + 1]?.type === 'ident' || tokens[i + 1]?.type === 'keyword') {
          // Keep simple function calls inline if small
          let closeProbe = i + 1;
          let len = 0;
          let nested = 1;
          while (closeProbe < tokens.length && nested > 0 && len < 60) {
            if (tokens[closeProbe].value === '(') nested++;
            else if (tokens[closeProbe].value === ')') nested--;
            len += tokens[closeProbe].value.length + 1;
            closeProbe++;
          }
          if (nested === 0 && len < 45 && !tokens.slice(i + 1, closeProbe).some((x) => x.upper === 'SELECT' || x.upper === 'PRIMARY' || x.value === ',')) {
            // inline
          } else if (tokens[i + 1]?.type === 'ident' && tokens.slice(i + 1, closeProbe).some((x) => x.value === ',')) {
            // DDL multi-column break
            if (tokens.slice(Math.max(0, i - 4), i).some((x) => x.upper === 'TABLE')) {
              lines.push(unit.repeat(Math.max(0, parenDepth - 1)) + cur.trim());
              cur = '';
            }
          }
        }
        continue;
      }
      if (t.value === ')') {
        parenDepth = Math.max(0, parenDepth - 1);
        cur = cur.trimEnd() + ')';
        continue;
      }
      if (t.value === ';') {
        lines.push(unit.repeat(parenDepth) + cur.trim() + ';');
        lines.push('');
        cur = '';
        continue;
      }
      if (t.value === ',') {
        cur = cur.trimEnd() + ', ';
        if (parenDepth > 0 && tokens.slice(Math.max(0, i - 10), i).some((x) => ['INT', 'INTEGER', 'VARCHAR', 'TEXT', 'BIGINT', 'TIMESTAMP', 'UUID', 'BOOLEAN'].includes(x.upper))) {
          lines.push(unit.repeat(parenDepth) + cur.trim());
          cur = '';
        }
        continue;
      }
      if (t.value === '.') {
        cur = cur.trimEnd() + '.';
        continue;
      }
      const noSpaceBefore = cur.endsWith('(') || cur.endsWith('.');
      cur += (cur && !noSpaceBefore ? ' ' : '') + val;
    }
    if (cur.trim()) lines.push(unit.repeat(parenDepth) + cur.trim());
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  function handleInlayHints(params) {
    const analysis = getAnalysis(params?.textDocument?.uri);
    if (!analysis || !settings.inlayColumnTypes) return [];
    const hints = [];
    for (let i = 0; i < analysis.codeTokens.length - 2; i++) {
      if (analysis.codeTokens[i + 1].value === '.') {
        const rec = cleanIdent(analysis.codeTokens[i]).toLowerCase();
        const colTok = analysis.codeTokens[i + 2];
        const colLower = cleanIdent(colTok).toLowerCase();
        const tblName = analysis.aliases.get(rec)?.tableLower || rec;
        const col = analysis.fullSchema.get(tblName)?.columns.get(colLower);
        if (col && col.type && col.type !== 'ANY') {
          hints.push({
            position: offsetToPos(analysis.offsets, colTok.end),
            label: ': ' + col.type,
            kind: 1,
          });
        }
      }
    }
    return hints;
  }

  function applyConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    const flat = (k, fb) => (cfg[k] !== undefined ? cfg[k] : fb);
    settings = {
      dialect: flat('sql.dialect', settings.dialect),
      requireWhereOnWrite: flat('sql.lint.requireWhereOnWrite', true) !== false,
      warnSelectStar: flat('sql.lint.warnSelectStar', true) !== false,
      checkSchema: flat('sql.lint.checkSchema', true) !== false,
      keywordCase: flat('sql.format.keywordCase', 'upper'),
      indentSize: Number(flat('sql.format.indentSize', flat('editor.tabSize', 2))) || 2,
      inlayColumnTypes: flat('sql.inlayHints.columnTypes', true) !== false,
    };
  }

  self.onmessage = function (ev) {
    const msg = ev && ev.data;
    if (!msg || typeof msg !== 'object') return;
    const { id, method, params } = msg;

    try {
      if (method === 'initialize') {
        applyConfig(params?.initializationOptions);
        sendResult(id, {
          capabilities: {
            textDocumentSync: 1,
            completionProvider: { triggerCharacters: ['.', ' '] },
            hoverProvider: true,
            signatureHelpProvider: { triggerCharacters: ['(', ','] },
            definitionProvider: true,
            referencesProvider: true,
            documentHighlightProvider: true,
            documentSymbolProvider: true,
            renameProvider: true,
            foldingRangeProvider: true,
            codeActionProvider: { codeActionKinds: ['quickfix'] },
            documentFormattingProvider: true,
            inlayHintProvider: true,
          },
        });
        return;
      }
      if (method === 'initialized') return;
      if (method === 'shutdown') {
        if (id != null) sendResult(id, null);
        return;
      }
      if (method === 'exit') {
        self.close?.();
        return;
      }
      if (method === 'mscode/syncWorkspaceFiles') {
        for (const f of params?.files || []) {
          if (f?.uri && typeof f.text === 'string') workspaceDocs.set(f.uri, f.text);
        }
        return;
      }
      if (method === 'workspace/didChangeConfiguration') {
        applyConfig(params?.settings);
        for (const u of docs.keys()) analyzeAndPublish(u);
        return;
      }
      if (method === 'textDocument/didOpen') {
        const td = params?.textDocument;
        if (td?.uri) {
          docs.set(td.uri, { uri: td.uri, text: td.text || '', version: td.version || 1 });
          workspaceDocs.set(td.uri, td.text || '');
          analyzeAndPublish(td.uri);
        }
        return;
      }
      if (method === 'textDocument/didChange') {
        const uri = params?.textDocument?.uri;
        const changes = params?.contentChanges;
        if (uri && Array.isArray(changes) && changes.length) {
          const prev = docs.get(uri) || { uri, text: '', version: 1 };
          prev.text = changes[changes.length - 1].text;
          docs.set(uri, prev);
          workspaceDocs.set(uri, prev.text);
          analyzeAndPublish(uri);
        }
        return;
      }
      if (method === 'textDocument/didClose') {
        if (params?.textDocument?.uri) docs.delete(params.textDocument.uri);
        return;
      }
      if (id == null) return;

      switch (method) {
        case 'textDocument/completion':
          sendResult(id, handleCompletion(params));
          break;
        case 'textDocument/hover':
          sendResult(id, handleHover(params));
          break;
        case 'textDocument/signatureHelp':
          sendResult(id, handleSignatureHelp(params));
          break;
        case 'textDocument/definition':
          sendResult(id, handleDefinition(params));
          break;
        case 'textDocument/references':
          sendResult(id, handleReferences(params));
          break;
        case 'textDocument/documentHighlight':
          sendResult(id, handleDocumentHighlight(params));
          break;
        case 'textDocument/documentSymbol': {
          const an = getAnalysis(params?.textDocument?.uri);
          sendResult(id, an ? an.outlineTree : []);
          break;
        }
        case 'textDocument/rename':
          sendResult(id, handleRename(params));
          break;
        case 'textDocument/foldingRange': {
          const an = getAnalysis(params?.textDocument?.uri);
          sendResult(
            id,
            an
              ? an.blockRanges
                  .map((r) => ({
                    startLine: offsetToPos(an.offsets, r.start).line,
                    endLine: offsetToPos(an.offsets, r.end).line,
                  }))
                  .filter((r) => r.endLine > r.startLine)
              : [],
          );
          break;
        }
        case 'textDocument/codeAction':
          sendResult(id, handleCodeAction(params));
          break;
        case 'textDocument/formatting': {
          const doc = docs.get(params?.textDocument?.uri);
          if (!doc) {
            sendResult(id, []);
            break;
          }
          const formatted = formatSqlText(doc.text);
          if (formatted === doc.text) {
            sendResult(id, []);
            break;
          }
          const offsets = buildLineOffsets(doc.text);
          sendResult(id, [{ range: makeRange(offsets, 0, doc.text.length), newText: formatted }]);
          break;
        }
        case 'textDocument/inlayHint':
          sendResult(id, handleInlayHints(params));
          break;
        default:
          sendResult(id, null);
      }
    } catch (err) {
      if (id != null) sendError(id, -32603, err && err.message ? err.message : String(err));
    }
  };
}

export const SQL_WORKER_CODE = `(${sqlLspWorkerMain.toString()})();`;
