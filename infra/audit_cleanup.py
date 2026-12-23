"""Report possible unreferenced R2 objects from a verified backup. Never deletes."""
import argparse,json,pathlib
from backup_media import verify

def candidates(manifest,metadata):
    if any(not isinstance(metadata.get(k),list) for k in ("tracks","transmissions","songs")):
        raise ValueError("Incomplete references")
    # Legacy tables/URLs may refer to legacy buckets; exclude them completely.
    # Match both direct path and full URL conservatively for legacy songs.
    refs=set()
    for row in metadata["tracks"]+metadata["transmissions"]:
        if row.get("audio_path"):refs.add("audio/"+row["audio_path"])
        if row.get("cover_path"):refs.add("covers/"+row["cover_path"])
    legacy=json.dumps(metadata["songs"],ensure_ascii=False)
    return [r["key"] for r in manifest["objects"] if r["key"].startswith(("audio/","covers/")) and r["key"] not in refs and r["key"].split("/",1)[1] not in legacy]

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("verified_backup");args=p.parse_args()
    directory=pathlib.Path(args.verified_backup);m=verify(directory)
    refs=json.loads((directory/"metadata.json").read_text())
    print("Potentially unreferenced current objects:",len(candidates(m,refs)))
    print("No deletion performed. Must recheck a live frozen snapshot before clearing any object.")
