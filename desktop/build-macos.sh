#!/bin/bash
set -euo pipefail
export COPYFILE_DISABLE=1

cd "$(dirname "$0")/.."
repo="$PWD"
: "${1:?Usage: desktop/build-macos.sh BUILD_DIRECTORY OUTPUT_DMG}"
: "${2:?Usage: desktop/build-macos.sh BUILD_DIRECTORY OUTPUT_DMG}"
mkdir -p "$1" "$(dirname "$2")"
build="$(cd "$1" && pwd)"
output="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
[[ "$(uname -m)" == arm64 ]] || { echo "This build targets Apple Silicon." >&2; exit 1; }
[[ ! -e "$output" ]] || { echo "The output DMG already exists." >&2; exit 1; }

venv="$build/venv"
if [[ ! -x "$venv/bin/python" ]]; then
    python3 -m venv "$venv"
fi
"$venv/bin/python" -m pip install -q --disable-pip-version-check -r requirements.txt pyinstaller==6.22.3
npm --prefix web ci --no-audit --no-fund
npm --prefix web run build

"$venv/bin/python" -m PyInstaller --noconfirm --onefile --name joker-server --paths "$repo" \
    --distpath "$build/frozen" --workpath "$build/freeze-build" --specpath "$build" \
    --collect-submodules server.modules --collect-submodules uvicorn --collect-all anki \
    --collect-all ocrmac --collect-all pypdfium2_raw --collect-data certifi \
    --add-data "$repo/web/dist:web/dist" \
    --add-data "$repo/server/migrations:server/migrations" \
    --add-data "$repo/server/modules/focus/migrations:server/modules/focus/migrations" \
    --add-data "$repo/server/modules/notes/migrations:server/modules/notes/migrations" \
    desktop/server_entry.py

fetch() {
    local filename="$1" hash="$2" link="$3"
    if ! (cd "$build" && printf '%s  %s\n' "$hash" "$filename" | shasum -a 256 -c --status); then
        curl -fsSL --retry 3 -o "$build/$filename.part" "$link"
        mv "$build/$filename.part" "$build/$filename"
        (cd "$build" && printf '%s  %s\n' "$hash" "$filename" | shasum -a 256 -c)
    fi
}

llama=llama-b13735-bin-macos-arm64.tar.gz
chat=qwen2.5-0.5b-instruct-q4_k_m.gguf
embed=Qwen3-Embedding-0.6B-Q8_0.gguf
qwen_repo=https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67
fetch "$llama" 2a8e235b089ba4153fda75624be15b431543e180b1824c9f8c4ea7cc7567d578 \
    "https://github.com/ggml-org/llama.cpp/releases/download/b13735/$llama"
fetch "$chat" 74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db "$qwen_repo/$chat"
fetch "$embed" 06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439 \
    "https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/370f27d7550e0def9b39c1f16d3fbaa13aa67728/$embed"
tar -xzf "$build/$llama" -C "$build"

stage="$(mktemp -d "$build/disk.XXXXXX")"
app="$stage/Joker Study.app"
contents="$app/Contents"
models="$contents/Resources/Models"
inference="$contents/Frameworks/Inference"
notices="$contents/Resources/Licenses"
mkdir -p "$contents/MacOS" "$models" "$inference" "$notices"
cp desktop/Info.plist "$contents/Info.plist"
cp "$build/frozen/joker-server" "$contents/MacOS/"
llama_dir="$build/llama-b13735"
cp -RP "$llama_dir/llama-server" "$llama_dir"/libggml*.dylib "$llama_dir"/libllama.*.dylib \
    "$llama_dir"/libllama-common*.dylib "$llama_dir/libllama-server-impl.dylib" "$llama_dir"/libmtmd*.dylib "$inference/"
cp -c "$build/$chat" "$build/$embed" "$models/"
cp desktop/Lisez-moi.txt "$stage/"
icon=web/public/favicon.svg
if [[ "${JOKER_PERSONAL_CLIPS:-0}" == 1 ]]; then
    icon=desktop/personal-mask.svg
    mkdir "$contents/Resources/Theme"
    cp theme/study.mp4 theme/break.mp4 \
        theme/home.jpg theme/cafe.jpg theme/focus.png theme/overtime.png theme/mascot.png \
        theme/fond-equipe.jpg theme/fond-fete.jpg theme/fond-toits.jpg \
        theme/joker-cafe.png theme/joker-encre.png theme/joker-rouge.png \
        theme/portrait-encre.png theme/portrait-rouge.png "$contents/Resources/Theme/"
    cat >> "$stage/Lisez-moi.txt" <<'TXT'

L’édition personnelle inclut le thème Persona : l’image d’accueil,
les portraits de Joker et Morgana, les décors et les deux extraits.
La scène Study and break videos joue les extraits pendant le focus et la pause.
TXT
fi
cp LICENSE THIRD_PARTY_LICENSES.md "$notices/"
cp "$build/llama-b13735/LICENSE" "$notices/llama.cpp-MIT.txt"
curl -fsSL --retry 3 "$qwen_repo/LICENSE" -o "$notices/Qwen-Apache-2.0.txt"
"$venv/bin/python" desktop/archive-source.py "$stage/Source Code.zip" "$notices"

iconset="$stage/JokerStudy.iconset"
mkdir "$iconset"
sips -s format png "$icon" --out "$build/icon.png" >/dev/null
for size in 16 32 128 256 512; do
    sips -z "$size" "$size" "$build/icon.png" --out "$iconset/icon_${size}x${size}.png" >/dev/null
    double=$((size * 2))
    sips -z "$double" "$double" "$build/icon.png" --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$iconset" -o "$contents/Resources/JokerStudy.icns"
rm -r "$iconset"

xcrun swiftc -swift-version 5 -O -target arm64-apple-macos14.0 desktop/JokerStudy.swift -o "$contents/MacOS/JokerStudy"
find "$inference" -type f -exec codesign --force --sign - {} \;
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
ln -s /Applications "$stage/Applications"
echo "Built app: $app"
hdiutil create -volname "Joker Study" -srcfolder "$stage" -format UDZO -imagekey zlib-level=3 "$output"
