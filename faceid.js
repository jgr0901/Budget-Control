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
let faceIdBusy = false;      // hay una ventana de Face ID / Windows Hello abierta: no abrir otra

// Nombre del método según el dispositivo: Face ID en iPhone/iPad; en la computadora,
// Windows Hello, Touch ID o una llave de seguridad (passkey).
function faceIdIsIos() {
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}
function faceIdName() {
  const ua = navigator.userAgent || '';
  if (faceIdIsIos()) return 'Face ID';
  if (/Windows/.test(ua)) return 'Windows Hello o llave';
  if (/Macintosh/.test(ua)) return 'Touch ID o llave';
  if (/Android/.test(ua)) return 'huella o llave';
  return 'llave de acceso';
}
function faceIdIcon() { return faceIdIsIos() ? '🙂' : '🔑'; }

// Solo en iPhone/iPad (Face ID). En la computadora se quitó: Windows Hello no podía abrir la llave.
function faceIdSupported() {
  return faceIdIsIos() && hasCrypto && !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.create);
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
async function faceIdGetPrf(credIdB64, saltB64, transports) {
  const allow = { type: 'public-key', id: b64ToBuf(credIdB64) };
  if (Array.isArray(transports) && transports.length) allow.transports = transports;
  const cred = await navigator.credentials.get({
    publicKey: {
      challenge: rnd(32),
      allowCredentials: [allow],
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
  if (x && x.message === 'noprf') return faceIdIsIos()
    ? 'Este dispositivo no permite usar Face ID para descifrar (necesita iOS 18.4 o más reciente, con el llavero de iCloud como gestor de contraseñas).'
    : 'Esa llave no permite descifrar (le falta la función PRF). Prueba con Windows Hello, el gestor de contraseñas de Google o una llave de seguridad reciente (YubiKey 5.2+), en Chrome, Edge u Opera actualizados.';
  if (n === 'InvalidStateError' && /pending/i.test((x && x.message) || '')) return 'Ya hay una ventana abierta; termina o cancela esa primero.';
  if (n === 'InvalidStateError') return 'Esa llave ya está registrada. Bórrala del gestor de passkeys o usa otra.';
  return 'No se pudo usar ' + faceIdName() + (x && x.message ? ': ' + x.message : '.');
}

// ---------- Activar (Ajustes) ----------
function openFaceIdModal() {
  if (!faceIdSupported()) { toast('⚠️ Este navegador no permite ' + faceIdName() + '.'); return; }
  faceIdSetup = null;
  const name = faceIdName(), ic = faceIdIcon(), ios = faceIdIsIos();
  const set = (id, t) => { const el = $(id); if (el) el.textContent = t; };
  set('faceIdModalTitle', ic + ' Activar ' + name);
  set('faceIdText1', 'Escribe tu contraseña una vez. Se guardará cifrada en este dispositivo y solo ' + (ios ? 'Face ID' : 'tu llave') + ' podrá abrirla. Nunca se sube a la nube.');
  set('faceIdText2', ios
    ? 'Ahora el iPhone te pedirá Face ID para crear una llave de acceso (passkey) de Budget Control. Se guarda en tu llavero.'
    : 'Ahora el navegador te pedirá crear una llave de acceso (passkey) de Budget Control. Elige Windows Hello (PIN, huella o rostro de esta computadora) o una llave de seguridad USB.');
  set('faceIdText3', 'Listo. Un último paso: confirma con ' + (ios ? 'Face ID' : 'tu llave') + ' para terminar de activarlo.');
  set('faceIdBtn2', ic + ' Crear llave' + (ios ? ' con Face ID' : ''));
  set('faceIdBtn3', ic + ' Confirmar' + (ios ? ' con Face ID' : ''));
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
  if (!faceIdSetup || faceIdBusy) return;
  faceIdBusy = true;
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
        // En iPhone solo Face ID; en la computadora se deja elegir Windows Hello, Touch ID o llave USB
        authenticatorSelection: faceIdIsIos()
          ? { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' }
          : { residentKey: 'preferred', userVerification: 'required' },
        timeout: 60000,
        extensions: { prf: { eval: { first: salt } } }
      }
    });
    const r = cred.getClientExtensionResults ? cred.getClientExtensionResults() : {};
    if (!r.prf || r.prf.enabled === false) throw new Error('noprf');
    faceIdSetup.credId = bufToB64(cred.rawId);
    try { faceIdSetup.transports = cred.response.getTransports ? cred.response.getTransports() : null; } catch (e) {}
    faceIdSetup.salt = bufToB64(salt);
    const first = r.prf.results && r.prf.results.first;
    if (first) return faceIdSave(first);
    // Algunos dispositivos solo dan el secreto al usar la passkey: un segundo toque
    faceIdStep(3);
  } catch (x) {
    console.warn('Face ID create:', x);
    msg.textContent = '⚠️ ' + faceIdErrorText(x);
  } finally { faceIdBusy = false; }
}

