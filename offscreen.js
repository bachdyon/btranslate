// Offscreen: tải video -> giải mã audio 16kHz mono -> cắt khúc tại chỗ im lặng
// -> nhận giọng offline bằng SenseVoice trong worker (không key, không giới hạn lượt).
// Chỉ nghe phần sắp xem tới; khúc đầu ngắn để phụ đề hiện nhanh.

const RATE = 16000;
const FIRST = 6, CHUNK = 15, LOOK = 40;
const IDLE_MS = 3 * 60 * 1000; // rảnh 3 phút thì tắt worker để trả RAM (~500MB)

function send(tabId, jobId, data) {
  chrome.runtime.sendMessage({ target: 'tab', tabId, jobId, ...data }).catch(() => {});
}

// Tải video thật tiết kiệm: mỗi video chỉ tải 1 lần (nhớ audio đã giải mã cho 3 video gần nhất),
// thử tối đa 2 link, bị máy chủ từ chối thì dừng ngay, không thử dồn dập.
const pcmCache = new Map(); // khoá link (bỏ query) -> Float32Array
const keyOf = (u) => u.split('?')[0];
async function loadAudio(urls) {
  for (const u of urls) {
    const hit = pcmCache.get(keyOf(u));
    if (hit) { pcmCache.delete(keyOf(u)); pcmCache.set(keyOf(u), hit); return hit; }
  }
  let last;
  for (const u of urls.slice(0, 2)) {
    let r;
    try { r = await fetch(u, { credentials: 'omit' }); }
    catch (e) { last = e; continue; }
    if (r.status === 403 || r.status === 429 || r.status === 461 || r.status === 471) {
      throw new Error('Tiểu Hồng Thư đang chặn tải video (' + r.status + '). Chờ vài phút rồi bấm Dịch lại');
    }
    if (!r.ok) { last = new Error('Tải video lỗi ' + r.status); continue; }
    const pcm = await decode(await r.arrayBuffer());
    pcmCache.set(keyOf(u), pcm);
    while (pcmCache.size > 3) pcmCache.delete(pcmCache.keys().next().value);
    return pcm;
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

// ---------- Worker nhận giọng ----------
let worker = null, reqId = 0, idleTimer = null;
const pending = new Map();
let progressCb = null;

function getWorker() {
  clearTimeout(idleTimer);
  if (worker) return worker;
  worker = new Worker('asr-worker.js');
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'progress') { progressCb?.(m.pct); return; }
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.type === 'error' ? p.reject(new Error(m.text)) : p.resolve(m.lines);
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error('Bộ nghe tiếng lỗi: ' + (e.message || 'không rõ')));
    pending.clear();
    worker.terminate(); worker = null;
  };
  return worker;
}
function idleLater() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (pending.size || (curJob && !curJob.cancelled && !curJob.finished)) return idleLater();
    worker?.terminate(); worker = null;
  }, IDLE_MS);
}
function recognize(samples, offset) {
  const w = getWorker();
  const id = ++reqId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    const copy = samples.slice();
    w.postMessage({ type: 'rec', id, samples: copy, offset }, [copy.buffer]);
  }).finally(idleLater);
}

let curJob = null; // { id, playT, wake, cancelled, finished }

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.target !== 'offscreen') return;
  if (msg.type === 'pos') {
    if (curJob && curJob.id === msg.jobId) { curJob.playT = msg.t; curJob.wake?.(); }
    return;
  }
  if (msg.type !== 'job') return;
  if (curJob) { curJob.cancelled = true; curJob.wake?.(); }
  const { tabId, jobId, urls } = msg;
  const job = curJob = { id: jobId, playT: msg.t || 0, wake: null, cancelled: false, finished: false };
  (async () => {
    send(tabId, jobId, { type: 'status', text: 'Đang tải audio…' });
    getWorker().postMessage({ type: 'init' }); // nạp model song song với tải video
    let lastPct = -1;
    progressCb = (pct) => {
      if (job.cancelled || pct === lastPct || pct % 5) return;
      lastPct = pct;
      send(tabId, jobId, { type: 'status', text: `Tải bộ nghe tiếng ${pct}% (chỉ lần đầu)` });
    };
    const pcm = await loadAudio(urls);
    if (job.cancelled) return;
    const chunks = split(pcm).map(c => ({ ...c, t0: c.start / RATE, state: 'todo' }));
    for (const c of chunks) c.t1 = c.end / RATE;
    send(tabId, jobId, { type: 'status', text: 'Đang nghe…' });
    // Khúc chứa vị trí đang xem trước, rồi các khúc phía trước trong tầm LOOK giây.
    const pick = () => chunks.find(c => c.state === 'todo' && c.t1 > job.playT - 1 && c.t0 <= job.playT + LOOK);
    while (!job.cancelled) {
      const c = pick();
      if (!c) {
        if (chunks.every(c => c.state === 'done')) break;
        await new Promise(res => { job.wake = res; setTimeout(res, 5000); });
        continue;
      }
      c.state = 'busy';
      try {
        const segs = await recognize(pcm.subarray(c.start, c.end), c.t0);
        if (job.cancelled) return;
        c.state = 'done';
        send(tabId, jobId, { type: 'segs', segs });
      } catch (e) { c.state = 'todo'; throw e; }
    }
    job.finished = true;
    if (!job.cancelled) send(tabId, jobId, { type: 'done' });
  })().catch(e => { job.cancelled = true; send(tabId, jobId, { type: 'error', text: String(e.message || e) }); });
});
