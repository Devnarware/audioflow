"""Build a standalone, reproducible ZIP from the extension runtime files."""
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "extension"


def main():
    manifest = json.loads((SOURCE / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    if version != json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]:
        raise SystemExit("Version mismatch between manifest.json and package.json")

    files = {"manifest.json", manifest["background"]["service_worker"],
             manifest["action"]["default_popup"], *manifest["icons"].values(),
             *manifest["action"]["default_icon"].values()}
    for entry in manifest["content_scripts"]:
        files.update(entry["js"])
    for folder in ("background", "content", "shared", "popup"):
        for path in (SOURCE / folder).rglob("*"):
            if path.suffix in {".js", ".css", ".html"} and not path.name.startswith("."):
                files.add(path.relative_to(SOURCE).as_posix())

    output = ROOT / "dist" / f"AudioFlow-{version}.zip"
    output.parent.mkdir(exist_ok=True)
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
        for name in sorted(files):
            path = SOURCE / name
            if not path.resolve().is_relative_to(SOURCE) or not path.is_file():
                raise SystemExit(f"Missing or invalid extension file {name}")
            archive.writestr(ZipInfo(name), path.read_bytes(), compress_type=ZIP_DEFLATED)
    print(output.relative_to(ROOT))


if __name__ == "__main__":
    main()
