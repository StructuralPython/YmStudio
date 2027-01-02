import type { FieldSpec } from "../../core/schema";

/**
 * Which editor a field shows for its value: a `$var` has the variable input in any field,
 * so typing `$` (or deleting it) changes the editor, and the new one must take the focus.
 */
export function editorKind(field: Pick<FieldSpec, "code" | "choices">, value: unknown): "var" | "code" | "choices" | "other" {
  if (typeof value === "string" && value.startsWith("$")) return "var";
  if (field.choices) return "choices";
  if (field.code && (value == null || typeof value === "string" || field.code === "yaml")) return "code";
  return "other";
}
