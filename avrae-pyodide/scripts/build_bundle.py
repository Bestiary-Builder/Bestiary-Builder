#!/usr/bin/env python3
"""
Builds assets/avrae-bundle.zip: the minimal set of *.py files needed to run avrae's automation and combat in Pyodide.

  python scripts/build_bundle.py /path/to/avrae-checkout

It (1) imports the bridge against the checkout to discover exactly which modules automation pulls in, then
(2) zips those avrae files + the pure-python deps + our shim/bridge files, and
(3) includes upstream license/copyright notices from the checkout and installed distributions.
Missing or empty notices abort the build before the existing bundle is opened.
Needs: pip install d20==1.1.2 cachetools lark-parser pyyaml git+https://github.com/avrae/draconic@master \
         "pydantic>=1.10.26,<2" git+https://github.com/avrae/automation-common@v4.4.0
Only the .py files of a dependency are bundled, so pydantic runs as plain Python there even where it is compiled here.
"""

import csv
import hashlib
import io
import json
import os
import subprocess
import sys
import zipfile
from importlib import metadata
from pathlib import Path, PurePosixPath

HERE = os.path.dirname(os.path.abspath(__file__))
PY_DIR = os.path.join(HERE, "..", "py")
OUT = os.path.join(HERE, "..", "assets", "avrae-bundle.zip")
DEP_DISTRIBUTIONS = {
    "d20": "d20",
    "lark": "lark-parser",
    "cachetools": "cachetools",
    "draconic": "draconic-interpreter",
    "yaml": "PyYAML",
    # Avrae validates automation with these when it is imported (`!a import`, `!bestiary import`)
    "pydantic": "pydantic",
    "typing_extensions": "typing_extensions",
    "automation_common": "avrae-automation-common",
}
PURE_DEPS = list(DEP_DISTRIBUTIONS)  # yaml: pure-python path, no C ext needed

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
    pkgs[name] = list(mod.__path__)[0] if hasattr(mod, "__path__") else mod.__file__  # a package, or one module
