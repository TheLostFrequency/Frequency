"""Private R2 backup/verification/recovery. Never deletes cloud objects.
Use only on an encrypted, trusted local drive. Metadata and media are sensitive.
"""
import argparse
import hashlib
import json
import os
import pathlib
import shutil
import tempfile
from migrate_media import client, objects, digest, required, MAX_BYTES

def hashfile(path):
    return digest(path.open("rb"))

def keyfile(key):
    return hashlib.sha256(key.encode()).hexdigest() + ".bin"

def snapshot(s3, bucket, metadata, output):
    output = pathlib.Path(output)
    if output.exists():
        raise FileExistsError("Choose a new backup directory.")
    raw = pathlib.Path(metadata).read_bytes()
    info = json.loads(raw)
    if info.get("version") != 1 or any(not isinstance(info.get(k), list) for k in ("tracks","transmissions","songs","profiles")):
        raise ValueError("Invalid metadata snapshot.")
    inventory = dict(objects(s3, bucket))
    if not inventory or sum(inventory.values()) > MAX_BYTES:
        raise ValueError("Empty or oversized inventory; stop for review.")
    # Temporary sibling directory; atomic rename after full verification.
    tmp = pathlib.Path(tempfile.mkdtemp(prefix=".frequency-backup-", dir=output.parent))
    try:
        (tmp/"media").mkdir(mode=0o700)
        (tmp/"metadata.json").write_bytes(raw)
        records = []
        for key,size in sorted(inventory.items()):
            result = s3.get_object(Bucket=bucket,Key=key)
            filename = keyfile(key)
            with (tmp/"media"/filename).open("xb") as out:
                actual,sha = digest(result["Body"],out)
            if actual != size:
                raise ValueError("Object size changed during backup.")
            records.append({"key":key,"size":actual,"sha256":sha,"content_type":result.get("ContentType") or "application/octet-stream"})
        if dict(objects(s3,bucket)) != inventory:
            raise ValueError("Inventory changed; freeze writes and retry.")
        manifest={"version":1,"bucket":bucket,"metadata_sha256":hashlib.sha256(raw).hexdigest(),"objects":records}
        (tmp/"manifest.json").write_text(json.dumps(manifest,indent=2),encoding="utf8")
        verify(tmp)
        if output.exists():
            raise FileExistsError("Destination already exists.")
        tmp.rename(output)
        return len(records),sum(r["size"] for r in records)
    finally:
        if tmp.exists():shutil.rmtree(tmp)

def verify(directory):
    directory=pathlib.Path(directory)
    manifest=json.loads((directory/"manifest.json").read_text())
    if manifest.get("version")!=1 or not isinstance(manifest.get("objects"),list) or not manifest["objects"]:raise ValueError("Invalid manifest")
    if hashfile(directory/"metadata.json")[1]!=manifest["metadata_sha256"]:raise ValueError("Metadata checksum mismatch")
    seen=set();total=0
    for entry in manifest["objects"]:
        key=entry["key"];size=entry["size"]
        if not isinstance(key,str) or not key or key in seen or not isinstance(size,int) or size<0:raise ValueError("Invalid/duplicate object")
        seen.add(key);total+=size
        path=directory/"media"/keyfile(key)
        if path.is_symlink() or hashfile(path)!=(size,entry["sha256"]):raise ValueError("Media checksum mismatch")
    if total>MAX_BYTES:raise ValueError("Backup exceeds safety budget")
    return manifest

def restore(s3,bucket,directory,write=False):
    manifest=verify(directory)
    if bucket==manifest["bucket"]:raise ValueError("Restore only to a separate recovery bucket.")
    existing=dict(objects(s3,bucket))
    expected={r["key"]:r["size"] for r in manifest["objects"]}
    if any(k not in expected for k in existing):raise ValueError("Unexpected recovery objects; stop.")
    for entry in manifest["objects"]:
        key=entry["key"]
        if key in existing:
            if digest(s3.get_object(Bucket=bucket,Key=key)["Body"])!=(entry["size"],entry["sha256"]):raise ValueError("Recovery collision; no overwrite.")
        elif write:
            with (pathlib.Path(directory)/"media"/keyfile(key)).open("rb") as f:
                s3.put_object(Bucket=bucket,Key=key,Body=f,ContentLength=entry["size"],ContentType=entry["content_type"],IfNoneMatch="*")
            if digest(s3.get_object(Bucket=bucket,Key=key)["Body"])!=(entry["size"],entry["sha256"]):raise ValueError("Recovery checksum mismatch")
    if write and dict(objects(s3,bucket))!=expected:raise ValueError("Recovery inventory mismatch.")
    return len(expected)

def main():
    os.umask(0o077)
    p=argparse.ArgumentParser(description=__doc__);sub=p.add_subparsers(dest="action",required=True)
    a=sub.add_parser("snapshot");a.add_argument("metadata");a.add_argument("directory")
    a=sub.add_parser("verify");a.add_argument("directory")
    a=sub.add_parser("restore");a.add_argument("directory");a.add_argument("--write",action="store_true");a.add_argument("--confirm-bucket");a.add_argument("--confirmed-other-storage-bytes",type=int)
    args=p.parse_args()
    if args.action=="verify":
        m=verify(args.directory);print("Verified",len(m["objects"]),"objects and metadata")
    elif args.action=="snapshot":
        n,size=snapshot(client("R2","auto"),required("R2_BUCKET"),args.metadata,args.directory);print("Verified backup:",n,"objects,",size,"bytes")
    else:
        bucket=required("R2_RESTORE_BUCKET")
        if args.write:
            if args.confirm_bucket!=bucket:p.error("Explicit --confirm-bucket required")
            if args.confirmed_other_storage_bytes is None or args.confirmed_other_storage_bytes<0:p.error("Confirm provider-wide bytes in all other buckets")
            recovered=sum(r["size"] for r in verify(args.directory)["objects"])
            if recovered+args.confirmed_other_storage_bytes>MAX_BYTES:p.error("Recovery would exceed the 8 GB account safety ceiling")
        n=restore(client("R2","auto"),bucket,args.directory,args.write);print("Verified recovery" if args.write else "Dry run",n,"objects")
if __name__=="__main__":
    try:main()
    except Exception as exc:
        # Do not echo object names or secrets from SDK errors.
        print("Stopped safely:",type(exc).__name__)
        raise SystemExit(1)
