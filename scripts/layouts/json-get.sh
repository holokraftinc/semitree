#!/usr/bin/env bash
# Prints one top-level value of a JSON file (null prints "null"). Used by generate-layouts.sh: json-get.sh file key
exec node -e 'const v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]; console.log(v === undefined ? "" : v === null ? "null" : v)' "$1" "$2"
