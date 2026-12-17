#!/usr/bin/env python3
"""
Builds assets/avrae-bundle.zip: the minimal set of *.py files needed to run avrae's automation and combat in Pyodide.

  python scripts/build_bundle.py /path/to/avrae-checkout

It (1) imports the bridge against the checkout to discover exactly which modules automation pulls in, then
(2) zips those avrae files + the pure-python deps (d20, lark, cachetools, draconic) + our shim/bridge files.
Needs: pip install d20==1.1.2 cachetools lark-parser pyyaml git+https://github.com/avrae/draconic@master
"""
import json
import os
import subprocess
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
PY_DIR = os.path.join(HERE, "..", "py")
OUT = os.path.join(HERE, "..", "assets", "avrae-bundle.zip")
PURE_DEPS = ["d20", "lark", "cachetools", "draconic", "yaml"]  # yaml: pure-python path, no C ext needed

DISCOVER = r"""
import os, sys, json
sys.path.insert(0, sys.argv[1]); sys.path.insert(0, sys.argv[2])
import avrae_bridge, avrae_combat
import cogs5e.initiative.effects.migrators  # InitiativeEffect.from_dict imports this lazily
root = os.path.join(sys.argv[1], "")  # with the separator, or "avrae" also matches "avrae-pyodide"
files = sorted({m.__file__ for m in sys.modules.values() if getattr(m, "__file__", None) and m.__file__.startswith(root)})
pkgs = {}
for name in sys.argv[3:]:
    mod = __import__(name)
    pkgs[name] = list(mod.__path__)[0]
print(json.dumps({"files": files, "pkgs": pkgs}))
"""


def main():
    avrae_root = os.path.abspath(sys.argv[1])
    out = subprocess.check_output([sys.executable, "-c", DISCOVER, avrae_root, PY_DIR, *PURE_DEPS], text=True)
    info = json.loads(out.strip().splitlines()[-1])
    commit = subprocess.check_output(["git", "-C", avrae_root, "rev-parse", "HEAD"], text=True).strip()

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    count = 0
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        # avrae: keep repo-relative paths; add __init__.py for every package dir we touched (namespace pkgs are fine too)
        for f in info["files"]:
            z.write(f, os.path.relpath(f, avrae_root))
            count += 1
        for name, path in info["pkgs"].items():
            for dirpath, dirs, files in os.walk(path):
                dirs[:] = [d for d in dirs if d != "__pycache__"]
                for fn in files:
                    if fn.endswith((".py", ".lark")):  # d20 ships a .lark grammar
                        full = os.path.join(dirpath, fn)
                        z.write(full, os.path.join(name, os.path.relpath(full, path)))
                        count += 1
        for fn in os.listdir(PY_DIR):
            if fn.endswith(".py"):
                z.write(os.path.join(PY_DIR, fn), fn)
                count += 1
        z.writestr("AVRAE_COMMIT", commit + "\n")
    print(f"{count} files -> {OUT} ({os.path.getsize(OUT) // 1024} KB), avrae @ {commit[:10]}")


if __name__ == "__main__":
    main()
