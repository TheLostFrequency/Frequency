import { supabase } from './supabaseClient.js';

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

const OUTPUTS = {
  VOCALS: { key: 'vocals', ring: 'stem-ring-vocals', filename: 'vocals' },
  DRUMS: { key: 'drums', ring: 'stem-ring-drums', filename: 'drums' },
  BASS: { key: 'bass', ring: 'stem-ring-bass', filename: 'bass' },
  OTHER: { key: 'other', ring: 'stem-ring-other', filename: 'other' },
};
const OUTPUT_ORDER = ['OTHER', 'BASS', 'DRUMS', 'VOCALS'];

let selectedLibraryTrack = null;
let selectedLocalFile = null;
let temporaryStoragePath = null;
let jobToken = null;
let pollActive = false;
let selectedOutput = 'VOCALS';
let soloOutput = null;
let audioPlayers = {};
let objectUrls = {};
let audioContext = null;
let analysers = {};
let animationFrame = null;
let playbackActive = false;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const formatSize = bytes => {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
const safeFilename = name => (name || 'audio').replace(/[^a-z0-9._-]+/gi, '_').slice(0, 90);

function showStage() {
  if (sourcePicker) sourcePicker.hidden = true;
  if (stage) stage.hidden = false;
  document.querySelectorAll('[data-stem-output]').forEach(button => button.classList.remove('is-active'));
  document.querySelectorAll('.stem-ring').forEach(ring => ring.classList.remove('is-active'));
  setSelectedOutput('VOCALS');
}
function setStatus(message) {
  if (status) status.textContent = message;
}
function setSelectedOutput(output) {
  selectedOutput = output;
  const config = OUTPUTS[output];
  document.querySelectorAll('.stem-output-select').forEach(button => {
    button.classList.toggle('is-active', button.dataset.stemOutput === output);
  });
  document.querySelectorAll('.stem-ring').forEach(ring => {
    ring.classList.toggle('is-active', ring.classList.contains(config.ring));
  });
}
function stopPlayback() {
  Object.values(audioPlayers).forEach(audio => {
    audio.pause();
    try { audio.currentTime = 0; } catch {}
  });
  playbackActive = false;
  soloOutput = null;
  if (playButton) {
    playButton.textContent = 'PLAY STEMS';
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
  analysers = {};
  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
  }
  document.querySelectorAll('[data-stem-download]').forEach(button => {
    button.disabled = true;
    button.title = 'Available after separation';
  });
  if (playButton) playButton.hidden = true;
}
async function removeTemporaryUpload() {
  if (!temporaryStoragePath || !supabase) return;
  const path = temporaryStoragePath;
  temporaryStoragePath = null;
  try { await supabase.storage.from('stem-temp').remove([path]); } catch (error) { console.warn('Temporary STEM cleanup:', error); }
}
async function clearSelection() {
  const previousJobToken = jobToken;
  pollActive = false;
  jobToken = null;
  if (previousJobToken && supabase) {
    try {
      await supabase.functions.invoke('stem-separate', {
        body: { action: 'cancel', jobToken: previousJobToken },
      });
    } catch (error) { console.warn('Could not cancel previous STEM job:', error); }
  }
  releaseAudio();
  await removeTemporaryUpload();
  selectedLibraryTrack = null;
  selectedLocalFile = null;
  if (librarySelect) librarySelect.value = '';
  if (input) input.value = '';
  if (sourcePicker) sourcePicker.hidden = false;
  if (stage) stage.hidden = true;
  if (processButton) {
    processButton.hidden = false;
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
  pollActive = false;
  jobToken = null;
  removeTemporaryUpload();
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

async function uploadLocalSource() {
  if (!selectedLocalFile) return selectedLibraryTrack?.audioUrl || '';
  if (!supabase) throw new Error('Frequency storage is not available. Refresh and sign in again.');
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error('Sign in to Frequency before using STEM Deconstruction.');
  const path = `${userData.user.id}/${crypto.randomUUID()}-${safeFilename(selectedLocalFile.name)}`;
  temporaryStoragePath = path;
  const { error: uploadError } = await supabase.storage.from('stem-temp').upload(path, selectedLocalFile, {
    cacheControl: '60',
    contentType: selectedLocalFile.type || 'audio/mpeg',
    upsert: false,
  });
  if (uploadError) throw new Error(uploadError.message || 'Could not upload temporary audio for processing.');
  const { data, error } = await supabase.storage.from('stem-temp').createSignedUrl(path, 7200);
  if (error || !data?.signedUrl) throw new Error(error?.message || 'Could not prepare the temporary audio URL.');
  return data.signedUrl;
}

async function startSeparation() {
  if (!selectedLocalFile && !selectedLibraryTrack?.audioUrl) {
    setStatus('SELECT A SOURCE BEFORE DECONSTRUCTION');
    return;
  }
  if (!supabase) {
    setStatus('FREQUENCY SESSION UNAVAILABLE / SIGN IN AGAIN');
    return;
  }
  if (processButton) {
    processButton.disabled = true;
    processButton.textContent = 'PREPARING AUDIO...';
  }
  setStatus('PREPARING PRIVATE AUDIO SOURCE...');
  try {
    const audioUrl = await uploadLocalSource();
    const { data, error } = await supabase.functions.invoke('stem-separate', {
      body: { action: 'submit', audioUrl, storagePath: temporaryStoragePath },
    });
    if (error) throw new Error(data?.error || error.message || 'Could not start audio separation.');
    if (data?.error) throw new Error(data.error);
    if (!data?.jobToken) throw new Error('The separation service did not return a processing session.');
    jobToken = data.jobToken;
    if (processButton) processButton.hidden = true;
    setStatus('DECONSTRUCTION QUEUED / PREPARING FOUR STEMS...');
    pollActive = true;
    pollSeparation(jobToken);
  } catch (error) {
    console.error('STEM separation start failed:', error);
    setStatus(error.message || 'COULD NOT START SEPARATION');
    if (processButton) {
      processButton.disabled = false;
      processButton.textContent = 'TRY AGAIN';
    }
    await removeTemporaryUpload();
  }
}
processButton?.addEventListener('click', startSeparation);

async function pollSeparation(token) {
  while (pollActive && jobToken === token) {
    await wait(2200);
    if (!pollActive || jobToken !== token) return;
    const { data, error } = await supabase.functions.invoke('stem-separate', {
      body: { action: 'status', jobToken: token },
    });
    if (error || data?.error) {
      pollActive = false;
      setStatus(data?.error || error?.message || 'PROCESSING STATUS UNAVAILABLE');
      if (processButton) {
        processButton.hidden = false;
        processButton.disabled = false;
        processButton.textContent = 'TRY AGAIN';
      }
      await removeTemporaryUpload();
      return;
    }
    if (data.status === 'IN_QUEUE') {
      setStatus(data.queuePosition
        ? 'IN QUEUE / ' + data.queuePosition + ' JOBS AHEAD...'
        : 'IN QUEUE / WAITING FOR AUDIO PROCESSOR...');
      continue;
    }
    if (data.status === 'IN_PROGRESS') {
      setStatus('DECONSTRUCTING AUDIO / ISOLATING FOUR CHANNELS...');
      continue;
    }
    if (data.status === 'COMPLETED') {
      pollActive = false;
      jobToken = null;
      await loadSeparatedStems(data.stems);
      return;
    }
    if (data.status === 'FAILED' || data.status === 'CANCELLED') {
      pollActive = false;
      setStatus(data.error || 'SEPARATION FAILED / TRY ANOTHER AUDIO FILE');
      if (processButton) {
        processButton.hidden = false;
        processButton.disabled = false;
        processButton.textContent = 'TRY AGAIN';
      }
      await removeTemporaryUpload();
      return;
    }
    setStatus('PROCESSING / ' + String(data.status || 'CHECKING').replaceAll('_', ' ') + '...');
  }
}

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
      playButton.textContent = 'PLAY STEMS';
    }
    if (processButton) processButton.hidden = true;
    setSelectedOutput('VOCALS');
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
  if (!Object.keys(audioPlayers).length) return;
  if (playbackActive) {
    Object.values(audioPlayers).forEach(audio => audio.pause());
    playbackActive = false;
    if (playButton) {
      playButton.textContent = 'RESUME STEMS';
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
      audio.muted = soloOutput ? output !== soloOutput : false;
      if (audio.ended) audio.currentTime = 0;
      await audio.play();
    }));
    playbackActive = true;
    if (playButton) {
      playButton.textContent = 'PAUSE STEMS';
      playButton.classList.add('is-playing');
    }
    setStatus(soloOutput ? soloOutput + ' ISOLATED / PLAYING' : 'ALL FOUR STEMS PLAYING IN SYNC');
    drawStemWaves();
  } catch (error) {
    console.error('STEM playback error:', error);
    setStatus('PLAYBACK BLOCKED / PRESS PLAY STEMS AGAIN');
  }
}
playButton?.addEventListener('click', playStems);

