// FREQUENCY // DECONSTRUCTION — local browser inference.
// Audio is processed on the visitor's device; it is never uploaded.
const MODEL_URL = "https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx";
const SAMPLE_RATE = 44100;
const SEGMENT_SECONDS = 7.8;
const N_SAMPLES = Math.round(SEGMENT_SECONDS * SAMPLE_RATE);
const OVERLAP = Math.floor(N_SAMPLES / 4);
const STRIDE = N_SAMPLES - OVERLAP;
const CHANNELS = 2;
const STEM_NAMES = ["drums", "bass", "other", "vocals"];

let sessionPromise = null;
let ortPromise = null;
let ortRuntime = null;

async function loadOrt() {
  if (globalThis.ort?.InferenceSession && globalThis.ort?.Tensor) {
    ortRuntime = globalThis.ort;
    return ortRuntime;
  }
  if (!ortPromise) {
    ortPromise = new Promise((resolve, reject) => {
      const scriptUrl = "https://cdnjs.cloudflare.com/ajax/libs/onnxruntime-web/1.18.0/ort.min.js";
      let script = document.querySelector('script[data-frequency-onnx-runtime]');
      const finish = () => {
        const runtime = globalThis.ort;
        if (!runtime?.InferenceSession || !runtime?.Tensor) {
          reject(new Error("ONNX Runtime loaded, but its browser API was not available."));
          return;
        }
        // The runtime's WebAssembly files live beside the CDN script.
        runtime.env.wasm.wasmPaths = "https://cdnjs.cloudflare.com/ajax/libs/onnxruntime-web/1.18.0/";
        ortRuntime = runtime;
        resolve(runtime);
      };
      if (script?.dataset.loaded === "true") {
        finish();
        return;
      }
      if (!script) {
        script = document.createElement("script");
        script.src = scriptUrl;
        script.async = true;
        script.crossOrigin = "anonymous";
        script.dataset.frequencyOnnxRuntime = "true";
        document.head.appendChild(script);
      }
      script.addEventListener("load", () => {
        script.dataset.loaded = "true";
        finish();
      }, { once: true });
      script.addEventListener("error", () => {
        script.remove();
        ortPromise = null;
        reject(new Error("Could not load ONNX Runtime from the CDN. Check the connection and try again."));
      }, { once: true });
      // Handle a script that completed between the initial check and listener registration.
      if (globalThis.ort?.InferenceSession) finish();
    }).catch(error => {
      ortPromise = null;
      throw error;
    });
  }
  return await ortPromise;
}

function makeWindow() {
  const window = new Float32Array(N_SAMPLES).fill(1);
  for (let i = 0; i < OVERLAP; i++) {
    const weight = i / OVERLAP;
    window[i] = weight;
    window[N_SAMPLES - 1 - i] = weight;
  }
  return window;
}

