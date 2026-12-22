#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
dest=${GEOGUARD_DATA_DIR:-${DEST_DIR:-ipblocks}}
mkdir -p -- "$dest"
tmp=$(mktemp -d "$dest/.import.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
provider=${GEOGUARD_PROVIDER:-https://github.com/ipverse/country-ip-blocks.git}
keep=${GEOGUARD_KEEP_SNAPSHOTS:-3}
[[ $keep =~ ^[1-9][0-9]*$ ]] || { echo "GEOGUARD_KEEP_SNAPSHOTS must be at least 1" >&2; exit 2; }
git clone --quiet --depth 1 "$provider" "$tmp/source"
revision=$(git -C "$tmp/source" rev-parse HEAD)
node scripts/import.mjs "$tmp/source/country" "$tmp/data" "$provider" "$revision"
release="snapshot-${tmp##*.}"
mv -- "$tmp/data" "$dest/$release"
ln -s "$release" "$tmp/current"
mv -Tf -- "$tmp/current" "$dest/current"
echo "Published $revision in $dest/$release"
# Keep recent snapshots for rollback and for requests that are still reading them.
count=0
while IFS= read -r -d '' entry; do
  count=$((count + 1))
  name=${entry#* }
  if ((count > keep)) && [[ $name != "$release" ]]; then rm -rf -- "${dest:?}/$name"; fi
done < <(find "$dest" -mindepth 1 -maxdepth 1 -type d -name 'snapshot-*' -printf '%T@ %f\0' | sort -zrn)
