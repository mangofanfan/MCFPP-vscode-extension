/** A complete import, including nested types, aliases, and explicit sources. */
export function importSignature(tokens) {
  let cursor = 0;
  const identifier = (token) => token?.kind === "identifier";
  const segment = (token) => identifier(token) || token?.text === "entity";
  if (tokens[cursor++]?.text !== "import" || !segment(tokens[cursor++]))
    return null;
  while (tokens[cursor]?.text === ".") {
    cursor++;
    if (!segment(tokens[cursor++])) return null;
  }
  if (tokens[cursor++]?.text !== ":") return null;
  const target = tokens[cursor++];
  if (target?.text !== "*") {
    if (!identifier(target) && target?.text !== "map") return null;
    while (tokens[cursor]?.text === ".") {
      cursor++;
      if (!identifier(tokens[cursor++])) return null;
    }
  }
  for (const suffix of ["as", "from"]) {
    if (tokens[cursor]?.text !== suffix) continue;
    cursor++;
    if (!identifier(tokens[cursor++])) return null;
  }
  return cursor === tokens.length
    ? JSON.stringify(tokens.map((token) => token.text))
    : null;
}
