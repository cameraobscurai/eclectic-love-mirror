#!/usr/bin/env bash
# GitHub sets missing optional secrets to "". Vite treats an empty process
# variable as an override of .env, so CI otherwise skips the published catalog.
# Keep real overrides; only clear empty optional public-client settings.
set -euo pipefail
for key in VITE_SUPABASE_URL VITE_SUPABASE_PUBLISHABLE_KEY VITE_SUPABASE_PROJECT_ID; do
  if [[ -z "${!key:-}" ]]; then unset "$key"; fi
done
exec "$@"
