#!/usr/bin/env bash
# Create a smaller WebP preview of a static JPEG/PNG; original stays untouched.
set -euo pipefail
if [[ $# != 2 || "${2,,}" != *.webp || -e "$2" ]]; then
  echo "Usage: prepare_artwork.sh SOURCE.jpg NEW.webp (new output only)" >&2; exit 2
fi
case "${1,,}" in *.jpg|*.jpeg|*.png) ;; *) echo "Only static JPEG/PNG inputs supported" >&2; exit 2;; esac
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# Limit both dimensions, never upscale; keep enough detail for 1080px story cards.
ffmpeg -nostdin -v error -i "$1" -frames:v 1 -vf "scale='min(1600,iw)':'min(1600,ih)':force_original_aspect_ratio=decrease" -c:v libwebp -quality 90 "$tmp/preview.webp"
before=$(wc -c < "$1"); after=$(wc -c < "$tmp/preview.webp")
if (( after >= before )); then echo "No size saving, keep original"; exit 0; fi
# noclobber protects destination if a concurrent process creates it.
( set -o noclobber; cat "$tmp/preview.webp" > "$2" )
echo "Preview: $before -> $after bytes. Inspect before replacing any artwork."
