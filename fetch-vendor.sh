#!/usr/bin/env bash
# Baixa os motores (Tesseract.js, Transformers.js e onnxruntime-web) com versões fixadas, na mesma pasta.
# Execute uma vez, com conexão. Depois disso o app funciona offline.
set -euo pipefail
TJS_VERSION="5.1.1"      # tesseract.js
CORE_VERSION="5.1.0"     # tesseract.js-core
XENOVA_VERSION="2.17.2"  # @xenova/transformers (tradução), versão confirmada pelo cliente
ORT_VERSION="1.17.0"     # onnxruntime-web (fórmulas)
BASE="https://cdn.jsdelivr.net/npm"

curl -fsSL -o tesseract.min.js "$BASE/tesseract.js@$TJS_VERSION/dist/tesseract.min.js"
curl -fsSL -o worker.min.js    "$BASE/tesseract.js@$TJS_VERSION/dist/worker.min.js"
for f in tesseract-core-simd-lstm.wasm.js tesseract-core-lstm.wasm.js; do
  curl -fsSL -o "$f" "$BASE/tesseract.js-core@$CORE_VERSION/$f"
done
curl -fsSL -o transformers.min.js "$BASE/@xenova/transformers@$XENOVA_VERSION/dist/transformers.min.js"
curl -fsSL -o ort.min.js "$BASE/onnxruntime-web@$ORT_VERSION/dist/ort.min.js"
echo "Motores instalados na pasta do app (tesseract.js $TJS_VERSION, core $CORE_VERSION, transformers $XENOVA_VERSION, ort $ORT_VERSION)."
