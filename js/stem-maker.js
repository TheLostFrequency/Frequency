/* FREQUENCY // DECONSTRUCTION — LOCAL STEM SOURCE PICKER
   Device uploads stay in browser memory only. This module never uploads them to the vault. */
const input = document.getElementById('stem-audio-file');
const dropZone = document.getElementById('stem-drop-zone');
const sourcePicker = document.getElementById('stem-source-picker');
const stage = document.getElementById('stem-deconstruction-stage');
const nameOutput = document.getElementById('stem-file-name');
const metaOutput = document.getElementById('stem-file-meta');
const status = document.getElementById('stem-engine-status');
const clearButton = document.getElementById('stem-file-clear');
const librarySelect = document.getElementById('stem-library-select');
let selectedLibraryTrack = null;
let selectedLocalFile = null;

const formatSize = bytes => {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

function showStage() {
  if (sourcePicker) sourcePicker.hidden = true;
  if (stage) stage.hidden = false;
  document.querySelectorAll('[data-stem-output]').forEach(button => button.classList.remove('is-active'));
}

function clearSelection() {
  selectedLibraryTrack = null;
  selectedLocalFile = null;
  if (librarySelect) librarySelect.value = '';
  if (input) input.value = '';
  if (sourcePicker) sourcePicker.hidden = false;
  if (stage) stage.hidden = true;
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
  if (!id) { clearSelection(); return; }
  if (input) input.value = '';
  selectedLocalFile = null;
  selectedLibraryTrack = null;
  status.textContent = 'ACCESSING FREQUENCY LIBRARY...';
  const track = await window.frequencyStemLibrary?.getTrack?.(id);
  if (!track) {
    status.textContent = 'LIBRARY TRACK UNAVAILABLE';
    return;
  }
  selectedLibraryTrack = track;
  nameOutput.textContent = track.title;
  metaOutput.textContent = track.artist + ' · EXISTING LIBRARY TRACK';
  status.textContent = 'SOURCE READY / SEPARATION ENGINE NOT CONNECTED';
  showStage();
});

window.addEventListener('frequency:stem-library-updated', renderLibrary);
renderLibrary();

function showFile(file) {
  if (!file) return;
  const looksLikeAudio = (file.type || '').startsWith('audio/') || /\.(mp3|wav|flac|m4a|aac|ogg)$/i.test(file.name);
  if (!looksLikeAudio) {
    status.textContent = 'UNSUPPORTED FILE / SELECT AN AUDIO FILE';
    if (input) input.value = '';
    return;
  }
  selectedLibraryTrack = null;
  selectedLocalFile = file;
  if (librarySelect) librarySelect.value = '';
  nameOutput.textContent = file.name;
  metaOutput.textContent = `${formatSize(file.size)} · LOCAL DEVICE FILE · NOT SAVED`;
  status.textContent = 'LOCAL SOURCE READY / NOT ADDED TO LIBRARY';
  showStage();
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

document.querySelectorAll('[data-stem-output]').forEach(button => {
  button.addEventListener('click', () => {
    const output = button.dataset.stemOutput;
    document.querySelectorAll('[data-stem-output]').forEach(item => {
      item.classList.toggle('is-active', item.dataset.stemOutput === output);
    });
    const ringClass = { VOCALS: 'stem-ring-vocals', DRUMS: 'stem-ring-drums', BASS: 'stem-ring-bass', OTHER: 'stem-ring-other' }[output];
    document.querySelectorAll('.stem-ring').forEach(ring => ring.classList.toggle('is-active', ring.classList.contains(ringClass)));
    status.textContent = output + ' SELECTED / INDIVIDUAL STEM WAVEFORM REQUIRES SEPARATION ENGINE';
  });
});
