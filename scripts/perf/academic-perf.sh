#!/usr/bin/env bash
# Loads a large college into an EMPTY throwaway database that has all migrations, and times what every page asks for.
#   DATABASE_URL=postgresql://... bash scripts/perf/academic-perf.sh      (docs/PRODUCTION_READINESS.md has the last numbers)
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${DATABASE_URL:?Set DATABASE_URL to a throwaway database}"
case "$DATABASE_URL" in *supabase.co* | *supabase.com*) echo "This is a live project. It only runs on a throwaway database." >&2; exit 2;; esac
psql "$DATABASE_URL" -X -q -f scripts/perf/academic-load.sql
psql "$DATABASE_URL" -X -q -f scripts/perf/academic-time.sql
psql "$DATABASE_URL" -X -q -f scripts/perf/academic-queue.sql
