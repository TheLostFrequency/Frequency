/* FREQUENCY // DECONSTRUCTION — private, temporary four-stem processing */
const input = document.getElementById('stem-audio-file');
const dropZone = document.getElementById('stem-drop-zone');
const sourcePicker = document.getElementById('stem-source-picker');
const stage = document.getElementById('stem-deconstruction-stage');
const nameOutput = document.getElementById('stem-file-name');
const metaOutput = document.getElementById('stem-file-meta');
const status = document.getElementById('stem-engine-status');
const clearButton = document.getElementById('stem-file-clear');
const librarySelect = document.getElementById('stem-library-select');
const processButton = document.getElementById('stem-process-button');
const playButton = document.getElementById('stem-play-button');
const canvas = document.getElementById('stem-wave-canvas');
const stemSeek = document.getElementById('stem-seek');
const stemCurrentTime = document.getElementById('stem-current-time');
const stemTotalTime = document.getElementById('stem-total-time');
// On phones, move the actual action button out of every scrolling/overflow container.
const isPhoneLayout = window.matchMedia('(max-width: 720px)').matches;
if (processButton && isPhoneLayout) {
  document.body.appendChild(processButton);
  processButton.hidden = true;
  Object.entries({position:'fixed',left:'14px',right:'14px',bottom:'calc(108px + env(safe-area-inset-bottom))',top:'auto',zIndex:'100000',width:'auto',margin:'0',pointerEvents:'auto'}).forEach(([key,value]) => processButton.style.setProperty(key.replace(/[A-Z]/g, m => '-' + m.toLowerCase()), value, 'important'));

  // The button lives under <body> on phones, so explicitly follow tab navigation.
  const stemRoom = document.getElementById('room-stem-maker');
  const syncStemDockVisibility = () => {
    const roomIsActive = !!stemRoom?.classList.contains('active-room');
    const sourceIsReady = !!stage && !stage.hidden;
    const shouldShow = roomIsActive && sourceIsReady;
    document.body.classList.toggle('stem-stage-active', shouldShow);
    processButton.hidden = !shouldShow;
  };
  if (stemRoom && window.MutationObserver) {
    new MutationObserver(syncStemDockVisibility).observe(stemRoom, {
      attributes: true,
      attributeFilter: ['class']
    });
  }
  syncStemDockVisibility();
}

const OUTPUTS = {
  VOCALS: { key: 'vocals', ring: 'stem-ring-vocals', filename: 'vocals' },
  DRUMS: { key: 'drums', ring: 'stem-ring-drums', filename: 'drums' },
  BASS: { key: 'bass', ring: 'stem-ring-bass', filename: 'bass' },
  OTHER: { key: 'other', ring: 'stem-ring-other', filename: 'other' },
};
const OUTPUT_ORDER = ['OTHER', 'BASS', 'DRUMS', 'VOCALS'];

let selectedLibraryTrack = null;
let selectedLocalFile = null;
let selectedOutput = 'VOCALS';
let selectedOutputs = new Set(['VOCALS', 'DRUMS', 'BASS', 'OTHER']);
let audioPlayers = {};
let objectUrls = {};
let audioContext = null;
let analysers = {};
let animationFrame = null;
let playbackActive = false;

