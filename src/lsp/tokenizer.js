// Lexical SQL tokenizer supporting ANSI quotes, MySQL backticks, comments, and multi-char operators.

export function createSqlTokenizer(constants) {
  'use strict';

  const { SQL_KEYWORDS } = constants;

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

  return { tokenizeSql };
}
