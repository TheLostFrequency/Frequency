"""Copy Frequency's private media to R2 without modifying the source.

Dry run by default. Requires explicitly provisioned S3 credentials in environment.
Run only locally or on a trusted, private runner; never commit credentials.
"""
import argparse
import hashlib
import os
import sys
import tempfile
from urllib.parse import urlparse

BUCKETS = ("audio", "covers", "audio-files", "cover-art")
CHUNK = 1024 * 1024
MAX_BYTES = 8_000_000_000  # conservative initial migration guard, below free tier


def required(key):
    value = os.environ.get(key)
    if not value:
        raise RuntimeError("Missing environment variable: " + key)
    return value


def client(prefix, region):
    import boto3
    from botocore.config import Config
    endpoint = required(prefix + "_ENDPOINT")
    host = urlparse(endpoint).hostname or ""
    if urlparse(endpoint).scheme != "https":
        raise RuntimeError("Only HTTPS endpoints are accepted.")
    if prefix == "SOURCE" and not host.endswith(".supabase.co"):
        raise RuntimeError("Unexpected source endpoint.")
    if prefix == "R2" and not host.endswith(".r2.cloudflarestorage.com"):
        raise RuntimeError("Unexpected R2 endpoint.")
    return boto3.client(
        "s3", endpoint_url=endpoint, region_name=region,
        aws_access_key_id=required(prefix + "_ACCESS_KEY_ID"),
        aws_secret_access_key=required(prefix + "_SECRET_ACCESS_KEY"),
        config=Config(signature_version="s3v4",
                      s3={"addressing_style": "path"},
                      request_checksum_calculation="when_required",
                      response_checksum_validation="when_required"),
    )


def objects(s3, bucket):
    for page in s3.get_paginator("list_objects_v2").paginate(Bucket=bucket):
        for obj in page.get("Contents", []):
            yield obj["Key"], int(obj["Size"])


def digest(body, sink=None):
    h, size = hashlib.sha256(), 0
    try:
        while True:
            chunk = body.read(CHUNK)
            if not chunk:
                return size, h.hexdigest()
            h.update(chunk)
            size += len(chunk)
            if sink is not None:
                sink.write(chunk)
    finally:
        body.close()


def migrate(source, dest, target_bucket, copy=False):
    inventory = [(bucket, key, size)
                 for bucket in BUCKETS for key, size in objects(source, bucket)]
    target_inventory = dict(objects(dest, target_bucket))
    total = sum(size for _, _, size in inventory)
    expected = {bucket + "/" + key: size for bucket, key, size in inventory}
    additional = sum(size for key, size in expected.items()
                     if key not in target_inventory)
    if sum(target_inventory.values()) + additional > MAX_BYTES:
        raise RuntimeError("Migration exceeds the 8 GB safety ceiling.")
    print(f"Source: {len(inventory)} objects / {total:,} bytes")
    print(f"Destination existing: {len(target_inventory)} objects / {sum(target_inventory.values()):,} bytes")
    if not copy:
        print("Dry run only; no downloads or writes performed.")
        return
    if not inventory:
        raise RuntimeError("Source inventory unexpectedly empty.")
    for index, (bucket, key, size) in enumerate(inventory, 1):
        target = bucket + "/" + key
        data = source.get_object(Bucket=bucket, Key=key)
        with tempfile.TemporaryFile() as f:
            actual, original = digest(data["Body"], f)
            if actual != size:
                raise RuntimeError(f"Source size changed at object {index}; stop and re-inventory.")
            if target in target_inventory:
                existing = dest.get_object(Bucket=target_bucket, Key=target)
                if digest(existing["Body"]) != (actual, original):
                    raise RuntimeError(f"Destination collision at object {index}; no overwrite attempted.")
            else:
                f.seek(0)
                kwargs = {"ContentType": data.get("ContentType") or "application/octet-stream",
                          "ContentLength": actual, "IfNoneMatch": "*"}
                for name in ("ContentDisposition", "ContentEncoding", "ContentLanguage"):
                    if data.get(name):
                        kwargs[name] = data[name]
                dest.put_object(Bucket=target_bucket, Key=target, Body=f, **kwargs)
                verified = dest.get_object(Bucket=target_bucket, Key=target)
                if digest(verified["Body"]) != (actual, original):
                    raise RuntimeError(f"Read-back verification failed at object {index}.")
        print(f"Verified {index}/{len(inventory)} objects.")
    final_inventory = [(bucket, key, size)
                       for bucket in BUCKETS for key, size in objects(source, bucket)]
    if sorted(final_inventory) != sorted(inventory):
        raise RuntimeError("Source inventory changed during migration; rerun before cutover.")
    print("All source objects verified byte-for-byte in R2. SOURCE UNCHANGED.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--copy", action="store_true", help="Copy and verify; never delete source.")
    opt = parser.parse_args()
    try:
        migrate(client("SOURCE", required("SOURCE_REGION")), client("R2", "auto"),
                required("R2_BUCKET"), opt.copy)
    except Exception as exc:
        # SDK exceptions may contain private object names or signed request details.
        print("Migration stopped safely:", type(exc).__name__, file=sys.stderr)
        if isinstance(exc, RuntimeError):
            print(str(exc), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
