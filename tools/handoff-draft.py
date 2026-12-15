"""Draft a HANDOFF.md from facts (I-10 / I-28). Never overwrites HANDOFF.md: writes HANDOFF.draft.md next to it.
Usage: python -I handoff-draft.py JOB_FOLDER [--log PATH_TO_mousectl.log] [--last N] [--project PROJECT.json] [--tag T]
Sources: PROJECT.json (goal, status, waiting), the mousectl action log (last N actions, filtered by tag if given),
the newest files in the folder, and the existing HANDOFF.md (kept as a section so nothing is lost).
The draft lists facts only; the 'next step' lines are for the chat to fill in before it replaces HANDOFF.md."""
import argparse, collections, json, os, sys, time

def main():
    p = argparse.ArgumentParser()
    p.add_argument("folder"); p.add_argument("--log"); p.add_argument("--last", type=int, default=40)
    p.add_argument("--project"); p.add_argument("--tag")
    a = p.parse_args()
    folder = os.path.abspath(a.folder)
    if not os.path.isdir(folder):
        print(f"no such folder: {folder}", file=sys.stderr); return 2
    L = [f"# HANDOFF draft ({time.strftime('%Y-%m-%d %H:%M')})", "", "_Generated from facts. Fill in the 'Next' and 'Waiting' lines, then replace HANDOFF.md._", ""]
    pj = a.project or next((os.path.join(d, "PROJECT.json") for d in (folder, os.path.dirname(folder)) if os.path.isfile(os.path.join(d, "PROJECT.json"))), None)
    if pj and os.path.isfile(pj):
        d = json.load(open(pj, encoding="utf-8"))
        L += ["## Goal", d.get("goal", ""), "", "## Status (from PROJECT.json)", str((d.get("status") or {}).get("done", "")), ""]
        w = d.get("waiting") or []
        L += ["## Waiting on the user"] + ([f"- {x.get('t', x)}" for x in w] or ["- (nothing recorded)"]) + [""]
        h = (d.get("history") or [])[-5:]
        L += ["## Recent history"] + [f"- {x.get('at', '')}: {x.get('t', '')}" for x in h] + [""]
    log = a.log or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "moss-projects", "moss-full-mouse-control", "files", "mousectl.log")
    if os.path.isfile(log):
        rows = []
        for line in open(log, encoding="utf-8", errors="replace").read().splitlines()[-4000:]:
            try: rows.append(json.loads(line))
            except ValueError: pass
        if a.tag: rows = [r for r in rows if a.tag.lower() in str(r.get("tag", "")).lower()]
        last = rows[-a.last:]
        cnt = collections.Counter(r.get("status") for r in last)
        L += [f"## Last {len(last)} cursor actions" + (f" (tag {a.tag})" if a.tag else ""), f"Outcomes: {dict(cnt)}"]
        stops = [r for r in last if r.get("status") not in ("ok", None)]
        L += [f"- {r.get('time')}  {r.get('cmd')} {r.get('args')}  -> {r.get('status')} {r.get('note', '')}" for r in (stops[-8:] or last[-8:])] + [""]
    files = sorted((os.path.join(r, f) for r, _, fs in os.walk(folder) for f in fs if not f.endswith((".pyc", ".bak")) and ".bak-" not in f and "__pycache__" not in r), key=os.path.getmtime, reverse=True)[:12]
    L += ["## Newest files in the folder"] + [f"- {time.strftime('%m-%d %H:%M', time.localtime(os.path.getmtime(f)))}  {os.path.relpath(f, folder)}" for f in files] + [""]
    L += ["## App state", "- STOP file present: " + str(os.path.exists(os.path.join(os.path.dirname(os.path.abspath(log)), "STOP"))) if os.path.isfile(log) else "- (log not found)", ""]
    old = os.path.join(folder, "HANDOFF.md")
    if os.path.isfile(old):
        L += ["## Previous HANDOFF.md (kept)", open(old, encoding="utf-8", errors="replace").read(), ""]
    L += ["## Next", "- (fill in)", ""]
    out = os.path.join(folder, "HANDOFF.draft.md")
    open(out, "w", encoding="utf-8").write("\n".join(L))
    print(f"wrote {out} ({len(L)} lines)")
    return 0
sys.exit(main())
