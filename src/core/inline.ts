/**
 * ymprint text is inline Markdown: *italic*, **bold**, `code` and [label](url).
 *
 * The editor shows it as written, markers included (`literal`), and styles it in
 * place (`markdownRanges`), so what is on screen is what is in the YAML.
 * `fromMarkdown` and `toMarkdown` convert to and from styled runs: styled text that
 * still arrives (a paste) is written back with its markers.
 */

export interface Styles {
  bold?: true;
  italic?: true;
  code?: true;
}
export interface StyledText {
  type: "text";
  text: string;
  styles: Styles;
}
export interface LinkContent {
  type: "link";
  href: string;
  content: StyledText[];
}
export type Inline = StyledText | LinkContent;

function push(out: StyledText[], text: string, styles: Styles) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && JSON.stringify(last.styles) === JSON.stringify(styles)) last.text += text;
  else out.push({ type: "text", text, styles: { ...styles } });
}

function parseStyled(src: string, styles: Styles, out: StyledText[]) {
  let i = 0;
  let buf = "";
  const flush = () => {
    push(out, buf, styles);
    buf = "";
  };
  while (i < src.length) {
    const c = src[i];
    if (c === "\\" && i + 1 < src.length) {
      buf += src[i + 1];
      i += 2;
      continue;
    }
    if (c === "`") {
      const end = src.indexOf("`", i + 1);
      if (end > i) {
        flush();
        push(out, src.slice(i + 1, end), { ...styles, code: true });
        i = end + 1;
        continue;
      }
    }
    if (src.startsWith("**", i)) {
      const end = src.indexOf("**", i + 2);
      if (end > i + 2) {
        flush();
        parseStyled(src.slice(i + 2, end), { ...styles, bold: true }, out);
        i = end + 2;
        continue;
      }
    }
    if (c === "*" && src[i + 1] !== " ") {
      const end = findSingleStar(src, i + 1);
      if (end > i + 1) {
        flush();
        parseStyled(src.slice(i + 1, end), { ...styles, italic: true }, out);
        i = end + 1;
        continue;
      }
    }
    buf += c;
    i++;
  }
  flush();
}

function findSingleStar(src: string, from: number): number {
  for (let j = from; j < src.length; j++) {
    if (src.startsWith("**", j)) {
      const close = src.indexOf("**", j + 2);
      if (close < 0) return -1;
      j = close + 1;
      continue;
    }
    if (src[j] === "*" && src[j - 1] !== " ") return j;
  }
  return -1;
}

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

export function fromMarkdown(src: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of src.matchAll(LINK)) {
    const texts: StyledText[] = [];
    parseStyled(src.slice(last, m.index), {}, texts);
    out.push(...texts);
    const label: StyledText[] = [];
    parseStyled(m[1], {}, label);
    out.push({ type: "link", href: m[2], content: label });
    last = m.index! + m[0].length;
  }
  const tail: StyledText[] = [];
  parseStyled(src.slice(last), {}, tail);
  out.push(...tail);
  return out;
}

/** Text as the editor holds it: the Markdown as written, unstyled. */
export function literal(src: string): Inline[] {
  return src ? [{ type: "text", text: src, styles: {} }] : [];
}

export type MdClass = "mark" | "bold" | "italic" | "code" | "link" | "url" | "tag";
export interface MdRange {
  from: number;
  to: number;
  cls: MdClass;
}

/**
 * Where the Markdown in a line of text is, by the rules ymprint reads it with:
 * the markers (`**`, `*`, backticks, a link's brackets and URL) and the text they
 * style. Ranges may nest (bold inside a link).
 */
export function markdownRanges(src: string): MdRange[] {
  const out: MdRange[] = [];
  const add = (from: number, to: number, cls: MdClass) => { if (to > from) out.push({ from, to, cls }); };
  const scan = (start: number, end: number) => {
    let i = start;
    while (i < end) {
      const c = src[i];
      if (c === "\\" && i + 1 < end) { add(i, i + 1, "mark"); i += 2; continue; }
      if (c === "`") {
        const e = src.indexOf("`", i + 1);
        if (e > i && e < end) { add(i, i + 1, "mark"); add(i + 1, e, "code"); add(e, e + 1, "mark"); i = e + 1; continue; }
      }
      if (c === "[") {
        const m = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(src.slice(i, end));
        if (m) {
          const labelEnd = i + 1 + m[1].length;
          add(i, i + 1, "mark"); add(i + 1, labelEnd, "link"); scan(i + 1, labelEnd);
          add(labelEnd, i + m[0].length, "url");
          i += m[0].length;
          continue;
        }
      }
      // ReportLab markup (`<font color=...>`, `<br/>`, `<b>`): shown small and dimmed.
      if (c === "<") {
        const m = /^<\/?[a-zA-Z][\w-]*(\s[^<>]*)?\/?>/.exec(src.slice(i, end));
        if (m) { add(i, i + m[0].length, "tag"); i += m[0].length; continue; }
      }
      if (src.startsWith("**", i)) {
        const e = src.indexOf("**", i + 2);
        if (e > i + 2 && e + 2 <= end) { add(i, i + 2, "mark"); add(i + 2, e, "bold"); scan(i + 2, e); add(e, e + 2, "mark"); i = e + 2; continue; }
      }
      if (c === "*" && src[i + 1] !== " ") {
        const e = findSingleStar(src.slice(0, end), i + 1);
        if (e > i + 1) { add(i, i + 1, "mark"); add(i + 1, e, "italic"); scan(i + 1, e); add(e, e + 1, "mark"); i = e + 1; continue; }
      }
      i++;
    }
  };
  scan(0, src.length);
  return out;
}


const MARK = { bold: "**", italic: "*" } as const;
type Mark = keyof typeof MARK;

/**
 * Styled runs as Markdown, keeping a style open across runs, so bold text with
 * an italic word inside is `**a *b* c**`, not `**a** ***b*** **c**`. Markers go
 * inside surrounding spaces: `** a**` would not be bold.
 */
function runsToMarkdown(runs: StyledText[]): string {
  let out = "";
  const open: Mark[] = [];
  const closeTo = (keep: number) => {
    const trail = /\s*$/.exec(out)![0];
    out = out.slice(0, out.length - trail.length);
    while (open.length > keep) out += MARK[open.pop()!];
    out += trail;
  };
  for (const r of runs) {
    if (r.styles.code) {
      closeTo(0);
      out += "`" + r.text + "`";
      continue;
    }
    const want = (Object.keys(MARK) as Mark[]).filter((m) => r.styles[m]);
    let keep = 0;
    while (keep < open.length && want.includes(open[keep])) keep++;
    closeTo(keep);
    const lead = /^\s*/.exec(r.text)![0];
    out += lead;
    for (const m of want) if (!open.includes(m) && r.text.trim()) {
      open.push(m);
      out += MARK[m];
    }
    // Plain text is Markdown as typed: written as it is, never escaped.
    out += r.text.slice(lead.length);
  }
  closeTo(0);
  return out;
}

export function toMarkdown(content: Inline[] | string | undefined): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  let out = "";
  let runs: StyledText[] = [];
  for (const c of content) {
    if (c.type === "link") {
      out += runsToMarkdown(runs) + `[${runsToMarkdown(c.content)}](${c.href})`;
      runs = [];
    } else runs.push(c);
  }
  return out + runsToMarkdown(runs);
}

export function plainText(content: Inline[] | string | undefined): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  return content.map((c) => (c.type === "link" ? c.content.map((t) => t.text).join("") : c.text)).join("");
}
