import { tokenize } from "./linter/lexer.mjs";
import { importSignature } from "./linter/lint.mjs";

/** Sort adjacent, complete top-level imports. Offsets are UTF-16 positions in the original source. */
export function organizeImportEdits(source) {
  const edits = [];
  const block = [];
  function flush() {
    if (block.length > 1) {
      const unique = new Map();
      for (const entry of block) {
        if (!unique.has(entry.signature))
          unique.set(entry.signature, entry.text);
      }
      const sorted = [...unique.keys()]
        .sort()
        .map(
          (key, index) =>
            (index === 0 ? "" : block[index - 1].newline) + unique.get(key),
        )
        .join("");
      const start = block[0].start;
      const end = block.at(-1).end;
      if (sorted !== source.slice(start, end))
        edits.push({ start, end, text: sorted });
    }
    block.length = 0;
  }

  let start = 0;
  let depth = 0;
  let attachedComment = false;
  let line = [];
  function finishLine(end, newline) {
    if (line.at(-1)?.text === ";") line.pop();
    const signature =
      depth === 0 && !attachedComment ? importSignature(line) : null;
    if (signature)
      block.push({
        signature,
        start,
        end,
        text: source.slice(start, end),
        newline,
      });
    else flush();
    // Keep a standalone comment attached to the following import in its original position.
    attachedComment =
      line.length === 1 && ["comment", "doc-comment"].includes(line[0].kind);
    for (const token of line) {
      if (["(", "[", "{", "/{"].includes(token.text)) depth++;
      if ([")", "]", "}"].includes(token.text)) depth = Math.max(0, depth - 1);
    }
    line = [];
    start = end + newline.length;
  }
  // The scanner's version preprocessor uses LF; lone CR can be normalized without shifting offsets.
  for (const token of tokenize(source.replace(/\r(?!\n)/g, "\n")).tokens) {
    if (token.kind === "newline")
      finishLine(token.start, source.slice(token.start, token.end));
    else if (token.kind !== "whitespace") line.push(token);
  }
  finishLine(source.length, "");
  flush();
  return edits;
}
