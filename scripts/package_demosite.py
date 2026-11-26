"""Package the existing Wagtail project for static hosting, without local state."""

from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "web/examples/wagtail/application.zip"


def main():
    files = {}
    for directory in ("demosite", "home", "search"):
        source = ROOT / "demosite" / directory
        for path in source.rglob("*"):
            if not path.is_file() or "__pycache__" in path.parts:
                continue
            if path.name in {"local.py", ".DS_Store"} or path.suffix not in {".py", ".html", ".css", ".js", ".svg", ".png", ".jpg", ".webp"}:
                continue
            files[str(path.relative_to(ROOT / "demosite"))] = path
    for path in (ROOT / "playground/wagtail").glob("*.py"):
        files[path.name] = path
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(OUTPUT, "w", compression=ZIP_DEFLATED) as archive:
        for name, path in sorted(files.items()):
            info = ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, path.read_bytes())
    print(f"Packaged {len(files)} source files into {OUTPUT.relative_to(ROOT)} ({OUTPUT.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
