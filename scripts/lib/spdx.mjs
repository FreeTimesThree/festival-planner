// Minimal SPDX expression evaluator: ids, AND, OR, parentheses (AND binds stronger).
// Anything unparseable (WITH, unknown, empty) counts as not allowed.

function tokenize(expression) {
  const tokens = expression.match(/\(|\)|[^\s()]+/g);
  return tokens ?? [];
}

export function isSpdxAllowed(expression, allowlist) {
  if (typeof expression !== 'string') {
    return false;
  }
  const allowed = new Set(allowlist);
  const tokens = tokenize(expression.trim());
  if (tokens.length === 0) {
    return false;
  }
  let pos = 0;

  const fail = () => {
    throw new Error('parse error');
  };

  function parseOr() {
    let result = parseAnd();
    while (tokens[pos] === 'OR') {
      pos++;
      const right = parseAnd();
      result = result || right;
    }
    return result;
  }

  function parseAnd() {
    let result = parseAtom();
    while (tokens[pos] === 'AND') {
      pos++;
      const right = parseAtom();
      result = result && right;
    }
    return result;
  }

  function parseAtom() {
    const token = tokens[pos];
    if (token === undefined) {
      return fail();
    }
    if (token === '(') {
      pos++;
      const result = parseOr();
      if (tokens[pos] !== ')') {
        return fail();
      }
      pos++;
      return result;
    }
    if (token === ')' || token === 'AND' || token === 'OR' || token === 'WITH') {
      return fail();
    }
    pos++;
    if (tokens[pos] === 'WITH') {
      return fail();
    }
    return allowed.has(token);
  }

  try {
    const result = parseOr();
    return pos === tokens.length ? result : false;
  }
  catch {
    return false;
  }
}
