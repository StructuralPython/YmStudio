import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSchema } from "../src/core/schema";
import { sameChoice, withChoices } from "../src/editor/blockui/choices";

// From ymprint 0.47: a `_address` block registered with schema= and choices=.
const schema = readSchema(JSON.parse(readFileSync(join(__dirname, "fixtures/choices.schema.json"), "utf8")));

describe("blocks whose fields have choices", () => {
  it("reads x-ym-choices from the schema", () => {
    expect(schema.byCode.get("_address")?.choices).toBe(true);
    expect(schema.byCode.get("_p")?.choices).toBeUndefined();
  });

  it("narrows only the fields the choices name", () => {
    const spec = schema.byCode.get("_address")!;
    const found = { fields: { region: { choices: [{ value: "BC", label: "British Columbia" }], note: null } }, error: null };
    const narrowed = spec.fields.map((f) => withChoices(f, found));
    const country = narrowed.find((f) => f.name === "country")!;
    const region = narrowed.find((f) => f.name === "region")!;
    expect(country.choices).toBeUndefined();
    expect(region.choices).toEqual([{ value: "BC", label: "British Columbia" }]);
  });

  it("matches values as they read", () => {
    expect(sameChoice(14, "14")).toBe(true);
    expect(sameChoice("BC", "BC")).toBe(true);
    expect(sameChoice(true, "true")).toBe(false);
    expect(sameChoice(undefined, "")).toBe(false);
  });
});
