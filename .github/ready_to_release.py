"""Makes the folder a release is pushed from, and only for a commit whose every check on GitHub passed.

    python .github/ready_to_release.py <commit> <new folder>

Run it inside the repository. `apify push` and the website deploy then run from that folder, so nothing that was
not tested can go live: no green checks, no folder.
"""
import json
from pathlib import Path
import subprocess
import sys

WORKFLOW, NEEDED = "ci", "all-green"  # .github/workflows/ci.yml and its last job
OF_MAIN_ITSELF = ("push", "workflow_dispatch")  # a push to main, or the same checks started by hand on main


def problems(checks):
    """What stands in the way, from GitHub's list of checks. A check that was run again counts by its newest run."""
    newest = {}
    for check in sorted(checks, key=lambda c: c["id"]):
        newest[check["name"]] = check
    found = [f"{name}: {check['conclusion'] or check['status']}" for name, check in sorted(newest.items())
             if check["conclusion"] != "success"]
    return found if NEEDED in newest else [f"{NEEDED}: never ran on this commit", *found]


def passed_on_main(runs):
    """GitHub tests a pull request together with main, but shows the result on the pull request's own last commit. That
    commit was never tested as it is, and it may lack the newest repairs. So the checks have to be of main itself."""
    return any(run["name"] == WORKFLOW and run["event"] in OF_MAIN_ITSELF and run["conclusion"] == "success" for run in runs)


def ask(*command):
    done = subprocess.run(command, capture_output=True)
    if done.returncode:
        sys.exit(f"NOT READY: {' '.join(command[:3])} failed: {(done.stderr or done.stdout).decode(errors='replace').strip()[:300]}")
    return done.stdout


def main(wanted, folder):
    commit = ask("git", "rev-parse", "--verify", wanted + "^{commit}").decode().strip()
    pages = json.loads(ask("gh", "api", "--paginate", "--slurp",
                           f"repos/{{owner}}/{{repo}}/commits/{commit}/check-runs?per_page=100"))
    red = problems([check for page in pages for check in page["check_runs"]])
    if red:
        sys.exit(f"NOT READY: {commit}\n  " + "\n  ".join(red))
    runs = json.loads(ask("gh", "api", f"repos/{{owner}}/{{repo}}/actions/runs?head_sha={commit}&branch=main"))
    if not passed_on_main(runs["workflow_runs"]):
        sys.exit(f"NOT READY: {commit}\n  only tested as part of a pull request: release the commit on main")
    files = ask("git", "archive", commit)
    Path(folder).mkdir(parents=True)  # a folder that is already there may hold something else
    subprocess.run(["tar", "-x", "-C", folder], input=files, check=True)
    print(f"Ready: every check of {commit} passed. Release from {folder}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(*sys.argv[1:])
