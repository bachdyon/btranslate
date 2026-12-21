# Thành phần bên thứ ba

| Thành phần | Vị trí | Giấy phép |
|---|---|---|
| onnxruntime-web | `vendor/ort-wasm-simd-threaded.*`, một phần `vendor/piper.js` | MIT |
| @mintplex-labs/piper-tts-web (fork của @diffusionstudio/vits-web) | `vendor/piper.js` (có vá nhỏ, xem `scripts/build-vendor.sh`) | MIT |
| piper_phonemize + dữ liệu espeak-ng (@diffusionstudio/piper-wasm) | `vendor/piper_phonemize.*` | espeak-ng: GPL-3.0 |
| Giọng Piper tiếng Việt (tải lúc chạy, không nằm trong repo) | HuggingFace `rhasspy/piper-voices` | Theo từng giọng |
