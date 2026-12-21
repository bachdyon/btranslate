# btranslate

Extension Chrome: **phụ đề + lồng tiếng Việt gần như tức thì** cho video Tiểu Hồng Thư (Xiaohongshu / RedNote). Miễn phí.

## Cách hoạt động
Không cần tài khoản, không cần API key, không giới hạn lượt. Mọi thứ nặng đều chạy ngay trên máy.

1. Lấy audio của video, cắt khúc tại chỗ im lặng. Chỉ nghe phần sắp xem tới (~40s phía trước); khúc đầu 6s để phụ đề hiện sau ~1–2s.
2. **Nghe tiếng Trung offline** bằng SenseVoice (sherpa-onnx WebAssembly) trong worker, ~4–5 lần nhanh hơn thời gian thực trên 1 nhân CPU. Tách câu theo mốc thời gian từng chữ.
3. Dịch sang tiếng Việt bằng Google Translate free; Google lỗi thì dùng bộ dịch offline có sẵn của Chrome.
4. **Lồng tiếng offline** bằng Piper (~0,3–0,6s/câu), dựng sẵn trước nên phát đúng lúc. Câu dài tự đọc nhanh hơn để kịp hình. Tiếng gốc bóp còn 20% khi đang đọc.

Lần đầu dùng sẽ tải model một lần (~240MB nghe tiếng + ~60MB giọng đọc) từ HuggingFace, sau đó chạy offline.
Khi đang dịch, extension dùng khoảng 600–700MB RAM; rảnh 3 phút thì tự trả RAM.

## Cài đặt
1. Tải repo này (Code → Download ZIP, giải nén) hoặc `git clone`.
2. Chrome → `chrome://extensions` → bật **Developer mode** → **Load unpacked** → chọn thư mục repo.
3. Mở video trên xiaohongshu.com hoặc rednote.com. Nút **Dịch** ở góc phải dưới; mặc định tự dịch khi mở video.

## Cấu trúc
| File | Việc |
|---|---|
| `main.js` | Đọc link video từ trang |
| `content.js` / `content.css` | Nút, phụ đề, phát lồng tiếng |
| `background.js` | Điều phối, dịch |
| `offscreen.js` | Tải video, tách audio 16kHz, cắt khúc, điều phối nhận giọng |
| `asr-worker.js` / `asr-lines.js` | Nhận giọng SenseVoice offline, tách dòng phụ đề |
| `tts.js` | Lồng tiếng Piper |
| `vendor/` | onnxruntime-web, Piper phonemizer (`scripts/build-vendor.sh`); `vendor/sherpa/` lấy từ bản phát hành sherpa-onnx v2.0.4 (`sherpa-onnx-wasm-2.0.4-vad-asr-sense-voice-int8-silero-vad`, bỏ file .data) |
| `dev/piper-test.html` | Trang thử tốc độ giọng Piper |

## Riêng tư
Nghe tiếng và lồng tiếng chạy hoàn toàn trên máy, audio không gửi đi đâu. Chỉ câu chữ tiếng Trung được gửi tới Google để dịch (khi dùng bộ dịch offline của Chrome thì không gửi gì).

## Giấy phép
Code của repo: MIT (xem `LICENSE`). Thành phần bên thứ ba trong `vendor/` giữ giấy phép riêng – xem `THIRD_PARTY.md`.
