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
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { bundledUv, configureBundledTools } from "../host-node/bundledTools";
import { configureTools, pythonCommand, toolEnv, ymCommand } from "../host-node/tools";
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
