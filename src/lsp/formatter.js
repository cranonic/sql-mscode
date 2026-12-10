// SQL document formatter shared between the LSP engine and editor command palette.

export function createSqlFormatter({ constants, tokenizer }) {
  const { FORMAT_CLAUSE_BREAKS } = constants;
  const { tokenizeSql } = tokenizer;

  function formatSqlText(text, keywordCase = 'upper', indentSize = 2) {
    const tokens = tokenizeSql(text);
    const kwTransform = (kw) =>
      keywordCase === 'lower'
        ? kw.toLowerCase()
        : keywordCase === 'upper'
          ? kw.toUpperCase()
          : kw;
    const unit = ' '.repeat(Math.max(2, Number(indentSize) || 2));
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
      if (t.type === 'keyword' && FORMAT_CLAUSE_BREAKS.has(t.upper) && parenDepth === 0 && cur.trim()) {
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
          let closeProbe = i + 1;
          let len = 0;
          let nested = 1;
          while (closeProbe < tokens.length && nested > 0 && len < 60) {
            if (tokens[closeProbe].value === '(') nested++;
            else if (tokens[closeProbe].value === ')') nested--;
            len += tokens[closeProbe].value.length + 1;
            closeProbe++;
          }
          if (!(nested === 0 && len < 45 && !tokens.slice(i + 1, closeProbe).some((x) => x.upper === 'SELECT' || x.upper === 'PRIMARY' || x.value === ','))) {
            if (tokens[i + 1]?.type === 'ident' && tokens.slice(i + 1, closeProbe).some((x) => x.value === ',')) {
              if (tokens.slice(Math.max(0, i - 4), i).some((x) => x.upper === 'TABLE')) {
                lines.push(unit.repeat(Math.max(0, parenDepth - 1)) + cur.trim());
                cur = '';
              }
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
        if (parenDepth > 0 && tokens.slice(Math.max(0, i - 10), i).some((x) => ['INT', 'INTEGER', 'VARCHAR', 'TEXT', 'BIGINT', 'TIMESTAMP', 'UUID', 'BOOLEAN', 'SERIAL'].includes(x.upper))) {
          lines.push(unit.repeat(parenDepth) + cur.trim());
          cur = '';
        }
        continue;
      }
      if (t.value === '.') {
        cur = cur.trimEnd() + '.';
        continue;
      }
      const noSpaceBefore = cur.endsWith('(') || cur.endsWith('.') || cur.endsWith('::') || val === '::';
      cur += (cur && !noSpaceBefore ? ' ' : '') + val;
    }
    if (cur.trim()) lines.push(unit.repeat(parenDepth) + cur.trim());
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  return { formatSqlText };
}
