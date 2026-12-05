#!/usr/bin/env bash
# Run with sudo on the selected Ubuntu VPS after inspecting its existing state.
# Repository setup follows https://docs.docker.com/engine/install/ubuntu/ .
set -euo pipefail
if [ "$(id -u)" -ne 0 ]; then
  printf '%s\n' 'Run this script with sudo.' >&2
  exit 1
fi
. /etc/os-release
if [ "$ID" != ubuntu ] || [ "$VERSION_ID" != 24.04 ]; then
  printf '%s\n' 'This deployment was prepared for Ubuntu 24.04; inspect other systems first.' >&2
  exit 1
fi
if command -v docker >/dev/null 2>&1; then
  docker version
  docker compose version
  exit 0
fi
for zoigram_package in docker.io docker-compose docker-compose-v2 docker-doc docker-buildx podman-docker containerd runc; do
  if dpkg-query -W -f='${db:Status-Status}' "$zoigram_package" 2>/dev/null | grep -qx installed; then
    printf 'Existing conflicting package %s requires review before installation.\n' "$zoigram_package" >&2
    exit 1
  fi
done
if [ -e /etc/apt/sources.list.d/docker.sources ] || [ -e /etc/apt/sources.list.d/docker.list ]; then
  printf '%s\n' 'An existing Docker repository configuration requires review.' >&2
  exit 1
fi
export DEBIAN_FRONTEND=noninteractive
apt-get -o DPkg::Lock::Timeout=120 update
apt-get -o DPkg::Lock::Timeout=120 install -y ca-certificates curl
install -m 0755 -d /etc/apt/keyrings
curl --fail --silent --show-error --location https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod 0644 /etc/apt/keyrings/docker.asc
zoigram_architecture=$(dpkg --print-architecture)
cat >/etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: noble
Components: stable
Architectures: $zoigram_architecture
Signed-By: /etc/apt/keyrings/docker.asc
EOF
apt-get -o DPkg::Lock::Timeout=120 update
apt-get -o DPkg::Lock::Timeout=120 install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
docker version
docker compose version
