// Offscreen: tải video -> giải mã audio 16kHz mono -> cắt khúc tại chỗ im lặng
// -> gửi song song lên Groq Whisper. Khúc đầu ngắn (8s) để phụ đề hiện gần như ngay.

const RATE = 16000;
// Chỉ nghe phần sắp xem tới (LOOK giây phía trước) để không phí lượt free của Groq.
const FIRST = 8, CHUNK = 30, PAR = 2, LOOK = 45;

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
const LIMITS = {
  RPM: 'lượt/phút', RPD: 'lượt/ngày', ASH: 'số giây audio/giờ', ASD: 'số giây audio/ngày', TPM: 'token/phút', TPD: 'token/ngày',
};
// Đọc thông báo 429 của Groq: loại giới hạn + thời gian phải chờ.
function parse429(r, body, attempt) {
  const m = /try again in (?:(\d+)h)?(?:(\d+)m)?([\d.]+)s/i.exec(body);
  const h = +r.headers.get('retry-after');
  const secs = m ? (+(m[1] || 0) * 3600 + +(m[2] || 0) * 60 + +m[3]) : (h || 2 * 2 ** attempt);
  const k = /\((RPM|RPD|ASH|ASD|TPM|TPD)\)/.exec(body);
  return { secs: Math.ceil(secs) + 1, kind: k ? k[1] : null };
}
function fmtWait(s) {
  if (s < 90) return s + ' giây';
  if (s < 5400) return Math.ceil(s / 60) + ' phút';
  return Math.round(s / 3600) + ' giờ';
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
    const { secs, kind } = parse429(r, t, attempt);
    const what = kind ? `hết ${LIMITS[kind]} free` : 'giới hạn lượt free';
    if (secs <= 120 && attempt < 5) {
      onWait(`Groq ${what}, chờ ${secs}s…`);
      await new Promise(res => setTimeout(res, secs * 1000));
      return stt(blob, key, model, onWait, attempt + 1);
    }
    throw new Error(`Groq ${what}, thử lại sau ${fmtWait(secs)}`);
  }
  throw new Error(r.status === 401 ? 'Groq key sai' : 'Groq lỗi ' + r.status + ': ' + t.slice(0, 160));
}

let curJob = null; // { id, playT, wake, cancelled }

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.target !== 'offscreen') return;
  if (msg.type === 'pos') {
    if (curJob && curJob.id === msg.jobId) { curJob.playT = msg.t; curJob.wake?.(); }
    return;
  }
  if (msg.type !== 'job') return;
  if (curJob) { curJob.cancelled = true; curJob.wake?.(); }
  const { tabId, jobId, urls, groqKey, sttModel } = msg;
  const job = curJob = { id: jobId, playT: msg.t || 0, wake: null, cancelled: false };
  (async () => {
    send(tabId, jobId, { type: 'status', text: 'Đang tải audio…' });
    const pcm = await decode(await fetchFirst(urls));
    if (job.cancelled) return;
    const chunks = split(pcm).map(c => ({ ...c, t0: c.start / RATE, t1: c.end / RATE, state: 'todo' }));
    send(tabId, jobId, { type: 'status', text: 'Đang nghe…' });
    // Chọn khúc kế tiếp: khúc chứa vị trí đang xem, rồi các khúc phía trước trong tầm LOOK giây.
    const pick = () => {
      const t = job.playT;
      return chunks.find(c => c.state === 'todo' && c.t1 > t - 1 && c.t0 <= t + LOOK);
    };
    const worker = async () => {
      while (!job.cancelled) {
        const c = pick();
        if (!c) {
          if (chunks.every(c => c.state === 'done')) return;
          await new Promise(res => { job.wake = res; setTimeout(res, 5000); });
          continue;
        }
        c.state = 'busy';
        try {
          const j = await stt(wav(pcm.subarray(c.start, c.end)), groqKey, sttModel,
            (text) => send(tabId, jobId, { type: 'status', text }));
          if (job.cancelled) return;
          const segs = (j.segments || [])
            .filter(s => s.text.trim() && !JUNK.test(s.text) && !(s.no_speech_prob > 0.7))
            .map(s => ({ start: s.start + c.t0, end: s.end + c.t0, zh: s.text.trim() }));
          c.state = 'done';
          send(tabId, jobId, { type: 'segs', segs });
        } catch (e) { c.state = 'todo'; throw e; }
      }
    };
    await Promise.all(Array.from({ length: PAR }, worker));
    if (!job.cancelled) send(tabId, jobId, { type: 'done' });
  })().catch(e => { job.cancelled = true; send(tabId, jobId, { type: 'error', text: String(e.message || e) }); });
});
