"""The dashboard files of the releases before this one, for tabs that were open when this one went live.

A new deployment replaces every file of the website. An open tab still belongs to the release it was opened in, and it
fetches parts of the dashboard when they are first needed, so the files of the last releases are deployed again with the
new ones. They are built from this repository's own history, each by its own build script: no network is needed, and the
names carry a hash of their content, so they are the very files that were live.
"""
from __future__ import annotations

import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

MANIFEST = ".claude-plugin/plugin.json"


def _git(repo: Path, *words: str) -> bytes:
    # Inside a git hook, git's own variables would point at another repository.
    env = {name: value for name, value in os.environ.items() if not name.startswith("GIT_")}
    return subprocess.run(["git", *words], cwd=repo, check=True, capture_output=True, env=env).stdout


def _earlier(repo: Path, count: int) -> list[tuple[str, str]]:
    """(version, commit) of the last commit of each of the releases before this one, newest first."""
    version = json.loads((repo / MANIFEST).read_text())["version"]
    found: list[tuple[str, str]] = []
    for commit in _git(repo, "rev-list", "--first-parent", "HEAD").decode().split():
        was = json.loads(_git(repo, "show", f"{commit}:{MANIFEST}"))["version"]
        if was != version:
            if len(found) == count:
                break
            found.append((was, commit))
            version = was
    return found[:count]


def keep_releases(app_dir: Path, count: int, repo: Path) -> list[str]:
    """Add the bundles of the last `count` releases to the built dashboard. Returns their names."""
    try:
        releases = _earlier(repo, count)
    except (subprocess.CalledProcessError, FileNotFoundError) as error:
        raise SystemExit(f"--keep-releases could not read the earlier releases from git: {error}") from None
    if len(releases) < count:
        raise SystemExit(f"--keep-releases found {len(releases)} earlier releases in git, not {count}. Build from a full clone.")
    kept: list[str] = []
    for version, commit in releases:
        with tempfile.TemporaryDirectory() as folder:
            source, out = Path(folder) / "source", Path(folder) / "out"
            with tarfile.open(fileobj=io.BytesIO(_git(repo, "archive", commit))) as archive:
                archive.extractall(source, filter="data")
            subprocess.run([sys.executable, "scripts/build_site.py", "--site", "https://citebase.example", "--out", str(out)],
                           cwd=source, check=True, capture_output=True)
            bundles = sorted((out / "app").glob("bundle.*"))
            if not bundles:
                raise SystemExit(f"--keep-releases: the build of release {version} made no bundles")
            for bundle in bundles:
                if not (app_dir / bundle.name).exists():
                    shutil.copyfile(bundle, app_dir / bundle.name)
                    kept.append(bundle.name)
    return kept