function encodeWav(stereo, sampleRate) {
  const length = stereo[0].length;
  const buffer = new ArrayBuffer(44 + length * 4);
  const view = new DataView(buffer);
  const write = (offset, value) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + length * 4, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, CHANNELS, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, length * 4, true);
  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let channel = 0; channel < CHANNELS; channel++) {
      const sample = Math.max(-1, Math.min(1, stereo[channel][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return buffer;
}

const MODEL_CACHE_NAME = "frequency-deconstruction-model-v1";

async function downloadModel(onProgress) {
  const modelRequest = new Request(MODEL_URL, { mode: "cors" });
  const metadataRequest = new Request(MODEL_URL + "?frequency-cache-metadata=1");
  let response = null;
  let loadedFromCache = false;
  let cache = null;
  let cacheWritePromise = null;
  let cacheSaveSucceeded = false;
  let buffer = null;

  if ("caches" in window) {
    try {
      cache = await caches.open(MODEL_CACHE_NAME);
      response = await cache.match(modelRequest);
      if (response?.ok) {
        onProgress({ phase: "CHECKING SAVED AI MODEL", loaded: 0, total: 0, percent: 0 });
        const cachedTotal = Number(response.headers.get("content-length")) || 0;
        let recordedBytes = 0;
        const metadataResponse = await cache.match(metadataRequest);
        if (metadataResponse?.ok) {
          try {
            const metadata = await metadataResponse.json();
            recordedBytes = Number(metadata.bytes) || 0;
          } catch {}
        }
        const cachedBuffer = await response.arrayBuffer();
        const matchesRecordedSize = !recordedBytes || cachedBuffer.byteLength === recordedBytes;
        if (cachedBuffer.byteLength > 0 && matchesRecordedSize && (!cachedTotal || cachedBuffer.byteLength === cachedTotal)) {
          buffer = cachedBuffer;
          loadedFromCache = true;
        } else {
          await cache.delete(modelRequest);
          response = null;
        }
      } else {
        response = null;
      }
    } catch (error) {
      console.warn("Saved model cache unavailable or incomplete; downloading normally.", error);
      response = null;
      buffer = null;
      loadedFromCache = false;
    }
  }

  if (!loadedFromCache) {
    onProgress({ phase: "DOWNLOADING DECONSTRUCTION MODEL", loaded: 0, total: 0, percent: 0 });
    response = await fetch(modelRequest, { cache: "default" });
    if (!response.ok) throw new Error("Could not download the deconstruction model. Please try again.");
    if (cache) {
      try {
        cacheWritePromise = cache.put(modelRequest, response.clone());
      } catch (error) {
        console.warn("Could not start saving the AI model.", error);
      }
    }
  } else {
    onProgress({ phase: "LOADING SAVED AI MODEL", loaded: 0, total: 0, percent: 0 });
  }

  const total = loadedFromCache
    ? (Number(response?.headers.get("content-length")) || buffer.byteLength)
    : (Number(response.headers.get("content-length")) || 0);

  if (!loadedFromCache) {
    if (!response.body?.getReader) {
      buffer = await response.arrayBuffer();
      onProgress({ phase: "MODEL DOWNLOAD COMPLETE", loaded: buffer.byteLength, total: total || buffer.byteLength, percent: 100 });
    } else {
      const reader = response.body.getReader();
      let bytes = total ? new Uint8Array(total) : null;
      const chunks = total ? null : [];
      let loaded = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (bytes) {
          if (loaded + value.byteLength > bytes.byteLength) {
            const expanded = new Uint8Array(loaded + value.byteLength);
            expanded.set(bytes.subarray(0, loaded));
            bytes = expanded;
          }
          bytes.set(value, loaded);
        } else {
          chunks.push(value);
        }
        loaded += value.byteLength;
        onProgress({
          phase: "DOWNLOADING DECONSTRUCTION MODEL",
          loaded,
          total,
          percent: total ? Math.min(100, Math.round((loaded / total) * 100)) : null
        });
      }
      if (!bytes) {
        bytes = new Uint8Array(loaded);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.byteLength;
        }
      } else if (loaded !== bytes.byteLength) {
        bytes = bytes.slice(0, loaded);
      }
      buffer = bytes.buffer;
      if (total && loaded !== total) {
        throw new Error("The AI model download was incomplete. Please try again.");
      }
    }
  } else {
    onProgress({ phase: "SAVED AI MODEL VERIFIED", loaded: buffer.byteLength, total: buffer.byteLength, percent: 100 });
  }

  if (!buffer || buffer.byteLength === 0) {
    throw new Error("The AI model file was empty. Please try downloading it again.");
  }

  if (loadedFromCache) return new Uint8Array(buffer);

  if (cacheWritePromise && cache) {
    onProgress({ phase: "SAVING AI MODEL FOR NEXT TIME", loaded: buffer.byteLength, total: total || buffer.byteLength, percent: 100 });
    try {
      await cacheWritePromise;
      const savedResponse = await cache.match(modelRequest);
      if (savedResponse?.ok) {
        const savedReader = savedResponse.body?.getReader?.();
        let savedBytes = 0;
        if (savedReader) {
          while (true) {
            const { done, value } = await savedReader.read();
            if (done) break;
            savedBytes += value.byteLength;
          }
        } else {
          savedBytes = (await savedResponse.arrayBuffer()).byteLength;
        }
        cacheSaveSucceeded = savedBytes === buffer.byteLength;
      }
      if (cacheSaveSucceeded) {
        await cache.put(metadataRequest, new Response(JSON.stringify({
          bytes: buffer.byteLength,
          modelUrl: MODEL_URL,
          verifiedAt: new Date().toISOString()
        }), { headers: { "content-type": "application/json" } }));
      } else {
        await cache.delete(modelRequest);
        await cache.delete(metadataRequest);
      }
    } catch (error) {
      console.warn("Could not verify the saved AI model.", error);
      cacheSaveSucceeded = false;
      await cache.delete(modelRequest).catch(() => {});
      await cache.delete(metadataRequest).catch(() => {});
    }
  }

  if (cacheSaveSucceeded) {
    onProgress({ phase: "MODEL SAVED — READY FOR FUTURE USE", loaded: buffer.byteLength, total: total || buffer.byteLength, percent: 100 });
  } else {
    onProgress({ phase: "MODEL NOT SAVED — MAY NEED TO DOWNLOAD AGAIN", loaded: buffer.byteLength, total: total || buffer.byteLength, percent: 100 });
  }
  return new Uint8Array(buffer);
}
async function getSession(onProgress) {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      onProgress("LOADING AUDIO ENGINE...");
      const ort = await loadOrt();
      ortRuntime = ort;
      // Multi-threaded WASM needs cross-origin isolation headers. Use one
      // thread when the static host does not provide those headers.
      // Keep the WASM runtime single-threaded: mobile Safari can otherwise
      // reserve several large linear memories for one model session.
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      const modelBytes = await downloadModel(onProgress);
      onProgress("MODEL DOWNLOADED / INITIALIZING LOW-MEMORY AI ENGINE...");
      const session = await ort.InferenceSession.create(modelBytes, {
        executionProviders: ["wasm"],
        executionMode: "sequential",
        graphOptimizationLevel: "disabled",
        enableCpuMemArena: false,
        enableMemPattern: false,
      });
      onProgress("MODEL READY / STARTING DECONSTRUCTION...");
      return session;
    })().catch(error => {
      sessionPromise = null;
      throw error;
    });
  }
  return await sessionPromise;
}

