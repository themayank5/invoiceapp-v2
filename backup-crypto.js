/* Password protection for backup files.
   A protected backup is the normal backup ZIP, locked with a password and saved as a .igbackup file.
   The lock is AES-256-GCM from the browser's own Web Crypto; the key is made from the password with PBKDF2 (SHA-256).
   The password is never stored anywhere: if it is forgotten, nobody can open the backup.

   File layout (all numbers big-endian):
     4 bytes   "IGBK"          marks a protected backup
     1 byte    version (1)
     4 bytes   PBKDF2 iterations
     16 bytes  random salt
     12 bytes  random IV
     the rest  the locked ZIP (the last 16 bytes are the GCM check value)
   The first 37 bytes are also covered by the GCM check, so a changed header is refused too. */
const BACKUP_MAGIC = [0x49, 0x47, 0x42, 0x4b];
const BACKUP_CRYPTO_VERSION = 1;
const BACKUP_PBKDF2_ITERATIONS = 600000;
const BACKUP_MAX_ITERATIONS = 5000000;    // a bigger number in a file is not ours: refuse it instead of hanging the page
const BACKUP_HEADER_BYTES = 4 + 1 + 4 + 16 + 12;
const BACKUP_MIN_PASSWORD = 8;
const BACKUP_PROTECTED_EXT = 'igbackup';

function backupCryptoError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

async function backupDeriveKey(password, salt, iterations) {
  if (!globalThis.crypto?.subtle) throw backupCryptoError('unsupported', 'This browser cannot lock backups with a password. Use a current Chrome or Edge, opened from the app address (https).');
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(password).normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// True when a file starts with the protected-backup mark.
async function backupLooksProtected(file) {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return head.length === 4 && BACKUP_MAGIC.every((byte, index) => head[index] === byte);
}

// The ZIP (a Blob) locked with the password: a Blob for the .igbackup file.
async function encryptBackup(zipBlob, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const header = new Uint8Array(BACKUP_HEADER_BYTES);
  header.set(BACKUP_MAGIC, 0);
  header[4] = BACKUP_CRYPTO_VERSION;
  new DataView(header.buffer).setUint32(5, BACKUP_PBKDF2_ITERATIONS);
  header.set(salt, 9);
  header.set(iv, 25);
  const key = await backupDeriveKey(password, salt, BACKUP_PBKDF2_ITERATIONS);
  const locked = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header }, key, await zipBlob.arrayBuffer());
  return new Blob([header, locked], { type: 'application/octet-stream' });
}

// A protected backup file opened with the password: the ZIP as a Blob.
// Errors carry a code: 'not-backup', 'unsupported' (a newer version), 'bad-password' (wrong password, or the file was changed).
async function decryptBackup(file, password) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < BACKUP_HEADER_BYTES + 16 || !BACKUP_MAGIC.every((byte, index) => bytes[index] === byte)) throw backupCryptoError('not-backup', 'That file is not a protected backup.');
  if (bytes[4] !== BACKUP_CRYPTO_VERSION) throw backupCryptoError('unsupported', 'This backup was made by a newer version of the app. Update the app and try again.');
  const header = bytes.slice(0, BACKUP_HEADER_BYTES);
  const iterations = new DataView(header.buffer).getUint32(5);
  if (iterations < 1 || iterations > BACKUP_MAX_ITERATIONS) throw backupCryptoError('not-backup', 'That file is not a valid protected backup.');
  const key = await backupDeriveKey(password, header.slice(9, 25), iterations);
  try {
    const zip = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: header.slice(25, 37), additionalData: header }, key, bytes.slice(BACKUP_HEADER_BYTES));
    return new Blob([zip], { type: 'application/zip' });
  } catch {
    throw backupCryptoError('bad-password', 'That password is not right, or the file was changed.');
  }
}

const BACKUP_EYE_ICONS = {
  show: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  hide: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.9 10.9 0 0 1 12 19c-6.4 0-10-7-10-7a18.5 18.5 0 0 1 5.06-5.94"/><path d="M9.9 4.24A10.4 10.4 0 0 1 12 4c6.4 0 10 7 10 7a18.6 18.6 0 0 1-2.16 3.19"/><path d="M14.12 14.12A3 3 0 1 1 9.88 9.88"/><path d="M2 2l20 20"/></svg>'
};
// One password box with an eye button on its right that shows or hides what is typed.
function backupPasswordField(id, label, hintId) {
  return `<div class="backup-pw-field"><label for="${id}">${label}</label>
    <div class="backup-pw-wrap"><input type="password" class="form-control" id="${id}" autocomplete="off" data-pw-input>
      <button type="button" class="backup-pw-eye" data-pw-eye aria-pressed="false" aria-label="Show password" title="Show password">${BACKUP_EYE_ICONS.show}</button></div>
    ${hintId ? `<div class="backup-pw-hint" data-pw-hint hidden></div>` : ''}</div>`;
}

