import { createDescriptionScorer } from './embeddings.js';

let scoreDescriptions;

self.onmessage = async ({ data: { id, text, positions } }) => {
  const progress = stage => self.postMessage({ id, type: 'progress', stage });
  try {
    if (!scoreDescriptions) {
      progress('loading');
      const { pipeline, env } = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js');
      env.allowLocalModels = false;
      // GitHub Pages에서도 별도 COOP/COEP 헤더나 WebGPU 없이 실행합니다.
      env.backends.onnx.wasm.numThreads = 1;
      const extractor = await pipeline('feature-extraction', 'Xenova/multilingual-e5-small', {
        device: 'wasm', dtype: 'q8'
      });
      scoreDescriptions = createDescriptionScorer(extractor);
    }
    progress('computing');
    const scores = await scoreDescriptions(text, positions);
    self.postMessage({ id, type: 'result', scores });
  } catch {
    // 오류나 입력 원문을 콘솔·네트워크로 내보내지 않습니다.
    self.postMessage({ id, type: 'error' });
  }
};
