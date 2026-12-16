/**
 * Keeping the raw YAML and the blocks in step: which top-level blocks a YAML
 * edit changed, and where YAML errors are.
 */
import { parseDocument } from "yaml";
import type { EditorBlock } from "./yamlDoc";

export interface BlockPatch {
  /** Index of the first top-level block that changed */
  start: number;
  /** How many of the old blocks it replaces */
  remove: number;
  insert: EditorBlock[];
}

// Blocks from the editor carry their id; blocks read from YAML don't. An id is not content.
const withoutId = (b: EditorBlock) => JSON.stringify(b, (k, v) => (k === "id" ? undefined : v));
const same = (a: EditorBlock, b: EditorBlock) => withoutId(a) === withoutId(b);

/**
 * The smallest run of top-level blocks to replace to turn 'old' into 'next':
 * the common head and tail stay (and keep their ids, cursor and open cards).
 * Null when nothing changed.
 */
export function blockDiff(old: EditorBlock[], next: EditorBlock[]): BlockPatch | null {
  let head = 0;
  while (head < old.length && head < next.length && same(old[head], next[head])) head++;
  if (head === old.length && head === next.length) return null;
  let tail = 0;
  while (tail < old.length - head && tail < next.length - head && same(old[old.length - 1 - tail], next[next.length - 1 - tail])) tail++;
  return { start: head, remove: old.length - head - tail, insert: next.slice(head, next.length - tail) };
}

export interface Problem {
  from: number;
  to: number;
  message: string;
  line: number;
}

/** YAML syntax errors with their character positions, for lint markers. */
export function yamlProblems(text: string): Problem[] {
  const doc = parseDocument(text, { prettyErrors: true });
  return doc.errors.map((e) => {
    const [from, to] = e.pos;
    return {
      from: Math.min(from, text.length),
      to: Math.max(Math.min(to, text.length), Math.min(from + 1, text.length)),
      message: e.message.split("\n")[0].replace(/ at line \d+, column \d+:?\s*$/, ""),
      line: e.linePos?.[0].line ?? text.slice(0, from).split("\n").length,
    };
  });
}
