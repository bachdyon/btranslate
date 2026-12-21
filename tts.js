// Offscreen: giọng Piper offline. Dựng sẵn audio cho từng câu ngay khi có bản dịch,
// để lúc video chạy tới là phát luôn, không chờ.
import { createPiper } from './vendor/piper.js';

let session = null, sessionVoice = null, loading = null;
let queue = [], busy = false, curJob = null;

function send(tabId, jobId, data) {
  chrome.runtime.sendMessage({ target: 'tab', tabId, jobId, ...data }).catch(() => {});
}

async function getSession(voiceId, tabId, jobId) {
  if (session && sessionVoice === voiceId) return session;
  if (!loading || sessionVoice !== voiceId) {
    sessionVoice = voiceId;
    let lastPct = -1;
    loading = createPiper({
      voiceId,
      base: chrome.runtime.getURL('vendor/'),
      progress: (p) => {
        if (!p.total || p.url?.startsWith('tts://')) return;
        const pct = Math.floor((p.loaded / p.total) * 100);
        if (pct !== lastPct && pct % 10 === 0) { lastPct = pct; send(tabId, jobId, { type: 'status', text: `Tải giọng đọc ${pct}% (chỉ lần đầu)` }); }
      },
    }).then(s => (session = s));
  }
  return loading;
}

async function wavDuration(blob) {
  const v = new DataView(await blob.slice(0, 44).arrayBuffer());
  return (blob.size - 44) / v.getUint32(28, true);
}
async function b64(blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
}

async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const it = queue.shift();
      if (it.jobId !== curJob) continue;
      try {
        const s = await getSession(it.voiceId, it.tabId, it.jobId);
        const base = 1 / Math.max(0.5, it.rate || 1);
        s.lengthScale = base;
        let wav = await s.predict(it.text);
        let dur = await wavDuration(wav);
        // Dài hơn khung câu thì tạo lại nhanh hơn (giữ nguyên cao độ), tối đa nhanh gấp 2.
        if (it.slot && dur > it.slot * 1.05) {
          s.lengthScale = Math.max(0.5, base * it.slot / dur);
          wav = await s.predict(it.text);
          dur = await wavDuration(wav);
        }
        send(it.tabId, it.jobId, { type: 'audio', key: it.key, b64: await b64(wav), dur });
      } catch (e) {
        send(it.tabId, it.jobId, { type: 'ttserror', key: it.key, text: String(e.message || e) });
      }
    }
  } finally { busy = false; }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.target !== 'offscreen' || msg.type !== 'tts') return;
  if (msg.jobId !== curJob) { curJob = msg.jobId; queue = []; }
  for (const it of msg.items) queue.push({ ...it, jobId: msg.jobId, tabId: msg.tabId, voiceId: msg.voiceId, rate: msg.rate });
  queue.sort((a, b) => a.start - b.start);
  pump();
});
