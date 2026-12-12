#!/usr/bin/env bash
set -euo pipefail
version=$(node -p 'require("./package.json").version')
revision=ccca63ceb057cb02afa13adb9fdb7b5b673080d8
folder="MoffMusic-${version}-source"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "${tmp}/${folder}/vendor/amll" release
git archive HEAD | tar -x -C "${tmp}/${folder}"
curl --fail --silent --show-error --location "https://codeload.github.com/amll-dev/applemusic-like-lyrics/tar.gz/${revision}" \
  | tar xz --strip-components=1 -C "${tmp}/${folder}/vendor/amll"
tar -czf "release/${folder}.tar.gz" -C "$tmp" "$folder"
