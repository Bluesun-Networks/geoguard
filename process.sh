#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
dest=${GEOGUARD_DATA_DIR:-${DEST_DIR:-ipblocks}}
mkdir -p -- "$dest"
tmp=$(mktemp -d "$dest/.import.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
provider=https://github.com/ipverse/country-ip-blocks.git
git clone --quiet --depth 1 "$provider" "$tmp/source"
revision=$(git -C "$tmp/source" rev-parse HEAD)
node scripts/import.mjs "$tmp/source/country" "$tmp/data" "$provider" "$revision"
release="snapshot-${tmp##*.}"
mv -- "$tmp/data" "$dest/$release"
ln -s "$release" "$tmp/current"
mv -Tf -- "$tmp/current" "$dest/current"
echo "Published $revision in $dest/$release"
