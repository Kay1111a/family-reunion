"""Create a portable source distribution, including a ready-to-serve web build."""
import sys
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
target = Path(sys.argv[1]).resolve()
target.parent.mkdir(parents=True, exist_ok=True)
top_files = {"README.md", "Cargo.toml", "Cargo.lock", ".github/workflows/android.yml", ".github/workflows/web-windows.yml"}
trees = {"core","desktop","launcher","dist","scripts","tests","android"}
with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=8) as archive:
    for path in sorted(root.rglob("*")):
        relative = path.relative_to(root)
        if not path.is_file() or path == target or path.suffix.lower() in {".jks", ".p12", ".keystore", ".idsig"}:
            continue
        if relative.as_posix() not in top_files and relative.parts[0] not in trees:
            continue
        if relative.parts[:2] == ("dist","downloads") or "__pycache__" in relative.parts:
            continue
        if relative.parts[0] == "dist" and (path.name == "qa.html" or path.name.startswith("qa-")):
            continue
        archive.write(path, "Family-Reunion/" + relative.as_posix())
