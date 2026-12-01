// ==========================================
// DESBLOQUEO CON FACE ID / TOUCH ID (passkey + extensión PRF de WebAuthn)
// ==========================================
// Cómo funciona:
// - Al activarlo se crea una passkey de Budget Control en el llavero del dispositivo (iCloud en el iPhone).
// - La passkey, tras Face ID, entrega un secreto (PRF) que solo ella puede generar. Con ese secreto
//   se cifra la contraseña de la app y se guarda cifrada SOLO en este dispositivo (no se sube a la nube).
// - Al desbloquear, Face ID vuelve a entregar el secreto, se descifra la contraseña y se abre la app
//   por el camino de siempre. Si algo falla, la contraseña sigue funcionando igual.

const FACEID_KEY = 'bc_faceid_v1';        // {credId, salt, iv, ct}  (contraseña cifrada con el secreto de la passkey)
const FACEID_UID_KEY = 'bc_faceid_uid';   // id fijo de usuario: al volver a activarlo, la passkey nueva reemplaza a la anterior
const FACEID_INFO = 'budget-control-faceid-v1';

let faceIdAttempt = false;   // el intento de desbloqueo en curso vino de Face ID
let faceIdSetup = null;      // datos mientras se activa: {pass, credId, salt}

function faceIdSupported() {
  return hasCrypto && !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.create);
}
function faceIdData() {
  try { const d = JSON.parse(localStorage.getItem(FACEID_KEY) || 'null'); return d && d.credId && d.ct ? d : null; }
  catch (e) { return null; }
}
function faceIdEnabled() { return faceIdSupported() && !!faceIdData(); }
function faceIdForget() { try { localStorage.removeItem(FACEID_KEY); } catch (e) {} }

const rnd = n => crypto.getRandomValues(new Uint8Array(n));
function faceIdUserId() {
  let id = null;
  try { id = localStorage.getItem(FACEID_UID_KEY); } catch (e) {}
  if (!id) { id = bufToB64(rnd(16)); try { localStorage.setItem(FACEID_UID_KEY, id); } catch (e) {} }
  return b64ToBuf(id);
}

async function prfToKey(prf) {
  const base = await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode(FACEID_INFO) },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// Pide a la passkey el secreto PRF (muestra Face ID)
async function faceIdGetPrf(credIdB64, saltB64) {
  const cred = await navigator.credentials.get({
    publicKey: {
      challenge: rnd(32),
      allowCredentials: [{ type: 'public-key', id: b64ToBuf(credIdB64) }],
      userVerification: 'required',
      timeout: 60000,
      extensions: { prf: { eval: { first: b64ToBuf(saltB64) } } }
    }
  });
  const r = cred && cred.getClientExtensionResults && cred.getClientExtensionResults();
  const out = r && r.prf && r.prf.results && r.prf.results.first;
  if (!out) throw new Error('noprf');
  return out;
}

function faceIdErrorText(x) {
  const n = x && x.name;
  if (n === 'NotAllowedError' || n === 'AbortError') return 'Se canceló o se agotó el tiempo.';
  if (x && x.message === 'noprf') return 'Este dispositivo no permite usar Face ID para descifrar (necesita iOS 18.4 o más reciente, con el llavero de iCloud como gestor de contraseñas).';
  return 'No se pudo usar Face ID' + (x && x.message ? ': ' + x.message : '.');
}

// ---------- Activar (Ajustes) ----------
function openFaceIdModal() {
  if (!faceIdSupported()) { toast('⚠️ Este navegador no permite Face ID.'); return; }
  faceIdSetup = null;
  $('faceIdPass').value = '';
  $('faceIdMsg').textContent = '';
  faceIdStep(1);
  openModal('faceIdModal', 'faceIdPass');
}
function faceIdStep(n) {
  [1, 2, 3].forEach(i => $('faceIdStep' + i).classList.toggle('hidden', i !== n));
}

// Paso 1: comprobar la contraseña (se necesita para guardarla cifrada)
async function handleFaceIdPass(e) {
  e.preventDefault();
  const pass = $('faceIdPass').value.trim();
  const msg = $('faceIdMsg');
  const vault = readVault();
  if (!pass || !vault || vault.plain) return;
  msg.textContent = '⏳ Verificando…';
  try {
    const key = await deriveKey(pass, b64ToBuf(vault.salt), vault.iter || PBKDF2_ITER);
    await decryptText(key, vault.iv, vault.ct);
  } catch (x) { msg.textContent = '❌ Contraseña incorrecta.'; return; }
  faceIdSetup = { pass };
  msg.textContent = '';
  faceIdStep(2);
}

