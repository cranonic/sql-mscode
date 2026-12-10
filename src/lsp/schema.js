// Extracts CREATE TABLE, VIEW, ALTER TABLE, and WITH CTE schemas across open & workspace SQL files.

export function createSqlSchema({ textUtils, tokenizer }) {
  const { buildLineOffsets, makeRange, cleanIdent, isIdentTok } = textUtils;
  const { tokenizeSql } = tokenizer;

  function extractSchemaFromTokens(uri, _text, tokens, offsets) {
    const tables = new Map();
    const code = tokens.filter((t) => t.type !== 'comment');
    const parens = new Map();
    const stack = [];
    for (let i = 0; i < code.length; i++) {
      if (code[i].value === '(') stack.push(i);
      else if (code[i].value === ')' && stack.length) parens.set(stack.pop(), i);
    }

    for (let i = 0; i < code.length; i++) {
      const t = code[i];
      if (t.upper === 'CREATE') {
        let j = i + 1;
        while (j < code.length && ['OR', 'REPLACE', 'TEMP', 'TEMPORARY', 'MATERIALIZED'].includes(code[j].upper)) j++;
        const objKind = code[j]?.upper;
        if (objKind === 'TABLE' || objKind === 'VIEW') {
          j++;
          if (code[j]?.upper === 'IF' && code[j + 1]?.upper === 'NOT' && code[j + 2]?.upper === 'EXISTS') j += 3;
          let nameTok = code[j];
          if (code[j + 1]?.value === '.' && code[j + 2]) {
            j += 2;
            nameTok = code[j];
          }
          if (nameTok) {
            const tblName = cleanIdent(nameTok);
            const tblKey = tblName.toLowerCase();
            const cols = new Map();
            const duplicateCols = [];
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
                if (slice.length >= 2 && !['PRIMARY', 'FOREIGN', 'UNIQUE', 'CONSTRAINT', 'CHECK', 'INDEX', 'KEY'].includes(slice[0].upper)) {
                  const colName = cleanIdent(slice[0]);
                  const colKey = colName.toLowerCase();
                  if (cols.has(colKey)) {
                    duplicateCols.push({ name: colName, start: slice[0].start, end: slice[0].end });
                  }
                  const typeParts = [];
                  let ti = 1;
                  while (ti < slice.length) {
                    const u = slice[ti].upper;
                    if (['NOT', 'NULL', 'PRIMARY', 'KEY', 'UNIQUE', 'DEFAULT', 'REFERENCES', 'CHECK', 'AUTO_INCREMENT', 'AUTOINCREMENT', 'GENERATED', 'CONSTRAINT', 'COMMENT'].includes(u)) break;
                    typeParts.push(slice[ti].value);
                    ti++;
                  }
                  const upperRest = slice.map((x) => x.upper).join(' ');
                  cols.set(colKey, {
                    name: colName,
                    type: typeParts.join('') || 'ANY',
                    pk: upperRest.includes('PRIMARY KEY'),
                    nullable: !upperRest.includes('NOT NULL') && !upperRest.includes('PRIMARY KEY'),
                    start: slice[0].start,
                    end: slice[0].end,
                  });
                }
                k++;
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
              duplicateCols,
            });
          }
        }
      }

      if (t.upper === 'ALTER' && code[i + 1]?.upper === 'TABLE' && code[i + 2]) {
        let j = i + 2;
        if (code[j + 1]?.value === '.' && code[j + 2]) j += 2;
        const tblTok = code[j];
        const tblKey = cleanIdent(tblTok).toLowerCase();
        const tbl = tables.get(tblKey);
        if (tbl && code[j + 1]?.upper === 'ADD') {
          let ci = j + 2;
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

      if (t.upper === 'WITH') {
        let wi = i + 1;
        if (code[wi]?.upper === 'RECURSIVE') wi++;
        while (wi < code.length) {
          const cteTok = code[wi];
          if (!isIdentTok(cteTok)) break;
          const cteName = cleanIdent(cteTok);
          let asi = wi + 1;
          while (asi < code.length && code[asi].upper !== 'AS' && code[asi].value !== ';') asi++;
          if (code[asi]?.upper === 'AS' && code[asi + 1]?.value === '(' && parens.has(asi + 1)) {
            const cOpen = asi + 1;
            const cClose = parens.get(cOpen);
            const cteCols = new Map();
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

  function getMergedSchema(activeUri, localTables, workspaceDocs, extraSchemaTables) {
    const merged = new Map();
    for (const [k, v] of extraSchemaTables.entries()) {
      merged.set(k, v);
    }
    for (const [wsUri, wsText] of workspaceDocs.entries()) {
      if (wsUri === activeUri) continue;
      const wsOff = buildLineOffsets(wsText);
      const wsToks = tokenizeSql(wsText);
      const wsTbls = extractSchemaFromTokens(wsUri, wsText, wsToks, wsOff);
      for (const [k, v] of wsTbls.entries()) merged.set(k, v);
    }
    for (const [k, v] of localTables.entries()) merged.set(k, v);
    return merged;
  }

  return { extractSchemaFromTokens, getMergedSchema };
}
