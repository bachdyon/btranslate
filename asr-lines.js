// Tách kết quả nhận giọng (từng chữ + mốc thời gian) thành các dòng phụ đề ngắn.
// Dùng chung cho worker và bài thử.
(function (root) {
  const PUNCT = /^[，。！？；、,.!?;:：…]+$/;
  const STOP = /^[。！？!?；;…]+$/;

  function buildLines(r, offset, segEnd) {
    const toks = r.tokens || [], ts = r.timestamps || [];
    if (!toks.length || toks.length !== ts.length) {
      const text = (r.text || '').trim();
      return text ? [{ start: offset, end: segEnd, zh: text }] : [];
    }
    const lines = [];
    let cur = null;
    const close = (end) => {
      if (!cur) return;
      const zh = cur.text.replace(/[，、,]+$/, '').trim();
      if (zh.replace(/[\p{P}\s]/gu, '').length >= 2) lines.push({ start: cur.start, end, zh });
      cur = null;
    };
    for (let i = 0; i < toks.length; i++) {
      const tok = toks[i].replace(/▁/g, ' ');
      const t = offset + ts[i];
      const punct = PUNCT.test(tok.trim());
      if (!cur) {
        if (punct) continue;
        cur = { start: t, text: '', n: 0, last: t };
      } else if (!punct && t - cur.last > 0.8) {
        // ngừng nói lâu -> sang dòng mới
        close(cur.last + 0.3);
        cur = { start: t, text: '', n: 0, last: t };
      }
      cur.text += tok;
      if (!punct) { cur.n++; cur.last = t; }
      const next = i + 1 < toks.length ? offset + ts[i + 1] : segEnd;
      if (punct && (STOP.test(tok.trim()) || cur.n >= 6)) close(Math.min(next, cur.last + 1.2));
      else if (cur && cur.n >= 28) close(Math.min(next, cur.last + 0.4)); // câu quá dài không có dấu câu
    }
    if (cur) close(Math.min(segEnd, cur.last + 0.6));
    // mẩu quá ngắn (≤3 chữ) dính sát dòng trước thì gộp vào dòng trước
    for (let i = lines.length - 1; i > 0; i--) {
      const a = lines[i - 1], b = lines[i];
      if (b.zh.replace(/[\p{P}\s]/gu, '').length <= 3 && b.start - a.end < 0.5) {
        a.zh += b.zh; a.end = b.end; lines.splice(i, 1);
      }
    }
    // nối mép: dòng trước kết thúc không muộn hơn dòng sau bắt đầu
    for (let i = 0; i + 1 < lines.length; i++) lines[i].end = Math.min(lines[i].end, lines[i + 1].start);
    return lines;
  }

  root.buildLines = buildLines;
  if (typeof module !== 'undefined') module.exports = { buildLines };
})(typeof self !== 'undefined' ? self : globalThis);
