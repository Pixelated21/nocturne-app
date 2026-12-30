#!/bin/sh
# Scan every ref and the whole history of a repository with a pinned gitleaks.
# Usage: sh scripts/scan-secrets.sh [repository]
set -eu
repo=$(cd "${1:-.}" && pwd)
image="zricethezav/gitleaks:v8.28.0"
docker run --rm -v "$repo:/repo:ro" "$image" git /repo --log-opts=--all --redact --no-banner --verbose
