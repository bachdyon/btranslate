// btranslate background: điều phối offscreen (tải + tách audio + Whisper) và dịch Google free.

const DEFAULTS = {
  groqKey: '',
  sttModel: 'whisper-large-v3-turbo',
  llmModel: 'llama-3.3-70b-versatile',
  auto: true,
  bilingual: true,
};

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
      reasons: ['BLOBS'],
      justification: 'Tách audio video để nhận dạng giọng nói',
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

// Dự phòng: Groq LLM (cùng key free), rồi mới tới Google free.
async function groqLLM(lines) {
  const cfg = { ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) };
  if (!cfg.groqKey) throw new Error('nokey');
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + cfg.groqKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: cfg.llmModel, temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'Bạn dịch phụ đề video tiếng Trung sang tiếng Việt tự nhiên, ngắn gọn, đúng văn nói. Trả JSON {"vi":[...]} cùng số phần tử, cùng thứ tự.' },
        { role: 'user', content: JSON.stringify(lines) },
      ],
    }),
  });
  if (r.status === 429) throw new Error('Google và Groq đều đang giới hạn lượt dịch, thử lại sau ít phút');
  if (!r.ok) throw new Error('Groq LLM ' + r.status);
  const vi = JSON.parse((await r.json()).choices[0].message.content).vi;
  if (!Array.isArray(vi) || vi.length !== lines.length) throw new Error('LLM lệch dòng');
  return vi.map(String);
}
// Google free trước (không tốn lượt Groq), lỗi thì mới dùng Groq LLM.
async function translateLines(lines) {
  try { return await gtx(lines); } catch (e) { console.warn('btranslate gtx', e); }
  return groqLLM(lines);
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === 'start') {
    (async () => {
      const cfg = { ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) };
      if (!cfg.groqKey) return reply({ error: 'nokey' });
      await setupReferer();
      await ensureOffscreen();
      chrome.runtime.sendMessage({
        type: 'job', target: 'offscreen',
        jobId: msg.jobId, tabId: sender.tab.id, urls: msg.urls, t: msg.t,
        groqKey: cfg.groqKey, sttModel: cfg.sttModel,
      }).catch(() => {});
      reply({ ok: true });
    })().catch(e => reply({ error: String(e.message || e) }));
    return true;
  }
  if (msg.type === 'translate') {
    translateLines(msg.lines).then(r => reply({ lines: r }), e => reply({ error: String(e.message || e) }));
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