// Paso 2: crear la passkey (tiene que ser con un toque directo del usuario)
async function faceIdCreate() {
  if (!faceIdSetup) return;
  const msg = $('faceIdMsg');
  msg.textContent = '';
  const salt = rnd(32);
  try {
    const cred = await navigator.credentials.create({
      publicKey: {
        rp: { name: 'Budget Control' },
        user: { id: faceIdUserId(), name: 'Budget Control', displayName: 'Budget Control' },
        challenge: rnd(32),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
        timeout: 60000,
        extensions: { prf: { eval: { first: salt } } }
      }
    });
    const r = cred.getClientExtensionResults ? cred.getClientExtensionResults() : {};
    if (!r.prf || r.prf.enabled === false) throw new Error('noprf');
    faceIdSetup.credId = bufToB64(cred.rawId);
    faceIdSetup.salt = bufToB64(salt);
    const first = r.prf.results && r.prf.results.first;
    if (first) return faceIdSave(first);
    // Algunos dispositivos solo dan el secreto al usar la passkey: un segundo toque
    faceIdStep(3);
  } catch (x) {
    console.warn('Face ID create:', x);
    msg.textContent = '⚠️ ' + faceIdErrorText(x);
  }
}

// Paso 3 (si hace falta): usar la passkey recién creada para obtener el secreto
async function faceIdConfirm() {
  if (!faceIdSetup || !faceIdSetup.credId) return;
  try {
    const prf = await faceIdGetPrf(faceIdSetup.credId, faceIdSetup.salt);
    await faceIdSave(prf);
  } catch (x) {
    console.warn('Face ID get:', x);
    $('faceIdMsg').textContent = '⚠️ ' + faceIdErrorText(x);
  }
}

async function faceIdSave(prf) {
  const key = await prfToKey(prf);
  const box = await encryptText(key, faceIdSetup.pass);
  localStorage.setItem(FACEID_KEY, JSON.stringify({ credId: faceIdSetup.credId, salt: faceIdSetup.salt, iv: box.iv, ct: box.ct }));
  faceIdSetup = null;
  closeModal('faceIdModal');
  render();
  toast('✅ Face ID activado en este dispositivo');
}

function faceIdDisable() {
  faceIdForget();
  render();
  toast('Face ID desactivado en este dispositivo. La passkey puedes borrarla en Ajustes › Contraseñas.', 5000);
}

// ---------- Desbloquear (pantalla de bloqueo) ----------
async function unlockWithFaceId() {
  const d = faceIdData();
  if (!d) return;
  const err = $('lockErrorMsg');
  if (err) err.textContent = '';
  let pass;
  try {
    const prf = await faceIdGetPrf(d.credId, d.salt);
    pass = await decryptText(await prfToKey(prf), d.iv, d.ct);
  } catch (x) {
    console.warn('Face ID unlock:', x);
    if (err) err.textContent = '⚠️ ' + faceIdErrorText(x) + ' Escribe tu contraseña.';
    return;
  }
  const inp = $('lockPassInput');
  if (!inp) return;
  inp.value = pass;
  faceIdAttempt = true;
  try { await handleAuth({ preventDefault() {} }); }
  finally { faceIdAttempt = false; }
}

// La contraseña guardada ya no abre la bóveda (se cambió en otro dispositivo): desactivar
function faceIdOnWrongPassword() {
  if (!faceIdAttempt) return false;
  faceIdForget();
  const inp = $('lockPassInput');
  if (inp) inp.value = '';
  return true;
}

function faceIdLockHtml() {
  if (!faceIdEnabled() || !readVault()) return '';
  return `<button type="button" class="btn-faceid" onclick="unlockWithFaceId()">🙂 Desbloquear con Face ID</button>`;
}

function faceIdSettingsHtml() {
  if (session.plain) return '';
  if (!faceIdSupported()) {
    return `<div class="plan-row"><div class="plan-row-title">🙂 Face ID</div><div class="plan-row-sub">Este navegador no permite desbloquear con Face ID.</div></div>`;
  }
  const on = faceIdEnabled();
  return `
    <div class="plan-row">
      <div class="plan-row-top">
        <div>
          <div class="plan-row-title">🙂 Desbloquear con Face ID</div>
          <div class="plan-row-sub">${on ? 'Activado en este dispositivo.' : 'Abre la app sin escribir la contraseña. Solo en este dispositivo.'}</div>
        </div>
        ${on
          ? `<button class="period-pill" onclick="faceIdDisable()">Desactivar</button>`
          : `<button class="period-pill active" onclick="openFaceIdModal()">Activar</button>`}
      </div>
    </div>`;
}
