import { describe, expect, it } from "vitest";
import { readSchema } from "../src/core/schema";

// What ymprint 0.46's `ym schema --project` writes for `_blocks: {_beamcheck: beam_check}`.
const VAR = { type: "string", pattern: "^\\$+x$", description: "A $variable reference (or a path into one: $beam.span)." };
const schema = {
  title: "ym document",
  $defs: {
    block_beamcheck: {
      title: "_beamcheck",
      description: "Bending check for a simply supported beam. Parameters: span, w.",
      "x-ym-partial": "/work/partials/beam_check.yml",
      if: VAR,
      then: true,
      else: {
        type: ["object", "null"],
        additionalProperties: false,
        properties: {
          span: { title: "Span", description: "m, the clear span", default: 6.0, if: VAR, then: true, else: { type: "number" } },
          layout_width: { title: "Layout Width", description: "a parameter named like a layout field", default: 1, if: VAR, then: true, else: { type: "number" } },
          vars: { title: "Vars", description: "A mapping", if: VAR, then: true, else: { type: "object" } },
        },
      },
    },
  },
};

describe("a block made from a partial", () => {
  const spec = readSchema(schema).byCode.get("_beamcheck")!;

  it("knows its partial", () => {
    expect(spec.partial).toBe("/work/partials/beam_check.yml");
    expect(spec.valueKind).toBe("object");
  });

  it("shows every parameter as a main field, and vars as a detail", () => {
    const roles = Object.fromEntries(spec.fields.map((f) => [f.name, f.role]));
    expect(roles).toEqual({ span: "main", layout_width: "main", vars: "details" });
    const span = spec.fields.find((f) => f.name === "span")!;
    expect(span).toMatchObject({ kind: "number", default: 6.0, description: "m, the clear span" });
  });

  it("matches its key with an id", () => {
    expect(readSchema(schema).match("_beamcheck_b1")).toEqual({ code: "_beamcheck", suffix: "_b1" });
  });

  it("isn't a partial block when the schema doesn't say so", () => {
    const plain = JSON.parse(JSON.stringify(schema));
    delete plain.$defs.block_beamcheck["x-ym-partial"];
    expect(readSchema(plain).byCode.get("_beamcheck")!.partial).toBeUndefined();
  });
});