const formatPlaybackTime = seconds => {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const whole = Math.floor(seconds);
  return String(Math.floor(whole / 60)).padStart(2, '0') + ':' + String(whole % 60).padStart(2, '0');
};
function getStemDuration() {
  const preferred = audioPlayers.VOCALS?.duration;
  if (Number.isFinite(preferred) && preferred > 0) return preferred;
  const durations = Object.values(audioPlayers).map(audio => audio.duration).filter(value => Number.isFinite(value) && value > 0);
  return durations.length ? Math.max(...durations) : 0;
}
function updateStemSeekUI() {
  if (!stemSeek) return;
  const master = audioPlayers.VOCALS || Object.values(audioPlayers)[0];
  const duration = getStemDuration();
  const current = master && Number.isFinite(master.currentTime) ? master.currentTime : 0;
  stemSeek.disabled = !duration;
  stemSeek.value = duration ? String(Math.round(current / duration * 1000)) : '0';
  if (stemCurrentTime) stemCurrentTime.textContent = formatPlaybackTime(current);
  if (stemTotalTime) stemTotalTime.textContent = formatPlaybackTime(duration);
}
stemSeek?.addEventListener('input', () => {
  const duration = getStemDuration();
  if (!duration) return;
  const target = Number(stemSeek.value) / 1000 * duration;
  Object.values(audioPlayers).forEach(audio => {
    try { audio.currentTime = Math.min(target, Number.isFinite(audio.duration) ? audio.duration : target); } catch {}
  });
  if (stemCurrentTime) stemCurrentTime.textContent = formatPlaybackTime(target);
});
const formatSize = bytes => {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
const safeFilename = name => (name || 'audio').replace(/[^a-z0-9._-]+/gi, '_').slice(0, 90);

function showStage() {
  document.body.classList.add('stem-stage-active');
  if (processButton && isPhoneLayout) processButton.hidden = false;
  if (sourcePicker) sourcePicker.hidden = true;
  if (stage) stage.hidden = false;
  document.querySelectorAll('[data-stem-output]').forEach(button => button.classList.remove('is-active'));
  document.querySelectorAll('.stem-ring').forEach(ring => ring.classList.remove('is-active'));
  selectedOutputs = new Set(['VOCALS', 'DRUMS', 'BASS', 'OTHER']);
  syncOutputSelection();
}
function setStatus(message) {
  const progress = document.getElementById('stem-model-progress');
  const fill = document.getElementById('stem-model-progress-fill');
  const detail = document.getElementById('stem-model-progress-detail');
  const heading = progress?.querySelector('strong');
  if (message && typeof message === 'object') {
    if (progress) progress.hidden = false;
    if (heading) heading.textContent = 'FIRST-TIME AI MODEL DOWNLOAD';
    const loaded = (message.loaded / (1024 * 1024)).toFixed(1);
    const total = message.total ? (message.total / (1024 * 1024)).toFixed(1) : null;
    const percent = Number.isFinite(message.percent) ? message.percent : null;
    if (status) status.textContent = percent === null
      ? message.phase + ' / ' + loaded + ' MB DOWNLOADED'
      : message.phase + ' / ' + percent + '%';
    if (fill) fill.style.width = (percent === null ? '35%' : percent + '%');
    if (detail) detail.textContent = total
      ? loaded + ' MB / ' + total + ' MB'
      : loaded + ' MB DOWNLOADED';
    return;
  }
  if (status) status.textContent = message;
  const text = String(message || '');
  if (/MODEL SAVED — READY FOR FUTURE USE/i.test(text)) {
    if (progress) progress.hidden = false;
    if (heading) heading.textContent = 'AI MODEL SAVED & VERIFIED';
    if (fill) fill.style.width = '100%';
    if (detail) detail.textContent = '100% · SAVED COPY VERIFIED ON THIS DEVICE';
  } else if (/MODEL NOT SAVED/i.test(text)) {
    if (progress) progress.hidden = false;
    if (heading) heading.textContent = 'MODEL DOWNLOAD COMPLETE — NOT SAVED';
    if (fill) fill.style.width = '100%';
    if (detail) detail.textContent = 'CURRENT SONG CAN CONTINUE · FUTURE DOWNLOAD NOT GUARANTEED';
  } else if (/SAVED AI MODEL VERIFIED/i.test(text)) {
    if (progress) progress.hidden = false;
    if (heading) heading.textContent = 'SAVED AI MODEL VERIFIED';
    if (fill) fill.style.width = '100%';
    if (detail) detail.textContent = '100% · EXISTING SAVED COPY LOADED';
  } else if (/MODEL DOWNLOADED|MODEL READY/i.test(text)) {
    if (progress) progress.hidden = false;
    if (heading) heading.textContent = 'AI MODEL DOWNLOAD COMPLETE';
    if (fill) fill.style.width = '100%';
    if (detail) detail.textContent = 'INITIALIZING MODEL FOR THIS SESSION';
    if (status) status.textContent = 'AI MODEL DOWNLOADED / INITIALIZING FOR USE...';
  } else if (/COULD NOT|FAILED|TRY AGAIN|ERROR/i.test(text) && progress && !progress.hidden) {
    if (heading) heading.textContent = 'DECONSTRUCTION ERROR';
    if (detail && !detail.textContent) detail.textContent = text.slice(0, 220);
  }
}
function syncOutputSelection() {
  document.querySelectorAll('.stem-output-select, .stem-ring-hit').forEach(button => {
    const active = selectedOutputs.has(button.dataset.stemOutput);
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('.stem-ring').forEach(ring => {
    const output = Object.keys(OUTPUTS).find(key => OUTPUTS[key].ring === ring.classList[1]);
    ring.classList.toggle('is-active', !!output && selectedOutputs.has(output));
  });
  selectedOutput = [...selectedOutputs][0] || null;
}
function toggleOutput(output) {
  if (selectedOutputs.has(output)) {
    if (selectedOutputs.size === 1) selectedOutputs.clear();
    else selectedOutputs.delete(output);
  } else selectedOutputs.add(output);
  syncOutputSelection();
  if (playbackActive) {
    Object.entries(audioPlayers).forEach(([key, audio]) => { audio.muted = !selectedOutputs.has(key); });
  }
  setStatus(selectedOutputs.size
    ? selectedOutputs.size === 4 ? 'ALL FOUR CHANNELS SELECTED' : [...selectedOutputs].join(' + ') + ' SELECTED'
    : 'NO CHANNELS SELECTED / CHOOSE AN OUTPUT');
}
function stopPlayback() {
  Object.values(audioPlayers).forEach(audio => {
    audio.pause();
    try { audio.currentTime = 0; } catch {}
  });
  playbackActive = false;
  selectedOutputs = new Set(['VOCALS', 'DRUMS', 'BASS', 'OTHER']);
  if (playButton) {
    playButton.innerHTML = '<span aria-hidden="true">▶</span>';
    playButton.classList.remove('is-playing');
    playButton.disabled = !Object.keys(audioPlayers).length;
  }
  if (animationFrame) cancelAnimationFrame(animationFrame);
  animationFrame = null;
  if (canvas) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
}
function releaseAudio() {
  stopPlayback();
  Object.values(audioPlayers).forEach(audio => { audio.removeAttribute('src'); audio.load(); });
  Object.values(objectUrls).forEach(url => URL.revokeObjectURL(url));
  audioPlayers = {};
  objectUrls = {};
  if (stemSeek) { stemSeek.value = '0'; stemSeek.disabled = true; }
  if (stemCurrentTime) stemCurrentTime.textContent = '00:00';
  if (stemTotalTime) stemTotalTime.textContent = '00:00';
  analysers = {};
  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
  }
  document.querySelectorAll('[data-stem-download]').forEach(button => {
    button.disabled = true;
    button.title = 'Available after separation';
  });
  if (playButton) { playButton.hidden = false; playButton.disabled = true; playButton.innerHTML = '<span aria-hidden="true">▶</span>'; playButton.classList.remove('is-playing'); }
}
async function clearSelection() {
  releaseAudio();
  selectedLibraryTrack = null;
  selectedLocalFile = null;
  if (librarySelect) librarySelect.value = '';
  if (input) input.value = '';
  if (sourcePicker) sourcePicker.hidden = false;
  if (stage) stage.hidden = true;
  document.body.classList.remove('stem-stage-active');
  if (processButton) {
    processButton.hidden = true;
    processButton.disabled = false;
    processButton.textContent = 'DECONSTRUCT AUDIO';
  }
  setStatus('SOURCE READY / WAITING FOR AUDIO');
}

function renderLibrary() {
  if (!librarySelect) return;
  const tracks = window.frequencyStemLibrary?.getTracks?.() || [];
  const current = librarySelect.value;
  librarySelect.innerHTML = '<option value="">SELECT FROM YOUR LIBRARY</option>';
  if (!tracks.length) {
    librarySelect.innerHTML = '<option value="">NO TRACKS IN YOUR LIBRARY</option>';
    librarySelect.disabled = true;
    return;
  }
  librarySelect.disabled = false;
  tracks.forEach(track => {
    const option = document.createElement('option');
    option.value = track.id;
    option.textContent = track.title + ' — ' + track.artist;
    librarySelect.appendChild(option);
  });
  if (tracks.some(track => String(track.id) === current)) librarySelect.value = current;
}
librarySelect?.addEventListener('change', async () => {
  const id = librarySelect.value;
  if (!id) { await clearSelection(); return; }
  await clearSelection();
  if (librarySelect) librarySelect.value = id;
  if (input) input.value = '';
  setStatus('ACCESSING FREQUENCY LIBRARY...');
  const track = await window.frequencyStemLibrary?.getTrack?.(id);
  if (!track) {
    setStatus('LIBRARY TRACK UNAVAILABLE');
    return;
  }
  selectedLibraryTrack = track;
  nameOutput.textContent = track.title;
  metaOutput.textContent = track.artist + ' · EXISTING LIBRARY TRACK';
  showStage();
  setStatus('SOURCE READY / READY TO DECONSTRUCT');
});
window.addEventListener('frequency:stem-library-updated', renderLibrary);
renderLibrary();

function showFile(file) {
  if (!file) return;
  const looksLikeAudio = (file.type || '').startsWith('audio/') || /\.(mp3|wav|flac|m4a|aac|ogg)$/i.test(file.name);
  if (!looksLikeAudio) {
    setStatus('UNSUPPORTED FILE / SELECT AN AUDIO FILE');
    if (input) input.value = '';
    return;
  }
  releaseAudio();
  selectedLibraryTrack = null;
  selectedLocalFile = file;
  if (librarySelect) librarySelect.value = '';
  nameOutput.textContent = file.name;
  metaOutput.textContent = `${formatSize(file.size)} · LOCAL DEVICE FILE · TEMPORARY PROCESSING ONLY`;
  if (processButton) {
    processButton.hidden = false;
    processButton.disabled = false;
    processButton.textContent = 'DECONSTRUCT AUDIO';
  }
  showStage();
  setStatus('LOCAL SOURCE READY / NOT ADDED TO LIBRARY');
}
input?.addEventListener('change', () => showFile(input.files?.[0]));
clearButton?.addEventListener('click', clearSelection);
dropZone?.addEventListener('dragover', event => {
  event.preventDefault();
  dropZone.classList.add('is-dragging');
});
dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('is-dragging'));
dropZone?.addEventListener('drop', event => {
  event.preventDefault();
  dropZone.classList.remove('is-dragging');
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  try {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
  } catch {}
  showFile(file);
});

async function getSelectedAudioFile() {
  if (selectedLocalFile) return selectedLocalFile;
  if (!selectedLibraryTrack?.audioUrl) throw new Error('Select an audio source first.');
  setStatus('READING PRIVATE FREQUENCY LIBRARY AUDIO...');
  const response = await fetch(selectedLibraryTrack.audioUrl);
  if (!response.ok) throw new Error('Could not read this Library track. Please try uploading the audio file instead.');
  const blob = await response.blob();
  const filename = safeFilename((selectedLibraryTrack.title || 'frequency-track') + '.audio');
  return new File([blob], filename, { type: blob.type || 'audio/mpeg' });
}

async function startSeparation() {
  if (!selectedLocalFile && !selectedLibraryTrack?.audioUrl) {
    setStatus('SELECT A SOURCE BEFORE DECONSTRUCTION');
    return;
  }
  if (processButton) {
    processButton.disabled = true;
    processButton.textContent = 'PREPARING AUDIO...';
  }
  try {
    const file = await getSelectedAudioFile();
    setStatus('LOADING LOCAL DECONSTRUCTION ENGINE...');
    const engineUrl = new URL('./stem-engine-browser.js?v=8', import.meta.url);
    // Preflight the module URL so a missing file, bad deployment path, or
    // incorrect JavaScript MIME type produces a useful on-screen error.
    const engineResponse = await fetch(engineUrl, { cache: 'no-store' });
    if (!engineResponse.ok) {
      throw new Error('Audio engine file could not be found (HTTP ' + engineResponse.status + ').');
    }
    const engineType = engineResponse.headers.get('content-type') || '';
    if (!/javascript|ecmascript/i.test(engineType)) {
      throw new Error('Audio engine returned an invalid file type: ' + (engineType || 'unknown') + '.');
    }
    const { separateFourStems } = await import(engineUrl.href);
    const stems = await separateFourStems(file, setStatus);
    await loadSeparatedStems(stems);
  } catch (error) {
    console.error('Local STEM separation failed:', error);
    const message = error?.message || String(error) || 'Unknown processing error';
    // Keep the real failure visible in the STEM panel instead of hiding it
    // behind the generic TRY AGAIN button.
    const progress = document.getElementById('stem-model-progress');
    const heading = progress?.querySelector('strong');
    const detail = document.getElementById('stem-model-progress-detail');
    const fill = document.getElementById('stem-model-progress-fill');
    if (progress) progress.hidden = false;
    if (heading) heading.textContent = 'DECONSTRUCTION ERROR';
    if (detail) detail.textContent = message.slice(0, 220);
    if (fill) fill.style.width = '0%';
    setStatus('DECONSTRUCTION FAILED / ' + message);
    if (heading) heading.textContent = 'DECONSTRUCTION ERROR';
    if (detail) detail.textContent = message.slice(0, 220);
    if (processButton) {
      processButton.hidden = false;
      processButton.disabled = false;
      processButton.textContent = 'TRY AGAIN';
    }
  }
}

processButton?.addEventListener('click', startSeparation);


async function loadSeparatedStems(stems) {
  releaseAudio();
  const entries = Object.entries(OUTPUTS);
  try {
    for (const [output, config] of entries) {
      const url = stems?.[config.key];
      if (!url) throw new Error('The separation service did not return all four audio stems.');
      const audio = new Audio();
      audio.crossOrigin = 'anonymous';
      audio.preload = 'auto';
      audio.src = url;
      audio.addEventListener('loadedmetadata', updateStemSeekUI);
      audio.addEventListener('timeupdate', updateStemSeekUI);
      audio.addEventListener('ended', updateStemSeekUI);
      objectUrls[output] = url;
      audioPlayers[output] = audio;
      document.querySelectorAll('[data-stem-download]').forEach(button => {
        if (button.dataset.stemDownload === output) {
          button.disabled = false;
          button.title = 'Download ' + output.toLowerCase() + ' stem';
        }
      });
    }
    if (playButton) {
      playButton.hidden = false;
      playButton.disabled = false;
      playButton.innerHTML = '<span aria-hidden="true">▶</span>';
    }
    if (processButton) processButton.hidden = true;
    updateStemSeekUI();
    selectedOutputs = new Set(['VOCALS', 'DRUMS', 'BASS', 'OTHER']);
    syncOutputSelection();
    setStatus('FOUR STEMS READY / SELECT A CHANNEL OR PLAY ALL');
  } catch (error) {
    releaseAudio();
    setStatus(error.message || 'THE FOUR STEMS COULD NOT BE LOADED');
  }
}

function drawStemWaves() {
  if (!canvas || !audioContext || !playbackActive) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.floor(rect.width * dpr));
  const height = Math.max(1, Math.floor(rect.height * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  const center = width / 2;
  const cy = height / 2;
  const radiusBase = Math.min(width, height) / 2;
  const radii = { OTHER: .465, BASS: .36, DRUMS: .255, VOCALS: .15 };
  const colors = { OTHER: 'rgba(148,39,31,.78)', BASS: 'rgba(176,45,35,.88)', DRUMS: 'rgba(202,58,45,.92)', VOCALS: 'rgba(225,83,66,.96)' };
  for (const output of OUTPUT_ORDER) {
    const analyser = analysers[output];
    if (!analyser) continue;
    const values = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(values);
    const radius = radiusBase * radii[output];
    const bars = 112;
    ctx.strokeStyle = colors[output];
    ctx.lineWidth = Math.max(1.1, dpr * 1.15);
    ctx.beginPath();
    for (let i = 0; i < bars; i++) {
      const value = values[Math.floor(i / bars * values.length)] / 255;
      const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
      const inner = radius - 1.5 * dpr;
      const outer = radius + (2 + value * 15) * dpr;
      ctx.moveTo(center + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
      ctx.lineTo(center + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
    }
    ctx.stroke();
  }
  animationFrame = requestAnimationFrame(drawStemWaves);
}

async function playStems() {
  if (!Object.keys(audioPlayers).length || !selectedOutputs.size) {
    setStatus('SELECT AT LEAST ONE STEM TO PLAY');
    return;
  }
  if (playbackActive) {
    Object.values(audioPlayers).forEach(audio => audio.pause());
    playbackActive = false;
    if (playButton) {
      playButton.innerHTML = '<span aria-hidden="true">▶</span>';
      playButton.classList.remove('is-playing');
    }
    if (animationFrame) cancelAnimationFrame(animationFrame);
    animationFrame = null;
    return;
  }
  try {
    if (!audioContext) {
      audioContext = new (window.AudioContext || window.webkitAudioContext)();
      for (const [output, audio] of Object.entries(audioPlayers)) {
        const source = audioContext.createMediaElementSource(audio);
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.78;
        source.connect(analyser);
        analyser.connect(audioContext.destination);
        analysers[output] = analyser;
      }
    }
    await audioContext.resume();
    const players = Object.entries(audioPlayers);
    await Promise.all(players.map(async ([output, audio]) => {
      audio.muted = !selectedOutputs.has(output);
      if (audio.ended) audio.currentTime = 0;
      await audio.play();
    }));
    playbackActive = true;
    if (playButton) {
      playButton.innerHTML = '<span aria-hidden="true">Ⅱ</span>';
      playButton.classList.add('is-playing');
    }
    setStatus(selectedOutputs.size === 4 ? 'ALL FOUR STEMS PLAYING IN SYNC' : [...selectedOutputs].join(' + ') + ' PLAYING IN SYNC');
    drawStemWaves();
  } catch (error) {
    console.error('STEM playback error:', error);
    setStatus('PLAYBACK BLOCKED / PRESS PLAY STEMS AGAIN');
  }
}
playButton?.addEventListener('click', playStems);

document.querySelectorAll('[data-stem-output]').forEach(button => {
  button.addEventListener('click', () => {
    toggleOutput(button.dataset.stemOutput);
  });
});

document.querySelectorAll('[data-stem-download]').forEach(button => {
  button.addEventListener('click', async () => {
    const output = button.dataset.stemDownload;
    const audio = audioPlayers[output];
    if (!audio?.src) return;
    button.disabled = true;
    setStatus('PREPARING ' + output + ' DOWNLOAD...');
    try {
      const response = await fetch(audio.src);
      if (!response.ok) throw new Error('Download request failed.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = (nameOutput.textContent || 'frequency-track').replace(/\.[^.]+$/, '') + '-' + OUTPUTS[output].filename + '.wav';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setStatus(output + ' STEM DOWNLOAD STARTED — CHECK SAFARI DOWNLOADS / FILES');
    } catch (error) {
      console.error('STEM download failed:', error);
      window.open(audio.src, '_blank', 'noopener');
      setStatus('OPENED ' + output + ' STEM IN A NEW TAB');
    } finally {
      button.disabled = false;
    }
  });
});

