// SQL IntelliSense completion provider (schema columns, tables, CTEs, functions, types, keywords).

export function createCompletionProvider({ constants, textUtils }) {
  const { SQL_KEYWORDS, SQL_TYPES, SQL_FUNCTIONS } = constants;
  const { posToOffset } = textUtils;

  function handleCompletion(params, analysis, settings) {
    if (!analysis) return { isIncomplete: false, items: [] };
    if (params?.context?.triggerKind === 2 && params?.context?.triggerCharacter === ' ') {
      return { isIncomplete: false, items: [] };
    }

    const offset = posToOffset(analysis.offsets, analysis.text.length, params.position);
    const before = analysis.text.slice(0, offset);

    // Qualified alias.column or schema.table.column completion
    const dotMatch = before.match(/([A-Za-z_"`][A-Za-z0-9_$"`.]*)\.\s*([A-Za-z0-9_$]*)$/);
    if (dotMatch) {
      const rawRec = dotMatch[1].replace(/["`]/g, '').toLowerCase();
      const shortRec = rawRec.includes('.') ? rawRec.split('.').pop() : rawRec;
      const targetTable =
        analysis.aliases.get(rawRec)?.tableLower ||
        analysis.aliases.get(shortRec)?.tableLower ||
        shortRec;
      const tbl = analysis.fullSchema.get(targetTable);
      if (tbl) {
        const items = [];
        for (const col of tbl.columns.values()) {
          items.push({
            label: col.name,
            kind: 5,
            detail: tbl.name + '.' + col.name + ' : ' + col.type,
            documentation: col.pk ? 'PRIMARY KEY' : col.nullable ? 'NULLABLE' : 'NOT NULL',
            sortText: '0_' + col.name.toLowerCase(),
            filterText: col.name,
          });
        }
        return { isIncomplete: false, items };
      }
    }

    const beforeNoPrefix = before.replace(/[A-Za-z0-9_$]*$/, '').trimEnd();
    const prevWordMatch = beforeNoPrefix.match(/([A-Za-z_][A-Za-z0-9_]*)$/);
    const prevUpper = prevWordMatch ? prevWordMatch[1].toUpperCase() : '';
    const expectsTable = ['FROM', 'JOIN', 'INTO', 'UPDATE', 'TABLE', 'VIEW', 'TRUNCATE', 'REFERENCES'].includes(prevUpper);

    const items = [];
    const seen = new Set();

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
          sortText: (expectsTable ? '2_col_' : '0_col_') + col.name.toLowerCase(),
          filterText: col.name,
        });
      }
    }

    for (const tbl of analysis.fullSchema.values()) {
      if (seen.has('tbl:' + tbl.name.toLowerCase())) continue;
      seen.add('tbl:' + tbl.name.toLowerCase());
      items.push({
        label: tbl.name,
        kind: tbl.kind === 'view' ? 11 : 7,
        detail: tbl.kind.toUpperCase() + ' (' + tbl.columns.size + ' columns)',
        sortText: (expectsTable ? '0_tbl_' : '1_tbl_') + tbl.name.toLowerCase(),
        filterText: tbl.name,
      });
    }

    for (const [fnName, fnInfo] of Object.entries(SQL_FUNCTIONS)) {
      items.push({
        label: fnName,
        kind: 3,
        detail: fnInfo.sig,
        documentation: { kind: 'markdown', value: fnInfo.doc },
        insertText: fnName + '($1)',
        insertTextFormat: 2,
        sortText: '3_fn_' + fnName.toLowerCase(),
        filterText: fnName + ' ' + fnName.toLowerCase(),
      });
    }

    for (const typ of SQL_TYPES) {
      items.push({
        label: typ,
        kind: 25,
        detail: 'SQL Data Type',
        sortText: '4_type_' + typ.toLowerCase(),
        filterText: typ + ' ' + typ.toLowerCase(),
      });
    }

    for (const kw of SQL_KEYWORDS) {
      const label = settings.keywordCase === 'lower' ? kw.toLowerCase() : kw;
      items.push({
        label,
        kind: 14,
        detail: 'SQL Keyword',
        sortText: '5_kw_' + kw.toLowerCase(),
        filterText: kw + ' ' + kw.toLowerCase(),
      });
    }

    return { isIncomplete: false, items };
  }

  return { handleCompletion };
}
