#!/usr/bin/env bash
# Puts the Christmas card share videos (launch key card_share_video) into a hosted server's public file storage,
# from this Mac, using the storage settings already inside that server's running backend container. Copies the
# folder's christmas-*.mp4 films and uploads exactly those (all of them, or only new pictures' films, such as 106-135),
# writing only card-videos/v1/<design id>.mp4; nothing else changes.
#
#   scripts/deploy/upload-card-videos.sh <ssh target> <container> [folder]
#     e.g. scripts/deploy/upload-card-videos.sh ec2-user@<staging host> pantopus-backend-staging
#          scripts/deploy/upload-card-videos.sh ec2-user@<production host> pantopus-backend
#   folder: the films (default test-results/card-videos, made by frontend/apps/web/scripts/film-card-videos.cjs)
#
# The container must run a release that has backend/scripts/upload-card-videos.js (dev from November 14 on).
# SSH options (a key, -o IdentitiesOnly=yes) go in SSH_OPTS. Prints a dry run first and asks before uploading.
set -euo pipefail
TARGET=${1:?ssh target, e.g. ec2-user@host}
CONTAINER=${2:?backend container, e.g. pantopus-backend}
FOLDER=${3:-test-results/card-videos}
# Both go into commands run on the host: a Docker container name and an SSH destination, nothing else.
[[ "$CONTAINER" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || { echo "not a container name: $CONTAINER"; exit 1; }
[[ "$TARGET" =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$ ]] || { echo "not an SSH destination: $TARGET"; exit 1; }
read -r -a SSH <<< "ssh ${SSH_OPTS:-}"
read -r -a SCP <<< "scp ${SSH_OPTS:-}"
count=$(find "$FOLDER" -maxdepth 1 -name 'christmas-*.mp4' | wc -l | tr -d ' ')
[ "$count" -gt 0 ] || { echo "no christmas-*.mp4 in $FOLDER"; exit 1; }
# The pictures these films are for, by their file names; the server refuses one it doesn't know.
ONLY=$(find "$FOLDER" -maxdepth 1 -name 'christmas-*.mp4' -exec basename {} .mp4 \; | sort | paste -sd, -)
# Two or three digits: 01-105, and the museum paintings 106-135 (the card round of November 28, 2026).
[[ "$ONLY" =~ ^christmas-[0-9]{4}-[0-9]{2,3}(,christmas-[0-9]{4}-[0-9]{2,3})*$ ]] || { echo "unexpected file names in $FOLDER"; exit 1; }
# A new folder on the host for this run, not a fixed name in its shared /tmp. Others may read it, as the
# container's user must read the copy, but only this account writes it.
host_dir=$("${SSH[@]}" "$TARGET" 'd=$(mktemp -d /tmp/card-videos.XXXXXXXX) && chmod 755 "$d" && echo "$d"')
[[ "$host_dir" =~ ^/tmp/card-videos\.[A-Za-z0-9]{8}$ ]] || { echo "could not make a folder on $TARGET"; exit 1; }
echo "Copying $count videos to $TARGET:$host_dir"
"${SCP[@]}" -q "$FOLDER"/christmas-*.mp4 "$TARGET:$host_dir/"
"${SSH[@]}" "$TARGET" "docker cp $host_dir/. $CONTAINER:/tmp/card-videos && docker exec $CONTAINER node scripts/upload-card-videos.js /tmp/card-videos --only $ONLY --dry-run | head -3"
read -r -p "Upload them to that server's storage now? [y/N] " answer
[ "$answer" = y ] || { "${SSH[@]}" "$TARGET" "rm -rf $host_dir"; echo "Not uploaded."; exit 0; }
"${SSH[@]}" "$TARGET" "docker exec $CONTAINER node scripts/upload-card-videos.js /tmp/card-videos --only $ONLY && docker exec -u root $CONTAINER rm -rf /tmp/card-videos; rm -rf $host_dir"
