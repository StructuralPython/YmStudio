/**
 * Choices that depend on a block's other fields (`x-ym-choices`, ymprint 0.47+): the
 * card asks the daemon for each field's choices as the value changes, and shows a
 * narrowed field as a list of those values only.
 */
import { useEffect, useState } from "react";
import type { BlockSpec, FieldSpec } from "../../core/schema";
import { useEnv } from "../store";

export interface Choice { value: unknown; label: string }
export interface BlockChoices {
  fields: Record<string, { choices: Choice[]; note: string | null }>;
  error: string | null;
}

const NONE: BlockChoices = { fields: {}, error: null };

/** A value matches a choice when equal, or when they read the same (`14` and "14"). */
export function sameChoice(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null || typeof a === "boolean" || typeof b === "boolean") return false;
  return String(a) === String(b);
}

/**
 * The choices of a block's fields for its value 'obj', worked out again (after a
 * short pause) whenever the value changes. The last answer stays while the next is
 * on its way, so the lists don't flicker.
 */
export function useBlockChoices(spec: BlockSpec | undefined, obj: Record<string, unknown>): BlockChoices {
  const { host, docPath } = useEnv();
  const [state, setState] = useState<BlockChoices>(NONE);
  const on = Boolean(spec?.choices && host?.blockChoices && docPath);
  const key = on ? JSON.stringify(obj) : "";
  useEffect(() => {
    if (!on || !spec || !host || !docPath) return;
    let live = true;
    const timer = setTimeout(() => {
      host.blockChoices(docPath, spec.code, obj).then(
        (r) => live && setState({ fields: r.fields ?? {}, error: r.error ?? null }),
        (e) => live && setState({ fields: {}, error: String(e?.message ?? e) }),
      );
    }, 120);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, key, docPath, spec?.code]);
  return on ? state : NONE;
}

/** 'field' with its choices, when the block's choices narrow it. */
export function withChoices(field: FieldSpec, found: BlockChoices): FieldSpec {
  const c = found.fields[field.name];
  return c ? { ...field, choices: c.choices, choiceNote: c.note } : field;
}
