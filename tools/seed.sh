#!/bin/sh

set -eu

if [ "$#" -ne 2 ] || [ -z "$1" ] || [ -z "$2" ]; then
  echo "usage: $0 ORG_NAME USER_NAME" >&2
  exit 2
fi

org_name=$1
user_name=$2

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
project_dir=$(CDPATH= cd -- "$script_dir/.." && pwd)
cd "$project_dir"

backend_container=$(docker compose ps -q backend)
if [ -z "$backend_container" ]; then
  echo "error: the backend container is not running; run 'docker compose up -d' first" >&2
  exit 1
fi

backend_image=$(docker inspect --format '{{.Image}}' "$backend_container")

run_tacla() {
  docker run --rm -i \
    --volumes-from "$backend_container" \
    --env DATABASE_PATH=/data/tacla.db \
    --entrypoint /usr/local/bin/tacla \
    "$backend_image" "$@"
}

json_id() {
  sed -n 's/^[[:space:]]*"id":[[:space:]]*\([0-9][0-9]*\),*$/\1/p'
}

organization_output=$(run_tacla organizations create --name "$org_name" --if-not-exists)
org_id=$(printf '%s\n' "$organization_output" | json_id)
printf '%s\n' "$organization_output"

user_output=$(run_tacla users create \
  --name "$user_name" \
  --password test \
  --allow-insecure-password \
  --if-not-exists)
user_id=$(printf '%s\n' "$user_output" | json_id)
printf '%s\n' "$user_output"

run_tacla organization-users create \
  --organization-id "$org_id" \
  --user-id "$user_id" \
  --role admin \
  --if-not-exists

run_tacla channels create \
  --organization-id "$org_id" \
  --type normal \
  --name home \
  --is-public \
  --if-not-exists

echo "Seed complete: sign in at http://localhost:3000 with $user_name / test"
echo "Organization: $org_name (id $org_id); channel: #home"
