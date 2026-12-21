// btranslate content: nút "Dịch", lớp phụ đề, dịch Trung -> Việt, phát lồng tiếng.
(() => {
  const cfg = { auto: true, bilingual: true, tts: true, ttsRate: 1.3, duck: true, voice: 'vi_VN-vais1000-medium' };
  chrome.storage.sync.get(cfg, v => Object.assign(cfg, v));
  chrome.storage.onChanged.addListener(ch => {
    for (const k in ch) cfg[k] = ch[k].newValue;
    render();
  });

  let job = null; // { id, key, video, segs: [], overlay }
  const cache = new Map(); // key -> segs

  // ---------- UI ----------
  const btn = document.createElement('div');
  btn.className = 'bdich-btn';
  btn.innerHTML = '<b>Dịch</b><span></span>';
  document.documentElement.appendChild(btn);
  const status = (t) => { btn.querySelector('span').textContent = t || ''; };
  btn.addEventListener('click', () => start(true));

  // Gửi tin cho extension an toàn: extension vừa reload thì báo F5 thay vì văng lỗi.
  let dead = false;
  async function ask(msg) {
    if (dead || !chrome.runtime?.id) { dead = true; status('Extension vừa cập nhật – bấm F5'); return { error: 'dead' }; }
    try { return await chrome.runtime.sendMessage(msg); }
    catch (e) {
      if (/context invalidated/i.test(e.message)) { dead = true; status('Extension vừa cập nhật – bấm F5'); return { error: 'dead' }; }
      return { error: e.message };
    }
  }

  function pickVideo() {
    let best = null, area = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      const a = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) *
                Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
      if (a > area) { area = a; best = v; }
    }
    return area > 40000 ? best : null;
  }

  function overlayFor(video) {
    const host = video.parentElement;
    let ov = host.querySelector(':scope > .bdich-sub');
    if (!ov) {
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      ov = document.createElement('div');
      ov.className = 'bdich-sub';
      host.appendChild(ov);
    }
    return ov;
  }

  // ---------- Đọc lồng tiếng ----------
  // Mặc định: Piper offline (giọng neural, dựng sẵn trước). Dự phòng: giọng có sẵn của Chrome.
  let voice = null, spoken = null, savedVol = null, actx = null, src = null;
  function pickVoice() {
    const vs = speechSynthesis.getVoices().filter(v => /^vi/i.test(v.lang));
    voice = vs.find(v => /google/i.test(v.name)) || vs.find(v => /linh|premium|enhanced/i.test(v.name)) || vs[0] || null;
  }
  pickVoice();
  speechSynthesis.onvoiceschanged = pickVoice;
  const usePiper = () => cfg.voice !== 'chrome';
  // Chỉ tạo bộ phát khi thật sự cần phát (Chrome chặn phát tiếng trước khi người dùng bấm vào trang).
  function ac() {
    if (!actx) actx = new AudioContext();
    if (actx.state === 'suspended') actx.resume().catch(() => {});
    return actx;
  }
  // Giải mã audio không cần bộ phát -> không dính luật chặn tự phát.
  const decoder = new OfflineAudioContext(1, 1, 22050);
  const unlock = () => {
    if (!actx || actx.state !== 'suspended') return;
    actx.resume().then(() => {
      if (job && actx.state === 'running') status('Đã có phụ đề'); // câu đang chờ sẽ tự phát tiếp
    }).catch(() => {});
  };
  addEventListener('pointerdown', unlock, true);
  addEventListener('keydown', unlock, true);
  function duck() {
    if (!cfg.duck) return;
    if (savedVol == null) savedVol = job.video.volume;
    job.video.volume = savedVol * 0.2;
  }
  function unduck() {
    if (savedVol != null && job?.video) job.video.volume = savedVol;
    savedVol = null;
  }
  function stopAudio() {
    speechSynthesis.cancel();
    if (src) { try { src.stop(); } catch {} src = null; }
  }
  function stopSpeak() { stopAudio(); spoken = null; unduck(); }
  function playBuf(s) {
    stopAudio();
    const ctx = ac();
    if (ctx.state !== 'running') status('Bấm vào trang 1 lần để bật giọng đọc');
    src = ctx.createBufferSource();
    src.buffer = s.buf;
    src.playbackRate.value = job.video.playbackRate || 1;
    src.connect(actx.destination);
    src.start();
  }
  function speak(s) {
    if (!cfg.tts || !s.vi || spoken === s || job.video.paused) return;
    if (usePiper()) {
      if (!s.buf) return; // chưa dựng xong; khi xong sẽ tự phát nếu còn đúng câu
      spoken = s; duck(); playBuf(s); return;
    }
    spoken = s;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(s.vi);
    u.lang = 'vi-VN';
    if (voice) u.voice = voice;
    // Tự tăng tốc để đọc kịp trong thời lượng câu (ước ~14 ký tự/giây ở tốc độ 1).
    const dur = Math.max(0.6, s.end - s.start) / (job.video.playbackRate || 1);
    const need = s.vi.length / 14 / dur;
    u.rate = Math.min(2.5, Math.max(+cfg.ttsRate || 1.3, need));
    duck();
    speechSynthesis.speak(u);
  }
  function requestTts(j, segs) {
    if (!cfg.tts || !usePiper()) return;
    const items = segs.filter(s => s.vi && !s.buf).map(s => {
      const i = j.segs.indexOf(s), next = j.segs[i + 1];
      const slot = Math.max(0.8, Math.min(next ? next.start : s.end + 0.6, s.end + 0.6) - s.start);
      return { key: s.key, text: s.vi, start: s.start, slot };
    });
    if (items.length) ask({ type: 'tts', jobId: j.id, items, voiceId: cfg.voice || 'vi_VN-vais1000-medium', rate: +cfg.ttsRate || 1.3 });
  }

  function render() {
    if (!job || !job.video) return;
    const t = job.video.currentTime;
    const s = job.segs.find(s => t >= s.start - 0.1 && t <= s.end + 0.3);
    const ov = job.overlay;
    if (!s) { ov.style.display = 'none'; return; }
    ov.style.display = '';
    const vi = s.vi || '…';
    ov.innerHTML = '';
    const a = document.createElement('div'); a.className = 'bdich-vi'; a.textContent = vi; ov.appendChild(a);
    if (cfg.bilingual) { const b = document.createElement('div'); b.className = 'bdich-zh'; b.textContent = s.zh; ov.appendChild(b); }
    speak(s);
  }

  // ---------- Link video ----------
  function stateUrls() {
    return new Promise(res => {
      const h = (e) => {
        if (e.source === window && e.data?.__bdich === 'urls') { removeEventListener('message', h); res(e.data.urls || []); }
      };
      addEventListener('message', h);
      postMessage({ __bdich: 'ask' }, '*');
      setTimeout(() => { removeEventListener('message', h); res([]); }, 500);
    });
  }
  async function videoUrls(video) {
    const urls = [];
    const src = video.currentSrc || video.src;
    if (src && !src.startsWith('blob:')) urls.push(src);
    urls.push(...await stateUrls());
    const perf = performance.getEntriesByType('resource').map(e => e.name)
      .filter(n => /xhscdn\.(com|net)/.test(n) && /\.mp4|sns-video|stream/.test(n));
    urls.push(...perf.reverse());
    return [...new Set(urls)];
  }

  // ---------- Dịch ----------
  // Dịch: Google free; Google lỗi thì dùng bộ dịch offline có sẵn của Chrome (không key, không lượt).
  let chromeTr = null;
  async function chromeTranslate(lines) {
    if (!('Translator' in self)) throw new Error('Google lỗi và Chrome này chưa có bộ dịch offline');
    const opts = { sourceLanguage: 'zh', targetLanguage: 'vi' };
    if (!chromeTr) {
      const av = await Translator.availability(opts);
      if (av === 'unavailable') throw new Error('Google lỗi và Chrome không dịch offline được Trung–Việt');
      if (av !== 'available' && !navigator.userActivation?.isActive) throw new Error('Google lỗi – bấm nút Dịch để bật bộ dịch offline của Chrome');
      chromeTr = await Translator.create(opts);
    }
    return Promise.all(lines.map(l => chromeTr.translate(l)));
  }
  async function translate(lines) {
    const r = await ask({ type: 'translate', lines });
    if (r?.error === 'dead') throw new Error('Extension vừa cập nhật – bấm F5');
    if (!r?.error && r?.lines) return r.lines;
    return chromeTranslate(lines);
  }

  async function start(userClick) {
    const video = pickVideo();
    if (!video) { if (userClick) status('Không thấy video'); return; }
    const urls = await videoUrls(video);
    if (!urls.length) { status('Không lấy được link video'); return; }
    const key = location.pathname + '|' + urls[0].split('?')[0];
    if (job && job.key === key) {
      if (job.error && userClick) job = null; else return;
    }
    const id = Math.random().toString(36).slice(2);
    job = { id, key, video, segs: [], overlay: overlayFor(video), error: false };
    video.addEventListener('timeupdate', render);
    // Báo vị trí đang xem để chỉ nghe phần sắp tới (tiết kiệm lượt free).
    let lastPos = -99;
    const pos = (force) => {
      if (!job || job.video !== video || job.error || cache.has(job.key)) return;
      const t = video.currentTime;
      if (force || Math.abs(t - lastPos) > 4) { lastPos = t; ask({ type: 'pos', jobId: job.id, t }); }
    };
    video.addEventListener('timeupdate', () => pos(false));
    video.addEventListener('seeked', () => pos(true));
    video.addEventListener('seeked', () => { stopSpeak(); render(); });
    video.addEventListener('pause', stopSpeak);
    if (cache.has(key)) { job.segs = cache.get(key); status('✓'); requestTts(job, job.segs); render(); return; }
    status('Đang bắt đầu…');
    const r = await ask({ type: 'start', jobId: id, urls, t: video.currentTime });
    if (r?.error === 'dead') { job.error = true; return; }
    if (r?.error) { status(r.error); job.error = true; }
  }

  chrome.runtime.onMessage.addListener(async (m) => {
    if (!job || m.jobId !== job.id) return;
    const j = job;
    if (m.type === 'status') status(m.text);
    else if (m.type === 'audio') {
      const seg = j.segs.find(s => s.key === m.key);
      if (!seg) return;
      const bin = Uint8Array.from(atob(m.b64), c => c.charCodeAt(0));
      try { seg.buf = await decoder.decodeAudioData(bin.buffer); } catch { return; }
      if (j === job) render(); // nếu đang đúng câu này thì phát luôn
    }
    else if (m.type === 'ttserror') { status('Lỗi giọng đọc: ' + m.text); }
    else if (m.type === 'error') { status('Lỗi: ' + m.text); j.error = true; }
    else if (m.type === 'done') { cache.set(j.key, j.segs); setTimeout(() => j === job && status('✓'), 300); }
    else if (m.type === 'segs') {
      if (!m.segs.length) return;
      m.segs.forEach(s => { s.key = s.start.toFixed(2); });
      j.segs.push(...m.segs);
      j.segs.sort((a, b) => a.start - b.start);
      render();
      try {
        const vi = await translate(m.segs.map(s => s.zh));
        m.segs.forEach((s, i) => { s.vi = vi[i]; });
        if (j === job) { status('Đã có phụ đề'); requestTts(j, m.segs); render(); }
      } catch (e) { status('Lỗi dịch: ' + e.message); }
    }
  });

  // ---------- Tự động: mở video là dịch luôn ----------
  let lastSrc = '', seenSig = '', seenAt = 0;
  const timer = setInterval(() => {
    if (dead || !chrome.runtime?.id) { dead = true; clearInterval(timer); status('Extension vừa cập nhật – bấm F5'); return; }
    if (job && !job.video.isConnected) {
      stopSpeak(); job = null;
    }
    if (!pickVideo()) { btn.style.display = 'none'; return; }
    btn.style.display = '';
    if (!cfg.auto) return;
    const v = pickVideo();
    // Chỉ tự dịch video đang mở xem (trang bài viết) và đang chạy, không dịch video lướt qua ngoài feed.
    if (v.paused || !/\/(explore|discovery\/item|item)\/[0-9a-f]{24}/.test(location.pathname)) return;
    // Chỉ tải khi đã xem video này liên tục ≥2 giây: lướt nhanh qua thì không tải gì.
    const sig = location.pathname + (v.currentSrc || '');
    if (sig === lastSrc) return;
    if (sig !== seenSig) { seenSig = sig; seenAt = Date.now(); return; }
    if (Date.now() - seenAt >= 2000) { lastSrc = sig; start(false); }
  }, 800);
})();
