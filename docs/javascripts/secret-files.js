const password = document.querySelector('#password');
const openButton = document.querySelector('#open');
const recent = document.querySelector('#recent');
const contents = document.querySelector('#contents');
const editorContainer = document.querySelector('#editor-container');
const editor = new toastui.Editor({
  el: contents, height: '60vh', initialEditType: 'wysiwyg',
  hideModeSwitch: true, usageStatistics: false,
  toolbarItems: [['heading', 'bold', 'italic', 'strike'], ['hr', 'quote'],
    ['ul', 'ol', 'task'], ['link'], ['code', 'codeblock']],
});
function editorText() { return editor.getMarkdown(); }
const status = document.querySelector('#status');
const save = document.querySelector('#save');
let handle = null;
let savedContents = '';
let approvedPassword = '';
let passwordEditAllowed = false;
let savedPassword = '';
let locked = false;
let idleTimer;
editor.on('change', resetIdle);
editorContainer.addEventListener('click', event => {
  const link = event.target.closest('a[href]');
  if (!link || !editorContainer.contains(link)) return;
  event.preventDefault();
  event.stopPropagation();
  try {
    const url = new URL(link.getAttribute('href'));
    if (!['http:', 'https:', 'mailto:'].includes(url.protocol)) throw new Error('Unsupported link');
    const destination = document.querySelector('#link-destination');
    destination.href = url.href;
    destination.textContent = url.href;
    document.querySelector('#link-dialog').showModal();
  } catch (_) { status.textContent = 'Only absolute http, https, and mailto links can be opened.'; }
}, true);
document.querySelector('#close-link').addEventListener('click', () => document.querySelector('#link-dialog').close());
let db;
const magic = new TextEncoder().encode('TEXTENC1');
const iterations = 600000;
async function deriveKey(pass, salt) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encode(text, pass) {
  if (!pass) return new TextEncoder().encode(text);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pass, salt);
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: magic }, key, new TextEncoder().encode(text)));
  const output = new Uint8Array(36 + encrypted.length);
  output.set(magic); output.set(salt, 8); output.set(iv, 24); output.set(encrypted, 36);
  return output;
}
async function decode(bytes, pass) {
  const encrypted = magic.every((value, i) => bytes[i] === value);
  if (encrypted && !pass) throw new Error('This file is encrypted; enter its password before opening.');
  if (!encrypted && pass) throw new Error("Not an encrypted file in this app's format. Clear the password to open plaintext.");
  if (!encrypted) return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (bytes.length < 52) throw new Error('Encrypted file is incomplete.');
  try {
    const key = await deriveKey(pass, bytes.slice(8, 24));
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(24, 36), additionalData: magic }, key, bytes.slice(36));
    return new TextDecoder('utf-8', { fatal: true }).decode(plaintext);
  } catch (_) { throw new Error('Decryption failed: wrong password or damaged file.'); }
}


