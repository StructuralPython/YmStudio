/**
 * What a field shows while you type into it. A field shown straight from its
 * value loses what the value can't hold: at "10." the value is 10, at "Trail "
 * it's "Trail", so the point or the space vanishes as you type it. The field
 * keeps the typed text while it still reads as the value; a value changed
 * elsewhere (the YAML, undo) replaces it.
 */
export const shown = (v: unknown): string =>
  v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v);

export function keptText(typed: string, value: unknown, read: (text: string) => unknown): string {
  return shown(read(typed)) === shown(value) ? typed : shown(value);
}
