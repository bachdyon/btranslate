// Offscreen: tải video -> giải mã audio 16kHz mono -> cắt khúc tại chỗ im lặng
// -> gửi song song lên Groq Whisper. Khúc đầu ngắn (8s) để phụ đề hiện gần như ngay.

const RATE = 16000;
// Ít khúc hơn = ít lượt gọi Groq hơn (gói free ~20 lượt/phút).
const FIRST = 8, CHUNK = 60, PAR = 2;

// Câu "ảo giác" hay gặp của Whisper khi gặp nhạc/im lặng.
const JUNK = /(请不吝点赞|订阅|转发|打赏|明镜与点点|字幕由|字幕志愿者|谢谢观看|感谢观看|Amara)/;

function send(tabId, jobId, data) {
  chrome.runtime.sendMessage({ target: 'tab', tabId, jobId, ...data }).catch(() => {});
}

async function fetchFirst(urls) {
  let last;
  for (const u of urls) {
    try {
      const r = await fetch(u, { credentials: 'omit' });
      if (r.ok) return await r.arrayBuffer();
      last = new Error('Tải video lỗi ' + r.status);
    } catch (e) { last = e; }
  }
  throw last || new Error('Không có link video');
}

async function decode(buf) {
  const ctx = new OfflineAudioContext(1, 1, RATE);
  const ab = await ctx.decodeAudioData(buf);
  if (ab.numberOfChannels === 1) return ab.getChannelData(0);
  const a = ab.getChannelData(0), b = ab.getChannelData(1);
  const m = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) m[i] = (a[i] + b[i]) / 2;
  return m;
}

// Tìm điểm cắt êm nhất (năng lượng thấp nhất) quanh mốc target, trong ±1.5s.
function quietCut(pcm, target) {
  const win = RATE / 10, span = RATE * 1.5;
  let best = target, bestE = Infinity;
  for (let s = Math.max(0, target - span); s < Math.min(pcm.length - win, target + span); s += win / 2) {
    let e = 0;
    for (let i = s; i < s + win; i += 4) e += pcm[i] * pcm[i];
    if (e < bestE) { bestE = e; best = s; }
  }
  return Math.round(best + win / 2);
}

function split(pcm) {
  const chunks = [];
  let start = 0, len = FIRST;
  while (start < pcm.length) {
    let end = start + len * RATE;
    if (end >= pcm.length - RATE * 3) end = pcm.length;
    else end = quietCut(pcm, end);
    chunks.push({ start, end });
    start = end;
    len = CHUNK;
  }
  return chunks;
}

function wav(pcm) {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// Chờ đúng thời gian Groq yêu cầu khi bị giới hạn lượt free, báo cho người dùng biết.
function waitSecs(r, body, attempt) {
  const h = +r.headers.get('retry-after');
  const m = /try again in (?:(\d+)m)?([\d.]+)s/i.exec(body);
  const s = m ? (+(m[1] || 0) * 60 + +m[2]) : (h || 2 * 2 ** attempt);
  return Math.min(Math.ceil(s) + 1, 120);
}

async function stt(blob, key, model, onWait, attempt = 0) {
  const fd = new FormData();
  fd.append('file', blob, 'a.wav');
  fd.append('model', model);
  fd.append('language', 'zh');
  fd.append('response_format', 'verbose_json');
  fd.append('temperature', '0');
  fd.append('prompt', '以下是普通话的句子，使用简体中文。');
  const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: fd,
  });
  if (r.ok) return r.json();
  const t = await r.text();
  if (r.status === 429) {
    const secs = waitSecs(r, t, attempt);
    if (/per day|RPD|ASD/i.test(t) && secs > 110) throw new Error('Hết lượt free hôm nay của Groq, mai dùng tiếp');
    if (attempt < 5) {
      onWait(secs);
      await new Promise(res => setTimeout(res, secs * 1000));
      return stt(blob, key, model, onWait, attempt + 1);
    }
    throw new Error('Groq giới hạn lượt free, thử lại sau ít phút');
  }
  throw new Error(r.status === 401 ? 'Groq key sai' : 'Groq lỗi ' + r.status + ': ' + t.slice(0, 160));
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.target !== 'offscreen' || msg.type !== 'job') return;
  const { tabId, jobId, urls, groqKey, sttModel } = msg;
  (async () => {
    send(tabId, jobId, { type: 'status', text: 'Đang tải audio…' });
    const pcm = await decode(await fetchFirst(urls));
    const chunks = split(pcm);
    send(tabId, jobId, { type: 'status', text: 'Đang nghe…', total: chunks.length });
    let next = 0;
    const worker = async () => {
      while (next < chunks.length) {
        const idx = next++;
        const c = chunks[idx];
        const j = await stt(wav(pcm.subarray(c.start, c.end)), groqKey, sttModel,
          (secs) => send(tabId, jobId, { type: 'status', text: `Groq bận, chờ ${secs}s…` }));
        const off = c.start / RATE;
        const segs = (j.segments || [])
          .filter(s => s.text.trim() && !JUNK.test(s.text) && !(s.no_speech_prob > 0.7))
          .map(s => ({ start: s.start + off, end: s.end + off, zh: s.text.trim() }));
        send(tabId, jobId, { type: 'segs', idx, segs });
      }
    };
    await Promise.all(Array.from({ length: Math.min(PAR, chunks.length) }, worker));
    send(tabId, jobId, { type: 'done' });
  })().catch(e => send(tabId, jobId, { type: 'error', text: String(e.message || e) }));
});
