"""Time warm renders through `ym daemon`: as ym live does them, and as YmStudio does (report: true).

    python daemon_bench.py <ym> <document> [rounds]
"""
import json, re, subprocess, sys, time
from pathlib import Path

ym, doc = sys.argv[1], Path(sys.argv[2]).resolve()
rounds = int(sys.argv[3]) if len(sys.argv) > 3 else 6
p = subprocess.Popen([ym, "daemon"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8", bufsize=1)
t0 = time.perf_counter()
def read_until(rid=None, event=None):
    while True:
        line = p.stdout.readline()
        if not line:
            raise SystemExit("daemon stopped")
        try:
            m = json.loads(line)
        except ValueError:
            continue
        if event and m.get("event") == event:
            return m
        if rid is not None and m.get("id") == rid and m.get("event") not in ("rendering",):
            return m
ready = read_until(event="ready")
print(f"daemon ready in {time.perf_counter() - t0:.2f} s")
rid = 0
original = doc.read_text(encoding="utf-8")
edits = 0
def edit():
    # An edit as an author makes: one changed word in the last paragraph.
    global edits
    edits += 1
    doc.write_text(re.sub(r"Edit \d+x*\.", f"Edit {edits}.", original), encoding="utf-8")
def render(**extra):
    global rid
    rid += 1
    edit()
    t = time.perf_counter()
    p.stdin.write(json.dumps({"id": rid, "cmd": "render", "source": str(doc), **extra}) + "\n")
    m = read_until(rid)
    ms = (time.perf_counter() - t) * 1000
    if not m.get("ok"):
        print("FAILED", json.dumps(m)[:400])
    return ms, m
def project():
    global rid
    rid += 1
    t = time.perf_counter()
    p.stdin.write(json.dumps({"id": rid, "cmd": "project", "path": str(doc)}) + "\n")
    read_until(rid)
    return (time.perf_counter() - t) * 1000

results = {}
for label, extra in [("first (cold)", {}), ("like ym live", {}), ("like YmStudio (report)", {"report": True}), ("like ym live, again", {})]:
    n = 1 if label.startswith("first") else rounds
    times = [render(**extra)[0] for _ in range(n)]
    results[label] = times
    print(f"{label:28s} " + " ".join(f"{t:6.0f}" for t in times) + f"   median {sorted(times)[len(times)//2]:.0f} ms", flush=True)
times = [project() for _ in range(3)]
print(f"{'project request':28s} " + " ".join(f"{t:6.0f}" for t in times))
m = render(report=True)[1]
rep = m.get("report") or {}
print("report size:", len(json.dumps(rep)), "bytes; keys:", list(rep)[:8])
doc.write_text(original, encoding="utf-8")
p.stdin.close()
p.wait(timeout=30)
