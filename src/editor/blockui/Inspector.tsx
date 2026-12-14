/**
 * C: the Block panel. The fields the card leaves out (Details, Layout) of the
 * block the cursor is in, beside the document. Ctrl . in a block comes here;
 * Esc goes back to the block's main field.
 */
import type { KeyboardEvent } from "react";
import { useEnv } from "../store";
import { Field } from "../YmBlock";
import { asObject, otherFields, withField } from "./ObjectBody";
import { focusMain } from "./focus";

type BlockLike = { id: string; type: string; props: Record<string, any> };

export function BlockInspector({ getBlock, update }: {
  getBlock: (id: string) => BlockLike | undefined;
  update: (id: string, value: unknown) => void;
}) {
  const { activeBlock, schema, availableByBlock } = useEnv();
  const block = activeBlock ? getBlock(activeBlock) : undefined;
  const hit = block?.type === "ym" ? schema?.match(block.props.key) : null;
  const spec = hit ? schema!.byCode.get(hit.code) : undefined;
  if (!block || !spec) {
    return <p className="hint inspector-empty">Put the cursor in a block to see its other fields here. <kbd>Ctrl .</kbd> in a block jumps here.</p>;
  }
  let value: unknown = null;
  try { value = JSON.parse(block.props.value); } catch { /* keep null */ }
  const obj = asObject(spec, value);
  const { rest, details, layout } = otherFields(spec, obj);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      focusMain(block.id);
    }
  };
  return (
    <div className="inspector" onKeyDown={onKeyDown}>
      <div className="inspector-head">
        <code className="ym-key">{block.props.key}</code> <b>{spec.title}</b>
        <span className="hint"><kbd>Esc</kbd> back to the block</span>
      </div>
      {!rest.length && <p className="hint">This block has no other fields.</p>}
      {([["Details", details], ["Layout", layout]] as const).map(([name, list]) =>
        list.length ? (
          <div key={name} className="ym-group">
            <h4>{name}</h4>
            <div className="ym-fields">
              {list.map((f) => (
                <Field key={f.name} field={f} value={obj[f.name]} available={availableByBlock.get(block.id)} blockId={block.id}
                  onChange={(v) => update(block.id, withField(spec, value, f.name, v))} />
              ))}
            </div>
          </div>
        ) : null,
      )}
    </div>
  );
}
