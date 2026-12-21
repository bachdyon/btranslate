// Chạy trong trang (MAIN world): đọc link video từ __INITIAL_STATE__ của Tiểu Hồng Thư.
(() => {
  function noteId() {
    const m = location.pathname.match(/\/(?:explore|discovery\/item|item)\/([0-9a-f]{24})/);
    return m && m[1];
  }
  function unref(v) { return v && typeof v === 'object' && '_value' in v ? v._value : v; }
  function collect(obj, out, seen, depth) {
    if (!obj || typeof obj !== 'object' || seen.has(obj) || depth > 12) return;
    seen.add(obj);
    for (const k of Object.keys(obj)) {
      let v; try { v = obj[k]; } catch { continue; }
      if (typeof v === 'string' && (k === 'masterUrl' || k === 'backupUrls') && v.startsWith('http')) out.push(v);
      else if (Array.isArray(v) && k === 'backupUrls') v.forEach(u => typeof u === 'string' && out.push(u));
      else if (v && typeof v === 'object') collect(v, out, seen, depth + 1);
    }
  }
  function find() {
    const st = window.__INITIAL_STATE__;
    if (!st) return [];
    const id = noteId();
    const out = [];
    try {
      const map = unref(unref(st.note)?.noteDetailMap);
      const node = id && map && map[id];
      if (node) collect(node, out, new WeakSet(), 0);
      if (!out.length) collect(unref(st.note), out, new WeakSet(), 0);
    } catch {}
    return out;
  }
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.__bdich !== 'ask') return;
    window.postMessage({ __bdich: 'urls', urls: find() }, '*');
  });
})();
