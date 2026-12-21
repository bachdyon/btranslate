const D = { groqKey: '', sttModel: 'whisper-large-v3-turbo', llmModel: 'llama-3.3-70b-versatile', auto: true, bilingual: true, tts: true, ttsRate: 1.3, duck: true, voice: 'vi_VN-vais1000-medium' };
const $ = id => document.getElementById(id);
chrome.storage.sync.get(D, v => { $('k').value = v.groqKey; $('m').value = v.sttModel; $('l').value = v.llmModel; $('auto').checked = v.auto; $('bi').checked = v.bilingual; $('tts').checked = v.tts; $('rate').value = v.ttsRate; $('rv').textContent = v.ttsRate + 'x'; $('duck').checked = v.duck; $('voice').value = v.voice; });
$('save').onclick = () => chrome.storage.sync.set({
  groqKey: $('k').value.trim(), sttModel: $('m').value.trim() || D.sttModel, llmModel: $('l').value.trim() || D.llmModel,
  auto: $('auto').checked, bilingual: $('bi').checked,
  tts: $('tts').checked, ttsRate: +$('rate').value, duck: $('duck').checked, voice: $('voice').value,
}, () => { $('ok').textContent = 'Đã lưu ✓'; setTimeout(() => $('ok').textContent = '', 1500); });
$('rate').oninput = () => $('rv').textContent = $('rate').value + 'x';
$('test').onclick = () => {
  const vs = speechSynthesis.getVoices().filter(v => /^vi/i.test(v.lang));
  const u = new SpeechSynthesisUtterance('Xin chào, đây là giọng đọc thử của btranslate.');
  u.lang = 'vi-VN'; u.voice = vs.find(v => /google/i.test(v.name)) || vs[0] || null; u.rate = +$('rate').value;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
  $('vn').textContent = vs.length ? 'Giọng: ' + (u.voice?.name || '') : 'Máy chưa có giọng tiếng Việt – xem hướng dẫn bên dưới';
};
