#!/usr/bin/env bash
# Builds the Linux packages of Agent MCR, names them, writes SHA256SUMS and
# smoke-tests those very files.
#
# The one place the Linux packages are built and checked: the release
# workflow (.github/workflows/release.yml, job build-linux) runs it on the
# tag, and .github/workflows/linux-packages.yml runs it on pull requests, so
# a release runs exactly what a pull request tested.
#
#   build-and-smoke.sh [--version <version>] [--out <folder>] [--no-install]
#
#   1. Builds with `tauri build --bundles deb,appimage` for x86_64.
#   2. Copies them to <out>/Agent-MCR_<version>_amd64.deb and
#      <out>/Agent-MCR_<version>_amd64.AppImage and writes <out>/SHA256SUMS:
#      those two lines in that order, in sha256sum's format.
#   3. Checks the .deb's control fields (package agent-mcr, the version,
#      amd64) and that the AppImage holds usr/bin/agent-mcr; then, unless
#      --no-install, installs the .deb with apt (which must resolve its
#      Depends), checks /usr/bin/agent-mcr and that every library it links
#      is found, and removes the package again. The app is never started.
#
# It is meant for a clean CI runner: the install step needs sudo and refuses
# to run where the package agent-mcr is already installed, because its
# removal would remove that. Run it from anywhere after `npm ci` in the
# repository; <out> is relative to the repository root.
#
# --version is the version the build must carry: the release passes the
# tag's. Without it, the public version in VERSION.
set -euo pipefail

version='' out=out install=true
while [ $# -gt 0 ]; do
  case $1 in
    --version) version=$2; shift 2 ;;
    --out) out=$2; shift 2 ;;
    --no-install) install=false; shift ;;
    *) echo "usage: $0 [--version <version>] [--out <folder>] [--no-install]" >&2; exit 2 ;;
  esac
done

fail() {
  echo "::error::$1"
  exit 1
}

root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"

public=$(tr -d '[:space:]' < VERSION)
[ -n "$version" ] || version=$public
[ "$version" = "$public" ] || fail "VERSION says '$public', expected '$version'"
[[ $public =~ ^[0-9]{4}(0[1-9]|1[0-2])\.(0[1-9]|[12][0-9]|3[01])\.[1-9][0-9]?$ ]] ||
  fail "VERSION must be YYYYMM.DD.N with a release sequence from 1 through 99"
# The canonical SemVer tauri.conf.json carries: the day without its leading zero
canonical=$(sed -E 's/^([0-9]{6})\.0?([0-9]+)\.([0-9]+)$/\1.\2.\3/' <<<"$public")
configured=$(node -p 'require("./src-tauri/tauri.conf.json").version')
[ "$configured" = "$canonical" ] || fail "tauri.conf.json says '$configured', expected '$canonical' for $public"

if $install && [[ $(dpkg-query -W -f '${Status}' agent-mcr 2>/dev/null || true) == *'install ok'* ]]; then
  fail "The package agent-mcr is already installed: this script would remove it"
fi

# 1. Build. Packages left by an earlier build must not be the ones picked.
bundle=src-tauri/target/release/bundle
rm -rf "$bundle/deb" "$bundle/appimage"
# linuxdeploy is itself an AppImage: run it unpacked, so no FUSE is needed
APPIMAGE_EXTRACT_AND_RUN=1 node_modules/.bin/tauri build --bundles deb,appimage

# 2. Name them, write SHA256SUMS.
one() {
  local found
  mapfile -t found < <(find "$1" -maxdepth 1 -type f -name "$2")
  [ "${#found[@]}" = 1 ] || fail "Expected one $2 in $1, found ${#found[@]}"
  printf '%s\n' "${found[0]}"
}
deb_name="Agent-MCR_${version}_amd64.deb"
appimage_name="Agent-MCR_${version}_amd64.AppImage"
mkdir -p "$out"
cp "$(one "$bundle/deb" '*.deb')" "$out/$deb_name"
cp "$(one "$bundle/appimage" '*.AppImage')" "$out/$appimage_name"
chmod 755 "$out/$appimage_name"
(cd "$out" && sha256sum -- "$deb_name" "$appimage_name" > SHA256SUMS && cat SHA256SUMS)

# 3. Check the packages.
deb=$(cd "$out" && pwd)/$deb_name
field() { dpkg-deb -f "$deb" "$1"; }
[ "$(field Package)" = agent-mcr ] || fail "$deb_name is the package '$(field Package)', not agent-mcr"
[ "$(field Version)" = "$canonical" ] || fail "$deb_name says version '$(field Version)', expected $canonical"
[ "$(field Architecture)" = amd64 ] || fail "$deb_name is for '$(field Architecture)', not amd64"
# The whole listing first: a grep that stops at its match would end
# dpkg-deb with SIGPIPE, and pipefail would fail the step (review 17714 P3-1).
# Tauri's .deb names its paths without the leading ./ dpkg-deb usually shows
listing=$(dpkg-deb -c "$deb" | awk '{print $6}')
grep -qE '^(\./)?usr/bin/agent-mcr$' <<<"$listing" || fail "$deb_name holds no /usr/bin/agent-mcr"

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
(cd "$scratch" && APPIMAGE_EXTRACT_AND_RUN=1 "$root/$out/$appimage_name" --appimage-extract > /dev/null)
[ -x "$scratch/squashfs-root/usr/bin/agent-mcr" ] || fail "$appimage_name holds no usr/bin/agent-mcr"
kind=$(file -b "$scratch/squashfs-root/usr/bin/agent-mcr")
grep -q 'ELF 64-bit.*x86-64' <<<"$kind" || fail "The AppImage's agent-mcr is not an x86-64 ELF binary"
echo "Checked $deb_name and $appimage_name, version $public ($canonical)"

$install || exit 0

# Install, check, remove.
# shellcheck disable=SC2024 # the log is this user's, only apt runs as root
sudo apt-get install -y --no-install-recommends "$deb" > "$scratch/install.log" 2>&1 || { cat "$scratch/install.log"; fail "apt could not install $deb_name"; }
[ "$(dpkg-query -W -f '${Version}' agent-mcr)" = "$canonical" ] || fail "The installed agent-mcr is not version $canonical"
[ -x /usr/bin/agent-mcr ] || fail "The install left no /usr/bin/agent-mcr"
links=$(ldd /usr/bin/agent-mcr)
missing=$(grep 'not found' <<<"$links" || true)
[ -z "$missing" ] || fail "/usr/bin/agent-mcr links libraries the package's Depends do not bring: $missing"
echo "Installed /usr/bin/agent-mcr, version $canonical, every library found"

sudo apt-get remove -y agent-mcr > /dev/null
[ ! -e /usr/bin/agent-mcr ] || fail "Removing agent-mcr left /usr/bin/agent-mcr"
echo "Removed"
