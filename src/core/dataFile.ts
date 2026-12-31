/**
 * Whether a YAML file in a project reads as a data file rather than a document or
 * partial. ymprint declares both in `_data` the same way, so it's told by the text.
 * A document is recognised by its shape: a list of blocks, a mapping of headings to
 * lists of blocks (a heading may hold a paragraph instead), or front matter (`_vars`, `_content`...) under keys that start
 * with "_". Anything else that parses to a mapping or list is data: values, records,
 * lists of notes beside other values, as a manufacturer's table extracted to YAML is.
 */
import { parse } from "yaml";

/**
 * A block of a document: a paragraph, or a mapping of one key, a `_code: …` block or a
 * heading over its content (a paragraph, a table, more blocks). A record of several
 * fields is data.
 */
function isBlock(item: unknown): boolean {
  if (typeof item === "string") return true;
  return Boolean(item) && typeof item === "object" && !Array.isArray(item) && Object.keys(item as object).length === 1;
}

function isBlocks(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every(isBlock);
}

export function looksLikeData(text: string): boolean {
  let value: unknown;
  try {
    value = parse(text);
  } catch {
    return false; // a document being written can be invalid YAML for a while
  }
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.length > 0 && !isBlocks(value);
  const entries = Object.entries(value as Record<string, unknown>);
  if (!entries.length || entries.some(([k]) => k.startsWith("_"))) return false;
  // Headings over blocks (a heading may hold a paragraph instead), as ymprint's looks_like_document.
  const content = entries.every(([, v]) => typeof v === "string" || isBlocks(v)) && entries.some(([, v]) => isBlocks(v));
  return !content;
}
