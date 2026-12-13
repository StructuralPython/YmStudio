// Vite plugin: writes dist/THIRD_PARTY_NOTICES.txt, listing every npm package
// that ends up in the app bundle with its license text and notices.
//
// The production bundle is minified and keeps no license comments, so the
// notices travel in this file instead. Packages under the MPL-2.0 (BlockNote)
// also get a pointer to their unmodified source, as MPL-2.0 section 3.2 asks.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import type { Plugin } from "vite";

interface Pkg {
  name: string;
  version: string;
  license: string;
  repo: string;
  dir: string;
}

/** The package folder a bundled module came from, or null for app code. */
export function packageDir(id: string): string | null {
  const clean = id.split("?")[0].replace(/^\0/, "");
  const marker = `${sep}node_modules${sep}`;
  const at = clean.lastIndexOf(marker);
  if (at < 0) return null;
  const rest = clean.slice(at + marker.length).split(sep);
  const parts = rest[0].startsWith("@") ? rest.slice(0, 2) : rest.slice(0, 1);
  return clean.slice(0, at + marker.length) + parts.join(sep);
}

function repoUrl(repo: unknown): string {
  const raw = typeof repo === "string" ? repo : (repo as { url?: string } | undefined)?.url ?? "";
  return raw
    .replace(/^git\+/, "")
    .replace(/^git:\/\//, "https://")
    .replace(/\.git$/, "")
    .replace(/^github:/, "https://github.com/");
}

function readPkg(dir: string): Pkg | null {
  try {
    const p = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const lic = typeof p.license === "string" ? p.license : (p.license?.type ?? "see license text");
    return { name: p.name, version: p.version, license: lic, repo: repoUrl(p.repository), dir };
  } catch {
    return null;
  }
}

const TEXT = /^(licen[cs]e|copying|notice)(\.(md|txt|markdown))?$/i;

function legalFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => TEXT.test(f))
    .sort((a, b) => Number(/notice/i.test(a)) - Number(/notice/i.test(b)) || a.localeCompare(b));
}

export interface Extra {
  title: string;
  text: string;
}

export function noticesText(dirs: Iterable<string>, extras: Extra[] = []): string {
  const pkgs = new Map<string, Pkg>();
  for (const dir of dirs) {
    const pkg = readPkg(dir);
    if (pkg && !pkgs.has(`${pkg.name}@${pkg.version}`)) pkgs.set(`${pkg.name}@${pkg.version}`, pkg);
  }
  const sorted = [...pkgs.values()].sort((a, b) => a.name.localeCompare(b.name));
  const mpl = sorted.filter((p) => /MPL/i.test(p.license));
  const out: string[] = [
    "YmStudio third-party notices",
    "============================",
    "",
    "YmStudio's app bundle includes the open-source packages below, each under",
    "its own license. Their license texts and notices follow.",
    "",
  ];
  if (mpl.length) {
    out.push(
      "Mozilla Public License 2.0 components",
      "-------------------------------------",
      "",
      "These packages are used unmodified and are distributed under the",
      "Mozilla Public License 2.0 (MPL-2.0), https://mozilla.org/MPL/2.0/.",
      "Their source code is available from:",
      "",
      ...mpl.flatMap((p) => [
        `  ${p.name} ${p.version}`,
        ...(p.repo ? [`    ${p.repo}`] : []),
        `    https://www.npmjs.com/package/${p.name}/v/${p.version}`,
      ]),
      "",
      "The MPL-2.0 text is included below with each of these packages.",
      "",
    );
  }
  out.push("Packages", "--------", "");
  for (const p of sorted) out.push(`  ${p.name} ${p.version} (${p.license})`);
  for (const p of sorted) {
    const files = legalFiles(p.dir);
    out.push("", "=".repeat(78), `${p.name} ${p.version}`, `License: ${p.license}`);
    if (p.repo) out.push(`Source: ${p.repo}`);
    out.push("=".repeat(78), "");
    if (!files.length) out.push(`(No license file is included in the package; its package.json declares ${p.license}.)`);
    for (const f of files) out.push(readFileSync(join(p.dir, f), "utf8").trimEnd(), "");
  }
  for (const e of extras) out.push("", "=".repeat(78), e.title, "=".repeat(78), "", e.text.trimEnd(), "");
  return out.join("\n") + "\n";
}

export function thirdPartyNotices(): Plugin {
  return {
    name: "ymstudio-third-party-notices",
    apply: "build",
    generateBundle() {
      const dirs = new Set<string>();
      for (const id of this.getModuleIds()) {
        const dir = packageDir(id);
        if (dir && existsSync(join(dir, "package.json"))) dirs.add(dir);
      }
      // BlockNote ships the Inter font files without the font's license.
      const extras: Extra[] = [];
      if ([...dirs].some((d) => d.endsWith(join("@blocknote", "core")))) {
        extras.push({
          title: "Inter font (bundled by @blocknote/core), SIL Open Font License 1.1",
          text: readFileSync(new URL("../licenses/Inter-OFL-1.1.txt", import.meta.url), "utf8"),
        });
      }
      this.emitFile({ type: "asset", fileName: "THIRD_PARTY_NOTICES.txt", source: noticesText(dirs, extras) });
    },
  };
}
