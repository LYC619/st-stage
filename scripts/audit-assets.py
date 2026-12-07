"""Read-only repository image audit; optionally export cleaned copies into a new directory.

Requires Pillow. Never overwrites source assets or guesses their license.
"""
import argparse
import hashlib
import json
from pathlib import Path
from PIL import Image, UnidentifiedImageError


def audit(root: Path, output: Path | None = None):
    if output:
        output = output.resolve()
        if output == root or root in output.parents:
            raise ValueError("Export directory must be outside the source asset tree")
        output.mkdir(parents=True, exist_ok=False)
    rows, seen = [], {}
    for source in sorted(root.rglob("*")):
        if not source.is_file() or source.suffix.lower() not in {".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".bmp"}:
            continue
        if source.is_symlink():
            raise ValueError(f"Linked asset must be reviewed manually: {source}")
        relative = source.relative_to(root).as_posix()
        raw = source.read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        row = {"path": relative, "bytes": len(raw), "sha256": digest, "category": relative.split("/")[0], "license": "unchanged; verify original rights before redistribution"}
        if digest in seen:
            row["duplicate_of"] = seen[digest]
        else:
            seen[digest] = relative
        try:
            with Image.open(source) as image:
                row["width"], row["height"] = image.size
                row["frames"] = getattr(image, "n_frames", 1)
                rgba = image.convert("RGBA")
                bounds = rgba.getchannel("A").getbbox()
                row["opaque_bounds"] = bounds
                row["trim_available"] = row["frames"] == 1 and bounds is not None and bounds != (0, 0, *image.size)
                if output:
                    destination = output / "images" / f"{digest}.png"
                    if row["frames"] > 1:
                        destination = destination.with_suffix(source.suffix.lower())
                        if not destination.exists():
                            destination.parent.mkdir(parents=True, exist_ok=True)
                            destination.write_bytes(raw)
                    elif not destination.exists():
                        destination.parent.mkdir(parents=True, exist_ok=True)
                        (rgba.crop(bounds) if row["trim_available"] else rgba).save(destination)
                    row["exported_path"] = destination.relative_to(output).as_posix()
        except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
            row["error"] = str(error)
        rows.append(row)
    return {"format": "st-stage-asset-audit@1", "source": root.name, "files": rows, "summary": {"images": len(rows), "bytes": sum(row["bytes"] for row in rows), "duplicates": sum("duplicate_of" in row for row in rows), "trim_candidates": sum(row.get("trim_available", False) for row in rows), "errors": sum("error" in row for row in rows)}}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("assets"))
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--export-cleaned", type=Path)
    args = parser.parse_args()
    report = audit(args.root.resolve(), args.export_cleaned)
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if args.export_cleaned:
        (args.export_cleaned / "asset-map.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["summary"], ensure_ascii=False))
