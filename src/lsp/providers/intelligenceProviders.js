// SQL hover, signature help, definition, references, highlights, rename, code actions, and inlay hints.

export function createIntelligenceProviders({ constants, textUtils }) {
  const { SQL_KEYWORDS, SQL_FUNCTIONS } = constants;
  const { offsetToPos, posToOffset, makeRange, wordAtOffset, cleanIdent } = textUtils;

  function handleHover(params, analysis, settings) {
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

  function handleSignatureHelp(params, analysis) {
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

  function handleDefinition(params, analysis) {
    if (!analysis) return null;
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const { word } = wordAtOffset(analysis.text, offset);
    if (!word) return null;
    const lower = word.toLowerCase();
    const tblKey = analysis.aliases.get(lower)?.tableLower || lower;
    const tbl = analysis.fullSchema.get(tblKey);
    if (tbl && tbl.uri && tbl.range) return { uri: tbl.uri, range: tbl.range };
    return null;
  }

  function handleReferences(params, analysis) {
    if (!analysis) return [];
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const { word } = wordAtOffset(analysis.text, offset);
    if (!word) return [];
    const refs = analysis.references.get(word.toLowerCase()) || [];
    return refs.map((r) => ({ uri: analysis.uri, range: makeRange(analysis.offsets, r.start, r.end) }));
  }

  function handleDocumentHighlight(params, analysis) {
    if (!analysis) return [];
    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const { word } = wordAtOffset(analysis.text, offset);
    if (!word) return [];
    return (analysis.references.get(word.toLowerCase()) || []).map((r) => ({
      range: makeRange(analysis.offsets, r.start, r.end),
      kind: 1,
    }));
  }

  function handleRename(params, analysis) {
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

  function handleCodeAction(params, analysis) {
    const uri = params?.textDocument?.uri;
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
      } else if (d.code === 'null_comparison' && d.data?.replacement) {
        actions.push({
          title: 'Replace with ' + d.data.replacement,
          kind: 'quickfix',
          isPreferred: true,
          edit: { changes: { [uri]: [{ range: d.range, newText: d.data.replacement }] } },
        });
      } else if (d.code === 'invalid_statement' && d.data?.suggestion) {
        actions.push({
          title: 'Change to ' + d.data.suggestion,
          kind: 'quickfix',
          isPreferred: true,
          edit: { changes: { [uri]: [{ range: d.range, newText: d.data.suggestion }] } },
        });
      }
    }
    return actions;
  }

  function handleInlayHints(_params, analysis, settings) {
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

  return {
    handleHover,
    handleSignatureHelp,
    handleDefinition,
    handleReferences,
    handleDocumentHighlight,
    handleRename,
    handleCodeAction,
    handleInlayHints,
  };
}
