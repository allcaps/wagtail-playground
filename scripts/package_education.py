"""Package the full default starter separately from browser configuration and data."""

from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "web/examples/education/application.zip"


def main():
    source = ROOT / "demoproject"
    if not (source / "manage.py").is_file():
        raise FileNotFoundError("The generated demoproject/manage.py starter is missing.")
    files = {}
    for path in source.rglob("*"):
        relative = path.relative_to(source)
        if not path.is_file() or relative.parts[0] in {"media", "static"}:
            continue
        if any(part in {"__pycache__", ".git", ".venv", "node_modules"} for part in relative.parts):
            continue
        if path.name in {"local.py", ".DS_Store"} or path.suffix in {".pyc", ".pyo"}:
            continue
        if path.name.endswith((".sqlite3", ".sqlite3-journal", ".sqlite3-wal", ".sqlite3-shm")):
            continue
        files["source/" + relative.as_posix()] = path
    for path in (ROOT / "playground/education").glob("*.py"):
        files[path.name] = path
    files["wagtail_bootstrap.py"] = ROOT / "playground/wagtail/wagtail_bootstrap.py"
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
