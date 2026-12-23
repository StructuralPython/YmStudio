/**
 * CI: sets up YmStudio's own ymprint the way the app does (the bundled uv from
 * `npm run tools`, the tested lock in ymstudio-env/), into a fresh folder, with
 * no uv or Python on PATH. Then runs it as YmStudio would: the check render
 * inside buildEnv, ym --help through the bundled source, and the Python
 * importing ymprint, handcalcs, beamz9000, forallpeople and jedi.
 *
 *   npm run tools && npx tsx scripts/check-own-env.ts
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { bundledUv, configureBundledTools } from "../host-node/bundledTools";
import { configureTools, pythonCommand, toolEnv, ymCommand } from "../host-node/tools";
import { configureLauncherDir, installLauncher } from "../host-node/launcher";
import { buildEnv, configureEnvHome, envYmprintVersion, readCurrent } from "../host-node/ymEnv";

const root = resolve(import.meta.dirname, "..");
// As for an app started outside a shell: no uv, Python or ~/.local/bin on PATH.
process.env.PATH = (process.env.PATH ?? "").split(delimiter).filter((d) => !/uv|python|\.local|hostedtoolcache/i.test(d)).join(delimiter);
configureBundledTools({ checkoutDir: root });
const uv = bundledUv();
if (!uv) throw new Error("no bundled uv: run npm run tools first");
configureEnvHome(mkdtempSync(join(tmpdir(), "ymstudio-own-")));

const started = Date.now();
const c = await buildEnv({
  uv,
  requirementsIn: join(root, "ymstudio-env", "requirements.in"),
  requirementsLock: join(root, "ymstudio-env", "requirements.lock"),
  spec: { mode: "tested", extras: [] },
  ymstudioVersion: "0.0.0-ci",
  onLine: (l) => console.log(l),
});
console.log(`Built ${c.env} in ${Math.round((Date.now() - started) / 1000)} s: ymprint ${envYmprintVersion()}`);

configureTools({ ymSource: "bundled" });
const [ym, ...ymArgs] = ymCommand();
execFileSync(ym, [...ymArgs, "--help"], { env: toolEnv(), stdio: "ignore" });
const [py, ...pyArgs] = pythonCommand();
const out = execFileSync(py, [...pyArgs, "-c", "import ymprint, handcalcs, beamz9000, forallpeople, jedi; print('imports OK')"], { env: toolEnv(), encoding: "utf8" });
console.log(out.trim(), "|", readCurrent()?.env);

// The ym command for terminals, with its output piped as a script would (on Windows, cp1252
// unless the launcher asks for UTF-8: ymprint's emoji stopped the render).
configureLauncherDir(mkdtempSync(join(tmpdir(), "ymstudio-bin-")));
const launcher = installLauncher().path;
const docs = mkdtempSync(join(tmpdir(), "ymstudio-doc-"));
writeFileSync(join(docs, "doc.yml"), "Check:\n  - The ym command renders.\n");
const run = process.platform === "win32" ? ["cmd.exe", ["/d", "/c", launcher]] as const : [launcher, []] as const;
execFileSync(run[0], [...run[1], "convert", "doc.yml", "--dest", "doc.pdf"], { cwd: docs, stdio: "pipe" });
if (!existsSync(join(docs, "doc.pdf"))) throw new Error("the ym command didn't render");
console.log(`ym command OK: ${launcher}`);
