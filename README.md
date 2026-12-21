# btranslate

Extension Chrome: **phụ đề + lồng tiếng Việt gần như tức thì** cho video Tiểu Hồng Thư (Xiaohongshu / RedNote). Miễn phí.

## Cách hoạt động
1. Lấy audio của video, cắt khúc tại chỗ im lặng. Chỉ nghe phần sắp xem tới (~45s phía trước) để tiết kiệm lượt free; khúc đầu 8s để phụ đề hiện sau ~1–2s.
2. Nhận giọng tiếng Trung bằng Groq Whisper (gói free).
3. Dịch sang tiếng Việt bằng Google Translate free (lỗi thì dùng Groq LLM).
4. Lồng tiếng bằng **Piper chạy offline ngay trong trình duyệt** (~0,3–0,6s/câu), dựng sẵn trước nên phát đúng lúc. Câu dài tự đọc nhanh hơn để kịp hình. Tiếng gốc bóp còn 20% khi đang đọc.

## Cài đặt
1. Lấy Groq API key miễn phí: https://console.groq.com/keys
2. Tải repo này (Code → Download ZIP, giải nén) hoặc `git clone`.
3. Chrome → `chrome://extensions` → bật **Developer mode** → **Load unpacked** → chọn thư mục repo.
4. Bấm icon btranslate → dán key → Lưu.
5. Mở video trên xiaohongshu.com hoặc rednote.com. Nút **Dịch** ở góc phải dưới; mặc định tự dịch khi mở video.

Lần đầu dùng giọng Piper sẽ tải model (~60MB) từ HuggingFace, sau đó chạy offline.

## Cấu trúc
| File | Việc |
|---|---|
| `main.js` | Đọc link video từ trang |
| `content.js` / `content.css` | Nút, phụ đề, phát lồng tiếng |
| `background.js` | Điều phối, dịch |
| `offscreen.js` | Tải video, tách audio 16kHz, gọi Whisper |
| `tts.js` | Lồng tiếng Piper |
| `vendor/` | onnxruntime-web, Piper phonemizer (dựng lại: `scripts/build-vendor.sh`) |
| `dev/piper-test.html` | Trang thử tốc độ giọng Piper |

## Riêng tư
Key Groq chỉ lưu trong Chrome của bạn (`chrome.storage`). Audio video được gửi tới Groq để nhận giọng; câu chữ có thể được gửi tới Groq/Google để dịch. Lồng tiếng chạy hoàn toàn trên máy.

## Giấy phép
Code của repo: MIT (xem `LICENSE`). Thành phần bên thứ ba trong `vendor/` giữ giấy phép riêng – xem `THIRD_PARTY.md`.
