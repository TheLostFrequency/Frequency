#!/usr/bin/env python3
"""Create smaller audition copies. Never edits originals or writes to live storage."""
import argparse
import json
import pathlib
import subprocess
import tempfile

def probe(path):
    return json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries",
        "format=duration,size:stream=codec_type,codec_name,channels",
        "-of", "json", str(path)
    ]))

def convert(source, destination):
    original = probe(source)
    audio = [s for s in original.get("streams", []) if s["codec_type"] == "audio"]
    if len(audio) != 1 or audio[0].get("channels", 0) not in (1, 2):
        raise ValueError("Expected one mono or stereo audio stream; preserve source")
    length = float(original["format"]["duration"])
    if length <= 0:
        raise ValueError("Invalid duration")
    # Skip compact files, avoid transcoding already efficiently encoded audio.
    if source.stat().st_size * 8 / length <= 220_000:
        return {"status": "already compact", "original_bytes": source.stat().st_size}
    if destination.exists():
        raise FileExistsError(destination)
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        candidate = pathlib.Path(tmp) / "audition.m4a"
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-i", str(source),
                        "-map", "0:a:0", "-map_metadata", "0", "-c:a", "aac",
                        "-b:a", "192k", "-movflags", "+faststart", str(candidate)], check=True)
        result = probe(candidate)
        if abs(float(result["format"]["duration"]) - length) > 0.2:
            raise ValueError("Duration mismatch; preserve source")
        if candidate.stat().st_size >= source.stat().st_size:
            return {"status": "no saving", "original_bytes": source.stat().st_size}
        # Exclusive creation, no overwrite even if another process creates the file.
        with destination.open("xb") as out, candidate.open("rb") as inp:
            import shutil
            shutil.copyfileobj(inp, out)
    return {"status": "audition copy", "original_bytes": source.stat().st_size,
            "candidate_bytes": destination.stat().st_size, "duration_seconds": length}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=pathlib.Path)
    parser.add_argument("destination", type=pathlib.Path, help="New .m4a filename, outside source folder recommended")
    args = parser.parse_args()
    if args.destination.suffix.lower() != ".m4a" or args.destination.resolve() == args.source.resolve():
        parser.error("Choose a distinct .m4a destination")
    print(json.dumps(convert(args.source, args.destination), indent=2))

if __name__ == "__main__":
    main()
