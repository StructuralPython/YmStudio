/**
 * Checks YAML configuration against a schema and says what's wrong, by line:
 * a key the schema doesn't know (with the nearest known key), a value outside
 * a fixed set of choices, and a mapping or list where a single value belongs
 * (or the reverse). Deliberately lenient beyond that: ymprint reads many values
 * flexibly (numbers with units, colours by name), so types of single values
 * aren't second-guessed.
 */
import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node as YNode } from "yaml";
import { branches } from "./yamlComplete";
import type { ConfigSchema } from "./frontSchema";

type Json = Record<string, any>;

export interface ConfigProblem {
  /** 1-based line */
  line: number;
  /** Where, e.g. "_style.body.font" */
  path: string;
  message: string;
}

/** The nearest of 'choices' to 'word' (a typo of it), if any is close. */
export function nearest(word: string, choices: string[]): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  const w = word.toLowerCase();
  for (const c of choices) {
    const d = distance(w, c.toLowerCase());
    if (d < bestD) [best, bestD] = [c, d];
  }
  return best !== null && bestD <= Math.max(1, Math.floor(word.length / 3)) ? best : null;
}

/** Edit distance, counting a swap of two neighbouring letters as one edit. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

const types = (s: Json): string[] => (Array.isArray(s.type) ? s.type : s.type ? [s.type] : []);
const isObjectish = (b: Json) => Boolean(b.properties || b.additionalProperties !== undefined || b.patternProperties || types(b).includes("object"));
const isListish = (b: Json) => Boolean(b.items || b.prefixItems || types(b).includes("array"));
const isScalarish = (b: Json) =>
  Array.isArray(b.enum) || "const" in b || types(b).some((t) => ["string", "number", "integer", "boolean", "null"].includes(t));
/** A branch that says nothing about its value's shape accepts anything. */
const isOpen = (b: Json) => !isObjectish(b) && !isListish(b) && !isScalarish(b);

const join = (path: string, key: string | number) => (typeof key === "number" ? `${path}[${key}]` : path ? `${path}.${key}` : key);

/** Problems in 'text' (a YAML mapping) against 'schema'. A YAML syntax error is one problem. */
export function checkYaml(text: string, schema: ConfigSchema): ConfigProblem[] {
  if (!text.trim()) return [];
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, prettyErrors: false });
  if (doc.errors.length) {
    const e = doc.errors[0];
    return [{ line: e.linePos?.[0]?.line ?? 1, path: "", message: `YAML: ${e.message.split("\n")[0]}` }];
  }
  const out: ConfigProblem[] = [];
  const lineOf = (n: YNode | null | undefined) => (n?.range ? lines.linePos(n.range[0]).line : 1);

  const walk = (node: YNode | null | undefined, schemas: Json[], path: string) => {
    if (!node) return;
    const bs = schemas.flatMap((s: any) => (s === true || (s && typeof s === "object" && !Object.keys(s).length) ? [{}] : branches(s, schema.defs)));
    if (!bs.length || bs.some(isOpen)) return;
    if (isScalar(node) && typeof node.value === "string" && node.value.trim().startsWith("$")) return; // A $variable.
    if (isMap(node)) {
      const objs = bs.filter(isObjectish);
      if (!objs.length) {
        out.push({ line: lineOf(node), path, message: `${path || "This"} should be ${kindWords(bs)}, not a mapping.` });
        return;
      }
      const known = [...new Set(objs.flatMap((b) => Object.keys(b.properties ?? {})))];
      const openKeys = objs.some((b) => b.additionalProperties === undefined || b.additionalProperties === true || typeof b.additionalProperties === "object" || b.patternProperties);
      for (const pair of node.items) {
        const keyNode = pair.key as YNode;
        const key = isScalar(keyNode) ? String(keyNode.value) : String(keyNode);
        const next: Json[] = [];
        for (const b of objs) {
          // ymprint takes a setting by its name or its alias: page-size or page_size.
          const own = [key, key.replace(/-/g, "_"), key.replace(/_/g, "-")].find((k) => b.properties?.[k] !== undefined);
          if (own !== undefined) next.push(b.properties[own]);
          else if (b.patternProperties && Object.keys(b.patternProperties).some((re) => new RegExp(re).test(key))) {
            for (const [re, sub] of Object.entries(b.patternProperties)) if (new RegExp(re).test(key)) next.push(sub as Json);
          } else if (typeof b.additionalProperties === "object") next.push(b.additionalProperties);
          else if (b.additionalProperties === undefined || b.additionalProperties === true) next.push({});
        }
        if (!next.length && !openKeys) {
          const near = nearest(key, known);
          const where = path ? `in \`${path}\`` : "here";
          out.push({
            line: lineOf(keyNode),
            path: join(path, key),
            message: `\`${key}\` isn't a setting ${where}: ymprint would ignore it.${near ? ` Did you mean \`${near}\`?` : ""}${!near && known.length <= 12 ? ` Known: ${known.join(", ")}.` : ""}`,
          });
          continue;
        }
        walk(pair.value as YNode, next, join(path, key));
      }
      return;
    }
    if (isSeq(node)) {
      const lists = bs.filter(isListish);
      if (!lists.length) {
        out.push({ line: lineOf(node), path, message: `\`${path}\` should be ${kindWords(bs)}, not a list.` });
        return;
      }
      node.items.forEach((item, i) => {
        const next = lists.flatMap((b) => (Array.isArray(b.prefixItems) && b.prefixItems[i] ? [b.prefixItems[i]] : b.items && typeof b.items === "object" ? [b.items] : [{}]));
        walk(item as YNode, next, join(path, i));
      });
      return;
    }
    if (isScalar(node)) {
      if (node.value === null) return; // Left empty: ymprint treats it as unset.
      if (!bs.some((b) => isScalarish(b))) {
        out.push({ line: lineOf(node), path, message: `\`${path}\` should be ${kindWords(bs)}.` });
        return;
      }
      // Only a fixed set of choices: the value must be one of them.
      const free = bs.some((b) => isScalarish(b) && !Array.isArray(b.enum) && !("const" in b));
      if (!free) {
        const choices = bs.flatMap((b) => (Array.isArray(b.enum) ? b.enum : "const" in b ? [b.const] : []));
        if (!choices.some((c) => c === node.value || String(c) === String(node.value))) {
          const near = typeof node.value === "string" ? nearest(node.value, choices.map(String)) : null;
          out.push({
            line: lineOf(node),
            path,
            message: `\`${path}\` is one of ${choices.slice(0, 10).map((c) => JSON.stringify(c)).join(", ")}${choices.length > 10 ? ", …" : ""}, not ${JSON.stringify(node.value)}.${near ? ` Did you mean ${JSON.stringify(near)}?` : ""}`,
          });
        }
      }
    }
  };

  walk(doc.contents as YNode, [schema.root], "");
  return out;
}

function kindWords(bs: Json[]): string {
  const kinds = new Set<string>();
  for (const b of bs) {
    if (isObjectish(b)) kinds.add("a mapping");
    if (isListish(b)) kinds.add("a list");
    if (isScalarish(b)) kinds.add("a single value");
  }
  return [...kinds].join(" or ") || "something else";
}