function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
const recentHandles = new Map();
async function loadRecent() {
  const entries = await requestResult(db.transaction('files').objectStore('files').getAll());
  entries.sort ( (a, b) => b.lastOpened - a.lastOpened );
  recentHandles.clear();
  recent.replaceChildren(new Option('Select a recent file', ''));
  for (const entry of entries) {
    recentHandles.set(entry.id, entry.handle);
    recent.add(new Option(entry.name, String(entry.id)));
  }
}
async function remember(fileHandle) {
  const entries = await requestResult(db.transaction('files').objectStore('files').getAll());
  let existing;
  for (const entry of entries) {
    if (await fileHandle.isSameEntry(entry.handle)) { existing = entry; break; }
  }
  const transaction = db.transaction('files', 'readwrite');
  const store = transaction.objectStore('files');
  const record = { name: fileHandle.name, handle: fileHandle, lastOpened: Date.now() };
  if (existing) record.id = existing.id;
  store.put(record);
  await new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
  await loadRecent();
}
function canDiscard() {
  return !handle || (editorText() === savedContents && approvedPassword === savedPassword) || confirm('Discard unsaved changes?');
}
async function openHandle(selected) {
  const file = await selected.getFile();
  const text = await decode(new Uint8Array(await file.arrayBuffer()), password.value);
  handle = selected;
  editor.setMarkdown(text);
  savedContents = editorText();
  approvedPassword = password.value;
  savedPassword = password.value;
  locked = false;
  editorContainer.hidden = false;
  document.querySelector('#view-contents').hidden = true;
  save.disabled = false;
  resetIdle();
  status.textContent = `Opened ${file.name}.`;
  try { await remember(selected); }
  catch (error) { status.textContent += ` Could not remember this file: ${error.message}`; }
}
openButton.addEventListener('click', async () => {
  if (!window.showOpenFilePicker) {
    status.textContent = 'This browser cannot save directly to the original file. Try Chrome or Edge.';
    return;
  }
  if (!canDiscard()) return;
  try {
    const [selected] = await window.showOpenFilePicker({ multiple: false });
    await openHandle(selected);
  } catch (error) {
    if (error.name !== 'AbortError') status.textContent = `Could not open file: ${error.message}`;
  }
});
recent.addEventListener('change', async () => {
  const id = Number(recent.value);
  if (!id) return;
  if (!canDiscard()) { recent.value = ''; return; }
  try {
    const selected = recentHandles.get(id);
    if (!selected) throw new Error('File is no longer in the recent list.');
    // Request permission before any IndexedDB await can lose user activation.
    const permission = await selected.requestPermission({ mode: 'readwrite' });
    if (permission !== 'granted') throw new Error('File access permission was not granted.');
    await openHandle(selected);
  } catch (error) {
    status.textContent = `Could not reopen file. Use Open file to select it again. ${error.message}`;
    recent.value = '';
  }
});
password.addEventListener('focus', () => {
  if (!handle || passwordEditAllowed) return;
  // Do not let closing the dialog restore focus here and reopen the warning.
  password.blur();
  document.querySelector('#password-dialog').showModal();
  document.querySelector('#cancel-password').focus();
});
password.addEventListener('blur', () => {
  if (passwordEditAllowed) {
    approvedPassword = password.value;
    passwordEditAllowed = false;
    status.textContent = 'Password updated. Save changes to apply it to the file.';
  }
});
document.querySelector('#confirm-password').addEventListener('click', () => {
  passwordEditAllowed = true;
  document.querySelector('#password-dialog').close();
  password.focus();
});
function cancelPasswordChange() {
  passwordEditAllowed = false;
  document.querySelector('#password-dialog').close();
  openButton.focus();
}
document.querySelector('#cancel-password').addEventListener('click', cancelPasswordChange);
document.querySelector('#password-dialog').addEventListener('cancel', event => {
  event.preventDefault();
  cancelPasswordChange();
});
save.addEventListener('click', async () => {
  if (!handle) return;
  try {
    const text = editorText();
    const data = await encode(text, approvedPassword);
    const writable = await handle.createWritable();
    await writable.write(data);
    await writable.close();
    savedContents = text;
    savedPassword = approvedPassword;
    status.textContent = `Saved ${handle.name} in its original location.`;
  } catch (error) {
    status.textContent = error.name === 'AbortError' ? 'Save cancelled; changes were not saved.' : `Could not save file: ${error.message}`;
  }
});
document.querySelector('#shell').addEventListener('click', () => {
  const script = `# Requires Python 3 and: python3 -m pip install cryptography
# Paste into your shell. The password is not echoed or placed in shell history.
bash <<'TEXTENC_BASH'
textenc() (
  local source PASSWORD
  read -r -p "Encrypted file path: " source || return
  read -r -s -p "Password: " PASSWORD || return
  printf '\\n'
  if [[ -z "$PASSWORD" ]]; then echo "Password must not be empty." >&2; return 1; fi
  export PASSWORD
  python3 - "$source" <<'PYCODE'
import os, sys, shlex
from pathlib import Path
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
try:
raw_path = sys.argv[1].strip()
path = Path(raw_path).expanduser()
if not path.exists():
    parts = shlex.split(raw_path)
    if len(parts) == 1:
        path = Path(parts[0]).expanduser()
data = path.read_bytes()
if len(data) < 52 or data[:8] != b'TEXTENC1':
    raise ValueError('Not a valid encrypted file.')
key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=data[8:24], iterations=600000).derive(os.environ['PASSWORD'].encode('utf-8'))
text = AESGCM(key).decrypt(data[24:36], data[36:], b'TEXTENC1').decode('utf-8')
sys.stdout.write(text)
if text and not text.endswith('\\n'):
    sys.stdout.write('\\n')
except Exception as error:
sys.exit('Could not decrypt file: ' + (str(error) or 'wrong password or damaged file.'))
PYCODE
)
textenc </dev/tty
TEXTENC_BASH
`;
  document.querySelector('#shell-script').value = script;
  document.querySelector('#copy-status').textContent = '';
  document.querySelector('#shell-dialog').showModal();
});
document.querySelector('#close-shell').addEventListener('click', () => document.querySelector('#shell-dialog').close());
document.querySelector('#copy-shell').addEventListener('click', async () => {
  const field = document.querySelector('#shell-script');
  const message = document.querySelector('#copy-status');
  try {
    await navigator.clipboard.writeText(field.value);
    message.textContent = 'Copied to clipboard.';
  } catch (_) {
    field.focus(); field.select();
    message.textContent = 'Script selected. Copy it with your keyboard.';
  }
});
function resetIdle() {
  clearTimeout(idleTimer);
  if (!handle || locked) return;
  idleTimer = setTimeout(() => {
    // Commit an in-progress password edit before locking.
    if (passwordEditAllowed) { approvedPassword = password.value; passwordEditAllowed = false; }
    locked = true;
    editorContainer.hidden = true;
    password.value = '';
    password.disabled = true;
    save.disabled = true;
    document.querySelector('#view-contents').hidden = false;
    status.textContent = 'Contents hidden after five minutes of inactivity.';
  }, 5 * 60 * 1000);
}
for (const event of ['input', 'keydown', 'pointerdown']) {
  document.addEventListener(event, resetIdle);
}
document.querySelector('#view-contents').addEventListener('click', () => {
  if (!approvedPassword) {
    unlockEditor();
    return;
  }
  document.querySelector('#unlock-password').value = '';
  document.querySelector('#unlock-status').textContent = '';
  document.querySelector('#unlock-dialog').showModal();
  document.querySelector('#unlock-password').focus();
});
function unlockEditor() {
  locked = false;
  editorContainer.hidden = false;
  password.disabled = false;
  password.value = approvedPassword;
  save.disabled = false;
  document.querySelector('#view-contents').hidden = true;
  status.textContent = 'Contents visible.';
  resetIdle();
}
document.querySelector('#unlock').addEventListener('click', () => {
  const field = document.querySelector('#unlock-password');
  if (field.value !== approvedPassword) {
    field.value = '';
    document.querySelector('#unlock-status').textContent = 'Incorrect password.';
    field.focus();
    return;
  }
  field.value = '';
  document.querySelector('#unlock-dialog').close();
  unlockEditor();
});
document.querySelector('#cancel-unlock').addEventListener('click', () => {
  document.querySelector('#unlock-password').value = '';
  document.querySelector('#unlock-dialog').close();
});
window.addEventListener('beforeunload', event => {
  if (handle && (editorText() !== savedContents || approvedPassword !== savedPassword || (!locked && password.value !== approvedPassword))) {
    event.preventDefault();
    event.returnValue = '';
  }
});
(async () => {
  try {
    const request = indexedDB.open('local-text-editor', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files', { keyPath: 'id', autoIncrement: true });
    db = await requestResult(request);
    await loadRecent();
  } catch (error) {
    recent.disabled = true;
    status.textContent = `Recent files unavailable: ${error.message}`;
  }
})();
