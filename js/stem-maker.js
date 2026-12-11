/* FREQUENCY // STEM MAKER — LOCAL FILE PICKER */
const input = document.getElementById('stem-audio-file');
const dropZone = document.getElementById('stem-drop-zone');
const details = document.getElementById('stem-file-details');
const nameOutput = document.getElementById('stem-file-name');
const metaOutput = document.getElementById('stem-file-meta');
const status = document.getElementById('stem-engine-status');
const clearButton = document.getElementById('stem-file-clear');
const librarySelect = document.getElementById('stem-library-select');
let selectedLibraryTrack = null;

const formatSize = bytes => {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

function clearSelection() {
  selectedLibraryTrack = null;
  if (librarySelect) librarySelect.value = '';
  input.value = '';
  details.hidden = true;
  status.textContent = 'SYSTEM STANDBY / AWAITING AUDIO';
}

function renderLibrary() {
  if (!librarySelect) return;
  const tracks = window.frequencyStemLibrary?.getTracks?.() || [];
  const current = librarySelect.value;
  librarySelect.innerHTML = '<option value="">SELECT FROM YOUR LIBRARY</option>';
  if (!tracks.length) {
    librarySelect.innerHTML = '<option value="">NO SIGNALS IN YOUR LIBRARY</option>';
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
  input.value = '';
  selectedLibraryTrack = null;
  details.hidden = true;
  status.textContent = 'ACCESSING PRIVATE VAULT SIGNAL...';
  const track = await window.frequencyStemLibrary?.getTrack?.(id);
  if (!track) { status.textContent = 'SIGNAL UNAVAILABLE / TRY AGAIN'; return; }
  selectedLibraryTrack = track;
  nameOutput.textContent = track.title;
  metaOutput.textContent = track.artist + ' · FREQUENCY LIBRARY';
  details.hidden = false;
  status.textContent = 'LIBRARY SIGNAL READY / SEPARATION ENGINE NOT CONNECTED';
});

window.addEventListener('frequency:stem-library-updated', renderLibrary);
renderLibrary();

function showFile(file) {
  if (!file) return;
  const looksLikeAudio = file.type.startsWith('audio/') || /\.(mp3|wav|flac|m4a|aac|ogg)$/i.test(file.name);
  if (!looksLikeAudio) {
    status.textContent = 'UNSUPPORTED FILE / SELECT AN AUDIO FILE';
    input.value = '';
    return;
  }
  selectedLibraryTrack = null;
  if (librarySelect) librarySelect.value = '';
  nameOutput.textContent = file.name;
  metaOutput.textContent = `${formatSize(file.size)} · ${file.type || 'AUDIO FILE'}`;
  details.hidden = false;
  status.textContent = 'FILE READY / SEPARATION ENGINE NOT CONNECTED';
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
