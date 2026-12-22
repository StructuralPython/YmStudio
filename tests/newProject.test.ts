import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initProject } from "../host-node/fsHost";

// A Python with ymprint: YM_TEST_PYTHON, else the site's venv or a python3 that has it.
const python = [process.env.YM_TEST_PYTHON, join(homedir(), "ymstudio-site/venv/bin/python"), "python3"]
  .filter((p): p is string => !!p)
  .find((p) => spawnSync(p, ["-c", "import ymprint"]).status === 0);

const saved = { YM_CMD: process.env.YM_CMD, YM_PYTHON: process.env.YM_PYTHON, PYTHONPATH: process.env.PYTHONPATH };
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ym-newproj-"));
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

/** A custom app, `fakeapp`, installed as far as importlib.metadata can tell, whose projects start from a template. */
function fakeApp(): void {
  const site = join(dir, "site");
  mkdirSync(join(site, "fakeapp", "project-template"), { recursive: true });
  mkdirSync(join(site, "fakeapp-1.0.dist-info"));
  writeFileSync(join(site, "fakeapp-1.0.dist-info", "METADATA"), "Metadata-Version: 2.1\nName: fakeapp\nVersion: 1.0\n");
  writeFileSync(join(site, "fakeapp-1.0.dist-info", "entry_points.txt"), "[console_scripts]\nfakeapp = fakeapp.cli:main\n");
  writeFileSync(join(site, "fakeapp", "__init__.py"), "");
  writeFileSync(
    join(site, "fakeapp", "cli.py"),
    "import pathlib\nfrom ymprint import Ymprint\napp = Ymprint(name='fakeapp', project_template=pathlib.Path(__file__).parent / 'project-template')\nmain = app\n",
  );
  writeFileSync(join(site, "fakeapp", "project-template", "config.yml"), "_vars:\n  office: Fake & Co\n");
  writeFileSync(join(site, "fakeapp", "project-template", "project.yml"), "client: someone\n");
  process.env.PYTHONPATH = site;
  // Its command: only the name matters here (the init runs YM_PYTHON).
  writeFileSync(join(dir, "fakeapp"), "");
  process.env.YM_CMD = join(dir, "fakeapp");
  process.env.YM_PYTHON = python!;
}

describe.skipIf(!python)("New Project", () => {
  it("starts from the custom app's project template", async () => {
    fakeApp();
    const folder = join(dir, "job");
    const r = await initProject(folder);
    expect(r.config).toBe(join(folder, "job.ymprint.yml"));
    expect(r.copied).toContain("project.yml");
    expect(existsSync(join(folder, "project.yml"))).toBe(true);
    expect(readFileSync(r.config, "utf8")).toContain("Fake & Co");
  });

  it("starts a plain project for plain ym", async () => {
    writeFileSync(join(dir, "ym"), "");
    process.env.YM_CMD = join(dir, "ym");
    process.env.YM_PYTHON = python!;
    const folder = join(dir, "plain");
    const r = await initProject(folder);
    expect(existsSync(r.config)).toBe(true);
    expect(r.copied).toEqual([]);
  });
});