/* ---------- the password window ----------
   askBackupPassword({ title, text, button, confirm, check }) resolves with the password, or null when cancelled.
   confirm: ask twice and warn that a forgotten password cannot be recovered (making a backup).
   check:   an async function that gets the password and returns an error message, or '' when it is fine (opening a backup:
            the window stays open on a wrong password so it can be tried again). */
function askBackupPassword({ title, text = '', button = 'OK', confirm = false, check = null } = {}) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'backup-pw-dialog';
    dialog.innerHTML = `<form class="backup-pw-form" novalidate>
      <h3 class="backup-pw-title"></h3>
      <p class="backup-pw-text"></p>
      ${backupPasswordField('backupPwFirst', 'Password', confirm)}
      ${confirm ? backupPasswordField('backupPwSecond', 'Repeat the password', false) : ''}
      ${confirm ? `<p class="backup-pw-warning">If you forget this password, nobody can open the backup, not even us. Write it down and keep it safe.</p>` : ''}
      <div class="backup-pw-error" role="alert" hidden></div>
      <div class="backup-pw-actions"><button type="button" class="btn btn-outline-secondary" data-pw-cancel>Cancel</button><button type="submit" class="btn btn-primary" data-pw-ok></button></div>
    </form>`;
    dialog.querySelector('.backup-pw-title').textContent = title || '';
    const textEl = dialog.querySelector('.backup-pw-text');
    textEl.textContent = text;
    textEl.hidden = !text;
    const ok = dialog.querySelector('[data-pw-ok]');
    ok.textContent = button;
    const first = dialog.querySelector('#backupPwFirst');
    const second = dialog.querySelector('#backupPwSecond');
    const error = dialog.querySelector('.backup-pw-error');
    const hint = dialog.querySelector('[data-pw-hint]');
    const showError = message => { error.textContent = message; error.hidden = !message; };
    // While a new password is typed in the first box: tell at once when it is still shorter than the minimum.
    const showLength = () => {
      if (!hint) return false;
      const short = first.value.length > 0 && first.value.length < BACKUP_MIN_PASSWORD;
      hint.textContent = short ? `Use at least ${BACKUP_MIN_PASSWORD} characters.` : '';
      hint.hidden = !short;
      first.classList.toggle('is-invalid', short);
      return short;
    };
    let done = false;
    const finish = value => { if (done) return; done = true; dialog.close(); dialog.remove(); resolve(value); };
    if (confirm) first.addEventListener('input', showLength);
    dialog.querySelectorAll('[data-pw-eye]').forEach(eye => eye.addEventListener('click', () => {
      const input = eye.parentElement.querySelector('[data-pw-input]');
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      eye.innerHTML = reveal ? BACKUP_EYE_ICONS.hide : BACKUP_EYE_ICONS.show;
      eye.setAttribute('aria-pressed', String(reveal));
      eye.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
      eye.title = reveal ? 'Hide password' : 'Show password';
      input.focus();
    }));
    dialog.querySelector('[data-pw-cancel]').addEventListener('click', () => finish(null));
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(null); });   // the Esc key
    dialog.querySelector('form').addEventListener('submit', async event => {
      event.preventDefault();
      const password = first.value;
      if (!password) { showError('Enter the password.'); first.focus(); return; }
      if (confirm) {
        if (showLength()) { first.focus(); return; }
        if (password !== second.value) { showError('The two passwords are not the same.'); second.focus(); return; }
      }
      showError('');
      if (check) {
        ok.disabled = true;
        const wait = ok.textContent;
        ok.textContent = 'Checking…';
        let problem = '';
        try { problem = await check(password); } catch (failure) { problem = failure.message || 'Could not check the password.'; }
        ok.disabled = false;
        ok.textContent = wait;
        if (problem) { showError(problem); first.select(); return; }
      }
      finish(password);
    });
    document.body.appendChild(dialog);
    dialog.showModal();
    first.focus();
  });
}
