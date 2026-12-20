#!/usr/bin/env bash
# Recria os arquivos de terceiros publicados junto com o app (ver THIRD-PARTY-NOTICES.txt).
# Eles já estão no repositório; este script serve para conferir ou atualizar. Usa o npm (não o jsDelivr).
# Uso: ./fetch-vendor.sh [pasta_de_destino]   (padrão: a pasta do script)
set -euo pipefail
DEST="${1:-$(cd "$(dirname "$0")" && pwd)}"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
cd "$TMP"
for p in tesseract.js@5.1.1 tesseract.js-core@5.1.0 @xenova/transformers@2.17.2 onnxruntime-web@1.14.0 \
         @tesseract.js-data/por@1.0.0 @tesseract.js-data/eng@1.0.0; do
  npm pack "$p" --silent >/dev/null
done
for f in *.tgz; do d="${f%.tgz}"; mkdir -p "x/$d"; tar -xzf "$f" -C "x/$d"; done
X="$TMP/x"
cp "$X/tesseract.js-5.1.1/package/dist/tesseract.min.js"  "$DEST/"
cp "$X/tesseract.js-5.1.1/package/dist/worker.min.js"     "$DEST/"
cp "$X/tesseract.js-core-5.1.0/package/tesseract-core-simd-lstm.wasm.js" "$DEST/"
cp "$X/tesseract.js-core-5.1.0/package/tesseract-core-lstm.wasm.js"      "$DEST/"
cp "$X/xenova-transformers-2.17.2/package/dist/transformers.min.js"      "$DEST/"
cp "$X/onnxruntime-web-1.14.0/package/dist/ort.min.js"                   "$DEST/"
cp "$X/onnxruntime-web-1.14.0/package/dist/ort-wasm-simd.wasm"           "$DEST/"
cp "$X/tesseract.js-data-por-1.0.0/package/4.0.0_best_int/por.traineddata.gz" "$DEST/lang-por.traineddata.gz"
cp "$X/tesseract.js-data-eng-1.0.0/package/4.0.0_best_int/eng.traineddata.gz" "$DEST/lang-eng.traineddata.gz"
echo "Arquivos de terceiros gravados em $DEST"