// Paso 3 (si hace falta): usar la passkey recién creada para obtener el secreto
async function faceIdConfirm() {
  if (!faceIdSetup || !faceIdSetup.credId || faceIdBusy) return;
  faceIdBusy = true;
  try {
    const prf = await faceIdGetPrf(faceIdSetup.credId, faceIdSetup.salt, faceIdSetup.transports);
    await faceIdSave(prf);
  } catch (x) {
    console.warn('Face ID get:', x);
    $('faceIdMsg').textContent = '⚠️ ' + faceIdErrorText(x);
  } finally { faceIdBusy = false; }
}

async function faceIdSave(prf) {
  const key = await prfToKey(prf);
  const box = await encryptText(key, faceIdSetup.pass);
  localStorage.setItem(FACEID_KEY, JSON.stringify({ credId: faceIdSetup.credId, salt: faceIdSetup.salt, transports: faceIdSetup.transports || null, iv: box.iv, ct: box.ct }));
  faceIdSetup = null;
  closeModal('faceIdModal');
  render();
  toast('✅ ' + faceIdName() + ' activado en este dispositivo');
}

function faceIdDisable() {
  faceIdForget();
  render();
  toast(faceIdName() + ' desactivado en este dispositivo. La passkey puedes borrarla en ' + (faceIdIsIos() ? 'Ajustes › Contraseñas.' : 'el gestor de passkeys (Windows: Configuración › Cuentas › Claves de acceso).'), 5000);
}

// ---------- Desbloquear (pantalla de bloqueo) ----------
async function unlockWithFaceId() {
  const d = faceIdData();
  if (!d || faceIdBusy) return;
  faceIdBusy = true;
  const btn = document.querySelector('.btn-faceid');
  if (btn) btn.disabled = true;
  const err = $('lockErrorMsg');
  if (err) err.textContent = '';
  let pass;
  try {
    const prf = await faceIdGetPrf(d.credId, d.salt, d.transports);
    pass = await decryptText(await prfToKey(prf), d.iv, d.ct);
  } catch (x) {
    console.warn('Face ID unlock:', x);
    const again = faceIdIsIos() ? '' : ' Si sigue fallando, entra con tu contraseña y en Ajustes › Seguridad desactívalo y vuelve a activarlo.';
    if (err) err.textContent = '⚠️ ' + faceIdErrorText(x) + ' Escribe tu contraseña.' + again;
    return;
  } finally {
    faceIdBusy = false;
    if (btn) btn.disabled = false;
  }
  const inp = $('lockPassInput');
  if (!inp) return;
  inp.value = pass;
  faceIdAttempt = true;
  try { await handleAuth({ preventDefault() {} }); }
  finally { faceIdAttempt = false; }
}

// Confirmar identidad con Face ID (p. ej. para mostrar los montos). true si pasó; lanza error si falló o se canceló.
async function faceIdVerify() {
  const d = faceIdData();
  if (!d || !faceIdSupported()) return false;
  if (faceIdBusy) throw new Error('busy');
  faceIdBusy = true;
  try {
    const prf = await faceIdGetPrf(d.credId, d.salt, d.transports);
    await decryptText(await prfToKey(prf), d.iv, d.ct);
    return true;
  } finally { faceIdBusy = false; }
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
  return `<button type="button" class="btn-faceid" onclick="unlockWithFaceId()">${faceIdIcon()} Desbloquear con ${faceIdName()}</button>`;
}

function faceIdSettingsHtml() {
  if (session.plain || !faceIdIsIos()) return '';
  if (!faceIdSupported()) {
    return `<div class="plan-row"><div class="plan-row-title">${faceIdIcon()} ${faceIdName()}</div><div class="plan-row-sub">Este navegador no permite desbloquear con ${faceIdName()}.</div></div>`;
  }
  const on = faceIdEnabled();
  return `
    <div class="plan-row">
      <div class="plan-row-top">
        <div>
          <div class="plan-row-title">${faceIdIcon()} Desbloquear con ${faceIdName()}</div>
          <div class="plan-row-sub">${on ? 'Activado en este dispositivo.' : 'Abre la app sin escribir la contraseña. Solo en este dispositivo.'}</div>
        </div>
        ${on
          ? `<button class="period-pill" onclick="faceIdDisable()">Desactivar</button>`
          : `<button class="period-pill active" onclick="openFaceIdModal()">Activar</button>`}
      </div>
    </div>`;
}

// En la computadora: borrar lo que haya quedado guardado de la llave anterior
if (!faceIdIsIos()) faceIdForget();
