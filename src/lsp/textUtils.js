// Text offset/position helpers, identifier utilities, and Levenshtein keyword suggestions.

export function createSqlTextUtils(constants) {
  'use strict';

  const { STATEMENT_STARTERS } = constants;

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

  function wordAtOffset(text, offset) {
    let start = offset;
    let end = offset;
    while (start > 0 && /[A-Za-z0-9_$]/.test(text[start - 1])) start--;
    while (end < text.length && /[A-Za-z0-9_$]/.test(text[end])) end++;
    return { word: text.slice(start, end), start, end };
  }

  function editDistance(a, b) {
    const la = a.length;
    const lb = b.length;
    if (Math.abs(la - lb) > 3) return 99;
    const dp = Array.from({ length: la + 1 }, () => new Array(lb + 1).fill(0));
    for (let i = 0; i <= la; i++) dp[i][0] = i;
    for (let j = 0; j <= lb; j++) dp[0][j] = j;
    for (let i = 1; i <= la; i++) {
      for (let j = 1; j <= lb; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      }
    }
    return dp[la][lb];
  }

  function suggestStarterKeyword(upperIdent) {
    if (!upperIdent || upperIdent.length < 3) return null;
    let best = null;
    let bestDist = 3;
    for (const kw of STATEMENT_STARTERS) {
      const dist = editDistance(upperIdent, kw);
      if (dist < bestDist) {
        bestDist = dist;
        best = kw;
      }
    }
    return best;
  }

  function cleanIdent(tok) {
    if (!tok) return '';
    if (tok.type === 'quotedIdent') return tok.value.slice(1, -1);
    return tok.value;
  }

  function isIdentTok(tok) {
    return !!tok && (tok.type === 'ident' || tok.type === 'quotedIdent');
  }

  function countTupleElements(tokensSlice) {
    if (!tokensSlice.length) return 0;
    let count = 1;
    let depth = 0;
    for (const t of tokensSlice) {
      if (t.value === '(') depth++;
      else if (t.value === ')') depth = Math.max(0, depth - 1);
      else if (t.value === ',' && depth === 0) count++;
    }
    return count;
  }

  return {
    buildLineOffsets,
    offsetToPos,
    posToOffset,
    makeRange,
    wordAtOffset,
    editDistance,
    suggestStarterKeyword,
    cleanIdent,
    isIdentTok,
    countTupleElements,
  };
}
