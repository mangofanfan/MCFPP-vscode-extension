/** start is the UTF-16 offset of the first command character on the source line. */
export interface CommandLine {
  line: number;
  start: number;
  text: string;
  prefix?: string;
  continues?: boolean;
}

export function commandLines(
  lines: readonly string[],
  vanilla: boolean,
): Map<number, CommandLine> {
  const result = new Map<number, CommandLine>();
  const scopes: ("code" | "command")[] = ["code"];
  let multilineString = false;
  let prefix = "";
  for (let line = 0; line < lines.length; line++) {
    const source = lines[line];
    const first = source.search(/\S/);
    const start = first >= 0 ? first : source.length;
    const text = source.slice(start);
    const inCommandBlock = scopes[scopes.length - 1] === "command";
    let cursor = start;
    if (vanilla) {
      if (!prefix && text.startsWith("#")) continue;
      const continues = text.trimEnd().endsWith("\\");
      result.set(line, { line, start, text, prefix, continues });
      prefix = continues ? prefix + text.trimEnd().slice(0, -1) : "";
      continue;
    }
    if (inCommandBlock) {
      if (text.startsWith("}")) {
        scopes.pop();
        cursor++;
      } else if (text.startsWith("/")) {
        // Within /{ ... }, slash introduces an ordinary MCFPP statement.
        cursor++;
      } else {
        if (!text.startsWith("#")) result.set(line, { line, start, text });
        continue;
      }
    } else if (
      !multilineString &&
      text.startsWith("/") &&
      !/^\/[/{]/.test(text)
    ) {
      result.set(line, { line, start: start + 1, text: text.slice(1) });
      continue;
    }
    // Only MCFPP delimiters affect the stack. SNBT and interpolation on a command line stay opaque.
    while (cursor < source.length) {
      if (multilineString) {
        const close = source.indexOf('"""', cursor);
        if (close < 0) break;
        multilineString = false;
        cursor = close + 3;
      } else if (source.startsWith("//", cursor)) break;
      else if (source.startsWith('"""', cursor)) {
        multilineString = true;
        cursor += 3;
      } else if (source[cursor] === '"' || source[cursor] === "'") {
        const quote = source[cursor++];
        while (cursor < source.length) {
          const ch = source[cursor++];
          if (ch === "\\") cursor++;
          else if (ch === quote) break;
        }
      } else if (source.startsWith("/{", cursor)) {
        scopes.push("command");
        cursor += 2;
      } else {
        const ch = source[cursor++];
        if (ch === "{") scopes.push("code");
        else if (ch === "}" && scopes.length > 1) scopes.pop();
      }
    }
  }
  return result;
}
