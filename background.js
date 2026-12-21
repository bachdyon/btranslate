// btranslate background: điều phối offscreen (tải audio, nhận giọng, giọng đọc offline) và dịch Google free.


// CDN của XHS cần Referer; gắn cho các request không đến từ tab (offscreen).
async function setupReferer() {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [1],
    addRules: [{
      id: 1,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'referer', operation: 'set', value: 'https://www.xiaohongshu.com/' },
          { header: 'origin', operation: 'set', value: 'https://www.xiaohongshu.com' },
        ],
      },
      condition: { requestDomains: ['xhscdn.com', 'xhscdn.net'], tabIds: [-1] },
    }],
  });
}
chrome.runtime.onInstalled.addListener(setupReferer);
chrome.runtime.onStartup.addListener(setupReferer);

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

let creating = null;
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  if (!creating) {
    creating = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['BLOBS', 'WORKERS'],
      justification: 'Tách audio video, nhận giọng và tạo giọng đọc offline',
    }).finally(() => { creating = null; });
  }
  await creating;
}

// Google Translate free (client=gtx). Dịch nhiều dòng một lần, giữ đúng thứ tự.
async function gtx(lines) {
  const SEP = '\n⁂\n';
  const out = [];
  // gom theo lô ~1500 ký tự cho URL không quá dài
  let batch = [];
  const flush = async () => {
    if (!batch.length) return;
    const q = batch.join(SEP);
    const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=zh-CN&tl=vi&dt=t&q=' + encodeURIComponent(q);
    const r = await fetch(url);
    if (!r.ok) throw new Error('Google Translate lỗi ' + r.status);
    const j = await r.json();
    const text = j[0].map(p => p[0]).join('');
    const parts = text.split(/\s*⁂\s*/);
    if (parts.length === batch.length) out.push(...parts.map(s => s.trim()));
    else {
      // lệch dòng: dịch từng dòng
      for (const l of batch) out.push(...await gtx1(l));
    }
    batch = [];
  };
  for (const l of lines) {
    if (batch.join(SEP).length + l.length > 1500) await flush();
    batch.push(l);
  }
  await flush();
  return out;
}
async function gtx1(l) {
  const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=zh-CN&tl=vi&dt=t&q=' + encodeURIComponent(l);
  const j = await (await fetch(url)).json();
  return [j[0].map(p => p[0]).join('').trim()];
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === 'start') {
    (async () => {
      await setupReferer();
      await ensureOffscreen();
      chrome.runtime.sendMessage({
        type: 'job', target: 'offscreen',
        jobId: msg.jobId, tabId: sender.tab.id, urls: msg.urls, t: msg.t,
      }).catch(() => {});
      reply({ ok: true });
    })().catch(e => reply({ error: String(e.message || e) }));
    return true;
  }
  if (msg.type === 'translate') {
    gtx(msg.lines).then(r => reply({ lines: r }), e => reply({ error: String(e.message || e) }));
    return true;
  }
  if ((msg.type === 'tts' || msg.type === 'pos') && sender.tab) {
    ensureOffscreen()
      .then(() => chrome.runtime.sendMessage({ ...msg, target: 'offscreen', tabId: sender.tab.id }))
      .catch(() => {});
    reply({ ok: true });
    return;
  }
  // offscreen -> tab
  if (msg.target === 'tab') {
    chrome.tabs.sendMessage(msg.tabId, msg).catch(() => {});
  }
});
