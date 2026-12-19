import { useEffect, useRef, useState } from "react";
import { keptText, shown } from "../core/keptText";

/** A field's text for 'value', kept as typed (see keptText); 'read' turns text into the value. */
export function useKeptText(value: unknown, read: (text: string) => unknown): [string, (text: string) => void] {
  const [text, setText] = useState(() => shown(value));
  const typed = useRef(text);
  useEffect(() => {
    const next = keptText(typed.current, value, read);
    if (next !== typed.current) setText((typed.current = next));
    // 'read' is a rule, not state: a new function each render shouldn't resync.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return [text, (t: string) => setText((typed.current = t))];
}
