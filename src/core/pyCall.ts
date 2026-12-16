/**
 * Where the call the cursor is in opens: the index of its `(`, or null when the
 * cursor isn't inside a call's parentheses (a tuple, a list, a dict or none).
 * A bracket inside an argument (`f([1, 2], `) is stepped over. Strings and
 * comments aren't skipped: good enough to decide where a hint goes.
 */
export function openCallAt(text: string, pos: number): number | null {
  let depth = 0;
  for (let i = pos - 1; i >= 0 && i >= pos - 4000; i--) {
    const ch = text[i];
    if (ch === ")" || ch === "]" || ch === "}") depth++;
    else if (ch === "(" || ch === "[" || ch === "{") {
      if (depth) {
        depth--;
        continue;
      }
      if (ch !== "(") continue;
      return /[A-Za-z_][\w.]*\s*$/.test(text.slice(Math.max(0, i - 200), i)) ? i : null;
    }
  }
  return null;
}
