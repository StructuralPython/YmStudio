/**
 * The document's blocks in reading order, for command mode (see
 * editor/blockModes.ts): pure, so it is tested without the editor.
 */

export interface OrderBlock {
  id: string;
  children?: OrderBlock[];
}

/** Every block's id, in reading order: a block, then its children. */
export function blockOrder(blocks: readonly OrderBlock[]): string[] {
  const out: string[] = [];
  const walk = (bs: readonly OrderBlock[]) => {
    for (const b of bs) {
      out.push(b.id);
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
