// 생성만으로 모델을 불러오지 않습니다. Worker를 분리해 계산 중에도 화면을 사용할 수 있습니다.
export function createSimilarityClient({
  createWorker = () => new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' }),
  timeoutMs = 180_000
} = {}) {
  let worker;
  let pending;
  let requestId = 0;

  function cancel() {
    worker?.terminate();
    worker = undefined;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error('AI 작업을 중단했습니다.'));
      pending = undefined;
    }
  }

  function request(text, inputs, onProgress = () => {}) {
    if (!text.trim() || !(inputs.positions ?? inputs.examples).length) return Promise.resolve({});
    if (pending) cancel();
    return new Promise((resolve, reject) => {
      const id = ++requestId;
      pending = { id, resolve, reject, timer: setTimeout(cancel, timeoutMs) };
      try {
        worker ??= createWorker();
        worker.onmessage = ({ data }) => {
          if (pending?.id !== data.id) return;
          if (data.type === 'progress') { onProgress(data.stage); return; }
          if (data.type === 'error') { cancel(); return; }
          if (data.type !== 'result') return;
          clearTimeout(pending.timer);
          pending = undefined;
          resolve(data.scores);
        };
        worker.onerror = event => {
          event.preventDefault();
          if (pending?.id === id) cancel();
        };
        worker.onmessageerror = () => { if (pending?.id === id) cancel(); };
        worker.postMessage({ id, text, ...inputs });
      } catch { cancel(); }
    });
  }

  return {
    score: (text, positions, onProgress) => request(text, { positions }, onProgress),
    scoreExamples: (text, examples, onProgress) => request(text, { examples }, onProgress),
    cancel,
  };
}
