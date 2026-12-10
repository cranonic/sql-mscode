// SQL diagnostics, outline symbols, alias mapping, identifier references, and block folding analyzer.

export function createSqlAnalyzer({ constants, textUtils, tokenizer, schema }) {
  const { SQL_KEYWORDS, STATEMENT_STARTERS, CLAUSE_KEYWORDS, TABLE_CTX_KW } = constants;
  const {
    buildLineOffsets,
    makeRange,
    suggestStarterKeyword,
    cleanIdent,
    isIdentTok,
    countTupleElements,
  } = textUtils;
  const { tokenizeSql } = tokenizer;
  const { extractSchemaFromTokens, getMergedSchema } = schema;

  function analyzeSql(uri, text, ctx) {
    const { settings, workspaceDocs, extraSchemaTables } = ctx;
    const offsets = buildLineOffsets(text);
    const allTokens = tokenizeSql(text);
    const codeTokens = allTokens.filter((t) => t.type !== 'comment');
    const localTables = extractSchemaFromTokens(uri, text, allTokens, offsets);
    const diagnostics = [];
    const outlineTree = [];
    const aliases = new Map();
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
      if (isIdentTok(tok)) {
        const key = cleanIdent(tok).toLowerCase();
        if (!references.has(key)) references.set(key, []);
        references.get(key).push({ start: tok.start, end: tok.end, raw: cleanIdent(tok) });
      }
    }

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

    for (const tbl of localTables.values()) {
      for (const dup of tbl.duplicateCols || []) {
        diagnostics.push({
          severity: 2,
          source: 'sql',
          code: 'duplicate_column',
          message: "Duplicate column '" + dup.name + "' in table '" + tbl.name + "'.",
          range: makeRange(offsets, dup.start, dup.end),
        });
      }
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

    for (let i = 0; i < codeTokens.length - 1; i++) {
      const kw = codeTokens[i].upper;
      if (kw === 'FROM' || kw === 'JOIN' || kw === 'UPDATE' || kw === 'INTO') {
        let tblIdx = i + 1;
        if (!isIdentTok(codeTokens[tblIdx])) continue;
        if (codeTokens[tblIdx + 1]?.value === '.' && isIdentTok(codeTokens[tblIdx + 2])) {
          tblIdx += 2;
        }
        const tblTok = codeTokens[tblIdx];
        const tblName = cleanIdent(tblTok).toLowerCase();
        aliases.set(tblName, { tableLower: tblName, start: tblTok.start, end: tblTok.end });
        let ai = tblIdx + 1;
        if (codeTokens[ai]?.upper === 'AS') ai++;
        const alTok = codeTokens[ai];
        if (alTok && isIdentTok(alTok) && !SQL_KEYWORDS.has(alTok.upper)) {
          aliases.set(cleanIdent(alTok).toLowerCase(), {
            tableLower: tblName,
            start: alTok.start,
            end: alTok.end,
          });
        }
      }
    }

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

    const fullSchema = getMergedSchema(uri, localTables, workspaceDocs, extraSchemaTables);

    for (const stmt of stmts) {
      if (!stmt.length) continue;
      const head = stmt[0].upper;

      if (!STATEMENT_STARTERS.has(head)) {
        const suggestion = suggestStarterKeyword(head);
        diagnostics.push({
          severity: 1,
          source: 'sql',
          code: 'invalid_statement',
          data: suggestion ? { suggestion } : undefined,
          message: suggestion
            ? "Unexpected token '" + stmt[0].value + "'. Did you mean " + suggestion + '?'
            : "Unexpected token '" + stmt[0].value + "' at start of SQL statement.",
          range: makeRange(offsets, stmt[0].start, stmt[0].end),
        });
      }

      let inSetAssign = false;
      for (let ti = 0; ti < stmt.length; ti++) {
        const cur = stmt[ti];
        const next = stmt[ti + 1];
        const next2 = stmt[ti + 2];

        if (cur.upper === 'SET') inSetAssign = true;
        if (cur.upper === 'WHERE' || cur.upper === 'ON' || cur.upper === 'HAVING' || cur.upper === 'FROM') {
          inSetAssign = false;
        }

        if (cur.value === ',') {
          if (!next) {
            diagnostics.push({
              severity: 1,
              source: 'sql',
              code: 'trailing_comma',
              message: 'Trailing comma at end of SQL clause.',
              range: makeRange(offsets, cur.start, cur.end),
            });
          } else if (next.value === ')' || CLAUSE_KEYWORDS.has(next.upper)) {
            diagnostics.push({
              severity: 1,
              source: 'sql',
              code: 'trailing_comma',
              message: "Unexpected trailing ',' before '" + next.value + "'.",
              range: makeRange(offsets, cur.start, cur.end),
            });
          }
        }

        if (cur.upper === 'IN' && next?.value === '(' && next2?.value === ')') {
          diagnostics.push({
            severity: 1,
            source: 'sql',
            code: 'empty_in_list',
            message: 'IN () list cannot be empty.',
            range: makeRange(offsets, cur.start, next2.end),
          });
        }

        if (!inSetAssign && (cur.value === '=' || cur.value === '!=' || cur.value === '<>') && next?.upper === 'NULL') {
          const replacement = cur.value === '=' ? 'IS NULL' : 'IS NOT NULL';
          diagnostics.push({
            severity: 2,
            source: 'sql',
            code: 'null_comparison',
            data: { replacement },
            message: "Use '" + replacement + "' instead of '" + cur.value + " NULL' in SQL.",
            range: makeRange(offsets, cur.start, next.end),
          });
        }

        if (settings.dialect === 'postgresql') {
          if (cur.upper === 'AUTO_INCREMENT' || cur.upper === 'AUTOINCREMENT') {
            diagnostics.push({
              severity: 2,
              source: 'sql',
              code: 'dialect_mismatch',
              message: "'" + cur.value + "' is not PostgreSQL syntax; use SERIAL or GENERATED ALWAYS AS IDENTITY.",
              range: makeRange(offsets, cur.start, cur.end),
            });
          }
        } else if (settings.dialect === 'sqlite') {
          if (cur.upper === 'SERIAL' || cur.upper === 'BIGSERIAL' || cur.upper === 'AUTO_INCREMENT') {
            diagnostics.push({
              severity: 2,
              source: 'sql',
              code: 'dialect_mismatch',
              message: "'" + cur.value + "' is not SQLite syntax; use INTEGER PRIMARY KEY AUTOINCREMENT.",
              range: makeRange(offsets, cur.start, cur.end),
            });
          }
        } else if (settings.dialect === 'mysql') {
          if (cur.upper === 'AUTOINCREMENT') {
            diagnostics.push({
              severity: 2,
              source: 'sql',
              code: 'dialect_mismatch',
              message: "Use 'AUTO_INCREMENT' in MySQL instead of 'AUTOINCREMENT'.",
              range: makeRange(offsets, cur.start, cur.end),
            });
          } else if (cur.upper === 'ILIKE') {
            diagnostics.push({
              severity: 3,
              source: 'sql',
              code: 'dialect_mismatch',
              message: 'ILIKE is PostgreSQL-specific; in MySQL use LIKE.',
              range: makeRange(offsets, cur.start, cur.end),
            });
          }
        }
      }

      for (let ti = 0; ti < stmt.length; ti++) {
        const u = stmt[ti].upper;
        const nxt = stmt[ti + 1];
        if (u === 'FROM' || u === 'WHERE' || u === 'JOIN') {
          const isBadFollow =
            !nxt ||
            (u === 'FROM' && ['WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'UNION'].includes(nxt.upper)) ||
            (u === 'WHERE' && ['GROUP', 'HAVING', 'ORDER', 'LIMIT', 'UNION', 'RETURNING'].includes(nxt.upper)) ||
            (u === 'JOIN' && ['WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'ON', 'USING'].includes(nxt.upper));
          if (isBadFollow) {
            diagnostics.push({
              severity: 1,
              source: 'sql',
              code: 'incomplete_clause',
              message: 'Incomplete ' + u + ' clause: expected identifier or expression.',
              range: makeRange(offsets, stmt[ti].start, stmt[ti].end),
            });
          }
        }
      }

      if (head === 'SELECT' && settings.warnSelectStar) {
        const fromPos = stmt.findIndex((x) => x.upper === 'FROM');
        const starIdx = stmt.findIndex(
          (x, idx) => x.value === '*' && (fromPos === -1 || idx < fromPos) && (idx === 0 || stmt[idx - 1].value !== '('),
        );
        if (starIdx !== -1) {
          let tblIdx = fromPos !== -1 ? fromPos + 1 : -1;
          if (tblIdx !== -1 && stmt[tblIdx + 1]?.value === '.' && isIdentTok(stmt[tblIdx + 2])) tblIdx += 2;
          const fromTblTok = tblIdx !== -1 ? stmt[tblIdx] : null;
          const tblName = fromTblTok && isIdentTok(fromTblTok) ? cleanIdent(fromTblTok).toLowerCase() : '';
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

      if (head === 'INSERT' && stmt[1]?.upper === 'INTO' && isIdentTok(stmt[2])) {
        let p = 3;
        if (stmt[3]?.value === '.' && isIdentTok(stmt[4])) p = 5;
        if (stmt[p]?.value === '(') {
          let colClose = p + 1;
          let depth = 1;
          while (colClose < stmt.length && depth > 0) {
            if (stmt[colClose].value === '(') depth++;
            else if (stmt[colClose].value === ')') depth--;
            colClose++;
          }
          if (depth === 0) {
            const colCount = countTupleElements(stmt.slice(p + 1, colClose - 1));
            if (stmt[colClose]?.upper === 'VALUES' && stmt[colClose + 1]?.value === '(') {
              let valClose = colClose + 2;
              let vDepth = 1;
              while (valClose < stmt.length && vDepth > 0) {
                if (stmt[valClose].value === '(') vDepth++;
                else if (stmt[valClose].value === ')') vDepth--;
                valClose++;
              }
              if (vDepth === 0) {
                const valCount = countTupleElements(stmt.slice(colClose + 2, valClose - 1));
                if (colCount > 0 && valCount !== colCount) {
                  diagnostics.push({
                    severity: 1,
                    source: 'sql',
                    code: 'insert_column_mismatch',
                    message: 'INSERT has ' + colCount + ' column(s) but ' + valCount + ' value(s) in VALUES (...).',
                    range: makeRange(offsets, stmt[colClose + 1].start, stmt[valClose - 1].end),
                  });
                }
              }
            }
          }
        }
      }

      if (settings.checkSchema && fullSchema.size > 0) {
        for (let ti = 0; ti < stmt.length - 1; ti++) {
          const kw = stmt[ti].upper;
          if (kw === 'FROM' || kw === 'JOIN' || kw === 'UPDATE' || (kw === 'INTO' && stmt[ti - 1]?.upper === 'INSERT')) {
            let tblIdx = ti + 1;
            if (!isIdentTok(stmt[tblIdx])) continue;
            if (stmt[tblIdx + 1]?.value === '.' && isIdentTok(stmt[tblIdx + 2])) tblIdx += 2;
            const nextVal = stmt[tblIdx + 1]?.value;
            if ((kw === 'FROM' || kw === 'JOIN') && nextVal === '(') continue;
            const tblTok = stmt[tblIdx];
            const tblKey = cleanIdent(tblTok).toLowerCase();
            if (!fullSchema.has(tblKey) && !aliases.has(tblKey)) {
              diagnostics.push({
                severity: 2,
                source: 'sql',
                code: 'unknown_table',
                message: "Table or view '" + cleanIdent(tblTok) + "' was not found in schema.",
                range: makeRange(offsets, tblTok.start, tblTok.end),
              });
            }
          }
        }

        for (let ti = 0; ti < stmt.length - 2; ti++) {
          if (stmt[ti + 1].value === '.' && isIdentTok(stmt[ti]) && isIdentTok(stmt[ti + 2])) {
            if (ti > 0 && TABLE_CTX_KW.has(stmt[ti - 1].upper)) continue;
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

  return { analyzeSql };
}