print(json.dumps({"files": files, "pkgs": pkgs}))
"""


def is_notice(path, license_only=False):
    """Recognize upstream notice filenames, not classifiers or package code."""
    name = Path(path).name.upper()
    stems = ("LICENSE", "LICENCE", "COPYING")
    if not license_only:
        stems += ("NOTICE", "COPYRIGHT", "AUTHORS")
    return any(
        name == stem or name.startswith((stem + ".", stem + "-", stem + "_"))
        for stem in stems
    )


def read_notice(path):
    try:
        data = Path(path).read_bytes()
    except OSError as exc:
        raise ValueError(f"Missing upstream notice: {path}") from exc
    if not data.strip():
        raise ValueError(f"Empty upstream notice: {path}")
    return data


def checkout_notices(root):
    paths = sorted(p for p in Path(root).iterdir() if p.is_file() and is_notice(p))
    if not any(is_notice(p, license_only=True) for p in paths):
        raise ValueError(f"Avrae checkout has no LICENSE/COPYING file: {root}")
    return {f"LICENSES/avrae/{p.name}": read_notice(p) for p in paths}


def distribution_notices(module, package_path):
    """Read actual installed notice files, including legacy and PEP 639 layouts."""
    dist_name = DEP_DISTRIBUTIONS[module]
    try:
        dist = metadata.distribution(dist_name)
    except metadata.PackageNotFoundError as exc:
        raise ValueError(
            f"Missing distribution metadata for {module} ({dist_name})"
        ) from exc
    files = list(dist.files or [])
    package_init = (Path(package_path) / "__init__.py" if Path(package_path).is_dir() else Path(package_path)).resolve()
    if not any(Path(str(dist.locate_file(f))).resolve() == package_init for f in files):
        raise ValueError(
            f"{dist_name} metadata does not own imported package {package_path}"
        )

    # Newer importlib.metadata versions filter missing files out of dist.files.
    # Read the raw inventory too, so a recorded-but-missing notice fails closed.
    record = dist.read_text("RECORD")
    sources = dist.read_text("SOURCES.txt")
    installed = dist.read_text("installed-files.txt")
    if record is not None:
        files = [
            PurePosixPath(row[0]) for row in csv.reader(io.StringIO(record)) if row
        ]
    elif installed is not None:
        egg_dirs = {f.parent for f in files if f.name == "PKG-INFO"}
        if len(egg_dirs) != 1:
            raise ValueError(
                f"Cannot locate installed-files.txt metadata directory for {dist_name}"
            )
        egg_dir = egg_dirs.pop()
        files = [
            PurePosixPath(os.path.normpath(str(egg_dir / line)))
            for line in installed.splitlines()
            if line
        ]
    elif sources is not None:
        files = [PurePosixPath(line) for line in sources.splitlines() if line]

    selected = {
        f
        for f in files
        if is_notice(f)
        or any(p.lower() in ("licenses", "licences") for p in f.parts[:-1])
    }
    declared_files = dist.metadata.get_all("License-File", [])
    for declared in declared_files:
        relative = PurePosixPath(declared)
        if relative.is_absolute() or ".." in relative.parts:
            raise ValueError(f"Unsafe License-File in {dist_name}: {declared}")
        matches = [
            f
            for f in files
            if f.as_posix() == declared or f.as_posix().endswith("/" + declared)
        ]
        if not matches:
            raise ValueError(
                f"Missing declared License-File in {dist_name}: {declared}"
            )
        selected.update(matches)
    if not declared_files and not any(
        is_notice(f, license_only=True)
        or any(p.lower() in ("licenses", "licences") for p in f.parts[:-1])
        for f in selected
    ):
        raise ValueError(
            f"{dist_name} has no packaged LICENSE/COPYING text; install a distribution that includes it"
        )

    notices = {}
    for f in sorted(selected):
        # Retain nested notice paths while dropping the installation's metadata directory.
        parts = f.parts
        metadata_dirs = [
            i for i, p in enumerate(parts) if p.endswith((".dist-info", ".egg-info"))
        ]
        relative = (
            PurePosixPath(*parts[metadata_dirs[-1] + 1 :])
            if metadata_dirs
            else PurePosixPath(*parts)
        )
        if relative.is_absolute() or ".." in relative.parts:
            raise ValueError(f"Unsafe notice path in {dist_name}: {f}")
        name = f"LICENSES/{module}/{relative}"
        data = read_notice(dist.locate_file(f))
        if name in notices and notices[name] != data:
            raise ValueError(f"Conflicting notice path in {dist_name}: {name}")
        notices[name] = data
    record = {"distribution": dist.metadata["Name"], "version": dist.version}
    direct_url = dist.read_text("direct_url.json")
    if direct_url:
        record["direct_url"] = json.loads(direct_url)
    return notices, record


def collect_notices(avrae_root, packages, commit):
    if set(packages) != set(PURE_DEPS):
        raise ValueError(
            "Discovered dependency set does not match required licensed packages"
        )
    notices = checkout_notices(avrae_root)
    components = {
        "avrae": {
            "commit": commit,
            "source": f"https://github.com/avrae/avrae/tree/{commit}",
            "notices": {
                name: hashlib.sha256(data).hexdigest() for name, data in notices.items()
            },
        }
    }
    for module, path in packages.items():
        texts, record = distribution_notices(module, path)
        record["notices"] = {
            name: hashlib.sha256(data).hexdigest() for name, data in texts.items()
        }
        components[module] = record
        notices.update(texts)
    notices["LICENSES/manifest.json"] = (
        json.dumps(
            {"format": 1, "components": components},
            indent=2,
            sort_keys=True,
        )
        + "\n"
    ).encode()
    return notices


def main():
    avrae_root = os.path.abspath(sys.argv[1])
    out = subprocess.check_output(
        [sys.executable, "-c", DISCOVER, avrae_root, PY_DIR, *PURE_DEPS], text=True
    )
    info = json.loads(out.strip().splitlines()[-1])
    commit = subprocess.check_output(
        ["git", "-C", avrae_root, "rev-parse", "HEAD"], text=True
    ).strip()

    # Validate every component before opening OUT: a failed license check must not
    # replace a previously working bundle with a partial archive.
    notices = collect_notices(avrae_root, info["pkgs"], commit)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    count = 0
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        # avrae: keep repo-relative paths; add __init__.py for every package dir we touched (namespace pkgs are fine too)
        for f in info["files"]:
            z.write(f, os.path.relpath(f, avrae_root))
            count += 1
        for name, path in info["pkgs"].items():
            if os.path.isfile(path):  # a single module, such as typing_extensions.py
                z.write(path, os.path.basename(path))
                count += 1
                continue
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
        for name, data in sorted(notices.items()):
            z.writestr(name, data)
    print(
        f"{count} files -> {OUT} ({os.path.getsize(OUT) // 1024} KB), avrae @ {commit[:10]}"
    )


if __name__ == "__main__":
    main()
