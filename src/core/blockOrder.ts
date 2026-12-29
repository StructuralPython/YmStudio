/**
 * The document's blocks in reading order, for command mode (see
 * editor/blockModes.ts): pure, so it is tested without the editor.
 */

export interface OrderBlock {
  id: string;
  children?: OrderBlock[];
  /** A folded block (a conditional's clause) hides its children */ props?: { collapsed?: boolean | string };
}

/**
 * Every block's id, in reading order: a block, then its children. 'visible': not
 * the children of a folded block, which the arrows step over.
 */
export function blockOrder(blocks: readonly OrderBlock[], visible = false): string[] {
  const out: string[] = [];
  const walk = (bs: readonly OrderBlock[]) => {
    for (const b of bs) {
      out.push(b.id);
      if (visible && (b.props?.collapsed === true || b.props?.collapsed === "true")) continue;
      if (b.children?.length) walk(b.children);
    }
  };
  walk(blocks);
  return out;
}

/** The block 'by' places from 'id' in reading order (clamped to the ends); null when the document is empty. */
export function stepFrom(order: readonly string[], id: string | null, by: number): string | null {
  if (!order.length) return null;
  const i = id ? order.indexOf(id) : -1;
  if (i < 0) return by < 0 ? order[order.length - 1] : order[0];
  return order[Math.max(0, Math.min(order.length - 1, i + by))];
}

/** Where a block was, to put it back: after its previous sibling, else before its next, else first in its parent. */
export type Place = { after: string } | { before: string } | { parent: string } | { start: true };

export function placeOf(
  id: string,
  siblings: readonly OrderBlock[],
  parentId: string | null,
): Place {
  const i = siblings.findIndex((b) => b.id === id);
  if (i > 0) return { after: siblings[i - 1].id };
  if (i >= 0 && i + 1 < siblings.length) return { before: siblings[i + 1].id };
  return parentId ? { parent: parentId } : { start: true };
}

/** A block to insert again (pasted or restored): no ids, so the editor gives it new ones. */
export function withoutIds<T extends { id?: string; children?: T[] }>(block: T): Omit<T, "id"> {
  const { id: _id, ...rest } = block;
  return { ...rest, ...(block.children ? { children: block.children.map((c) => withoutIds(c) as T) } : {}) };
}

/**
 * The blocks from 'anchor' to 'id', both included, when they are siblings: a
 * command-mode range (Shift ↑ ↓). Otherwise 'id' alone.
 */
export function rangeOf(siblings: readonly OrderBlock[], anchor: string | null, id: string): string[] {
  const j = siblings.findIndex((b) => b.id === id);
  const i = anchor ? siblings.findIndex((b) => b.id === anchor) : -1;
  if (i < 0 || j < 0) return [id];
  return siblings.slice(Math.min(i, j), Math.max(i, j) + 1).map((b) => b.id);
}

/** The sibling 'by' places from 'id' (clamped to the ends). */
export function siblingFrom(siblings: readonly OrderBlock[], id: string, by: number): string {
  const i = siblings.findIndex((b) => b.id === id);
  if (i < 0) return id;
  return siblings[Math.max(0, Math.min(siblings.length - 1, i + by))].id;
}
