import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bundledUv, bundledUvVersion, configureBundledTools } from "../host-node/bundledTools";

const exe = process.platform === "win32" ? "uv.exe" : "uv";
const OS = { win32: "win", darwin: "mac", linux: "linux" }[process.platform as string];
afterEach(() => configureBundledTools({}));

describe("the bundled uv", () => {
  it("is found in a packaged app's resources/uv/", () => {
    const res = mkdtempSync(join(tmpdir(), "ymres-"));
    mkdirSync(join(res, "uv"));
    writeFileSync(join(res, "uv", exe), "");
    writeFileSync(join(res, "uv", "VERSION"), "0.14.0\n");
    configureBundledTools({ resourcesDir: res });
    expect(bundledUv()).toBe(join(res, "uv", exe));
    expect(bundledUvVersion()).toBe("0.14.0");
  });
  it("is found in a checkout's tools/uv/<os>-<arch>/ (development)", () => {
    const repo = mkdtempSync(join(tmpdir(), "ymrepo-"));
    const dir = join(repo, "tools", "uv", `${OS}-${process.arch}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, exe), "");
    configureBundledTools({ checkoutDir: repo });
    expect(bundledUv()).toBe(join(dir, exe));
    expect(bundledUvVersion()).toBeNull(); // no VERSION file
  });
  it("is null when YmStudio carries none", () => {
    configureBundledTools({ resourcesDir: mkdtempSync(join(tmpdir(), "ymres-")) });
    expect(bundledUv()).toBeNull();
    expect(bundledUvVersion()).toBeNull();
  });
});
