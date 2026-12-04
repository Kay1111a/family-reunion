#!/usr/bin/env bash
set -euo pipefail
project=$(cd "$(dirname "$0")/.." && pwd)
destination=$(realpath -m "$1")
cd "$project"
target=x86_64-pc-windows-gnu
metadata=$(cargo metadata --locked --format-version 1 --no-deps)
build_dir=$(python3 -c 'import sys,json; print(json.load(sys.stdin)["target_directory"])' <<< "$metadata")
version=$(python3 -c 'import sys,json; print(next(p["version"] for p in json.load(sys.stdin)["packages"] if p["name"] == "kinfolk-atlas"))' <<< "$metadata")
cargo build --locked --release --target wasm32-unknown-unknown -p kinfolk-core
cp "$build_dir/wasm32-unknown-unknown/release/kinfolk_core.wasm" dist/vendor/kinfolk-core.wasm
cargo build --locked --release --target "$target" -p kinfolk-atlas
KINFOLK_GUI_EXE="$build_dir/$target/release/kinfolk-atlas.exe"
KINFOLK_WEBVIEW_DLL=$(find "$build_dir/$target/release/build" -path '*/webview2-com-sys-*/out/x64/WebView2Loader.dll' -print -quit)
test -s "$KINFOLK_GUI_EXE"
test -s "$KINFOLK_WEBVIEW_DLL"
KINFOLK_BUILD_ID=$(cat "$KINFOLK_GUI_EXE" "$KINFOLK_WEBVIEW_DLL" | sha256sum | cut -c1-20)
export KINFOLK_GUI_EXE KINFOLK_WEBVIEW_DLL KINFOLK_BUILD_ID
mkdir -p "$(dirname "$destination")"
cd launcher
numeric_version=${version%%[-+]*}
cat > "$build_dir/reunion-version.h" <<EOF
#define REUNION_VERSION_NUMERIC ${numeric_version//./,},0
#define REUNION_VERSION_STRING "$version"
EOF
x86_64-w64-mingw32-windres -I "$build_dir" app.rc -O coff -o "$build_dir/kinfolk-icon.o"
rustc --edition 2021 --target "$target" -C opt-level=s -C strip=symbols -C "link-arg=$build_dir/kinfolk-icon.o" main.rs -o "$destination"