document.querySelectorAll('[data-stem-output]').forEach(button => {
  button.addEventListener('click', () => {
    const output = button.dataset.stemOutput;
    const wasSelected = selectedOutput === output;
    setSelectedOutput(output);
    soloOutput = wasSelected && soloOutput === output ? null : output;
    if (playbackActive) {
      Object.entries(audioPlayers).forEach(([key, audio]) => audio.muted = soloOutput ? key !== soloOutput : false);
    }
    if (playButton) playButton.textContent = soloOutput ? 'PLAY ' + soloOutput + ' ONLY' : 'PLAY ALL STEMS';
    setStatus(soloOutput
      ? output + ' ISOLATED / OTHER CHANNELS MUTED'
      : 'ALL FOUR CHANNELS READY / PLAY IN SYNC');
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
      anchor.download = (nameOutput.textContent || 'frequency-track').replace(/\.[^.]+$/, '') + '-' + OUTPUTS[output].filename + '.mp3';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setStatus(output + ' STEM DOWNLOADED');
    } catch (error) {
      console.error('STEM download failed:', error);
      window.open(audio.src, '_blank', 'noopener');
      setStatus('OPENED ' + output + ' STEM IN A NEW TAB');
    } finally {
      button.disabled = false;
    }
  });
});

window.addEventListener('beforeunload', () => {
  pollActive = false;
  if (jobToken && supabase) {
    supabase.functions.invoke('stem-separate', {
      body: { action: 'cancel', jobToken },
    });
  }
  if (temporaryStoragePath && supabase) {
    supabase.storage.from('stem-temp').remove([temporaryStoragePath]);
  }
});
