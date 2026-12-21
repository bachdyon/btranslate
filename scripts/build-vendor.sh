#!/usr/bin/env bash
# Dựng lại thư mục vendor/ (onnxruntime-web + Piper phonemizer + piper.js).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
cd "$TMP"
npm init -y >/dev/null
npm i @mintplex-labs/piper-tts-web@1.0.5 @diffusionstudio/piper-wasm@1.0.0 esbuild >/dev/null
# Vá: cho phép chỉnh tốc độ đọc qua session.lengthScale
F=node_modules/@mintplex-labs/piper-tts-web/dist/piper-tts-web.js
sed -i.bak 's/inference.length_scale;/inference.length_scale * (this.lengthScale ?? 1);/' "$F"
cat > entry.js <<'JS'
import { TtsSession } from '@mintplex-labs/piper-tts-web';
export async function createPiper({ voiceId, base, progress }) {
  TtsSession._instance = null;
  return TtsSession.create({
    voiceId, progress,
    wasmPaths: { onnxWasm: base, piperData: base + 'piper_phonemize.data', piperWasm: base + 'piper_phonemize.wasm' },
  });
}
JS
npx esbuild entry.js --bundle --format=esm --minify --external:fs --external:path --outfile="$ROOT/vendor/piper.js"
cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.{mjs,wasm} "$ROOT/vendor/"
cp node_modules/@diffusionstudio/piper-wasm/build/piper_phonemize.{data,wasm} "$ROOT/vendor/"
echo "vendor/ đã dựng xong"