export async function separateFourStems(file, onProgress = () => {}) {
  if (!file) throw new Error("Choose an audio file first.");
  onProgress("READING AUDIO / PREPARING LOCAL PROCESSING...");
  const bytes = await file.arrayBuffer();
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) throw new Error("This browser does not support local audio processing.");

  let audioContext;
  let decoded;
  try {
    audioContext = new AudioContextClass({ sampleRate: SAMPLE_RATE });
    decoded = await audioContext.decodeAudioData(bytes);
  } finally {
    if (audioContext && audioContext.state !== "closed") {
      await audioContext.close().catch(() => {});
    }
  }

  if (decoded.sampleRate !== SAMPLE_RATE) {
    throw new Error("This browser could not prepare audio at 44.1 kHz. Try another browser or an MP3/WAV file.");
  }
  if (decoded.duration > 300) {
    throw new Error("For stability, this browser version currently limits tracks to five minutes.");
  }

  const mix = [
    decoded.getChannelData(0),
    decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : decoded.getChannelData(0),
  ];
  const total = mix[0].length;
  const chunks = Math.max(1, Math.ceil(total / STRIDE));
  const session = await getSession(onProgress);
  const outputs = Object.fromEntries(STEM_NAMES.map(name => [
    name, [new Float32Array(total), new Float32Array(total)],
  ]));
  const weights = new Float32Array(total);
  const synthesisWindow = makeWindow();
  const input = new Float32Array(CHANNELS * N_SAMPLES);

  for (let chunk = 0; chunk < chunks; chunk++) {
    onProgress("DECONSTRUCTING AUDIO / CHUNK " + (chunk + 1) + " OF " + chunks + "...");
    const start = chunk * STRIDE;
    const end = Math.min(start + N_SAMPLES, total);
    const chunkLength = end - start;
    input.fill(0);
    for (let channel = 0; channel < CHANNELS; channel++) {
      input.subarray(channel * N_SAMPLES, channel * N_SAMPLES + chunkLength)
        .set(mix[channel].subarray(start, end));
    }

    const result = await session.run({
      mix: new ortRuntime.Tensor("float32", input, [1, CHANNELS, N_SAMPLES]),
    });
    const separated = result.stems.data;
    for (let stem = 0; stem < STEM_NAMES.length; stem++) {
      const destination = outputs[STEM_NAMES[stem]];
      const stemOffset = stem * CHANNELS * N_SAMPLES;
      for (let channel = 0; channel < CHANNELS; channel++) {
        const sourceOffset = stemOffset + channel * N_SAMPLES;
        for (let sample = 0; sample < chunkLength; sample++) {
          destination[channel][start + sample] += separated[sourceOffset + sample] * synthesisWindow[sample];
        }
      }
    }
    for (let sample = 0; sample < chunkLength; sample++) {
      weights[start + sample] += synthesisWindow[sample];
    }
    // Let the browser paint progress and respond between model runs.
    await new Promise(resolve => setTimeout(resolve, 0));
  }

  onProgress("RECONSTRUCTING FOUR AUDIO CHANNELS...");
  const stems = {};
  for (const name of STEM_NAMES) {
    const stereo = outputs[name];
    for (let channel = 0; channel < CHANNELS; channel++) {
      for (let sample = 0; sample < total; sample++) {
        stereo[channel][sample] /= Math.max(weights[sample], 1e-8);
      }
    }
    const wav = encodeWav(stereo, SAMPLE_RATE);
    stems[name] = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
  }
  return stems;
}
