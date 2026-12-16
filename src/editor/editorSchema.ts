import { BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { ymBlock } from "./YmBlock";

/**
 * Only what a ymprint document can hold: no tables, media, colours or underline.
 * No styles, and no links (refused below): inline Markdown stays in the text, as written, and is
 * styled in place (markdownMarks), so typing `**` never hides it.
 */
export const schema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph,
    heading: defaultBlockSpecs.heading,
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    ym: ymBlock(),
  },
  styleSpecs: {},
});
export type Editor = typeof schema.BlockNoteEditor;
