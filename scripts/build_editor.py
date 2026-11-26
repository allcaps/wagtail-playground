"""Prepare the downloaded VS Code web build for a same-site static hosting proof."""

import argparse
import json
from pathlib import Path
import shutil
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
COMMIT = "661626d0e72f97806550790a98fb87116c9db825"
DEFAULT_BUILD = ROOT / f"web/vscode-extension/.vscode-test-web/vscode-web-stable-{COMMIT}"


def build_editor(source, destination, origin):
    url = urlsplit(origin)
    if (url.scheme not in {"http", "https"} or not url.hostname or url.username or url.password
            or url.path or url.query or url.fragment
            or any(character in origin for character in "\r\n\t ;'\"<>\\")
            or (url.scheme == "http" and url.hostname != "playground.localhost")):
        raise ValueError("Use an HTTPS origin, or http://playground.localhost:<port> for local testing.")
    package = json.loads((source / "package.json").read_text())
    if package["version"] != "1.148.0" or not (source / "LICENSE").is_file():
        raise ValueError("Use the verified VS Code 1.148.0 web build, including its license.")
    core = source / "out/vs/workbench/workbench.web.main.internal.js"
    with core.open("rb") as stream:
        stream.seek(max(0, core.stat().st_size - 4096))
        if COMMIT.encode() not in stream.read():
            raise ValueError("The VS Code build does not match the pinned commit.")
    worker = Path("out/vs/workbench/services/extensions/worker/webWorkerExtensionHostIframe.html")
    content = (source / worker).read_text()
    # The official build permits HTTPS hosts but only bare localhost over HTTP.
    # Add our exact development origin without altering its scripts or validators.
    if url.scheme == "http":
        for directive in ("script-src", "connect-src"):
            needle = directive + " 'self'"
            if content.count(needle) != 1:
                raise ValueError("The extension-worker CSP changed; review the upstream build first.")
            content = content.replace(needle, needle + " " + origin)
    vendor = destination / "vendor"
    shutil.copytree(source, vendor, dirs_exist_ok=True)
    (vendor / worker).write_text(content)
    info = {"origin": origin, "version": package["version"], "commit": COMMIT}
    (destination / "build-info.json").write_text(json.dumps(info, indent=2) + "\n")
    print(f"Static editor ready: {origin}/vscode/ (VS Code {package['version']})")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", type=Path, default=DEFAULT_BUILD)
    parser.add_argument("--origin", default="http://playground.localhost:8000")
    args = parser.parse_args()
    if not args.build.is_dir():
        parser.error("Download the verified build with the VS Code extension's npm start command first, or supply --build.")
    build_editor(args.build, ROOT / "web/vscode", args.origin)


if __name__ == "__main__":
    main()
