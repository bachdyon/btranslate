// Worker nhận giọng tiếng Trung offline bằng SenseVoice (sherpa-onnx WASM).
// Không cần API key, không giới hạn lượt. Lần đầu tải model ~240MB từ HuggingFace rồi lưu cache.
importScripts('asr-lines.js', 'vendor/sherpa/sherpa-onnx-online-stream.js', 'vendor/sherpa/sherpa-onnx-asr.js');

const MODEL_URL = 'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx';
const MODEL_SIZE = 239233841;           // đúng bố cục gói dữ liệu của bản dựng sherpa-onnx 2.0.4
const SILERO_END = 239877695, TOTAL = 240193589;
const CACHE = 'btranslate-models-v1';

let recognizer = null, ready = null;

async function getModel() {
  const cache = await caches.open(CACHE);
  let res = await cache.match(MODEL_URL);
  if (!res) {
    const r = await fetch(MODEL_URL);
    if (!r.ok) throw new Error('Tải model nghe tiếng lỗi ' + r.status);
    const total = +r.headers.get('content-length') || MODEL_SIZE;
    const reader = r.body.getReader();
    const parts = [];
    let loaded = 0, lastPct = -1;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      loaded += value.length;
      const pct = Math.floor(loaded / total * 100);
      if (pct !== lastPct) { lastPct = pct; postMessage({ type: 'progress', pct }); }
    }
    const blob = new Blob(parts);
    if (blob.size !== MODEL_SIZE) throw new Error('Model tải về bị thiếu, thử lại');
    await cache.put(MODEL_URL, new Response(blob));
    res = await cache.match(MODEL_URL);
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength !== MODEL_SIZE) { await cache.delete(MODEL_URL); throw new Error('Model trong cache hỏng, thử lại'); }
  return buf;
}

function init() {
  if (ready) return ready;
  ready = (async () => {
    const [model, tokens] = await Promise.all([
      getModel(),
      fetch('vendor/sherpa/tokens.txt').then(r => r.arrayBuffer()),
    ]);
    // Ghép gói dữ liệu đúng như bản dựng mong đợi: model | silero (không dùng, để trống) | tokens
    const pkg = new Uint8Array(TOTAL);
    pkg.set(new Uint8Array(model), 0);
    pkg.set(new Uint8Array(tokens), SILERO_END);
    await new Promise((resolve, reject) => {
      self.Module = {
        locateFile: (p) => 'vendor/sherpa/' + p,
        getPreloadedPackage: () => pkg.buffer,
        setStatus: () => {},
        onAbort: (w) => reject(new Error('Bộ nghe tiếng lỗi: ' + w)),
        onRuntimeInitialized: resolve,
      };
      importScripts('vendor/sherpa/sherpa-onnx-wasm-main-vad-asr.js');
    });
    const Rec = self[Symbol.for('sherpaOnnx.OfflineRecognizer')];
    recognizer = new Rec({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        tokens: './tokens.txt', numThreads: 1, provider: 'cpu', debug: 0,
        senseVoice: { model: './sense-voice.onnx', language: 'auto', useInverseTextNormalization: 1 },
      },
    }, self.Module);
  })();
  ready.catch(() => { ready = null; });
  return ready;
}

onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') { await init(); postMessage({ type: 'ready' }); return; }
    if (m.type === 'rec') {
      await init();
      const s = recognizer.createStream();
      s.acceptWaveform(16000, m.samples);
      recognizer.decode(s);
      const r = recognizer.getResult(s);
      s.free();
      const segEnd = m.offset + m.samples.length / 16000;
      postMessage({ type: 'result', id: m.id, lines: buildLines(r, m.offset, segEnd) });
    }
  } catch (err) {
    postMessage({ type: 'error', id: m.id, text: String(err.message || err) });
  }
};
