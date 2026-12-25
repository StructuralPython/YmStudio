/**
 * Whether a YAML file in a project reads as a data file rather than a document or
 * partial. ymprint declares both in `_data` the same way, so it's told by the text:
 * a document is a list of blocks, or a mapping of headings to lists of blocks, with
 * front matter (`_vars`, `_content`...) under keys that start with "_". A data file
 * is a mapping of values: numbers, text, mappings.
 */
import { parse } from "yaml";

export function looksLikeData(text: string): boolean {
  let value: unknown;
  try {
    value = parse(text);
  } catch {
    return false; // a document being written can be invalid YAML for a while
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entries = Object.entries(value as Record<string, unknown>);
  return entries.length > 0 && entries.every(([k, v]) => !k.startsWith("_") && !Array.isArray(v));
}
