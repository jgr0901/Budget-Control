/**
 * BUDGET CONTROL · Finanzas e Inversiones (v2)
 * - Datos cifrados con AES-GCM (clave derivada de la contraseña con PBKDF2)
 * - Tarjetas de débito y crédito, efectivo, transferencias y GBM
 * - Impuestos, cuentas por cobrar, recurrentes, presupuestos y metas
 */
'use strict';

const LEGACY_KEY = 'fcf1';          // formato anterior (sin cifrar)
const VAULT_KEY = 'bc_vault_v2';    // formato nuevo (cifrado)
const THEME_KEY = 'theme_pref';
const HIDE_KEY = 'bc_hide_amounts';
const LAST_ACCT_KEY = 'bc_last_acct';  // última cuenta usada al registrar (solo el id, en este dispositivo)  // modo privacidad: ocultar montos (preferencia de este dispositivo)
const PBKDF2_ITER = 250000;

// Categorías
const INCOME_CATEGORIES = [
  { name: 'Cliente Freelance', icon: '💼', color: '#10b981' },
  { name: 'Iguala Mensual / Retainer', icon: '🔄', color: '#3b82f6' },
  { name: 'Hito de Proyecto', icon: '🎯', color: '#8b5cf6' },
  { name: 'Consultoría / Asesoría', icon: '💡', color: '#06b6d4' },
  { name: 'Dividendos / Rendimientos', icon: '📈', color: '#f59e0b' },
  { name: 'Otros Ingresos', icon: '💵', color: '#14b8a6' }
];

const EXPENSE_CATEGORIES = [
  { name: 'Software, SaaS y Hosting', icon: '💻', color: '#6366f1' },
  { name: 'Equipo y Hardware', icon: '🖥️', color: '#3b82f6' },
  { name: 'Espacio de Trabajo / Renta', icon: '🏠', color: '#ec4899' },
  { name: 'Pago de Impuestos (SAT)', icon: '🏛️', color: '#d97706' },
  { name: 'Impuestos y Contabilidad', icon: '⚖️', color: '#f59e0b' },
  { name: 'Marketing y Dominios', icon: '📣', color: '#8b5cf6' },
  { name: 'Comida y Restaurantes', icon: '🍔', color: '#f43f5e' },
  { name: 'Transporte y Viajes', icon: '🚗', color: '#10b981' },
  { name: 'Salud y Seguros', icon: '❤️', color: '#ef4444' },
  { name: 'Cursos y Educación', icon: '📚', color: '#06b6d4' },
  { name: 'Gastos Personales', icon: '🛍️', color: '#a855f7' },
  { name: 'Otros Gastos', icon: '📦', color: '#64748b' }
];

// Colores para las categorías propias
const CAT_COLORS = ['#10b981', '#3b82f6', '#8b5cf6', '#06b6d4', '#f59e0b', '#ec4899', '#ef4444', '#64748b'];
// Categorías de fábrica + las que crea el usuario (S.customCats)
// Una categoría de fábrica editada se guarda como propia con `base` = su nombre original y ocupa su lugar;
// una de fábrica eliminada va a S.hiddenCats (lista de nombres originales).
function customCats(k) { return (S.customCats || []).filter(c => c.k === k && !c.base); }
function builtinCats(k) {
  const hidden = S.hiddenCats || [];
  return (k === 'in' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES)
    .filter(c => !hidden.includes(c.name))
    .map(c => (S.customCats || []).find(x => x.base === c.name) || c);
}
function incomeCats() { return builtinCats('in').concat(customCats('in')); }
function expenseCats() { return builtinCats('out').concat(customCats('out')); }
function catsFor(k) { return k === 'in' ? incomeCats() : expenseCats(); }

// Ingresos que normalmente causan impuestos (se marcan por defecto)
const TAXABLE_CATEGORIES = ['Cliente Freelance', 'Iguala Mensual / Retainer', 'Hito de Proyecto', 'Consultoría / Asesoría'];
const TAX_PAY_CATEGORY = 'Pago de Impuestos (SAT)';
const ADJUST_CATEGORY = 'Ajuste';

function defaultState() {
  return {
    v: 2,
    cards: [],        // [{id, name, type:'debit'|'credit', initial, limit, cutDay, payDay, color}]
    cashBase: 0,      // saldo base de efectivo (el saldo real se calcula con los movimientos)
    cashTx: [],       // [{id, ts, k, a, n, d, c, tax?, rec?, inv?}]
    tx: [],           // [{id, ts, k, a, n, d, c, cardId, tax?, rec?, inv?}]
    transfers: [],    // [{id, ts, from, to, a, n, d}]  cuentas: id de tarjeta | 'cash' | 'gbm'
    invested: null,   // capital registrado manualmente en GBM (las transferencias se suman aparte)
    gbmCashBase: 0,   // saldo líquido base en GBM
    fx: 17.42,
    fxd: '2026-09-29',
    stocks: [],       // [{id, t, c, p, lots:[{q,b,d,paid,px?,qIn?,fee?,feePct?,feeIva?}]  q = títulos recibidos (ya sin comisión), qIn = títulos capturados, b = precio promedio con comisión, px = precio de mercado, sales:[{id,q,price,avg,d,mxn,gain,liquid,fee,feePct,feeIva}], adj?:[{id,d,q0,q1,c0,c1}] ajustes para cuadrar con GBM}]
    dividends: [],    // [{id, stockId, t, c, a, mxn, d}]
    snaps: [],        // [{d, t}]
    invoices: [],     // [{id, client, concept, a, issued, due, acct, cat, status, paidDate, txRef}]
    recurring: [],    // [{id, k, a, n, c, acct, freq, next, day, active}]
    budgets: {},      // {categoría: monto mensual}
    customCats: [],   // [{id, k:'in'|'out', name, icon, color, base?}] categorías creadas por el usuario (base = nombre de fábrica que reemplaza)
    hiddenCats: [],   // nombres de categorías de fábrica que el usuario eliminó
    goals: [],        // [{id, name, target, saved, due}]
    settings: {
      taxEnabled: false,
      taxRate: 30,
      autoLockMin: 5,
      lockOnHide: false,
      autoFx: true,
      stocksKey: '',    // clave de Stocks App para mandarle las acciones de GBM
      sellFeePct: 0.25, // comisión por venta en GBM (%), editable en el modal de venta
      sellFeeIva: false, // sumar IVA a la comisión
      buyFeePct: 0.25,  // comisión por compra en GBM (%)
      buyFeeIva: false
    }
  };
}

let S = defaultState();
let session = emptySession();
let isAuthenticated = false;
let unlockedSnapshot = null;   // estado tal como se descifró (base para sincronizar)

// Navegación / UI
let currentTab = 'overview';   // overview | bank | cash | gbm | plan | data
let selectedBankCardId = null;
let currentPeriod = 'month';   // month | year | all
let selectedChartMode = 'expenses';
let gbmMarketView = 'all';
let reportMonth = null;
const filters = {};
const expandedStocks = {};

function emptySession() {
  return { key: null, salt: null, iter: PBKDF2_ITER, hint: '', plain: false, pass: null };
}

// ==========================================
// HELPERS
// ==========================================
const $ = id => document.getElementById(id);
const iso = d => {
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
};
const today = () => iso(new Date());
const thisMonth = () => today().substring(0, 7);
const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
const round2 = n => Math.round(n * 100) / 100;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
const escapeHtml = esc;

// Modo privacidad: cuando está activo, todos los montos se muestran como $••••
let hideAmounts = false;
try { hideAmounts = localStorage.getItem(HIDE_KEY) === '1'; } catch (e) {}
const HIDDEN_AMOUNT = '••••';

const fmtMxn = n => {
  if (hideAmounts) return `$${HIDDEN_AMOUNT} MXN`;
  const v = num(n);
  const sign = v < 0 ? '-' : '';
  const val = Math.abs(v).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${sign}$${val} MXN`;
};
const fmtShort = n => fmtMxn(n).replace(' MXN', '');
// Monto corto para listas: sin "MXN" y sin centavos cuando son .00
const fmtAmt = n => {
  if (hideAmounts) return `$${HIDDEN_AMOUNT}`;
  const v = Math.abs(num(n));
  const cents = Math.round(v * 100) % 100 !== 0;
  return '$' + v.toLocaleString('es-MX', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 });
};
const fmtUsd = n => {
  if (hideAmounts) return `$${HIDDEN_AMOUNT} USD`;
  const v = num(n);
  const sign = v < 0 ? '-' : '';
  const val = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${sign}$${val} USD`;
};
const fmtCur = (n, c) => c === 'USD' ? fmtUsd(n) : fmtMxn(n);
const fmtPct = n => `${num(n) >= 0 ? '+' : ''}${num(n).toFixed(2)}%`;
const fmtQty = n => num(n).toLocaleString('es-MX', { maximumFractionDigits: 6 });

const fmtDate = d => {
  if (!d) return '—';
  const p = String(d).split('-');
  if (p.length === 3) {
    const dt = new Date(+p[0], +p[1] - 1, +p[2]);
    return dt.toLocaleDateString('es-MX', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  return d;
};
const fmtMonth = ym => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });
};
function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return iso(d).substring(0, 7);
}
function daysInMonth(y, m0) { return new Date(y, m0 + 1, 0).getDate(); }
function parseIso(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function daysBetween(a, b) { return Math.round((parseIso(b) - parseIso(a)) / 86400000); }

function toast(msg, ms = 2800) {
  const wrap = $('toastWrap');
  if (!wrap) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

// Aviso con un botón (ej. "Deshacer")
function toastAction(msg, label, onAction, ms = 6000) {
  const wrap = $('toastWrap');
  if (!wrap) return;
  const el = document.createElement('div');
  el.className = 'toast has-action';
  el.setAttribute('role', 'status');
  const span = document.createElement('span');
  span.textContent = msg;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'toast-btn';
  btn.textContent = label;
  btn.onclick = () => { el.remove(); onAction(); };
  el.append(span, btn);
  wrap.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

// Hace un cambio, lo guarda y ofrece "Deshacer" unos segundos (en lugar de pedir confirmación)
function withUndo(msg, change) {
  const before = JSON.stringify(S);
  if (change() === false) return;
  saveState();
  render();
  const after = JSON.stringify(S);
  toastAction(msg, 'Deshacer', () => {
    if (!isAuthenticated) return;
    if (JSON.stringify(S) !== after) { toast('Ya hiciste otros cambios: no se puede deshacer.'); return; }
    S = normalizeState(JSON.parse(before));
    saveState();
    render();
    toast('↩️ Listo, se deshizo');
  });
}

function catInfo(name) {
  return (S.customCats || []).concat(INCOME_CATEGORIES, EXPENSE_CATEGORIES).find(c => c.name === name)
    || (name === ADJUST_CATEGORY ? { icon: '✏️', color: '#64748b' } : { icon: '📌', color: '#64748b' });
}

// ==========================================
// TEMA
// ==========================================
function themePref() {
  let saved = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch (e) {}
  return saved === 'dark' || saved === 'light' ? saved : 'system';
}
function initTheme() {
  const pref = themePref();
  const sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.setAttribute('data-theme', pref === 'system' ? (sysDark ? 'dark' : 'light') : pref);
}
initTheme();
if (window.matchMedia) {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onSys = () => { if (themePref() === 'system') { initTheme(); if (typeof render === 'function') render(); } };
  if (mq.addEventListener) mq.addEventListener('change', onSys); else if (mq.addListener) mq.addListener(onSys);
}
function setThemePref(p) {
  try { if (p === 'system') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, p); } catch (e) {}
  initTheme();
  render();
}

function setAmountsHidden(hide) {
  hideAmounts = hide;
  try { localStorage.setItem(HIDE_KEY, hideAmounts ? '1' : '0'); } catch (e) {}
  render();
  toast(hideAmounts ? '🙈 Montos ocultos' : '👁️ Montos visibles');
}

// Ocultar no pide nada. Mostrar pide Face ID (si está activado) o la contraseña de la app.
async function toggleAmounts() {
  if (!hideAmounts) { setAmountsHidden(true); return; }
  const vault = readVault();
  // Sin contraseña en la app no hay nada que pedir
  if (session.plain || !vault || vault.plain || !hasCrypto) { setAmountsHidden(false); return; }
  if (typeof faceIdVerify === 'function' && faceIdEnabled()) {
    try {
      if (await faceIdVerify()) { setAmountsHidden(false); return; }
    } catch (x) {
      console.warn('Face ID mostrar montos:', x);
    }
  }
  askPassword({
    title: '🔐 Mostrar montos',
    text: 'Escribe la contraseña de la app para ver los montos.',
    onSubmit: async pass => {
      try {
        const key = await deriveKey(pass, b64ToBuf(vault.salt), vault.iter || PBKDF2_ITER);
        await decryptText(key, vault.iv, vault.ct);
      } catch (x) { return false; }
      setTimeout(() => setAmountsHidden(false), 0);
      return true;
    }
  });
}

function toggleTheme() {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  render();
}

// ==========================================
// CIFRADO
// ==========================================
const hasCrypto = !!(window.crypto && window.crypto.subtle && window.isSecureContext !== false);
const te = new TextEncoder();
const td = new TextDecoder();

function bufToB64(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}
function b64ToBuf(b64) {
  const s = atob(b64);
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
async function deriveKey(pass, salt, iter) {
  const base = await crypto.subtle.importKey('raw', te.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}
async function encryptText(key, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(text));
  return { iv: bufToB64(iv), ct: bufToB64(ct) };
}
async function decryptText(key, ivB64, ctB64) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(ivB64) }, key, b64ToBuf(ctB64));
  return td.decode(pt);
}

function readVault() {
  try { const r = localStorage.getItem(VAULT_KEY); return r ? JSON.parse(r) : null; } catch (e) { return null; }
}
function readLegacy() {
  try { const r = localStorage.getItem(LEGACY_KEY); return r ? JSON.parse(r) : null; } catch (e) { return null; }
}

async function createSession(pass, hint) {
  if (hasCrypto) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await deriveKey(pass, salt, PBKDF2_ITER);
    session = { key, salt, iter: PBKDF2_ITER, hint, plain: false, pass: null };
  } else {
    session = { key: null, salt: null, iter: 0, hint, plain: true, pass };
  }
}

let saveChain = Promise.resolve();
function persist() {
  const json = JSON.stringify(S);
  const sess = Object.assign({}, session);
  if (!sess.key && !sess.plain) return saveChain;
  // Datos de sincronización (versión en la nube, cambios pendientes de subir)
  const cloudOn = typeof cloudActive === 'function' && cloudActive();
  const meta = cloudOn ? cloudVaultMeta() : null;
  saveChain = saveChain.then(async () => {
    let vault;
    if (sess.plain) {
      vault = { v: 2, plain: true, pass: sess.pass, hint: sess.hint, data: json };
    } else {
      const { iv, ct } = await encryptText(sess.key, json);
      vault = { v: 2, enc: true, salt: bufToB64(sess.salt), iter: sess.iter, iv, ct, hint: sess.hint };
    }
    if (meta) Object.assign(vault, meta);
    localStorage.setItem(VAULT_KEY, JSON.stringify(vault));
  }).catch(err => {
    console.error('Save error:', err);
    toast('⚠️ No se pudieron guardar los cambios (¿almacenamiento lleno?)', 5000);
  });
  if (cloudOn) cloudSchedule();
  return saveChain;
}

// ==========================================
// NORMALIZACIÓN / MIGRACIÓN DE DATOS
// ==========================================
function normalizeState(raw) {
  raw = (raw && typeof raw === 'object') ? JSON.parse(JSON.stringify(raw)) : {};
  const d = defaultState();
  const st = Object.assign(d, raw);
  st.settings = Object.assign(defaultState().settings, raw.settings || {});
  ['cards', 'cashTx', 'tx', 'transfers', 'stocks', 'dividends', 'snaps', 'invoices', 'recurring', 'goals', 'customCats', 'hiddenCats']
    .forEach(k => { if (!Array.isArray(st[k])) st[k] = []; });
  if (!st.budgets || typeof st.budgets !== 'object' || Array.isArray(st.budgets)) st.budgets = {};

  let tsCounter = 1;
  const fixMove = m => {
    if (!m.id) m.id = uid();
    if (!m.ts) m.ts = tsCounter++;
    m.a = Math.abs(num(m.a));
    m.k = m.k === 'out' ? 'out' : 'in';
    if (!m.d) m.d = today();
    if (m.tax !== undefined) m.tax = num(m.tax);
    return m;
  };

  // Tarjetas: migración desde "budget" inicial
  if (st.cards.length === 0 && raw.budget !== null && raw.budget !== undefined) {
    st.cards = [{ id: 'c_default', name: 'Cuenta Principal', initial: num(raw.budget), color: 'emerald' }];
  }
  st.cards.forEach(c => {
    if (!c.id) c.id = 'c_' + uid();
    c.name = String(c.name || 'Cuenta');
    c.type = c.type === 'credit' ? 'credit' : 'debit';
    c.initial = num(c.initial);
    c.color = c.color || 'emerald';
  });
  const firstCardId = st.cards[0] ? st.cards[0].id : null;

  st.cashTx.forEach(fixMove);

  // Movimientos de banco: los que se registraron como "cash" ya estaban duplicados en cashTx
  st.tx = st.tx.filter(t => t.cardId !== 'cash');
  st.tx.forEach(t => {
    fixMove(t);
    if (!t.cardId) t.cardId = firstCardId;   // movimientos antiguos sin tarjeta → primera tarjeta
  });

  st.transfers.forEach(r => {
    if (!r.id) r.id = uid();
    if (!r.ts) r.ts = tsCounter++;
    r.a = Math.abs(num(r.a));
  });

  // Efectivo: el saldo ahora se calcula con los movimientos (base + entradas - salidas)
  if (raw.cashBase === undefined) {
    const net = st.cashTx.reduce((a, t) => a + (t.k === 'in' ? t.a : -t.a), 0);
    st.cashBase = num(raw.cash) - net;
  }
  st.cashBase = num(st.cashBase);
  delete st.cash;

  // Acciones: migrar a lotes de compra
  st.stocks.forEach(s => {
    if (!s.id) s.id = uid();
    s.t = String(s.t || '').toUpperCase();
    s.c = s.c === 'MXN' ? 'MXN' : 'USD';
    if (!Array.isArray(s.lots)) {
      s.lots = num(s.q) > 0 ? [{ q: num(s.q), b: num(s.b), d: null, paid: 0 }] : [];
    }
    if (!Array.isArray(s.sales)) s.sales = [];
    if (s.p === undefined || s.p === null) s.p = num(s.b);
    s.p = num(s.p);
    delete s.q; delete s.b;
  });

  st.invoices.forEach(i => { if (!i.id) i.id = uid(); i.a = num(i.a); });
  st.recurring.forEach(r => { if (!r.id) r.id = uid(); r.a = num(r.a); if (r.active === undefined) r.active = true; });
  st.goals.forEach(g => { if (!g.id) g.id = uid(); g.target = num(g.target); g.saved = num(g.saved); });
  st.customCats = st.customCats.filter(c => c && c.name).map(c => ({
    id: c.id || 'cat_' + uid(), k: c.k === 'in' ? 'in' : 'out',
    name: String(c.name).slice(0, 40), icon: String(c.icon || '📌').slice(0, 8), color: c.color || '#64748b',
    ...(c.base ? { base: String(c.base) } : {})
  }));
  st.hiddenCats = st.hiddenCats.filter(n => typeof n === 'string');

  st.fx = num(st.fx) > 0 ? num(st.fx) : 17.42;
  st.gbmCashBase = num(st.gbmCashBase);
  if (st.invested !== null) st.invested = num(st.invested);

  // Nunca guardar la contraseña dentro de los datos
  delete st.pass;
  delete st.passHint;
  delete st.budget;
  st.v = 2;
  return st;
}

// ==========================================
// CUENTAS Y SALDOS
// ==========================================
function accountName(id) {
  if (id === 'cash') return 'Efectivo';
  if (id === 'gbm') return 'GBM (saldo líquido)';
  const c = S.cards.find(x => x.id === id);
  return c ? c.name : 'Cuenta eliminada';
}
function accountIcon(id) {
  if (id === 'cash') return '💵';
  if (id === 'gbm') return '📈';
  const c = S.cards.find(x => x.id === id);
  return c && c.type === 'credit' ? '💳' : '🏦';
}
function accountOptionsHtml(selected, { cash = true, gbm = false, blank = null } = {}) {
  let html = blank ? `<option value="">${esc(blank)}</option>` : '';
  html += S.cards.map(c => `<option value="${c.id}" ${selected === c.id ? 'selected' : ''}>${accountIcon(c.id)} ${esc(c.name)}</option>`).join('');
  if (cash) html += `<option value="cash" ${selected === 'cash' ? 'selected' : ''}>💵 Dinero en Efectivo</option>`;
  if (gbm) html += `<option value="gbm" ${selected === 'gbm' ? 'selected' : ''}>📈 GBM (saldo líquido)</option>`;
  return html;
}

function transferNet(acct) {
  let n = 0;
  S.transfers.forEach(r => {
    if (r.to === acct) n += num(r.a);
    if (r.from === acct) n -= num(r.a);
  });
  return n;
}

function getCardStats(cardId) {
  const card = S.cards.find(c => c.id === cardId);
  if (!card) return { card: null, initial: 0, in: 0, out: 0, bal: 0, debt: 0, pct: 0, isCredit: false };
  let inn = 0, out = 0;
  S.tx.forEach(t => {
    if (t.cardId !== cardId) return;
    if (t.k === 'in') inn += num(t.a); else out += num(t.a);
  });
  const initial = num(card.initial);
  const tr = transferNet(cardId);
  const bal = initial + inn - out + tr;
  const isCredit = card.type === 'credit';
  const debt = isCredit ? Math.max(0, -bal) : 0;
  const pct = !isCredit && initial > 0 ? ((bal - initial) / initial) * 100 : 0;
  return { card, initial, in: inn, out, tr, bal, debt, pct, isCredit };
}

function getBankStats() {
  let initial = 0, bal = 0, inn = 0, out = 0, debitBal = 0, creditDebt = 0, creditLimit = 0;
  S.cards.forEach(c => {
    const st = getCardStats(c.id);
    bal += st.bal; inn += st.in; out += st.out;
    if (st.isCredit) { creditDebt += st.debt; creditLimit += num(c.limit); }
    else { debitBal += st.bal; initial += st.initial; }
  });
  const pct = initial > 0 ? ((debitBal - initial) / initial) * 100 : 0;
  return { initial, bal, in: inn, out, pct, debitBal, creditDebt, creditLimit };
}

function getCashStats() {
  let inn = 0, out = 0;
  S.cashTx.forEach(t => { if (t.k === 'in') inn += num(t.a); else out += num(t.a); });
  const tr = transferNet('cash');
  return { bal: num(S.cashBase) + inn - out + tr, in: inn, out, tr, count: S.cashTx.length };
}

// ---------- GBM ----------
const stockQty = s => s.lots.reduce((a, l) => a + num(l.q), 0);
const stockCost = s => s.lots.reduce((a, l) => a + num(l.q) * num(l.b), 0);
const stockAvg = s => { const q = stockQty(s); return q > 0 ? stockCost(s) / q : 0; };
const fxMult = c => c === 'USD' ? num(S.fx) : 1;

function gbmLiquid() {
  let liq = num(S.gbmCashBase) + transferNet('gbm');
  S.dividends.forEach(d => { liq += num(d.mxn); });
  S.stocks.forEach(s => {
    s.lots.forEach(l => { liq -= num(l.paid); });
    s.sales.forEach(x => {
      if (x.liquid) liq += num(x.mxn);
      liq -= num(x.paidRemoved);   // costo ya pagado de los títulos vendidos
    });
  });
  return liq;
}

function investedTotal() {
  return num(S.invested) + transferNet('gbm');
}

function getGbmStats() {
  const fx = num(S.fx) || 1;
  let usInvestedUsd = 0, usCurrentValUsd = 0, mxInvestedMxn = 0, mxCurrentValMxn = 0, realizedMxn = 0;
  S.stocks.forEach(s => {
    const q = stockQty(s);
    const cost = stockCost(s);
    const value = q * num(s.p);
    if (s.c === 'USD') { usInvestedUsd += cost; usCurrentValUsd += value; }
    else { mxInvestedMxn += cost; mxCurrentValMxn += value; }
    s.sales.forEach(x => { realizedMxn += num(x.gain) * fxMult(s.c); });
  });
  const usInvestedInMxn = usInvestedUsd * fx;
  const usCurrentValInMxn = usCurrentValUsd * fx;
  const usGainUsd = usCurrentValUsd - usInvestedUsd;
  const usGainPct = usInvestedUsd > 0 ? (usGainUsd / usInvestedUsd) * 100 : 0;
  const mxGainMxn = mxCurrentValMxn - mxInvestedMxn;
  const mxGainPct = mxInvestedMxn > 0 ? (mxGainMxn / mxInvestedMxn) * 100 : 0;
  const liquid = gbmLiquid();
  const stocksValMxn = usCurrentValInMxn + mxCurrentValMxn;
  const totalPortfolioValMxn = stocksValMxn + liquid;
  const totalInvestedMxn = S.invested === null && !S.transfers.some(r => r.to === 'gbm' || r.from === 'gbm')
    ? usInvestedInMxn + mxInvestedMxn
    : investedTotal();
  const totalGainMxn = totalPortfolioValMxn - totalInvestedMxn;
  const totalGainPct = totalInvestedMxn > 0 ? (totalGainMxn / totalInvestedMxn) * 100 : 0;
  const dividendsMxn = S.dividends.reduce((a, d) => a + num(d.mxn), 0);
  return {
    fx, usInvestedUsd, usCurrentValUsd, usInvestedInMxn, usCurrentValInMxn, usGainUsd, usGainPct,
    mxInvestedMxn, mxCurrentValMxn, mxGainMxn, mxGainPct, liquid, stocksValMxn,
    totalInvestedMxn, totalPortfolioValMxn, totalGainMxn, totalGainPct, dividendsMxn, realizedMxn
  };
}

function netWorth() {
  return getBankStats().bal + getCashStats().bal + getGbmStats().totalPortfolioValMxn;
}

// ==========================================
// MOVIMIENTOS (vista unificada)
// ==========================================
function allMovements() {
  const list = [];
  S.tx.forEach(t => list.push({ src: 'tx', id: t.id, ts: t.ts, k: t.k, a: num(t.a), n: t.n, d: t.d, c: t.c, acct: t.cardId, tax: num(t.tax), rec: t.rec, inv: t.inv }));
  S.cashTx.forEach(t => list.push({ src: 'cash', id: t.id, ts: t.ts, k: t.k, a: num(t.a), n: t.n, d: t.d, c: t.c, acct: 'cash', tax: num(t.tax), rec: t.rec, inv: t.inv }));
  S.transfers.forEach(r => list.push({ src: 'tr', id: r.id, ts: r.ts, k: 'tr', a: num(r.a), n: r.n, d: r.d, from: r.from, to: r.to }));
  return list;
}
const sortDesc = (a, b) => (b.d || '').localeCompare(a.d || '') || (num(b.ts) - num(a.ts));
const sortAsc = (a, b) => -sortDesc(a, b);

// Ingresos y gastos reales (sin transferencias ni ajustes de saldo)
function realFlows() {
  return allMovements().filter(m => m.src !== 'tr' && m.c !== ADJUST_CATEGORY);
}

function touchesAcct(m, acct) {
  return m.src === 'tr' ? (m.from === acct || m.to === acct) : m.acct === acct;
}
function signedFor(m, acct) {
  if (m.src === 'tr') return m.to === acct ? m.a : -m.a;
  return m.k === 'in' ? m.a : -m.a;
}

function findMovement(src, id) {
  const arr = src === 'tx' ? S.tx : src === 'cash' ? S.cashTx : S.transfers;
  return arr.find(x => x.id === id) || null;
}

// Agrega un ingreso/gasto en la cuenta indicada (tarjeta o efectivo)
function addMovement({ k, a, n, d, c, acct, tax, rec, inv, id, ts }) {
  const base = { id: id || uid(), ts: ts || Date.now(), k, a: round2(Math.abs(num(a))), n: n || '', d: d || today(), c };
  if (tax) base.tax = num(tax);
  if (rec) base.rec = rec;
  if (inv) base.inv = inv;
  if (acct === 'cash') {
    S.cashTx.push(base);
    return { src: 'cash', id: base.id };
  }
  base.cardId = acct || (S.cards[0] ? S.cards[0].id : null);
  S.tx.push(base);
  return { src: 'tx', id: base.id };
}

function removeMovement(src, id) {
  if (src === 'tx') S.tx = S.tx.filter(t => t.id !== id);
  else if (src === 'cash') S.cashTx = S.cashTx.filter(t => t.id !== id);
  else if (src === 'tr') S.transfers = S.transfers.filter(t => t.id !== id);
}

// ==========================================
// IMPUESTOS
// ==========================================
function defaultTaxFor(cat) {
  const o = (S.customCats || []).find(c => c.name === cat && c.base);
  return S.settings.taxEnabled && TAXABLE_CATEGORIES.includes(o ? o.base : cat) ? num(S.settings.taxRate) : 0;
}
function getTaxStats(year = today().substring(0, 4)) {
  let reserved = 0, paid = 0, monthReserved = 0;
  const ym = thisMonth();
  realFlows().forEach(m => {
    if (!(m.d || '').startsWith(year)) return;
    if (m.k === 'in' && m.tax > 0) {
      const r = m.a * m.tax / 100;
      reserved += r;
      if (m.d.startsWith(ym)) monthReserved += r;
    }
    if (m.k === 'out' && m.c === TAX_PAY_CATEGORY) paid += m.a;
  });
  return { reserved, paid, pending: Math.max(0, reserved - paid), monthReserved, year };
}

// ==========================================
// RECURRENTES
// ==========================================
function advanceDate(dateIso, freq, anchorDay) {
  const d = parseIso(dateIso);
  if (freq === 'weekly') { d.setDate(d.getDate() + 7); return iso(d); }
  if (freq === 'biweekly') { d.setDate(d.getDate() + 14); return iso(d); }
  const day = anchorDay || d.getDate();
  let y = d.getFullYear(), m = d.getMonth();
  if (freq === 'yearly') y += 1; else m += 1;
  if (m > 11) { m = 0; y += 1; }
  return iso(new Date(y, m, Math.min(day, daysInMonth(y, m))));
}

function processRecurring() {
  let created = 0;
  const t = today();
  S.recurring.forEach(r => {
    if (!r.active || !r.next) return;
    let guard = 0;
    while (r.next <= t && guard < 400) {
      // id fijo por fecha: si dos dispositivos generan el mismo pago, no se duplica al sincronizar
      addMovement({ id: `r_${r.id}_${r.next}`, k: r.k, a: r.a, n: r.n, d: r.next, c: r.c, acct: r.acct, rec: r.id, tax: r.k === 'in' ? defaultTaxFor(r.c) : 0 });
      r.next = advanceDate(r.next, r.freq, r.day);
      created++; guard++;
    }
  });
  return created;
}

// ==========================================
// GUARDAR ESTADO
// ==========================================
function saveState() {
  if (!isAuthenticated) return;
  const tot = round2(netWorth());
  const t = today();
  const last = S.snaps[S.snaps.length - 1];
  if (last && last.d === t) last.t = tot;
  else S.snaps.push({ d: t, t: tot });
  if (S.snaps.length > 1500) S.snaps = S.snaps.slice(-1500);
  persist();
  stocksSyncSchedule();
}

function getReferenceSnapshot() {
  const d = new Date();
  d.setMonth(d.getMonth() - 1);
  const r = iso(d);
  let x = null;
  S.snaps.forEach(n => { if (n.d <= r) x = n; });
  return x || S.snaps[0] || null;
}

// ==========================================
// GRÁFICOS
// ==========================================
function renderDonutChart(dataItems, centerTitle, centerVal) {
  const size = 210, strokeWidth = 26;
  const radius = (size - strokeWidth) / 2;
  const center = size / 2;
  const circumference = 2 * Math.PI * radius;
  const total = dataItems.reduce((a, b) => a + b.val, 0);

  if (total <= 0 || !dataItems.length) {
    return `
      <div class="donut-container">
        <div class="donut-svg-wrap">
          <svg viewBox="0 0 ${size} ${size}" role="img" aria-label="Sin datos">
            <circle cx="${center}" cy="${center}" r="${radius}" fill="none" stroke="var(--card-border)" stroke-width="${strokeWidth}" />
          </svg>
          <div class="donut-center-info">
            <div class="donut-center-label">${esc(centerTitle)}</div>
            <div class="donut-center-val">$0.00</div>
          </div>
        </div>
      </div>`;
  }

  let acc = 0;
  const paths = dataItems.map(item => {
    const pct = item.val / total;
    const dash = `${Math.max(0, pct * circumference - (dataItems.length > 1 ? 2 : 0))} ${circumference}`;
    const off = -acc * circumference;
    acc += pct;
    return `<circle cx="${center}" cy="${center}" r="${radius}" fill="none" stroke="${item.color}" stroke-width="${strokeWidth}" stroke-dasharray="${dash}" stroke-dashoffset="${off}"><title>${esc(item.name)}: ${fmtMxn(item.val)}</title></circle>`;
  }).join('');

  return `
    <div class="donut-container">
      <div class="donut-svg-wrap">
        <svg viewBox="0 0 ${size} ${size}" style="transform: rotate(-90deg);" role="img" aria-label="${esc(centerTitle)}">${paths}</svg>
        <div class="donut-center-info">
          <div class="donut-center-label">${esc(centerTitle)}</div>
          <div class="donut-center-val">${fmtShort(centerVal)}</div>
        </div>
      </div>
    </div>`;
}

let chartSeq = 0;
function renderAreaChart(pts, chartColor = 'var(--primary)', labels = null, emptyMsg = 'Agrega movimientos para ver la curva de balance.') {
  if (pts.length < 2) {
    return `<div class="empty-state"><div class="empty-icon">📊</div>${esc(emptyMsg)}</div>`;
  }
  const gid = 'areaGrad' + (++chartSeq);
  const W = 600, H = 170, pad = 26;
  const mn = Math.min(...pts), mx = Math.max(...pts);
  const range = (mx - mn) || 1;
  const points = pts.map((v, i) => [
    pad + (i * (W - pad * 2)) / (pts.length - 1),
    H - pad - ((v - mn) / range) * (H - pad * 2),
    v
  ]);
  const poly = points.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const area = `${points[0][0]},${H - pad} ${poly} ${points[points.length - 1][0]},${H - pad}`;
  const showDots = points.length <= 40;
  const first = points[0], last = points[points.length - 1];

  return `
    <div style="margin: 10px 0;">
      <svg viewBox="0 0 ${W} ${H}" style="overflow: visible; width: 100%;" role="img" aria-label="Gráfica de evolución">
        <defs>
          <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${chartColor}" stop-opacity="0.35"/>
            <stop offset="100%" stop-color="${chartColor}" stop-opacity="0"/>
          </linearGradient>
        </defs>
        <line x1="${pad}" y1="${H - pad}" x2="${W - pad}" y2="${H - pad}" stroke="var(--card-border)" stroke-dasharray="4 4"/>
        <line x1="${pad}" y1="${pad}" x2="${W - pad}" y2="${pad}" stroke="var(--card-border)" stroke-dasharray="4 4"/>
        <polygon points="${area}" fill="url(#${gid})"/>
        <polyline fill="none" stroke="${chartColor}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${poly}"/>
        ${showDots ? points.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="var(--surface)" stroke="${chartColor}" stroke-width="2.5"><title>${fmtMxn(p[2])}</title></circle>`).join('') : ''}
        <text x="${first[0]}" y="${first[1] - 10}" fill="var(--text-main)" font-size="11" font-weight="800" text-anchor="start">${fmtShort(first[2])}</text>
        <text x="${last[0]}" y="${last[1] - 10}" fill="var(--text-main)" font-size="11" font-weight="800" text-anchor="end">${fmtShort(last[2])}</text>
        ${labels ? `
          <text x="${pad}" y="${H - 6}" fill="var(--text-muted)" font-size="10.5" font-weight="700" text-anchor="start">${esc(labels[0])}</text>
          <text x="${W - pad}" y="${H - 6}" fill="var(--text-muted)" font-size="10.5" font-weight="700" text-anchor="end">${esc(labels[1])}</text>
        ` : ''}
      </svg>
    </div>`;
}

function renderBarPerformance(items) {
  if (!items.length) return `<div class="empty-state">No hay posiciones abiertas.</div>`;
  const mx = Math.max(...items.map(i => Math.abs(i.v)), 5);
  const W = 560, rowH = 36, H = items.length * rowH + 10;
  return `
    <div style="overflow-x: auto; margin-top: 10px;">
      <svg viewBox="0 0 ${W} ${H}" style="width: 100%; min-width: 320px;" role="img" aria-label="Rendimiento por acción">
        ${items.map((it, n) => {
          const barW = Math.max(2, Math.min((Math.abs(it.v) / mx) * 300, 320));
          const y = n * rowH + 8;
          const color = it.v >= 0 ? 'var(--income)' : 'var(--expense)';
          return `
            <text x="0" y="${y + 16}" fill="var(--text-main)" font-size="13" font-weight="800">${esc(it.l)}</text>
            <rect x="120" y="${y + 3}" width="${barW}" height="18" rx="6" fill="${color}" opacity="0.9"/>
            <text x="${128 + barW}" y="${y + 16}" fill="var(--text-muted)" font-size="12" font-weight="800">${fmtPct(it.v)}</text>`;
        }).join('')}
      </svg>
    </div>`;
}

// ==========================================
// AGRUPACIONES / REPORTES
// ==========================================
function getCategoryBreakdown(type = 'out') {
  const catMap = {};
  const ym = thisMonth(), yy = today().substring(0, 4);
  realFlows().forEach(m => {
    if (m.k !== type) return;
    if (currentPeriod === 'month' && !(m.d || '').startsWith(ym)) return;
    if (currentPeriod === 'year' && !(m.d || '').startsWith(yy)) return;
    const name = m.c || (type === 'out' ? 'Otros Gastos' : 'Otros Ingresos');
    catMap[name] = (catMap[name] || 0) + m.a;
  });
  const total = Object.values(catMap).reduce((a, b) => a + b, 0);
  const list = Object.keys(catMap).map(name => {
    const info = catInfo(name);
    return { name, icon: info.icon, color: info.color, val: catMap[name], pct: total > 0 ? (catMap[name] / total) * 100 : 0 };
  }).sort((a, b) => b.val - a.val);
  return { list, total };
}

function monthSummary(ym) {
  let income = 0, expense = 0;
  const cats = {};
  realFlows().forEach(m => {
    if (!(m.d || '').startsWith(ym)) return;
    if (m.k === 'in') income += m.a;
    else { expense += m.a; cats[m.c || 'Otros Gastos'] = (cats[m.c || 'Otros Gastos'] || 0) + m.a; }
  });
  const net = income - expense;
  const top = Object.entries(cats).sort((a, b) => b[1] - a[1]).slice(0, 3);
  return { income, expense, net, rate: income > 0 ? (net / income) * 100 : 0, top };
}

function monthSpentByCategory(ym) {
  const map = {};
  realFlows().forEach(m => {
    if (m.k === 'out' && (m.d || '').startsWith(ym)) map[m.c] = (map[m.c] || 0) + m.a;
  });
  return map;
}

function nextDayOfMonth(day) {
  if (!day) return null;
  const now = new Date();
  let y = now.getFullYear(), m = now.getMonth();
  let d = new Date(y, m, Math.min(day, daysInMonth(y, m)));
  if (iso(d) < today()) {
    m += 1; if (m > 11) { m = 0; y += 1; }
    d = new Date(y, m, Math.min(day, daysInMonth(y, m)));
  }
  return iso(d);
}

function getAlerts() {
  const alerts = [];
  const t = today();
  // Facturas vencidas o por vencer
  S.invoices.filter(i => i.status !== 'paid').forEach(i => {
    const days = daysBetween(t, i.due);
    if (days < 0) alerts.push({ lvl: 'bad', icon: '🧾', html: `Factura de <b>${esc(i.client)}</b> por <b>${fmtMxn(i.a)}</b> vencida hace ${-days} día(s).`, act: `setTab('plan')`, btn: 'Ver' });
    else if (days <= 3) alerts.push({ lvl: 'warn', icon: '🧾', html: `Factura de <b>${esc(i.client)}</b> (${fmtMxn(i.a)}) vence ${days === 0 ? 'hoy' : `en ${days} día(s)`}.`, act: `setTab('plan')`, btn: 'Ver' });
  });
  // Pago de tarjetas de crédito
  S.cards.filter(c => c.type === 'credit' && c.payDay).forEach(c => {
    const st = getCardStats(c.id);
    if (st.debt <= 0) return;
    const next = nextDayOfMonth(c.payDay);
    const days = daysBetween(t, next);
    if (days <= 5) alerts.push({ lvl: days <= 2 ? 'bad' : 'warn', icon: '💳', html: `Pago de <b>${esc(c.name)}</b> ${days === 0 ? 'vence hoy' : `vence en ${days} día(s)`} · Deuda ${fmtMxn(st.debt)}.`, act: `openTransferModal(null, '${c.id}')`, btn: 'Pagar' });
  });
  // Presupuestos
  const spent = monthSpentByCategory(thisMonth());
  Object.entries(S.budgets).forEach(([cat, lim]) => {
    lim = num(lim);
    if (lim <= 0) return;
    const s = spent[cat] || 0;
    const pct = s / lim * 100;
    if (pct >= 100) alerts.push({ lvl: 'bad', icon: '🚨', html: `Te pasaste del presupuesto de <b>${esc(cat)}</b>: ${fmtMxn(s)} de ${fmtMxn(lim)} (${pct.toFixed(0)}%).`, act: `setTab('plan')`, btn: 'Ver' });
    else if (pct >= 80) alerts.push({ lvl: 'warn', icon: '⚠️', html: `Llevas ${pct.toFixed(0)}% del presupuesto de <b>${esc(cat)}</b> (${fmtMxn(s)} de ${fmtMxn(lim)}).`, act: `setTab('plan')`, btn: 'Ver' });
  });
  // Saldo líquido de GBM negativo
  if (S.stocks.length && gbmLiquid() < -0.5) {
    alerts.push({ lvl: 'warn', icon: '📈', html: `Tu saldo líquido en GBM es negativo (${fmtMxn(gbmLiquid())}). Registra un depósito o ajústalo.`, act: `setTab('gbm')`, btn: 'Ver' });
  }
  return alerts;
}

// ==========================================
// RENDER PRINCIPAL
// ==========================================
function render() {
  const app = $('app');
  chartSeq = 0;

  if (!isAuthenticated) {
    app.innerHTML = renderLockScreen();
    const inp = $('lockPassInput');
    if (inp && !(typeof faceIdEnabled === 'function' && faceIdEnabled() && readVault())) setTimeout(() => inp.focus(), 30);
    return;
  }

  // [clave, ícono, nombre, nombre corto para la barra inferior del celular]
  const tabs = [
    ['overview', '📊', 'Resumen', 'Resumen'],
    ['bank', '🏦', 'Banco & Tarjetas', 'Banco'],
    ['cash', '💵', 'Efectivo', 'Efectivo'],
    ['gbm', '📈', 'Inversiones GBM', 'GBM'],
    ['plan', '🎯', 'Planeación', 'Plan'],
    ['data', '⚙️', 'Ajustes & Datos', 'Ajustes']
  ];

  const headerHtml = `
    <header class="top-header">
      <div class="brand-badge" onclick="setTab('overview')" role="button" tabindex="0" aria-label="Ir al resumen">
        <img src="icon-64.png" alt="" class="header-logo-icon">
        <div>
          <div class="brand-title">Budget Control</div>
          <div class="brand-sub">Finanzas e Inversiones</div>
        </div>
      </div>
      <div class="header-actions">
        ${typeof cloudHeaderBadge === 'function' ? cloudHeaderBadge() : ''}
        <button class="btn-icon" onclick="toggleAmounts()" title="${hideAmounts ? 'Mostrar montos' : 'Ocultar montos'}" aria-label="${hideAmounts ? 'Mostrar montos' : 'Ocultar montos'}" aria-pressed="${hideAmounts}">${hideAmounts ? '🙈' : '👁️'}</button>
        <button class="btn-icon" onclick="lockSession()" title="Bloquear" aria-label="Bloquear">🔒</button>
        <button class="btn-icon desk-only" onclick="openTxModal('in')" title="Agregar ingreso" aria-label="Agregar ingreso" style="color:var(--income); font-weight:800;">＋</button>
        <button class="btn-icon desk-only" onclick="openTxModal('out')" title="Agregar gasto" aria-label="Agregar gasto" style="color:var(--expense); font-weight:800;">−</button>
      </div>
    </header>
    <nav class="nav-tab-bar" aria-label="Secciones">
      ${tabs.map(([k, ico, l, short]) => `<button class="nav-tab-btn ${currentTab === k ? 'active' : ''}" onclick="setTab('${k}')" aria-label="${l}" ${currentTab === k ? 'aria-current="page"' : ''}><span class="tab-ico">${ico}</span><span class="tab-lbl">${l}</span><span class="tab-short">${short}</span></button>`).join('')}
    </nav>`;

  let tabHtml = '';
  if (currentTab === 'overview') tabHtml = renderOverview();
  else if (currentTab === 'bank') tabHtml = selectedBankCardId ? renderCardDetail() : renderBank();
  else if (currentTab === 'cash') tabHtml = renderCash();
  else if (currentTab === 'gbm') tabHtml = renderGbm();
  else if (currentTab === 'plan') tabHtml = renderPlan();
  else if (currentTab === 'data') tabHtml = renderData();

  app.innerHTML = headerHtml + tabHtml + fabHtml();
  if (!document.activeElement || document.activeElement === document.body) document.documentElement.classList.remove('kb-open');
}

// ---------- Botón flotante "+" (celular) ----------
let fabOpen = false;
function fabHtml() {
  const items = [
    ['out', '−', 'Gasto', 'expense'],
    ['in', '＋', 'Ingreso', 'income'],
    ['tr', '⇄', 'Transferencia', 'tr']
  ];
  return `
    ${fabOpen ? `<div class="fab-backdrop" onclick="toggleFab(false)"></div>` : ''}
    <div class="fab-wrap ${fabOpen ? 'open' : ''}">
      ${fabOpen ? `<div class="fab-menu" role="menu">${items.map(([k, ico, lbl, cls]) => `
        <button type="button" class="fab-item ${cls}" role="menuitem" onclick="fabGo('${k}')"><span class="fab-item-ico" aria-hidden="true">${ico}</span>${lbl}</button>`).join('')}
      </div>` : ''}
      <button type="button" class="fab" onclick="toggleFab()" aria-expanded="${fabOpen}" aria-label="${fabOpen ? 'Cerrar' : 'Registrar movimiento'}">${fabOpen ? '✕' : '＋'}</button>
    </div>`;
}
function toggleFab(open) {
  fabOpen = open === undefined ? !fabOpen : !!open;
  const y = window.scrollY;
  render();
  window.scrollTo(0, y);
}
function fabGo(kind) {
  toggleFab(false);
  if (kind === 'tr') openTransferModal();
  else if (kind === 'cash') openCashModal('out');
  else openTxModal(kind);
}

// ---------- Pantalla de bloqueo ----------
function renderLockScreen() {
  const vault = readVault();
  const legacy = readLegacy();
  const hasPassword = !!vault || !!(legacy && legacy.pass);
  const isMigration = !vault && legacy && legacy.pass;

  return `
    <div class="lock-screen">
      <div class="lock-logo-wrap">
        <img src="logo.png" alt="Budget Control - Finanzas e Inversiones" class="app-logo-img">
      </div>
      <h1 class="grad-title" style="font-size:22px; margin-bottom:6px;">
        ${hasPassword ? 'Bienvenido a Budget Control' : 'Configura tu Contraseña & Pista'}
      </h1>
      <p>
        ${hasPassword
          ? 'Ingresa tu contraseña para acceder a tus cuentas, tarjetas, efectivo y portafolio.'
          : 'Crea una contraseña para cifrar y proteger tu información antes de comenzar.'}
      </p>

      <form class="lock-form" onsubmit="handleAuth(event)">
        <div class="password-input-wrap">
          <label for="lockPassInput" class="hidden">Contraseña</label>
          <input type="password" id="lockPassInput" class="password-input"
            placeholder="${hasPassword ? 'Contraseña' : 'Nueva contraseña (mín. 4 caracteres)'}"
            autocomplete="${hasPassword ? 'current-password' : 'new-password'}" required>
          <button type="button" class="toggle-pass-btn" onclick="togglePassVisibility('lockPassInput', this)" aria-label="Ver u ocultar">👁️</button>
        </div>

        ${!hasPassword ? `
          <div class="password-input-wrap">
            <label for="lockPassConfirm" class="hidden">Confirmar contraseña</label>
            <input type="password" id="lockPassConfirm" class="password-input" placeholder="Confirmar contraseña" autocomplete="new-password" required>
            <button type="button" class="toggle-pass-btn" onclick="togglePassVisibility('lockPassConfirm', this)" aria-label="Ver u ocultar">👁️</button>
          </div>
          <div style="text-align:left; margin-top:2px;">
            <label class="form-label" for="lockPassHint" style="font-size:11.5px; margin-bottom:4px;">Pista para recordar tu contraseña (obligatoria):</label>
            <input type="text" id="lockPassHint" class="input-field" placeholder="Ej. Nombre de mi primera mascota" required maxlength="100" style="font-size:14px;">
            <span class="form-hint">💡 La pista se muestra si olvidas tu contraseña. No escribas la contraseña en ella.</span>
          </div>
        ` : ''}

        <div id="lockErrorMsg" class="lock-error-msg" role="alert"></div>

        ${hasPassword && typeof faceIdLockHtml === 'function' ? faceIdLockHtml() : ''}

        <button type="submit" class="btn-submit" id="lockSubmitBtn" style="margin-top:4px;">
          ${hasPassword ? 'Desbloquear e Iniciar 🚀' : 'Establecer Contraseña e Iniciar 🚀'}
        </button>
      </form>

      ${hasPassword ? `
        <div style="margin-top:14px;">
          <button type="button" onclick="showPasswordHintModal()"
            style="background:none; border:none; color:var(--usd-color); font-size:13.5px; font-weight:800; cursor:pointer; text-decoration:underline;">
            💡 ¿Olvidaste tu contraseña? Ver pista
          </button>
        </div>` : ''}

      <div style="margin-top:16px; font-size:11.5px; color:var(--text-muted); font-weight:700;">
        ${hasCrypto ? '🔐 Tus datos se guardan cifrados (AES-256) en este navegador.' : '⚠️ Este navegador no permite cifrado aquí; abre la app desde un archivo local o https.'}
        ${isMigration ? '<br>Al entrar, tus datos actuales se cifrarán automáticamente.' : ''}
      </div>

      <div id="cloudLockSlot">${typeof cloudLockHtml === 'function' ? cloudLockHtml() : ''}</div>

      <div style="margin-top:14px; display:flex; justify-content:center;">
        <button class="btn-icon" onclick="toggleTheme()" title="Modo claro / oscuro" aria-label="Cambiar tema">🌓</button>
      </div>
    </div>`;
}

// ---------- Resumen ----------
function renderOverview() {
  const bank = getBankStats();
  const gbm = getGbmStats();
  const cash = getCashStats();
  const total = bank.bal + gbm.totalPortfolioValMxn + cash.bal;
  const ref = getReferenceSnapshot();
  const delta = ref ? total - ref.t : 0;
  const deltaPct = ref && ref.t ? (delta / Math.abs(ref.t)) * 100 : 0;
  const alerts = getAlerts();

  const exp = getCategoryBreakdown('out');
  const inc = getCategoryBreakdown('in');
  const assets = [
    { name: 'Cuentas de débito / ahorro', icon: '🏦', color: '#0ea5e9', val: Math.max(0, bank.debitBal) },
    { name: 'Dinero en efectivo', icon: '💵', color: '#00b87c', val: Math.max(0, cash.bal) },
    { name: 'Acciones EE.UU. (en MXN)', icon: '🇺🇸', color: '#3b82f6', val: gbm.usCurrentValInMxn },
    { name: 'Acciones México', icon: '🇲🇽', color: '#8b5cf6', val: gbm.mxCurrentValMxn },
    { name: 'Saldo líquido GBM', icon: '📈', color: '#f59e0b', val: Math.max(0, gbm.liquid) }
  ].filter(a => a.val > 0);
  const assetsTotal = assets.reduce((a, b) => a + b.val, 0);
  assets.forEach(a => { a.pct = assetsTotal > 0 ? a.val / assetsTotal * 100 : 0; });

  const chartItems = selectedChartMode === 'expenses' ? exp.list : selectedChartMode === 'income' ? inc.list : assets;
  const chartTotal = selectedChartMode === 'expenses' ? exp.total : selectedChartMode === 'income' ? inc.total : assetsTotal;
  const chartTitle = selectedChartMode === 'expenses' ? 'Gastos' : selectedChartMode === 'income' ? 'Ingresos' : 'Activos';

  const snaps = S.snaps.slice(-180);

  return `
    ${alerts.length ? `<div style="margin-bottom:14px;">${alerts.map(a => `
      <div class="alert-box ${a.lvl}">
        <span>${a.icon}</span><span>${a.html}</span>
        ${a.act ? `<button class="mini-btn" onclick="${a.act}">${a.btn}</button>` : ''}
      </div>`).join('')}</div>` : ''}

    <div class="hero-card">
      <div class="hero-label">Patrimonio Neto Total</div>
      <div class="hero-value">${fmtMxn(total)}</div>
      <div class="hero-badge-row">
        <span class="pill ${delta >= 0 ? 'up' : 'dn'}">${delta >= 0 ? '▲' : '▼'} ${fmtMxn(Math.abs(delta))} (${fmtPct(deltaPct)})</span>
        <span class="pill neutral">vs ${ref ? fmtDate(ref.d) : 'inicio'}</span>
        <span class="pill usd-pill">1 USD = $${num(S.fx).toFixed(4)} MXN</span>
      </div>

      <div class="breakdown-grid" style="grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));">
        <div class="breakdown-item" onclick="setTab('bank')" role="button" tabindex="0">
          <div class="breakdown-header">🏦 Cuentas (${S.cards.filter(c => c.type !== 'credit').length})</div>
          <div class="breakdown-amt">${fmtMxn(bank.debitBal)}</div>
          <span style="font-size:11.5px; color:${bank.pct >= 0 ? 'var(--income)' : 'var(--expense)'}; font-weight:700;">${fmtPct(bank.pct)} vs saldos iniciales</span>
        </div>
        <div class="breakdown-item" onclick="setTab('cash')" role="button" tabindex="0">
          <div class="breakdown-header" style="color:var(--primary);">💵 Efectivo</div>
          <div class="breakdown-amt" style="color:${cash.bal < 0 ? 'var(--expense)' : 'var(--primary)'};">${fmtMxn(cash.bal)}</div>
          <span style="font-size:11.5px; color:var(--text-muted); font-weight:700;">Disponible en mano</span>
        </div>
        <div class="breakdown-item" onclick="setTab('gbm')" role="button" tabindex="0">
          <div class="breakdown-header">📈 Inversiones GBM</div>
          <div class="breakdown-amt">${fmtMxn(gbm.totalPortfolioValMxn)}</div>
          <span style="font-size:11.5px; color:${gbm.totalGainMxn >= 0 ? 'var(--income)' : 'var(--expense)'}; font-weight:700;">${fmtPct(gbm.totalGainPct)} (${fmtMxn(gbm.totalGainMxn)})</span>
        </div>
        ${bank.creditDebt > 0 ? `
        <div class="breakdown-item" onclick="setTab('bank')" role="button" tabindex="0">
          <div class="breakdown-header" style="color:var(--expense);">💳 Deuda de Crédito</div>
          <div class="breakdown-amt" style="color:var(--expense);">-${fmtMxn(bank.creditDebt)}</div>
          <span style="font-size:11.5px; color:var(--text-muted); font-weight:700;">Ya restada del patrimonio</span>
        </div>` : ''}
      </div>
    </div>

    <div class="quick-flow-bar desk-only" style="grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));">
      <button class="flow-btn income-btn" onclick="openTxModal('in')"><span class="flow-icon-circle" style="color:var(--income);">＋</span><span>Ingreso</span></button>
      <button class="flow-btn expense-btn" onclick="openTxModal('out')"><span class="flow-icon-circle" style="color:var(--expense);">−</span><span>Gasto</span></button>
      <button class="flow-btn" onclick="openTransferModal()" style="border-color:var(--usd-border); background:var(--usd-bg); color:var(--usd-color);"><span class="flow-icon-circle" style="color:var(--usd-color);">⇄</span><span>Transferir</span></button>
    </div>

    ${renderTaxCard(bank, cash)}
    ${renderMonthlyReport()}

    <div class="card">
      <div class="card-title-row">
        <div class="card-title">📈 Evolución del Patrimonio Neto</div>
        <span style="font-size:12px; color:var(--text-muted); font-weight:700;">${snaps.length} registro(s) diario(s)</span>
      </div>
      ${renderAreaChart(snaps.map(s => s.t), 'var(--primary)', snaps.length >= 2 ? [fmtDate(snaps[0].d), fmtDate(snaps[snaps.length - 1].d)] : null, 'La gráfica se llena sola: cada día que uses la app se guarda tu patrimonio.')}
    </div>

    <div class="card">
      <div class="card-title-row" style="flex-wrap:wrap; gap:8px;">
        <div class="card-title">Distribución Visual</div>
        <div style="display:flex; gap:6px;">
          <button class="period-pill ${selectedChartMode === 'expenses' ? 'active' : ''}" onclick="setChartMode('expenses')">Gastos</button>
          <button class="period-pill ${selectedChartMode === 'income' ? 'active' : ''}" onclick="setChartMode('income')">Ingresos</button>
          <button class="period-pill ${selectedChartMode === 'portfolio' ? 'active' : ''}" onclick="setChartMode('portfolio')">Activos</button>
        </div>
      </div>
      ${selectedChartMode !== 'portfolio' ? `
        <div class="period-pills-row">
          <button class="period-pill ${currentPeriod === 'month' ? 'active' : ''}" onclick="setPeriod('month')">Este Mes</button>
          <button class="period-pill ${currentPeriod === 'year' ? 'active' : ''}" onclick="setPeriod('year')">Este Año</button>
          <button class="period-pill ${currentPeriod === 'all' ? 'active' : ''}" onclick="setPeriod('all')">Todo</button>
        </div>` : ''}
      ${renderDonutChart(chartItems, chartTitle, chartTotal)}
      <div class="category-list">
        ${chartItems.length === 0 ? `<div class="empty-state">Sin datos en este periodo.</div>` : chartItems.map(item => `
          <div class="category-row">
            <div class="category-left">
              <span class="cat-dot" style="background:${item.color};"></span>
              <span class="cat-name">${item.icon || '📌'} ${esc(item.name)}</span>
            </div>
            <div class="category-right">
              <span class="cat-pct">${num(item.pct).toFixed(1)}%</span>
              <span class="cat-amt">${fmtMxn(item.val)}</span>
            </div>
          </div>`).join('')}
      </div>
    </div>`;
}

function renderTaxCard(bank, cash) {
  if (!S.settings.taxEnabled) {
    return `
      <div class="alert-box info" style="margin-bottom:18px;">
        <span>🏛️</span>
        <span><b>Apartado de impuestos:</b> actívalo para saber cuánto de tus ingresos debes reservar para el SAT y cuánto dinero tienes realmente disponible.</span>
        <button class="mini-btn" onclick="setTab('data')">Activar</button>
      </div>`;
  }
  const tax = getTaxStats();
  const liquid = bank.debitBal + cash.bal;
  const realAvail = liquid - tax.pending - bank.creditDebt;
  return `
    <div class="card">
      <div class="card-title-row">
        <div class="card-title">🏛️ Impuestos ${tax.year} · Apartado ${num(S.settings.taxRate)}%</div>
        <button class="period-pill" onclick="openTxModal('out', '${TAX_PAY_CATEGORY}')">Registrar pago SAT</button>
      </div>
      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-lbl">Apartado este mes</div><div class="kpi-val">${fmtMxn(tax.monthReserved)}</div></div>
        <div class="kpi"><div class="kpi-lbl">Apartado en el año</div><div class="kpi-val">${fmtMxn(tax.reserved)}</div><div class="kpi-sub">Pagado al SAT: ${fmtMxn(tax.paid)}</div></div>
        <div class="kpi"><div class="kpi-lbl">Pendiente por pagar</div><div class="kpi-val" style="color:var(--warning);">${fmtMxn(tax.pending)}</div></div>
        <div class="kpi"><div class="kpi-lbl">Disponible real</div><div class="kpi-val" style="color:${realAvail >= 0 ? 'var(--income)' : 'var(--expense)'};">${fmtMxn(realAvail)}</div><div class="kpi-sub">Cuentas + efectivo − impuestos − deuda de crédito</div></div>
      </div>
    </div>`;
}

function renderMonthlyReport() {
  if (!reportMonth) reportMonth = thisMonth();
  const cur = monthSummary(reportMonth);
  const prev = monthSummary(shiftMonth(reportMonth, -1));
  const chg = (a, b) => b > 0 ? ((a - b) / b) * 100 : null;
  const incChg = chg(cur.income, prev.income);
  const expChg = chg(cur.expense, prev.expense);
  const chgHtml = (v, goodUp) => v === null ? '<span class="kpi-sub">Sin datos del mes anterior</span>'
    : `<span class="kpi-sub" style="color:${(v >= 0) === goodUp ? 'var(--income)' : 'var(--expense)'};">${v >= 0 ? '▲' : '▼'} ${Math.abs(v).toFixed(1)}% vs mes anterior</span>`;

  return `
    <div class="card">
      <div class="card-title-row" style="flex-wrap:wrap; gap:8px;">
        <div class="card-title">🗓️ Reporte Mensual</div>
        <div class="month-nav">
          <button class="mini-btn" onclick="shiftReportMonth(-1)" aria-label="Mes anterior">‹</button>
          <span>${fmtMonth(reportMonth)}</span>
          <button class="mini-btn" onclick="shiftReportMonth(1)" aria-label="Mes siguiente" ${reportMonth >= thisMonth() ? 'disabled' : ''}>›</button>
        </div>
      </div>
      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-lbl">Ingresos</div><div class="kpi-val" style="color:var(--income);">${fmtMxn(cur.income)}</div>${chgHtml(incChg, true)}</div>
        <div class="kpi"><div class="kpi-lbl">Gastos</div><div class="kpi-val" style="color:var(--expense);">${fmtMxn(cur.expense)}</div>${chgHtml(expChg, false)}</div>
        <div class="kpi"><div class="kpi-lbl">Ahorro del mes</div><div class="kpi-val" style="color:${cur.net >= 0 ? 'var(--income)' : 'var(--expense)'};">${fmtMxn(cur.net)}</div><span class="kpi-sub">Tasa de ahorro: ${cur.rate.toFixed(1)}%</span></div>
      </div>
      ${cur.top.length ? `
        <div style="margin-top:14px; font-size:12px; font-weight:800; color:var(--text-muted); text-transform:uppercase;">Donde más gastaste</div>
        <div class="category-list" style="margin-top:6px;">
          ${cur.top.map(([name, val]) => {
            const info = catInfo(name);
            return `<div class="category-row"><div class="category-left"><span class="cat-dot" style="background:${info.color};"></span><span class="cat-name">${info.icon} ${esc(name)}</span></div><div class="category-right"><span class="cat-pct">${cur.expense > 0 ? (val / cur.expense * 100).toFixed(1) : 0}%</span><span class="cat-amt">${fmtMxn(val)}</span></div></div>`;
          }).join('')}
        </div>` : ''}
    </div>`;
}

// ---------- Banco: vista general ----------
function renderBank() {
  const bank = getBankStats();
  // Curva global de cuentas (orden por fecha)
  const cardIds = new Set(S.cards.map(c => c.id));
  let run = S.cards.reduce((a, c) => a + num(c.initial), 0);
  const moves = allMovements().filter(m => m.src === 'tx' || (m.src === 'tr' && (cardIds.has(m.from) || cardIds.has(m.to)))).sort(sortAsc);
  const pts = [run];
  moves.forEach(m => {
    if (m.src === 'tx') run += m.k === 'in' ? m.a : -m.a;
    else run += (cardIds.has(m.to) ? m.a : 0) - (cardIds.has(m.from) ? m.a : 0);
    pts.push(run);
  });
  const ym = thisMonth();
  const monthName = fmtMonth(ym).split(' ')[0];
  let monthIn = 0, monthOut = 0;
  S.tx.forEach(t => { if ((t.d || '').startsWith(ym)) { if (t.k === 'in') monthIn += num(t.a); else monthOut += num(t.a); } });

  return `
    <div class="cards-summary-box">
      <div class="card-title-row" style="flex-wrap:wrap; gap:8px;">
        <div class="card-title">🏦 Resumen de Cuentas & Tarjetas</div>
        <button class="period-pill active" onclick="openAddCardModal()" style="background:var(--primary); color:white;">+ Nueva Tarjeta / Cuenta</button>
      </div>
      <div class="hero-label">Saldo total (débito − deuda de crédito)</div>
      <div class="hero-value">${fmtMxn(bank.bal)}</div>
      <div class="hero-badge-row">
        <span class="pill ${bank.pct >= 0 ? 'up' : 'dn'}">${fmtPct(bank.pct)} vs saldos iniciales</span>
        <span class="pill neutral">${S.cards.length} ${S.cards.length === 1 ? 'cuenta' : 'cuentas'}</span>
        ${bank.creditDebt > 0 ? `<span class="pill dn">💳 Deuda: ${fmtMxn(bank.creditDebt)}</span>` : ''}
      </div>
      <div class="breakdown-grid">
        <div class="breakdown-item"><div class="breakdown-header" style="color:var(--income);">▲ Ingresos de ${esc(monthName)}</div><div class="breakdown-amt" style="color:var(--income);">+${fmtMxn(monthIn)}</div></div>
        <div class="breakdown-item"><div class="breakdown-header" style="color:var(--expense);">▼ Gastos de ${esc(monthName)}</div><div class="breakdown-amt" style="color:var(--expense);">-${fmtMxn(monthOut)}</div></div>
      </div>
    </div>

    <div class="quick-flow-bar desk-only" style="grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));">
      <button class="flow-btn income-btn" onclick="openTxModal('in')"><span class="flow-icon-circle" style="color:var(--income);">＋</span><span>Ingreso</span></button>
      <button class="flow-btn expense-btn" onclick="openTxModal('out')"><span class="flow-icon-circle" style="color:var(--expense);">−</span><span>Gasto</span></button>
      <button class="flow-btn" onclick="openTransferModal()" style="border-color:var(--usd-border); background:var(--usd-bg); color:var(--usd-color);"><span class="flow-icon-circle" style="color:var(--usd-color);">⇄</span><span>Transferir</span></button>
    </div>

    <div class="card">
      <div class="card-title-row" style="flex-wrap:wrap; gap:6px;">
        <div class="card-title">Tus Tarjetas & Cuentas (${S.cards.length})</div>
        <span style="font-size:12px; color:var(--text-muted); font-weight:700;">Toca una tarjeta para ver su detalle</span>
      </div>
      ${S.cards.length === 0 ? `
        <div class="empty-state">
          <div class="empty-icon">💳</div>
          <p>No tienes tarjetas agregadas todavía.</p>
          <button class="btn-submit" onclick="openAddCardModal()" style="max-width:240px; margin:14px auto 0;">+ Agregar mi primera tarjeta</button>
        </div>` : `
        <div class="cards-grid">
          ${S.cards.map(card => {
            const st = getCardStats(card.id);
            const credit = st.isCredit;
            const used = credit && num(card.limit) > 0 ? Math.min(100, st.debt / num(card.limit) * 100) : 0;
            return `
              <div class="bank-card-item card-theme-${esc(card.color)}" onclick="enterCardDetail('${card.id}')" role="button" tabindex="0" aria-label="Ver ${esc(card.name)}">
                <div class="card-top-row">
                  <div class="card-name-title"><span>${credit ? '💳' : '🏦'}</span><span>${esc(card.name)}</span></div>
                  <span class="credit-badge">${credit ? 'Crédito' : 'Débito'}</span>
                </div>
                <div class="card-mid-balance">
                  <div class="card-bal-label">${credit ? 'Deuda actual' : 'Saldo actual'}</div>
                  <div class="card-bal-val">${credit ? fmtMxn(st.debt) : fmtMxn(st.bal)}</div>
                  ${credit && num(card.limit) > 0 ? `<div class="card-progress"><span style="width:${used}%"></span></div>` : ''}
                </div>
                <div class="card-bottom-row">
                  <span>${credit
                    ? (num(card.limit) > 0 ? `Disponible: ${fmtShort(num(card.limit) - st.debt)}` : 'Sin límite registrado')
                    : `Ingresos: +${fmtShort(st.in)}`}</span>
                  <span class="card-enter-badge">${credit && card.payDay ? `Pago: ${fmtDate(nextDayOfMonth(card.payDay))}` : 'Ver detalle ➔'}</span>
                </div>
              </div>`;
          }).join('')}
        </div>`}
    </div>

    ${renderMovementSection('all', null, 'Movimientos')}

    <div class="card">
      <div class="card-title-row"><div class="card-title">Evolución del Balance Combinado</div></div>
      ${renderAreaChart(pts)}
    </div>`;
}

// ---------- Banco: detalle de tarjeta ----------
function renderCardDetail() {
  const st = getCardStats(selectedBankCardId);
  const card = st.card;
  if (!card) { selectedBankCardId = null; return renderBank(); }
  const credit = st.isCredit;

  const moves = allMovements().filter(m => touchesAcct(m, card.id)).sort(sortAsc);
  let run = num(card.initial);
  const pts = [credit ? -run : run];
  moves.forEach(m => { run += signedFor(m, card.id); pts.push(credit ? -run : run); });
  const limit = num(card.limit);
  const used = credit && limit > 0 ? Math.min(100, st.debt / limit * 100) : 0;

  return `
    <button class="back-nav-btn" onclick="exitCardDetail()">← Volver a Todas las Tarjetas</button>

    <div class="card-detail-header-card card-theme-${esc(card.color)}">
      <div class="card-top-row" style="flex-wrap:wrap; gap:8px;">
        <div class="card-name-title"><span class="card-chip-icon">${credit ? '💳' : '🏦'}</span><span>${esc(card.name)}</span><span class="credit-badge">${credit ? 'Crédito' : 'Débito'}</span></div>
        <div style="display:flex; gap:6px;">
          <button class="period-pill active" onclick="openEditCardModal('${card.id}')" style="background:rgba(255,255,255,0.25); color:white; border:none;">✏️ Editar</button>
          <button class="period-pill" onclick="deleteCard('${card.id}')" style="background:rgba(0,0,0,0.25); color:white;" aria-label="Eliminar tarjeta">🗑️</button>
        </div>
      </div>
      <div class="card-mid-balance">
        <div class="card-bal-label">${credit ? 'Deuda actual' : 'Saldo disponible'}</div>
        <div class="card-bal-val">${credit ? fmtMxn(st.debt) : fmtMxn(st.bal)}</div>
        ${credit && limit > 0 ? `<div class="card-progress"><span style="width:${used}%"></span></div>` : ''}
      </div>
      <div class="card-bottom-row" style="margin-top:14px; padding-top:12px; border-top:1px solid rgba(255,255,255,0.2); flex-wrap:wrap; gap:6px;">
        ${credit ? `
          <div>Límite: <b>${limit > 0 ? fmtMxn(limit) : '—'}</b> · Disponible: <b>${limit > 0 ? fmtMxn(limit - st.debt) : '—'}</b></div>
          <div>Corte: <b>${card.cutDay ? 'día ' + card.cutDay : '—'}</b> · Pago: <b>${card.payDay ? fmtDate(nextDayOfMonth(card.payDay)) : '—'}</b></div>
        ` : `
          <div>Saldo inicial: <b>${fmtMxn(card.initial)}</b></div>
          <div>Rendimiento: <b>${fmtPct(st.pct)}</b></div>
        `}
      </div>
    </div>

    <div class="quick-flow-bar" style="grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));">
      <button class="flow-btn income-btn" onclick="openTxModalForCard('in', '${card.id}')"><span class="flow-icon-circle" style="color:var(--income);">＋</span><span>${credit ? 'Abono / Reembolso' : 'Ingreso'}</span></button>
      <button class="flow-btn expense-btn" onclick="openTxModalForCard('out', '${card.id}')"><span class="flow-icon-circle" style="color:var(--expense);">−</span><span>${credit ? 'Compra' : 'Gasto'}</span></button>
      <button class="flow-btn" onclick="${credit ? `openTransferModal(null, '${card.id}')` : `openTransferModal('${card.id}')`}" style="border-color:var(--usd-border); background:var(--usd-bg); color:var(--usd-color);"><span class="flow-icon-circle" style="color:var(--usd-color);">⇄</span><span>${credit ? 'Pagar Tarjeta' : 'Transferir'}</span></button>
    </div>

    <div class="card">
      <div class="card-title-row"><div class="card-title">Flujo de ${esc(card.name)}</div></div>
      <div class="breakdown-grid" style="margin-top:0; padding-top:0; border-top:none;">
        <div class="breakdown-item"><div class="breakdown-header" style="color:var(--income);">▲ ${credit ? 'Pagos y abonos' : 'Ingresos'}</div><div class="breakdown-amt" style="color:var(--income);">+${fmtMxn(st.in)}</div></div>
        <div class="breakdown-item"><div class="breakdown-header" style="color:var(--expense);">▼ ${credit ? 'Cargos' : 'Gastos'}</div><div class="breakdown-amt" style="color:var(--expense);">-${fmtMxn(st.out)}</div></div>
      </div>
      <div style="margin-top:20px;">
        <div style="font-size:12px; font-weight:800; color:var(--text-muted); text-transform:uppercase; margin-bottom:6px;">${credit ? 'Evolución de la deuda' : 'Evolución del saldo'}</div>
        ${renderAreaChart(pts, credit ? 'var(--expense)' : 'var(--primary)')}
      </div>
    </div>

    ${renderMovementSection(card.id, card.id, `Movimientos en ${card.name}`)}`;
}

// ---------- Efectivo ----------
function renderCash() {
  const cash = getCashStats();
  return `
    <div class="hero-card" style="margin-bottom:18px;">
      <div class="hero-label">Dinero en Efectivo en Mano</div>
      <div class="hero-value" style="color:${cash.bal < 0 ? 'var(--expense)' : 'var(--primary)'};">${fmtMxn(cash.bal)}</div>
      <div class="hero-badge-row">
        <span class="pill up">▲ Entradas: +${fmtMxn(cash.in)}</span>
        <span class="pill dn">▼ Salidas: -${fmtMxn(cash.out)}</span>
        ${cash.tr ? `<span class="pill usd-pill">⇄ Transferencias: ${cash.tr >= 0 ? '+' : ''}${fmtMxn(cash.tr)}</span>` : ''}
      </div>
      <div style="font-size:12.5px; color:var(--text-muted); margin-top:12px; font-weight:600;">💡 Este saldo se suma en tiempo real a tu <b>Patrimonio Neto Total</b>.</div>
    </div>

    <div class="quick-flow-bar" style="grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); margin-bottom:18px;">
      <button class="flow-btn income-btn" onclick="openCashModal('in')"><span class="flow-icon-circle" style="color:var(--income);">＋</span><span>Agregar</span></button>
      <button class="flow-btn expense-btn" onclick="openCashModal('out')"><span class="flow-icon-circle" style="color:var(--expense);">−</span><span>Gastar</span></button>
      <button class="flow-btn" onclick="openTransferModal(null, 'cash')" style="border-color:var(--usd-border); background:var(--usd-bg); color:var(--usd-color);"><span class="flow-icon-circle" style="color:var(--usd-color);">⇄</span><span>Retiro de cajero</span></button>
      <button class="flow-btn" onclick="openCashModal('set')" style="border-color:var(--card-border); background:var(--surface-subtle); color:var(--text-main);"><span class="flow-icon-circle">✏️</span><span>Ajustar Saldo</span></button>
    </div>

    ${renderMovementSection('cash', 'cash', 'Movimientos de Efectivo')}`;
}

// ---------- Lista de movimientos con filtros ----------
function getFilter(key) {
  if (!filters[key]) filters[key] = { q: '', type: 'all', acct: 'all', cat: 'all', month: '', limit: FIRST_PAGE, open: false };
  return filters[key];
}
const FIRST_PAGE = 15;
const activeFilterCount = f => (f.type !== 'all') + (f.acct !== 'all') + (f.cat !== 'all') + !!f.month;
function toggleFilters(key) {
  const f = getFilter(key);
  f.open = !f.open;
  const el = $('fbar_' + safeKey(key));
  if (el) el.classList.toggle('hidden', !f.open);
  const b = $('fbtn_' + safeKey(key));
  if (b) b.setAttribute('aria-expanded', f.open);
}
const safeKey = key => String(key).replace(/[^a-zA-Z0-9_-]/g, '_');

function filteredMovements(key, fixedAcct) {
  const f = getFilter(key);
  const q = f.q.trim().toLowerCase();
  return allMovements().filter(m => {
    if (fixedAcct && !touchesAcct(m, fixedAcct)) return false;
    if (!fixedAcct && f.acct !== 'all' && !touchesAcct(m, f.acct)) return false;
    if (f.type !== 'all' && m.k !== f.type) return false;
    if (f.cat !== 'all' && m.c !== f.cat) return false;
    if (f.month && !(m.d || '').startsWith(f.month)) return false;
    if (q) {
      const hay = [m.n, m.c, m.src === 'tr' ? accountName(m.from) + ' ' + accountName(m.to) : accountName(m.acct), String(m.a)].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort(sortDesc);
}

function renderMovementSection(key, fixedAcct, title) {
  const f = getFilter(key);
  const sk = safeKey(key);
  const allCats = [...new Set(allMovements().map(m => m.c).filter(Boolean))].sort();
  const addBtn = fixedAcct === 'cash'
    ? `<button class="period-pill active" onclick="openCashModal('in')">+ Registrar</button>`
    : `<button class="period-pill active ${fixedAcct ? '' : 'desk-only'}" onclick="${fixedAcct ? `openTxModalForCard('in', '${fixedAcct}')` : `openTxModal('in')`}">+ Agregar</button>`;
  return `
    <div class="card">
      <div class="card-title-row">
        <div class="card-title">${esc(title)}</div>
        ${addBtn}
      </div>
      <div class="filter-top">
        <input type="search" class="input-field filter-search" placeholder="🔎 Buscar movimientos" value="${esc(f.q)}" oninput="updateFilter('${key}', 'q', this.value, ${fixedAcct ? `'${fixedAcct}'` : 'null'})" aria-label="Buscar movimientos">
        <button type="button" class="filter-toggle" id="fbtn_${sk}" onclick="toggleFilters('${key}')" aria-expanded="${!!f.open}" aria-controls="fbar_${sk}">${filterBtnLabel(f)}</button>
      </div>
      <div class="filter-bar ${f.open ? '' : 'hidden'}" id="fbar_${sk}">
        <select class="select-field" onchange="updateFilter('${key}', 'type', this.value, ${fixedAcct ? `'${fixedAcct}'` : 'null'})" aria-label="Tipo">
          <option value="all" ${f.type === 'all' ? 'selected' : ''}>Todos los tipos</option>
          <option value="in" ${f.type === 'in' ? 'selected' : ''}>Ingresos</option>
          <option value="out" ${f.type === 'out' ? 'selected' : ''}>Gastos</option>
          <option value="tr" ${f.type === 'tr' ? 'selected' : ''}>Transferencias</option>
        </select>
        <input type="month" class="input-field" value="${esc(f.month)}" onchange="updateFilter('${key}', 'month', this.value, ${fixedAcct ? `'${fixedAcct}'` : 'null'})" aria-label="Mes">
        ${!fixedAcct ? `
          <select class="select-field" onchange="updateFilter('${key}', 'acct', this.value, null)" aria-label="Cuenta">
            <option value="all">Todas las cuentas</option>
            ${accountOptionsHtml(f.acct, { cash: true, gbm: true })}
          </select>` : ''}
        <select class="select-field" onchange="updateFilter('${key}', 'cat', this.value, ${fixedAcct ? `'${fixedAcct}'` : 'null'})" aria-label="Categoría">
          <option value="all">Todas las categorías</option>
          ${allCats.map(c => `<option value="${esc(c)}" ${f.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
      </div>
      <div id="mvlist_${sk}">${renderMovementItems(key, fixedAcct)}</div>
    </div>`;
}

function filterBtnLabel(f) {
  const n = activeFilterCount(f);
  return n ? `Filtros (${n})` : 'Filtrar';
}

function renderMovementItems(key, fixedAcct) {
  const f = getFilter(key);
  const list = filteredMovements(key, fixedAcct);
  if (!list.length) {
    const any = f.q || f.type !== 'all' || f.acct !== 'all' || f.cat !== 'all' || f.month;
    return `<div class="empty-state"><div class="empty-icon">📝</div>${any ? 'Ningún movimiento coincide con los filtros.' : 'No hay movimientos registrados aún.'}</div>`;
  }
  let inSum = 0, outSum = 0;
  list.forEach(m => {
    if (m.src === 'tr') { if (fixedAcct) { const s = signedFor(m, fixedAcct); if (s > 0) inSum += s; else outSum -= s; } }
    else if (m.k === 'in') inSum += m.a; else outSum += m.a;
  });
  const shown = list.slice(0, f.limit);
  // Agrupar por día: un encabezado ("Hoy", "Ayer", "sáb 28 nov") en lugar de repetir la fecha en cada fila
  let html = '', lastDay = null;
  shown.forEach(m => {
    if (m.d !== lastDay) {
      if (lastDay !== null) html += '</div>';
      html += `<div class="tx-day">${esc(dayLabel(m.d))}</div><div class="tx-group">`;
      lastDay = m.d;
    }
    html += movementItemHtml(m, fixedAcct);
  });
  if (lastDay !== null) html += '</div>';
  return `
    <div class="filter-summary">${list.length} movimiento(s) · Entradas +${fmtAmt(inSum)} · Salidas -${fmtAmt(outSum)}</div>
    <div class="tx-list">${html}</div>
    ${list.length > shown.length ? `<button class="btn-secondary" onclick="showMore('${key}', ${fixedAcct ? `'${fixedAcct}'` : 'null'})">Ver más (${list.length - shown.length} restantes)</button>` : ''}`;
}

// "Hoy", "Ayer", "sáb 28 nov" (con año si no es el actual)
function dayLabel(d) {
  if (!d) return 'Sin fecha';
  const t = today();
  if (d === t) return 'Hoy';
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (d === iso(y)) return 'Ayer';
  const opts = { weekday: 'short', day: 'numeric', month: 'short' };
  if (d.substring(0, 4) !== t.substring(0, 4)) opts.year = 'numeric';
  const txt = parseIso(d).toLocaleDateString('es-MX', opts).replace(',', '');
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}

// Una fila compacta: tocarla abre la edición (ahí está el botón Eliminar)
function movementItemHtml(m, fixedAcct) {
  if (m.src === 'tr') {
    const signed = fixedAcct ? signedFor(m, fixedAcct) : null;
    return `
      <button type="button" class="tx-item" onclick="openTransferModal(null, null, '${m.id}')">
        <span class="tx-icon-badge tr" aria-hidden="true">⇄</span>
        <span class="tx-body">
          <span class="tx-title">${esc(m.n || 'Transferencia')}</span>
          <span class="tx-meta">${esc(accountName(m.from))} → ${esc(accountName(m.to))}</span>
        </span>
        <span class="tx-amount tr">${signed === null ? '' : signed >= 0 ? '+' : '-'}${fmtAmt(m.a)}</span>
      </button>`;
  }
  const isIn = m.k === 'in';
  const meta = [m.c ? esc(m.c) : '', !fixedAcct ? esc(accountName(m.acct)) : ''].filter(Boolean).join(' · ');
  const badges = (m.rec ? ' 🔁' : '') + (m.inv ? ' 🧾' : '');
  return `
    <button type="button" class="tx-item" onclick="openEditMovement('${m.src}', '${m.id}')">
      <span class="tx-icon-badge ${isIn ? 'in' : 'out'}" aria-hidden="true">${catInfo(m.c).icon}</span>
      <span class="tx-body">
        <span class="tx-title">${esc(m.n || m.c || (isIn ? 'Ingreso' : 'Gasto'))}${badges}</span>
        <span class="tx-meta">${meta}${isIn && m.tax > 0 ? ` · <span class="tx-tax">Imp. ${m.tax}%</span>` : ''}</span>
      </span>
      <span class="tx-amount ${isIn ? 'in' : 'out'}">${isIn ? '+' : '-'}${fmtAmt(m.a)}</span>
    </button>`;
}

function updateFilter(key, field, value, fixedAcct) {
  const f = getFilter(key);
  f[field] = value;
  f.limit = (f.q || activeFilterCount(f)) ? 50 : FIRST_PAGE;
  const b = $('fbtn_' + safeKey(key));
  if (b) b.innerHTML = filterBtnLabel(f);
  const el = $('mvlist_' + safeKey(key));
  if (el) el.innerHTML = renderMovementItems(key, fixedAcct);
}
function showMore(key, fixedAcct) {
  getFilter(key).limit += 50;
  const el = $('mvlist_' + safeKey(key));
  if (el) el.innerHTML = renderMovementItems(key, fixedAcct);
}

// ---------- GBM ----------
function renderGbm() {
  if (S.invested === null) {
    return `
      <div class="lock-screen" style="max-width:540px; margin:20px auto;">
        <div class="lock-badge-icon">💰</div>
        <h1 style="font-size:24px;">¿Cuánto dinero has invertido en GBM?</h1>
        <p>Ingresa el <b>capital total en Pesos (MXN)</b> que has depositado a GBM desde que empezaste (sin contar ganancias).</p>
        <div style="max-width:340px; margin:0 auto; text-align:left;">
          <label class="form-label" for="initInvestedInput">Total depositado de tu bolsillo ($ MXN):</label>
          <input id="initInvestedInput" class="input-field" type="number" inputmode="decimal" min="0" step="any" placeholder="Ej. 50000" style="margin-bottom:12px;">
          <button class="btn-submit" onclick="setInitialInvested()">Guardar y Continuar al Portafolio 🚀</button>
          <button class="btn-secondary" style="margin-top:8px;" onclick="setInitialInvested(0)">Aún no invierto, empezar en $0</button>
        </div>
      </div>`;
  }

  const g = getGbmStats();
  const us = S.stocks.filter(s => s.c === 'USD');
  const mx = S.stocks.filter(s => s.c === 'MXN');
  const bars = S.stocks.filter(s => stockQty(s) > 0).map(s => {
    const avg = stockAvg(s);
    return { l: `${s.t} (${s.c})`, v: avg > 0 ? ((num(s.p) - avg) / avg) * 100 : 0 };
  });

  const section = (list, cur) => {
    const isUsd = cur === 'USD';
    return `
      <div class="card" style="border-top: 4px solid var(${isUsd ? '--usd-color' : '--mxn-color'});">
        <div class="card-title-row" style="flex-wrap:wrap; gap:8px;">
          <div>
            <div class="card-title" style="color:var(${isUsd ? '--usd-color' : '--mxn-color'});">${isUsd ? '🇺🇸 Mercado EE.UU. (USD → MXN)' : '🇲🇽 Mercado Mexicano (BMV / MXN)'}</div>
            <div style="font-size:12.5px; color:var(--text-muted); margin-top:3px;">
              ${isUsd
                ? `Costo: <b>${fmtUsd(g.usInvestedUsd)}</b> (≈ ${fmtMxn(g.usInvestedInMxn)}) · Ganancia: <b style="color:${g.usGainUsd >= 0 ? 'var(--income)' : 'var(--expense)'}">${fmtUsd(g.usGainUsd)}</b> (${fmtPct(g.usGainPct)})`
                : `Costo: <b>${fmtMxn(g.mxInvestedMxn)}</b> · Ganancia: <b style="color:${g.mxGainMxn >= 0 ? 'var(--income)' : 'var(--expense)'}">${fmtMxn(g.mxGainMxn)}</b> (${fmtPct(g.mxGainPct)})`}
            </div>
          </div>
          <button class="period-pill active" onclick="openStockModal('${cur}')" style="background:var(${isUsd ? '--usd-color' : '--mxn-color'}); color:white;">+ Comprar ${cur}</button>
        </div>
        ${list.length === 0 ? `<div class="empty-state">No tienes acciones ${isUsd ? 'de EE.UU.' : 'mexicanas'} registradas aún.</div>` : `
          <div class="stock-grid">${list.map(stockCardHtml).join('')}</div>`}
      </div>`;
  };

  return `
    <div class="hero-card" style="margin-bottom:18px;">
      <div class="hero-label">Valor Total de la Cuenta GBM (MXN)</div>
      <div class="hero-value">${fmtMxn(g.totalPortfolioValMxn)}</div>
      <div class="hero-badge-row">
        <span class="pill ${g.totalGainMxn >= 0 ? 'up' : 'dn'}">${g.totalGainMxn >= 0 ? '▲ Rendimiento' : '▼ Pérdida'} ${fmtMxn(g.totalGainMxn)} (${fmtPct(g.totalGainPct)})</span>
        <span class="pill neutral">Depositado: <b>&nbsp;${fmtMxn(g.totalInvestedMxn)}</b></span>
      </div>
      <div class="breakdown-grid" style="grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));">
        <div class="breakdown-item" onclick="setGbmMarketView('usd')" role="button" tabindex="0">
          <div class="breakdown-header" style="color:var(--usd-color);">🇺🇸 Acciones EE.UU.</div>
          <div class="breakdown-amt">${fmtMxn(g.usCurrentValInMxn)}</div>
          <span style="font-size:12px; color:var(--text-muted); font-weight:700;">≈ ${fmtUsd(g.usCurrentValUsd)}</span>
        </div>
        <div class="breakdown-item" onclick="setGbmMarketView('mxn')" role="button" tabindex="0">
          <div class="breakdown-header" style="color:var(--mxn-color);">🇲🇽 Acciones México</div>
          <div class="breakdown-amt">${fmtMxn(g.mxCurrentValMxn)}</div>
          <span style="font-size:12px; color:${g.mxGainMxn >= 0 ? 'var(--income)' : 'var(--expense)'}; font-weight:700;">${fmtPct(g.mxGainPct)}</span>
        </div>
        <div class="breakdown-item" onclick="openLiquidAdjust()" role="button" tabindex="0">
          <div class="breakdown-header" style="color:var(--warning);">💵 Saldo líquido</div>
          <div class="breakdown-amt" style="color:${g.liquid < 0 ? 'var(--expense)' : 'var(--text-main)'};">${fmtMxn(g.liquid)}</div>
          <span style="font-size:12px; color:var(--text-muted); font-weight:700;">Sin invertir · toca para ajustar</span>
        </div>
      </div>
    </div>

    <div class="quick-flow-bar" style="grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); margin-bottom:18px;">
      <button class="flow-btn income-btn" onclick="openGbmCapitalModal('deposit')"><span class="flow-icon-circle" style="color:var(--income);">＋</span><span>📥 Depositar</span></button>
      <button class="flow-btn expense-btn" onclick="openGbmCapitalModal('withdraw')"><span class="flow-icon-circle" style="color:var(--expense);">−</span><span>📤 Retirar</span></button>
      <button class="flow-btn" onclick="openDividendModal()" style="border-color:var(--usd-border); background:var(--usd-bg); color:var(--usd-color);"><span class="flow-icon-circle" style="color:var(--usd-color);">💰</span><span>Dividendo</span></button>
    </div>

    <div class="card">
      <div class="card-title-row" style="flex-wrap:wrap; gap:8px;">
        <div class="card-title">💰 Tu Capital vs Ganancias</div>
        <button class="period-pill" onclick="openGbmCapitalModal('set')">✏️ Ajustar capital</button>
      </div>
      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-lbl">Capital depositado</div><div class="kpi-val">${fmtMxn(g.totalInvestedMxn)}</div></div>
        <div class="kpi"><div class="kpi-lbl">Ganancia total</div><div class="kpi-val" style="color:${g.totalGainMxn >= 0 ? 'var(--income)' : 'var(--expense)'};">${g.totalGainMxn >= 0 ? '+' : ''}${fmtMxn(g.totalGainMxn)}</div><div class="kpi-sub">${fmtPct(g.totalGainPct)} sobre lo depositado</div></div>
        <div class="kpi"><div class="kpi-lbl">Dividendos cobrados</div><div class="kpi-val" style="color:var(--income);">${fmtMxn(g.dividendsMxn)}</div></div>
        <div class="kpi"><div class="kpi-lbl">Ganancia realizada (ventas)</div><div class="kpi-val" style="color:${g.realizedMxn >= 0 ? 'var(--income)' : 'var(--expense)'};">${fmtMxn(g.realizedMxn)}</div></div>
      </div>
    </div>

    ${renderMarketCard()}

    <div class="exchange-rate-card">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div style="font-size:14px; font-weight:800; color:var(--usd-color);">💱 Tipo de Cambio USD / MXN</div>
        <span class="pill neutral" style="font-size:11px;">Actualizado: ${fmtDate(S.fxd)}</span>
      </div>
      <div class="fx-input-row">
        <label for="fxInput" style="font-weight:800; font-size:15px;">1 USD =</label>
        <input id="fxInput" type="number" inputmode="decimal" step="any" min="0.0001" value="${num(S.fx)}" class="stock-price-input" style="width:110px; font-size:15px;" onchange="updateFxRate(this.value)">
        <span style="font-weight:800; font-size:15px;">MXN</span>
        <button class="mini-btn" id="fxAutoBtn" onclick="refreshFx(false)">🔄 Actualizar automático</button>
      </div>
      <div style="font-size:12px; color:var(--text-muted); margin-top:6px;">💡 Se actualiza solo una vez al día al abrir la app (puedes desactivarlo en Ajustes). Fuente: Banco Central Europeo vía Frankfurter.</div>
    </div>

    <div class="market-subtabs">
      <button class="market-subtab-btn ${gbmMarketView === 'all' ? 'active' : ''}" onclick="setGbmMarketView('all')">🌐 Todos</button>
      <button class="market-subtab-btn ${gbmMarketView === 'usd' ? 'active' : ''}" onclick="setGbmMarketView('usd')">🇺🇸 EE.UU. (${us.length})</button>
      <button class="market-subtab-btn ${gbmMarketView === 'mxn' ? 'active' : ''}" onclick="setGbmMarketView('mxn')">🇲🇽 México (${mx.length})</button>
    </div>

    ${gbmMarketView !== 'mxn' ? section(us, 'USD') : ''}
    ${gbmMarketView !== 'usd' ? section(mx, 'MXN') : ''}

    <div class="card">
      <div class="card-title-row"><div class="card-title">📊 Rendimiento vs Precio Promedio de Compra</div></div>
      ${renderBarPerformance(bars)}
    </div>

    <div class="card">
      <div class="card-title-row">
        <div class="card-title">💰 Dividendos (${S.dividends.length})</div>
        <button class="period-pill active" onclick="openDividendModal()">+ Registrar</button>
      </div>
      ${S.dividends.length === 0 ? `<div class="empty-state">Aún no registras dividendos.</div>` : `
        <div style="overflow-x:auto;">
          <table class="history-table">
            <thead><tr><th>Fecha</th><th>Ticker</th><th>Monto</th><th>En MXN</th><th></th></tr></thead>
            <tbody>
              ${S.dividends.slice().sort((a, b) => (b.d || '').localeCompare(a.d || '')).map(d => `
                <tr>
                  <td>${fmtDate(d.d)}</td><td><b>${esc(d.t)}</b></td><td>${fmtCur(d.a, d.c)}</td><td>${fmtMxn(d.mxn)}</td>
                  <td style="text-align:right;"><button class="tx-del-btn" onclick="deleteDividend('${d.id}')" aria-label="Eliminar">✕</button></td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`}
    </div>`;
}

function stockCardHtml(s) {
  const isUsd = s.c === 'USD';
  const q = stockQty(s);
  const avg = stockAvg(s);
  const cur = num(s.p);
  const cost = q * avg;
  const val = q * cur;
  const gain = val - cost;
  const gainPct = cost > 0 ? (gain / cost) * 100 : 0;
  const m = fxMult(s.c);
  const realized = s.sales.reduce((a, x) => a + num(x.gain), 0);
  const closed = q <= 0;
  const open = !!expandedStocks[s.id];
  const live = !closed ? livePrices[s.id] : null;
  const link = stocksLink(s);

  return `
    <div class="stock-card ${isUsd ? 'usd-market' : 'mxn-market'} ${closed ? 'closed' : ''}">
      <div class="stock-header" style="flex-wrap:wrap; gap:8px;">
        <div class="stock-ticker">
          <span>${esc(s.t)}</span>
          <span class="pill ${isUsd ? 'usd-pill' : 'mxn-pill'}">${isUsd ? 'USD · EE.UU.' : 'MXN · BMV'}</span>
          ${closed ? '<span class="tag">Posición cerrada</span>' : ''}
        </div>
        <div class="stock-head-icons">
          ${!closed ? `<button class="stock-icon-btn" onclick="openAdjustModal('${s.id}')" aria-label="Ajustar ${esc(s.t)}" title="Ajustar posición">✏️</button>` : ''}
          <button class="stock-icon-btn danger" onclick="deleteStock('${s.id}')" aria-label="Eliminar ${esc(s.t)}" title="Eliminar">🗑️</button>
        </div>
        ${!closed ? `<span class="pill ${gain >= 0 ? 'up' : 'dn'}">${gain >= 0 ? '▲' : '▼'} ${fmtCur(gain, s.c)} (${fmtPct(gainPct)})</span>` : ''}
      </div>

      <div class="stock-body">
        <div class="stock-stat-box">
          <span class="stock-stat-lbl">Valor de mercado</span>
          <span class="stock-stat-val" style="color:var(${isUsd ? '--usd-color' : '--mxn-color'});">${fmtCur(val, s.c)}</span>
          ${isUsd ? `<span style="font-size:11.5px; color:var(--text-muted); font-weight:700;">≈ ${fmtMxn(val * m)}</span>` : ''}
        </div>
        <div class="stock-stat-box">
          <span class="stock-stat-lbl">Costo de compra</span>
          <span class="stock-stat-val">${fmtCur(cost, s.c)}</span>
          ${isUsd ? `<span style="font-size:11.5px; color:var(--text-muted); font-weight:700;">≈ ${fmtMxn(cost * m)}</span>` : ''}
        </div>
        <div class="stock-stat-box">
          <span class="stock-stat-lbl">Títulos · Precio promedio</span>
          <span class="stock-stat-val">${fmtQty(q)} @ ${fmtCur(avg, s.c)}</span>
          ${realized ? `<span style="font-size:11.5px; color:${realized >= 0 ? 'var(--income)' : 'var(--expense)'}; font-weight:700;">Realizado: ${fmtCur(realized, s.c)}</span>` : ''}
        </div>
        <div class="stock-stat-box">
          <label class="stock-stat-lbl" for="price_${s.id}">Precio hoy (${s.c})</label>
          ${live ? `<span class="live-tag" title="${live.stale ? 'Último precio guardado' : 'Precio de Stocks App'}"><span class="live-dot"></span>${live.stale ? 'Guardado' : 'En vivo'}${live.pct != null ? ` · <b style="color:${live.pct >= 0 ? 'var(--income)' : 'var(--expense)'}">${fmtPct(live.pct)}</b> hoy` : ''}</span>` : ''}
          <div class="stock-price-input-wrap">
            <input id="price_${s.id}" type="number" inputmode="decimal" step="any" min="0" value="${cur}" class="stock-price-input" onchange="updateStockPrice('${s.id}', this.value)">
          </div>
        </div>
      </div>

      <div class="stock-actions">
        <button class="mini-btn" onclick="openStockModal('${s.c}', '${s.id}')">＋ Compra</button>
        ${!closed ? `<button class="mini-btn" onclick="openSellModal('${s.id}')">− Vender</button>` : ''}
        <button class="mini-btn" onclick="openDividendModal('${s.id}')">💰 Dividendo</button>
        ${link ? `<a class="mini-btn" href="${esc(link)}" target="_blank" rel="noopener">🔎 Ver en Stocks App</a>` : ''}
        <button class="mini-btn" onclick="toggleStockHistory('${s.id}')">${open ? '▲ Ocultar historial' : '▼ Historial'}</button>
      </div>

      ${open ? `
        <div style="overflow-x:auto;">
          <table class="history-table">
            <thead><tr><th>Compra</th><th>Títulos</th><th>Precio</th><th>Pagado GBM</th><th></th></tr></thead>
            <tbody>
              ${s.lots.length === 0 ? `<tr><td colspan="5">Sin compras abiertas.</td></tr>` : s.lots.map((l, i) => `
                <tr>
                  <td>${l.d ? fmtDate(l.d) : '—'}</td><td>${fmtQty(l.q)}</td><td>${fmtCur(l.b, s.c)}${num(l.fee) ? `<span class="sale-fee">com. ${fmtCur(l.fee, s.c)}</span>` : ''}</td><td>${num(l.paid) ? fmtMxn(l.paid) : '—'}</td>
                  <td style="text-align:right; white-space:nowrap;">
                    <button class="tx-edit-btn" onclick="openStockModal('${s.c}', '${s.id}', ${i})" aria-label="Editar compra">✏️</button>
                    <button class="tx-del-btn" onclick="deleteLot('${s.id}', ${i})" aria-label="Eliminar compra">✕</button>
                  </td>
                </tr>`).join('')}
            </tbody>
          </table>
          ${(s.adj || []).length ? `
            <table class="history-table">
              <thead><tr><th>Ajuste</th><th>Títulos</th><th>Costo total</th></tr></thead>
              <tbody>
                ${s.adj.map(a => `
                  <tr>
                    <td>${fmtDate(a.d)}</td>
                    <td>${fmtQty(a.q0)} → <b>${fmtQty(a.q1)}</b></td>
                    <td>${fmtCur(a.c0, s.c)} → <b>${fmtCur(a.c1, s.c)}</b></td>
                  </tr>`).join('')}
              </tbody>
            </table>` : ''}
          ${s.sales.length ? `
            <table class="history-table">
              <thead><tr><th>Venta</th><th>Títulos</th><th>Precio</th><th>Ganancia</th><th></th></tr></thead>
              <tbody>
                ${s.sales.map(x => `
                  <tr>
                    <td>${fmtDate(x.d)}</td><td>${fmtQty(x.q)}</td><td>${fmtCur(x.price, s.c)}</td>
                    <td style="color:${num(x.gain) >= 0 ? 'var(--income)' : 'var(--expense)'};">${fmtCur(x.gain, s.c)}${num(x.fee) ? `<span class="sale-fee">com. ${fmtCur(x.fee, s.c)}</span>` : ''}</td>
                    <td style="text-align:right;"><button class="tx-del-btn" onclick="deleteSale('${s.id}', '${x.id}')" aria-label="Deshacer venta">✕</button></td>
                  </tr>`).join('')}
              </tbody>
            </table>` : ''}
        </div>` : ''}
    </div>`;
}

// ---------- Planeación ----------
function renderPlan() {
  const t = today();
  const pendingInv = S.invoices.filter(i => i.status !== 'paid').sort((a, b) => (a.due || '').localeCompare(b.due || ''));
  const paidInv = S.invoices.filter(i => i.status === 'paid').sort((a, b) => (b.paidDate || '').localeCompare(a.paidDate || '')).slice(0, 10);
  const pendingTotal = pendingInv.reduce((a, i) => a + num(i.a), 0);
  const overdueTotal = pendingInv.filter(i => i.due < t).reduce((a, i) => a + num(i.a), 0);
  const spent = monthSpentByCategory(thisMonth());
  const budgetTotal = Object.values(S.budgets).reduce((a, b) => a + num(b), 0);
  const budgetSpent = Object.keys(S.budgets).filter(k => num(S.budgets[k]) > 0).reduce((a, k) => a + (spent[k] || 0), 0);

  const freqLbl = { monthly: 'Mensual', biweekly: 'Quincenal', weekly: 'Semanal', yearly: 'Anual' };
  const monthlyEq = r => r.freq === 'weekly' ? r.a * 52 / 12 : r.freq === 'biweekly' ? r.a * 26 / 12 : r.freq === 'yearly' ? r.a / 12 : r.a;
  const recIn = S.recurring.filter(r => r.active && r.k === 'in').reduce((a, r) => a + monthlyEq(r), 0);
  const recOut = S.recurring.filter(r => r.active && r.k === 'out').reduce((a, r) => a + monthlyEq(r), 0);

  return `
    <!-- Cuentas por cobrar -->
    <div class="card">
      <div class="card-title-row" style="flex-wrap:wrap; gap:8px;">
        <div class="card-title">🧾 Cuentas por Cobrar</div>
        <button class="period-pill active" onclick="openInvoiceModal()" style="background:var(--primary); color:white;">+ Nueva Factura</button>
      </div>
      <div class="kpi-grid" style="margin-bottom:14px;">
        <div class="kpi"><div class="kpi-lbl">Por cobrar</div><div class="kpi-val">${fmtMxn(pendingTotal)}</div><div class="kpi-sub">${pendingInv.length} factura(s)</div></div>
        <div class="kpi"><div class="kpi-lbl">Vencido</div><div class="kpi-val" style="color:${overdueTotal > 0 ? 'var(--expense)' : 'var(--text-main)'};">${fmtMxn(overdueTotal)}</div></div>
      </div>
      ${pendingInv.length === 0 ? `<div class="empty-state" style="padding:16px;">No tienes facturas pendientes de cobro. 🎉</div>` : pendingInv.map(i => {
        const days = daysBetween(t, i.due);
        const status = days < 0 ? `<span class="tag bad">Vencida hace ${-days} d</span>` : days <= 3 ? `<span class="tag warn">Vence ${days === 0 ? 'hoy' : `en ${days} d`}</span>` : `<span class="tag">Vence ${fmtDate(i.due)}</span>`;
        return `
          <div class="plan-row">
            <div class="plan-row-top">
              <div>
                <div class="plan-row-title">${esc(i.client)} · ${fmtMxn(i.a)}</div>
                <div class="plan-row-sub">${esc(i.concept || 'Sin concepto')} · Emitida ${fmtDate(i.issued)} · ${accountIcon(i.acct)} ${esc(accountName(i.acct))}</div>
              </div>
              ${status}
            </div>
            <div class="stock-actions">
              <button class="mini-btn" onclick="markInvoicePaid('${i.id}')">✅ Marcar cobrada</button>
              <button class="mini-btn" onclick="openInvoiceModal('${i.id}')">✏️ Editar</button>
              <button class="mini-btn danger" onclick="deleteInvoice('${i.id}')">🗑️</button>
            </div>
          </div>`;
      }).join('')}
      ${paidInv.length ? `
        <details style="margin-top:10px;">
          <summary style="cursor:pointer; font-size:13px; font-weight:800; color:var(--text-muted);">Cobradas recientemente (${paidInv.length})</summary>
          ${paidInv.map(i => `
            <div class="plan-row" style="margin-top:8px;">
              <div class="plan-row-top">
                <div><div class="plan-row-title">${esc(i.client)} · ${fmtMxn(i.a)}</div><div class="plan-row-sub">Cobrada ${fmtDate(i.paidDate)}</div></div>
                <button class="mini-btn" onclick="markInvoiceUnpaid('${i.id}')">↩️ Deshacer cobro</button>
              </div>
            </div>`).join('')}
        </details>` : ''}
    </div>

    <!-- Recurrentes -->
    <div class="card">
      <div class="card-title-row" style="flex-wrap:wrap; gap:8px;">
        <div class="card-title">🔁 Ingresos y Gastos Recurrentes</div>
        <button class="period-pill active" onclick="openRecurringModal()" style="background:var(--primary); color:white;">+ Nuevo</button>
      </div>
      <div class="kpi-grid" style="margin-bottom:14px;">
        <div class="kpi"><div class="kpi-lbl">Ingresos fijos / mes</div><div class="kpi-val" style="color:var(--income);">${fmtMxn(recIn)}</div></div>
        <div class="kpi"><div class="kpi-lbl">Gastos fijos / mes</div><div class="kpi-val" style="color:var(--expense);">${fmtMxn(recOut)}</div></div>
      </div>
      ${S.recurring.length === 0 ? `<div class="empty-state" style="padding:16px;">Agrega tu renta, suscripciones o igualas para que se registren solas.</div>` : S.recurring.slice().sort((a, b) => (a.next || '').localeCompare(b.next || '')).map(r => `
        <div class="plan-row" style="${r.active ? '' : 'opacity:0.55;'}">
          <div class="plan-row-top">
            <div>
              <div class="plan-row-title">${catInfo(r.c).icon} ${esc(r.n)} · <span style="color:${r.k === 'in' ? 'var(--income)' : 'var(--expense)'};">${r.k === 'in' ? '+' : '-'}${fmtMxn(r.a)}</span></div>
              <div class="plan-row-sub">${freqLbl[r.freq] || r.freq} · ${accountIcon(r.acct)} ${esc(accountName(r.acct))} · ${r.active ? `Próximo: ${fmtDate(r.next)}` : 'En pausa'}</div>
            </div>
            <div class="stock-actions" style="margin-top:0;">
              <button class="mini-btn" onclick="toggleRecurring('${r.id}')">${r.active ? '⏸️ Pausar' : '▶️ Activar'}</button>
              <button class="mini-btn" onclick="openRecurringModal('${r.id}')">✏️</button>
              <button class="mini-btn danger" onclick="deleteRecurring('${r.id}')">🗑️</button>
            </div>
          </div>
        </div>`).join('')}
    </div>

    <!-- Presupuestos -->
    <div class="card">
      <div class="card-title-row" style="flex-wrap:wrap; gap:8px;">
        <div class="card-title">📋 Presupuesto Mensual por Categoría</div>
        <span style="font-size:12px; color:var(--text-muted); font-weight:700;">${fmtMonth(thisMonth())}</span>
      </div>
      ${budgetTotal > 0 ? `
        <div class="plan-row">
          <div class="plan-row-top"><div class="plan-row-title">Total presupuestado</div><div class="plan-row-sub">${fmtMxn(budgetSpent)} de ${fmtMxn(budgetTotal)}</div></div>
          ${progressHtml(budgetSpent, budgetTotal)}
        </div>` : `<p style="font-size:13px; color:var(--text-muted); margin-bottom:12px;">Escribe un límite mensual en las categorías que quieras controlar. Te avisaremos al llegar al 80% y al 100%.</p>`}
      ${expenseCats().map((c, ci) => {
        const lim = num(S.budgets[c.name]);
        const s = spent[c.name] || 0;
        return `
          <div class="plan-row">
            <div class="plan-row-top">
              <div>
                <div class="plan-row-title">${c.icon} ${esc(c.name)}</div>
                <div class="plan-row-sub">Gastado este mes: ${fmtMxn(s)}${lim > 0 ? ` · Restante: ${fmtMxn(lim - s)}` : ''}</div>
              </div>
              <input type="number" inputmode="decimal" class="budget-input" min="0" step="any" placeholder="Sin límite" value="${lim > 0 ? lim : ''}" onchange="setBudget(${ci}, this.value)" aria-label="Presupuesto ${esc(c.name)}">
            </div>
            ${lim > 0 ? progressHtml(s, lim) : ''}
          </div>`;
      }).join('')}
    </div>

    <!-- Metas -->
    <div class="card">
      <div class="card-title-row" style="flex-wrap:wrap; gap:8px;">
        <div class="card-title">🎯 Metas de Ahorro</div>
        <button class="period-pill active" onclick="openGoalModal()" style="background:var(--primary); color:white;">+ Nueva Meta</button>
      </div>
      ${S.goals.length === 0 ? `<div class="empty-state" style="padding:16px;">Crea una meta: fondo de emergencia, equipo nuevo, vacaciones…</div>` : S.goals.map(g => {
        const pct = g.target > 0 ? Math.min(100, g.saved / g.target * 100) : 0;
        let pace = '';
        if (g.due && g.saved < g.target) {
          const days = daysBetween(t, g.due);
          if (days > 0) {
            const months = Math.max(1, days / 30.44);
            pace = ` · Ahorra ${fmtMxn((g.target - g.saved) / months)}/mes para llegar el ${fmtDate(g.due)}`;
          } else pace = ' · ⚠️ Fecha objetivo vencida';
        }
        return `
          <div class="plan-row">
            <div class="plan-row-top">
              <div>
                <div class="plan-row-title">${pct >= 100 ? '🏆' : '🎯'} ${esc(g.name)}</div>
                <div class="plan-row-sub">${fmtMxn(g.saved)} de ${fmtMxn(g.target)} (${pct.toFixed(0)}%)${pace}</div>
              </div>
              <div class="stock-actions" style="margin-top:0;">
                <button class="mini-btn" onclick="contributeGoal('${g.id}')">＋ Abonar</button>
                <button class="mini-btn" onclick="openGoalModal('${g.id}')">✏️</button>
                <button class="mini-btn danger" onclick="deleteGoal('${g.id}')">🗑️</button>
              </div>
            </div>
            <div class="progress"><span style="width:${pct}%"></span></div>
          </div>`;
      }).join('')}
    </div>`;
}

function progressHtml(val, max) {
  const pct = max > 0 ? val / max * 100 : 0;
  const cls = pct >= 100 ? 'bad' : pct >= 80 ? 'warn' : '';
  return `<div class="progress ${cls}" role="progressbar" aria-valuenow="${pct.toFixed(0)}" aria-valuemin="0" aria-valuemax="100"><span style="width:${Math.min(100, pct)}%"></span></div>`;
}

// ---------- Ajustes & Datos ----------
function renderData() {
  const st = S.settings;
  return `
    <div class="card" style="text-align:center; padding:24px 20px;">
      <img src="logo.png" alt="Budget Control" class="app-logo-img" style="max-height:130px; width:auto; margin-bottom:8px;">
      <div style="font-size:12px; color:var(--text-muted); font-weight:700;">Versión 2 · Datos guardados solo en este dispositivo</div>
    </div>

    <div class="card">
      <div class="card-title-row" style="flex-wrap:wrap; gap:8px;">
        <div class="card-title">🔐 Seguridad</div>
        <button class="period-pill active" onclick="openChangePassModal()">🔑 Cambiar Contraseña & Pista</button>
      </div>
      <div class="alert-box ${session.plain ? 'warn' : 'info'}">
        <span>${session.plain ? '⚠️' : '🛡️'}</span>
        <span>${session.plain
          ? 'Este navegador no permite cifrado en esta dirección. Tus datos se guardan sin cifrar. Abre la app como archivo local o desde https para activarlo.'
          : 'Tus datos están <b>cifrados con AES-256</b>. La clave se genera a partir de tu contraseña y nunca se guarda: sin la contraseña nadie puede leerlos.'}</span>
      </div>
      <div class="plan-row">
        <div class="plan-row-top">
          <div><div class="plan-row-sub">Pista registrada</div><div class="plan-row-title">💡 "${esc(session.hint || 'Sin pista')}"</div></div>
        </div>
      </div>
      ${typeof faceIdSettingsHtml === 'function' ? faceIdSettingsHtml() : ''}
      <div class="plan-row">
        <div class="plan-row-top">
          <label class="plan-row-title" for="autoLockSel">⏱️ Bloquear automáticamente tras inactividad</label>
          <select id="autoLockSel" class="select-field" style="width:auto;" onchange="updateSetting('autoLockMin', Number(this.value))">
            ${[[0, 'Nunca'], [1, '1 minuto'], [3, '3 minutos'], [5, '5 minutos'], [10, '10 minutos'], [30, '30 minutos']].map(([v, l]) => `<option value="${v}" ${num(st.autoLockMin) === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="plan-row">
        <label class="checkbox-row"><input type="checkbox" ${st.lockOnHide ? 'checked' : ''} onchange="updateSetting('lockOnHide', this.checked)"> Bloquear al cambiar de pestaña o minimizar</label>
      </div>
    </div>

    ${typeof cloudSettingsHtml === 'function' ? cloudSettingsHtml() : ''}

    <div class="card">
      <div class="card-title-row"><div class="card-title">🎨 Apariencia</div></div>
      <div class="period-switcher" role="radiogroup" aria-label="Tema">
        ${[['light', '☀️ Claro'], ['dark', '🌙 Oscuro'], ['system', '⚙️ Sistema']].map(([v, l]) => `
          <button type="button" class="period-pill ${themePref() === v ? 'active' : ''}" role="radio" aria-checked="${themePref() === v}" onclick="setThemePref('${v}')">${l}</button>`).join('')}
      </div>
    </div>

    ${categoriesSettingsHtml()}

    ${stocksSyncSettingsHtml()}

    <div class="card">
      <div class="card-title-row"><div class="card-title">🏛️ Apartado de Impuestos</div></div>
      <div class="plan-row">
        <label class="checkbox-row"><input type="checkbox" ${st.taxEnabled ? 'checked' : ''} onchange="updateSetting('taxEnabled', this.checked)"> Activar apartado de impuestos en mis ingresos</label>
      </div>
      <div class="plan-row ${st.taxEnabled ? '' : 'hidden'}">
        <div class="plan-row-top">
          <label class="plan-row-title" for="taxRateInput">Porcentaje a apartar de cada ingreso</label>
          <input id="taxRateInput" type="number" inputmode="decimal" class="budget-input" min="0" max="100" step="any" value="${num(st.taxRate)}" onchange="updateSetting('taxRate', Math.min(100, Math.max(0, Number(this.value) || 0)))">
        </div>
        <div class="category-chips" style="margin-top:10px;">
          <button class="cat-chip" onclick="updateSetting('taxRate', 16)">RESICO + IVA ≈ 16%</button>
          <button class="cat-chip" onclick="updateSetting('taxRate', 25)">Actividad empresarial ≈ 25%</button>
          <button class="cat-chip" onclick="updateSetting('taxRate', 30)">Conservador 30%</button>
        </div>
        <span class="form-hint" style="margin-top:8px;">Se aplica a ingresos de clientes, igualas, hitos y consultorías (puedes desmarcarlo en cada ingreso). Los pagos con la categoría "${TAX_PAY_CATEGORY}" se descuentan de lo pendiente. Es una estimación: confirma las cifras con tu contador.</span>
      </div>
    </div>

    <div class="card">
      <div class="card-title-row"><div class="card-title">💱 Inversiones</div></div>
      <div class="plan-row">
        <label class="checkbox-row"><input type="checkbox" ${st.autoFx ? 'checked' : ''} onchange="updateSetting('autoFx', this.checked)"> Actualizar el tipo de cambio USD/MXN automáticamente cada día</label>
      </div>
    </div>

    <div class="card">
      <div class="card-title-row"><div class="card-title">💾 Respaldo y Gestión de Datos</div></div>
      <p style="font-size:14px; color:var(--text-muted); margin-bottom:16px;">Tu información vive solo en este navegador. Descarga un respaldo con frecuencia: si borras los datos del navegador, se pierde.</p>
      <div style="display:flex; flex-direction:column; gap:12px;">
        <button class="btn-submit" onclick="exportDataJSON()" style="background:var(--usd-color); margin-top:0;">🔐 Descargar Respaldo Cifrado</button>
        <button class="btn-submit" onclick="exportTransactionsCSV()" style="background:var(--mxn-color); margin-top:0;">📄 Exportar Movimientos a Excel / CSV</button>
        <span class="form-hint">${session.plain
          ? '⚠️ En este navegador no hay cifrado: el respaldo se descarga sin cifrar.'
          : '🔐 El respaldo va cifrado con tu contraseña actual: para restaurarlo necesitarás esa contraseña. No incluye la clave de Stocks App.'}</span>
        ${session.plain ? '' : `<button type="button" class="link-btn" onclick="exportDataJSONPlain()">Descargar sin cifrar (para leerlo o usarlo en otro programa)</button>`}
        <div style="margin-top:10px; padding-top:16px; border-top:1px solid var(--divider);">
          <label class="form-label" for="importFileInput">Restaurar respaldo desde archivo JSON</label>
          <input type="file" id="importFileInput" accept=".json,application/json" class="input-field" onchange="importDataJSON(event)">
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-title-row"><div class="card-title">📱 Instalar como App</div></div>
      <p style="font-size:13.5px; color:var(--text-muted);">
        ${location.protocol.startsWith('http')
          ? 'En el celular abre el menú del navegador y elige <b>"Agregar a pantalla de inicio"</b> / <b>"Instalar app"</b>. Funcionará sin internet.'
          : 'Para instalarla en tu celular y usarla sin internet, publica esta carpeta en un hosting gratuito con https (por ejemplo GitHub Pages o Netlify) y abre el enlace desde el celular.'}
      </p>
    </div>

    <div class="card">
      <div style="font-size:13.5px; font-weight:800; color:var(--expense); margin-bottom:8px;">Zona de Peligro</div>
      <button class="btn-submit expense" onclick="resetAllData()" style="margin-top:0;">🗑️ Borrar y Reiniciar Todos los Datos</button>
    </div>`;
}

// ==========================================
// ACCIONES: NAVEGACIÓN
// ==========================================
function setTab(t) {
  currentTab = t;
  fabOpen = false;
  if (t !== 'bank') selectedBankCardId = null;
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (t === 'gbm') maybeRefreshMarket();
}
function setPeriod(p) { currentPeriod = p; render(); }
function setChartMode(m) { selectedChartMode = m; render(); }
function setGbmMarketView(v) { gbmMarketView = v; render(); }
function shiftReportMonth(d) {
  const next = shiftMonth(reportMonth || thisMonth(), d);
  if (next > thisMonth()) return;
  reportMonth = next;
  render();
}
function enterCardDetail(id) { selectedBankCardId = id; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
function exitCardDetail() { selectedBankCardId = null; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }

function updateSetting(key, value) {
  S.settings[key] = value;
  saveState();
  render();
}

// ==========================================
// MODALES (genérico)
// ==========================================
function openModal(id, focusId) {
  $(id).classList.add('open');
  if (focusId) setTimeout(() => { const el = $(focusId); if (el) el.focus(); }, 60);
}
function closeModal(id) { $(id).classList.remove('open'); }
function closeModalOnBg(e, id) { if (e.target.id === id) closeModal(id); }
function closeAllModals() { document.querySelectorAll('.modal-overlay.open').forEach(m => m.classList.remove('open')); }

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    const open = [...document.querySelectorAll('.modal-overlay.open')];
    if (open.length) closeModal(open[open.length - 1].id);
  }
  if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.getAttribute && e.target.getAttribute('role') === 'button' && e.target.tagName !== 'BUTTON') {
    e.preventDefault();
    e.target.click();
  }
});

// Modal genérico de un monto
let valueModalHandler = null;
function openValueModal({ title, label, hint = '', value = '', btn = 'Guardar', min = null, onSave }) {
  $('valueModalTitle').textContent = title;
  $('valueModalLabel').textContent = label;
  $('valueModalHint').textContent = hint;
  $('valueModalBtn').textContent = btn;
  const inp = $('valueInput');
  inp.value = value;
  if (min === null) inp.removeAttribute('min'); else inp.min = min;
  valueModalHandler = onSave;
  openModal('valueModal', 'valueInput');
}
function handleValueModalSubmit(e) {
  e.preventDefault();
  const v = parseFloat($('valueInput').value);
  if (isNaN(v)) return;
  closeModal('valueModal');
  if (valueModalHandler) valueModalHandler(v);
}

// ==========================================
// MOVIMIENTOS: ALTA / EDICIÓN
// ==========================================
function lastAcct() {
  let id = null;
  try { id = localStorage.getItem(LAST_ACCT_KEY); } catch (e) {}
  return id === 'cash' || S.cards.some(c => c.id === id) ? id : null;
}
function toggleTxCatEdit() {
  txCatEditing = !txCatEditing;
  fillTxChips($('txType').value, $('txCategory').value, true);
}
function openTxModal(type = 'in', presetCat = null, editRec = null) {
  const editing = !!editRec;
  txCatEditing = false;
  $('txType').value = type;
  $('txEditSrc').value = editing ? editRec.src : '';
  $('txEditId').value = editing ? editRec.id : '';
  $('txModalTitle').textContent = (editing ? 'Editar ' : 'Registrar ') + (type === 'in' ? 'Ingreso' : 'Gasto');
  $('txSubmitBtn').textContent = editing ? 'Guardar Cambios' : (type === 'in' ? 'Guardar Ingreso' : 'Guardar Gasto');
  $('txSubmitBtn').className = type === 'in' ? 'btn-submit' : 'btn-submit expense';

  const defAcct = editing ? editRec.acct : (selectedBankCardId || lastAcct() || (S.cards[0] ? S.cards[0].id : 'cash'));
  $('txCardSelect').innerHTML = accountOptionsHtml(defAcct, { cash: true });
  $('txAmount').value = editing ? editRec.a : '';
  $('txNote').value = editing ? (editRec.n || '') : '';
  $('txDate').value = editing ? editRec.d : today();

  const cats = catsFor(type);
  let sel = editing ? editRec.c : (presetCat || lastCat(type) || (catsByUse(type)[0] || cats[0]).name);
  if (!cats.find(c => c.name === sel) && sel !== ADJUST_CATEGORY) sel = sel || cats[0].name;
  $('txCategory').value = sel;
  fillTxChips(type, sel);

  // Impuestos
  const taxGroup = $('txTaxGroup');
  if (type === 'in' && S.settings.taxEnabled) {
    taxGroup.classList.remove('hidden');
    $('txTaxable').checked = editing ? num(editRec.tax) > 0 : defaultTaxFor(sel) > 0;
    $('txTaxLabel').textContent = `Este ingreso causa impuestos (apartar ${editing && num(editRec.tax) > 0 ? editRec.tax : S.settings.taxRate}%)`;
  } else {
    taxGroup.classList.add('hidden');
    $('txTaxable').checked = false;
  }

  $('txRecurGroup').classList.toggle('hidden', editing);
  $('txRecurring').checked = false;
  $('txDeleteBtn').classList.toggle('hidden', !editing);

  openModal('txModal', 'txAmount');
}

const LAST_CAT_KEY = 'bc_last_cat_';   // última categoría usada por tipo (solo el nombre, en este dispositivo)
const TOP_CHIPS = 6;
function lastCat(type) {
  let n = null;
  try { n = localStorage.getItem(LAST_CAT_KEY + type); } catch (e) {}
  return n && catsFor(type).some(c => c.name === n) ? n : null;
}
// Categorías ordenadas de la más usada a la menos usada. El orden se fija por mes: cuenta los
// movimientos del mes anterior (así no brinca mientras registras); empates: mes actual, últimos 120 días
// y luego su orden de siempre.
function catsByUse(type) {
  const now = new Date();
  const thisMonth = iso(new Date(now.getFullYear(), now.getMonth(), 1)).slice(0, 7);
  const prevMonth = iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)).slice(0, 7);
  const since = iso(new Date(Date.now() - 120 * 86400000));
  const prev = {}, cur = {}, recent = {};
  const add = (o, k) => { o[k] = (o[k] || 0) + 1; };
  S.tx.concat(S.cashTx).forEach(m => {
    if (m.k !== type || !m.d) return;
    const mo = m.d.slice(0, 7);
    if (mo === prevMonth) add(prev, m.c);
    if (mo === thisMonth) add(cur, m.c);
    if (m.d >= since) add(recent, m.c);
  });
  return catsFor(type).map((c, i) => ({ c, i, p: prev[c.name] || 0, m: cur[c.name] || 0, r: recent[c.name] || 0 }))
    .sort((a, b) => b.p - a.p || b.m - a.m || b.r - a.r || a.i - b.i).map(x => x.c);
}
let txChipsAll = false;
let txCatEditing = false;   // modo "editar categorías" (lápiz junto a CATEGORÍA)
function fillTxChips(type, sel, showAll = false) {
  txChipsAll = showAll;
  const editBtn = $('txCatEditBtn');
  if (editBtn) {
    editBtn.classList.toggle('active', txCatEditing);
    editBtn.textContent = txCatEditing ? '✓ Listo' : '✏️';
    editBtn.setAttribute('aria-pressed', String(txCatEditing));
    editBtn.setAttribute('aria-label', txCatEditing ? 'Terminar de editar categorías' : 'Editar categorías');
  }
  const hint = $('txCatEditHint');
  if (hint) hint.classList.toggle('hidden', !txCatEditing);
  if (txCatEditing) {
    $('txCategory').value = sel;
    $('txCategoryChips').innerHTML = catsByUse(type).map(c => `
      <button type="button" class="cat-chip cat-chip-edit" data-id="${esc(c.id || '')}" data-cat="${esc(c.name)}" onclick="openCategoryModalFor('${type === 'in' ? 'in' : 'out'}', this.dataset.id, this.dataset.cat)" aria-label="Editar ${esc(c.name)}">
        <span>${esc(c.icon)}</span><span>${esc(c.name)}</span><span class="cat-chip-pencil" aria-hidden="true">✏️</span>
      </button>`).join('') +
      `<button type="button" class="cat-chip cat-chip-add" onclick="openCategoryModal(null, $('txType').value)"><span>＋</span><span>Nueva categoría</span></button>`;
    return;
  }
  const ordered = catsByUse(type);
  let list = showAll ? ordered.slice() : ordered.slice(0, TOP_CHIPS);
  if (sel && !list.find(c => c.name === sel)) list.push(ordered.find(c => c.name === sel) || { name: sel, icon: catInfo(sel).icon });
  const hiddenCount = catsFor(type).length - list.length;
  $('txCategory').value = sel;
  $('txCategoryChips').innerHTML = list.map(c => `
    <button type="button" class="cat-chip ${c.name === sel ? 'selected' : ''}" role="radio" aria-checked="${c.name === sel}" data-cat="${esc(c.name)}" onclick="selectCategoryChip(this)">
      <span>${esc(c.icon)}</span><span>${esc(c.name)}</span>
    </button>`).join('') +
    (hiddenCount > 0
      ? `<button type="button" class="cat-chip cat-chip-more" onclick="fillTxChips($('txType').value, $('txCategory').value, true)"><span>Más (${hiddenCount})…</span></button>`
      : `<button type="button" class="cat-chip cat-chip-add" onclick="openCategoryModal(null, $('txType').value)"><span>＋</span><span>Nueva categoría</span></button>`);
}

function openTxModalForCard(type, cardId) {
  openTxModal(type);
  $('txCardSelect').value = cardId;
}

function openEditMovement(src, id) {
  const rec = findMovement(src, id);
  if (!rec) return;
  openTxModal(rec.k, null, { src, id, acct: src === 'cash' ? 'cash' : rec.cardId, a: rec.a, n: rec.n, d: rec.d, c: rec.c, tax: rec.tax });
}

function selectCategoryChip(elem) {
  $('txCategoryChips').querySelectorAll('.cat-chip').forEach(c => { c.classList.remove('selected'); c.setAttribute('aria-checked', 'false'); });
  elem.classList.add('selected');
  elem.setAttribute('aria-checked', 'true');
  const cat = elem.getAttribute('data-cat');
  $('txCategory').value = cat;
  if ($('txType').value === 'in' && S.settings.taxEnabled && !$('txEditId').value) {
    $('txTaxable').checked = defaultTaxFor(cat) > 0;
  }
}

function handleSaveTx(e) {
  e.preventDefault();
  const amt = parseFloat($('txAmount').value);
  if (isNaN(amt) || amt <= 0) return;
  const type = $('txType').value;
  const acct = $('txCardSelect').value;
  if (!acct) { toast('Primero agrega una tarjeta o elige efectivo.'); return; }
  const cat = $('txCategory').value;
  const date = $('txDate').value || today();
  const note = $('txNote').value.trim();
  const editSrc = $('txEditSrc').value;
  const editId = $('txEditId').value;

  let tax = 0;
  if (type === 'in' && S.settings.taxEnabled && $('txTaxable').checked) tax = num(S.settings.taxRate);

  if (acct === 'cash' && type === 'out') {
    const old = editId ? findMovement(editSrc, editId) : null;
    const giveBack = old && editSrc === 'cash' ? (old.k === 'out' ? old.a : -old.a) : 0;
    const avail = getCashStats().bal + giveBack;
    if (amt > avail + 0.001 && !confirm(`Solo tienes ${fmtMxn(avail)} en efectivo; tu saldo quedaría negativo. ¿Guardar de todos modos?`)) return;
  }

  if (editId) {
    const old = findMovement(editSrc, editId);
    if (!old) return;
    if (type === 'in' && $('txTaxable').checked && num(old.tax) > 0) tax = num(old.tax);
    removeMovement(editSrc, editId);
    addMovement({ k: type, a: amt, n: note, d: date, c: cat, acct, tax, rec: old.rec, inv: old.inv, id: old.id, ts: old.ts });
    toast('✏️ Movimiento actualizado');
  } else {
    let recId = null;
    if ($('txRecurring').checked) {
      recId = uid();
      S.recurring.push({ id: recId, k: type, a: round2(amt), n: note, c: cat, acct, freq: 'monthly', day: parseIso(date).getDate(), next: advanceDate(date, 'monthly'), active: true });
    }
    addMovement({ k: type, a: amt, n: note, d: date, c: cat, acct, tax, rec: recId });
    try { localStorage.setItem(LAST_ACCT_KEY, acct); localStorage.setItem(LAST_CAT_KEY + type, cat); } catch (x) {}
    toast(type === 'in' ? '✅ Ingreso registrado' : '✅ Gasto registrado');
  }
  saveState();
  closeModal('txModal');
  render();
}

function deleteMovement(src, id) {
  const rec = findMovement(src, id);
  if (!rec) return;
  withUndo('🗑️ Movimiento eliminado', () => {
    if (rec.inv) {
      const inv = S.invoices.find(i => i.id === rec.inv);
      if (inv) { inv.status = 'pending'; inv.paidDate = null; inv.txRef = null; }
    }
    removeMovement(src, id);
  });
}

function deleteFromTxModal() {
  const src = $('txEditSrc').value, id = $('txEditId').value;
  if (!id) return;
  closeModal('txModal');
  deleteMovement(src, id);
}
function deleteFromTransferModal() {
  const id = $('trEditId').value;
  if (!id) return;
  closeModal('transferModal');
  deleteMovement('tr', id);
}

// ==========================================
// TRANSFERENCIAS
// ==========================================
function openTransferModal(from = null, to = null, editId = null) {
  const editing = editId ? S.transfers.find(r => r.id === editId) : null;
  if (S.cards.length === 0 && !editing) {
    toast('Agrega al menos una tarjeta o cuenta para transferir.');
  }
  const defFrom = editing ? editing.from : (from || (S.cards.find(c => c.type !== 'credit' && c.id !== to) || {}).id || 'cash');
  let defTo = editing ? editing.to : (to || (defFrom === 'cash' ? (S.cards[0] || {}).id : 'cash'));
  $('trFrom').innerHTML = accountOptionsHtml(defFrom, { cash: true, gbm: true });
  $('trTo').innerHTML = accountOptionsHtml(defTo, { cash: true, gbm: true });
  if (defTo && defTo !== defFrom) $('trTo').value = defTo;
  $('trEditId').value = editing ? editing.id : '';
  $('trAmount').value = editing ? editing.a : '';
  $('trNote').value = editing ? (editing.n || '') : '';
  $('trDate').value = editing ? editing.d : today();
  $('trModalTitle').textContent = editing ? '✏️ Editar Transferencia' : '🔄 Transferir entre Cuentas';
  $('trSubmitBtn').textContent = editing ? 'Guardar Cambios' : 'Confirmar Transferencia';
  $('trDeleteBtn').classList.toggle('hidden', !editing);
  openModal('transferModal', 'trAmount');
}

function handleSaveTransfer(e) {
  e.preventDefault();
  const from = $('trFrom').value, to = $('trTo').value;
  const a = parseFloat($('trAmount').value);
  if (!from || !to) return;
  if (from === to) { toast('⚠️ El origen y el destino deben ser diferentes.'); return; }
  if (isNaN(a) || a <= 0) return;
  const d = $('trDate').value || today();
  const n = $('trNote').value.trim();
  const editId = $('trEditId').value;
  if (editId) {
    const r = S.transfers.find(x => x.id === editId);
    if (r) Object.assign(r, { from, to, a: round2(a), d, n });
  } else {
    S.transfers.push({ id: uid(), ts: Date.now(), from, to, a: round2(a), d, n });
  }
  saveState();
  closeModal('transferModal');
  render();
  toast('🔄 Transferencia guardada');
}

// ==========================================
// TARJETAS
// ==========================================
function updateCardTypeFields() {
  const credit = $('cardTypeInput').value === 'credit';
  $('creditFields').classList.toggle('hidden', !credit);
  $('cardInitialLabel').textContent = credit ? 'Deuda Actual de la Tarjeta ($ MXN)' : 'Saldo Inicial ($ MXN)';
}
function openAddCardModal() {
  $('cardEditId').value = '';
  $('cardModalTitle').textContent = 'Nueva Tarjeta / Cuenta';
  $('cardSubmitBtn').textContent = 'Crear Tarjeta';
  $('cardNameInput').value = '';
  $('cardTypeInput').value = 'debit';
  $('cardInitialInput').value = '';
  $('cardLimitInput').value = '';
  $('cardCutInput').value = '';
  $('cardPayInput').value = '';
  updateCardTypeFields();
  selectCardColor('emerald', document.querySelector('.color-option-btn[data-color="emerald"]'));
  openModal('cardModal', 'cardNameInput');
}
function openEditCardModal(cardId) {
  const c = S.cards.find(x => x.id === cardId);
  if (!c) return;
  $('cardEditId').value = c.id;
  $('cardModalTitle').textContent = 'Editar Tarjeta / Cuenta';
  $('cardSubmitBtn').textContent = 'Guardar Cambios';
  $('cardNameInput').value = c.name;
  $('cardTypeInput').value = c.type;
  $('cardInitialInput').value = c.type === 'credit' ? Math.abs(num(c.initial)) : num(c.initial);
  $('cardLimitInput').value = c.limit || '';
  $('cardCutInput').value = c.cutDay || '';
  $('cardPayInput').value = c.payDay || '';
  updateCardTypeFields();
  if (c.type === 'credit') $('cardInitialLabel').textContent = 'Deuda Inicial (al registrar la tarjeta)';
  selectCardColor(c.color, document.querySelector(`.color-option-btn[data-color="${c.color}"]`));
  openModal('cardModal', 'cardNameInput');
}
function selectCardColor(color, btn) {
  document.querySelectorAll('.color-option-btn').forEach(b => b.classList.remove('selected'));
  if (btn) btn.classList.add('selected');
  $('cardColorInput').value = color;
}
function handleSaveCard(e) {
  e.preventDefault();
  const name = $('cardNameInput').value.trim();
  if (!name) return;
  const type = $('cardTypeInput').value === 'credit' ? 'credit' : 'debit';
  const val = Math.abs(parseFloat($('cardInitialInput').value) || 0);
  const data = {
    name, type,
    initial: type === 'credit' ? -val : val,
    color: $('cardColorInput').value || 'emerald',
    limit: type === 'credit' ? (parseFloat($('cardLimitInput').value) || 0) : 0,
    cutDay: type === 'credit' ? (parseInt($('cardCutInput').value, 10) || null) : null,
    payDay: type === 'credit' ? (parseInt($('cardPayInput').value, 10) || null) : null
  };
  const editId = $('cardEditId').value;
  if (editId) {
    const c = S.cards.find(x => x.id === editId);
    if (c) Object.assign(c, data);
  } else {
    S.cards.push(Object.assign({ id: 'c_' + uid() }, data));
  }
  saveState();
  closeModal('cardModal');
  render();
  toast(editId ? '✏️ Tarjeta actualizada' : '💳 Tarjeta creada');
}
function deleteCard(cardId) {
  const c = S.cards.find(x => x.id === cardId);
  if (!c) return;
  const nTx = S.tx.filter(t => t.cardId === cardId).length;
  const nTr = S.transfers.filter(r => r.from === cardId || r.to === cardId).length;
  withUndo(`🗑️ "${c.name}" eliminada (${nTx} mov., ${nTr} transf.)`, () => {
    S.cards = S.cards.filter(x => x.id !== cardId);
    S.tx = S.tx.filter(t => t.cardId !== cardId);
    S.transfers = S.transfers.filter(r => r.from !== cardId && r.to !== cardId);
    S.recurring.forEach(r => { if (r.acct === cardId) r.active = false; });
    selectedBankCardId = null;
  });
}

// ==========================================
// EFECTIVO
// ==========================================
let currentCashMode = 'in';
function openCashModal(mode = 'in') {
  $('cashAmount').value = '';
  $('cashNote').value = '';
  $('cashDate').value = today();
  $('cashErrorMsg').textContent = '';
  setCashMode(mode);
  openModal('cashModal', 'cashAmount');
}
function setCashMode(mode) {
  currentCashMode = mode;
  $('cashMode').value = mode;
  $('cashTabIn').className = 'period-pill' + (mode === 'in' ? ' active' : '');
  $('cashTabOut').className = 'period-pill' + (mode === 'out' ? ' active' : '');
  $('cashTabSet').className = 'period-pill' + (mode === 'set' ? ' active' : '');
  const btn = $('cashSubmitBtn');
  $('cashErrorMsg').textContent = '';
  if (mode === 'set') {
    $('cashModalTitle').textContent = '✏️ Ajustar Saldo Total de Efectivo';
    $('cashAmountLabel').textContent = 'Nuevo Saldo Total Exacto ($ MXN)';
    btn.textContent = 'Guardar Nuevo Saldo';
    btn.className = 'btn-submit';
    $('cashPresetChips').style.display = 'none';
    $('cashCatGroup').classList.add('hidden');
  } else {
    const cats = catsFor(mode);
    $('cashCategory').innerHTML = cats.map(c => `<option value="${esc(c.name)}">${c.icon} ${esc(c.name)}</option>`).join('');
    $('cashCategory').value = mode === 'in' ? 'Otros Ingresos' : 'Otros Gastos';
    $('cashCatGroup').classList.remove('hidden');
    $('cashPresetChips').style.display = 'flex';
    $('cashModalTitle').textContent = mode === 'in' ? '💵 Agregar Dinero en Efectivo' : '💸 Gastar Efectivo';
    $('cashAmountLabel').textContent = mode === 'in' ? 'Monto a Sumar ($ MXN)' : 'Monto a Restar ($ MXN)';
    btn.textContent = mode === 'in' ? 'Confirmar Entrada' : 'Confirmar Gasto';
    btn.className = mode === 'in' ? 'btn-submit' : 'btn-submit expense';
  }
  updateCashPreview();
}
function applyCashPreset(amt) {
  const cur = parseFloat($('cashAmount').value) || 0;
  $('cashAmount').value = currentCashMode === 'set' ? amt : cur + amt;
  updateCashPreview();
}
function updateCashPreview() {
  const bal = getCashStats().bal;
  const amt = parseFloat($('cashAmount').value) || 0;
  let nb = bal;
  const ch = $('cashPreviewChange');
  if (currentCashMode === 'in') {
    nb = bal + amt; $('cashPreviewOpLabel').textContent = 'Monto a Sumar:'; ch.textContent = `+${fmtMxn(amt)}`; ch.style.color = 'var(--income)';
  } else if (currentCashMode === 'out') {
    nb = bal - amt; $('cashPreviewOpLabel').textContent = 'Monto a Restar:'; ch.textContent = `-${fmtMxn(amt)}`; ch.style.color = 'var(--expense)';
  } else {
    nb = $('cashAmount').value === '' ? bal : amt; $('cashPreviewOpLabel').textContent = 'Diferencia:'; ch.textContent = `${nb - bal >= 0 ? '+' : ''}${fmtMxn(nb - bal)}`; ch.style.color = 'var(--usd-color)';
  }
  $('cashPreviewCurrent').textContent = fmtMxn(bal);
  $('cashPreviewResult').textContent = fmtMxn(nb);
  $('cashPreviewResult').style.color = nb < 0 ? 'var(--expense)' : 'var(--primary)';
}
function handleSaveCash(e) {
  e.preventDefault();
  const amt = parseFloat($('cashAmount').value);
  if (isNaN(amt) || amt < 0) return;
  const mode = $('cashMode').value;
  const note = $('cashNote').value.trim();
  const date = $('cashDate').value || today();
  const bal = getCashStats().bal;

  if (mode === 'set') {
    const diff = round2(amt - bal);
    if (diff !== 0) addMovement({ k: diff > 0 ? 'in' : 'out', a: Math.abs(diff), n: note || 'Ajuste de saldo de efectivo', d: date, c: ADJUST_CATEGORY, acct: 'cash' });
  } else {
    if (amt <= 0) return;
    if (mode === 'out' && amt > bal + 0.001) {
      $('cashErrorMsg').textContent = `❌ Solo tienes ${fmtMxn(bal)} en efectivo. Si tu saldo real es otro, usa "Ajustar Total".`;
      return;
    }
    const cat = $('cashCategory').value;
    addMovement({ k: mode, a: amt, n: note || (mode === 'in' ? 'Ingreso en efectivo' : 'Gasto en efectivo'), d: date, c: cat, acct: 'cash', tax: mode === 'in' ? defaultTaxFor(cat) : 0 });
  }
  saveState();
  closeModal('cashModal');
  render();
  toast('💵 Efectivo actualizado');
}

// ==========================================
// GBM: CAPITAL, LÍQUIDO, ACCIONES
// ==========================================
function setInitialInvested(preset) {
  const v = preset !== undefined ? preset : parseFloat($('initInvestedInput').value);
  if (isNaN(v) || v < 0) { toast('Ingresa un monto válido.'); return; }
  S.invested = v;
  saveState();
  render();
}

let currentGbmCapMode = 'deposit';
function openGbmCapitalModal(mode = 'deposit') {
  $('gbmCapitalAmount').value = '';
  setGbmCapitalMode(mode);
  openModal('gbmCapitalModal', 'gbmCapitalAmount');
}
function setGbmCapitalMode(mode) {
  currentGbmCapMode = mode;
  $('gbmCapitalMode').value = mode;
  $('gbmCapTabDeposit').className = 'period-pill' + (mode === 'deposit' ? ' active' : '');
  $('gbmCapTabWithdraw').className = 'period-pill' + (mode === 'withdraw' ? ' active' : '');
  $('gbmCapTabSet').className = 'period-pill' + (mode === 'set' ? ' active' : '');
  const btn = $('gbmCapitalSubmitBtn');
  const srcGroup = $('gbmCapSourceGroup');
  if (mode === 'set') {
    srcGroup.classList.add('hidden');
    $('gbmCapitalModalTitle').textContent = '✏️ Ajustar Capital Total Depositado';
    $('gbmCapitalInputLabel').textContent = 'Capital Total Depositado Exacto ($ MXN)';
    btn.textContent = 'Guardar Nuevo Capital';
    btn.className = 'btn-submit';
    $('gbmPresetChips').style.display = 'none';
  } else {
    srcGroup.classList.remove('hidden');
    const firstDebit = (S.cards.find(c => c.type !== 'credit') || {}).id || '';
    $('gbmCapSource').innerHTML = accountOptionsHtml(firstDebit, { cash: true, blank: 'Solo registrar (sin mover dinero de otra cuenta)' });
    $('gbmCapSourceLabel').textContent = mode === 'deposit' ? '¿De dónde sale el dinero?' : '¿A dónde llega el dinero?';
    $('gbmCapitalModalTitle').textContent = mode === 'deposit' ? '📥 Depositar a GBM' : '📤 Retirar de GBM';
    $('gbmCapitalInputLabel').textContent = mode === 'deposit' ? 'Monto a Depositar ($ MXN)' : 'Monto a Retirar ($ MXN)';
    btn.textContent = mode === 'deposit' ? 'Confirmar Depósito' : 'Confirmar Retiro';
    btn.className = mode === 'deposit' ? 'btn-submit' : 'btn-submit expense';
    $('gbmPresetChips').style.display = 'flex';
  }
  updateGbmCapitalPreview();
}
function applyGbmCapitalPreset(amt) {
  const cur = parseFloat($('gbmCapitalAmount').value) || 0;
  $('gbmCapitalAmount').value = currentGbmCapMode === 'set' ? amt : cur + amt;
  updateGbmCapitalPreview();
}
function updateGbmCapitalPreview() {
  const cur = getGbmStats().totalInvestedMxn;
  const amt = parseFloat($('gbmCapitalAmount').value) || 0;
  let nv = cur;
  const ch = $('gbmCapPreviewChange');
  if (currentGbmCapMode === 'deposit') { nv = cur + amt; $('gbmCapPreviewOpLabel').textContent = 'Aporte a Sumar:'; ch.textContent = `+${fmtMxn(amt)}`; ch.style.color = 'var(--income)'; }
  else if (currentGbmCapMode === 'withdraw') { nv = Math.max(0, cur - amt); $('gbmCapPreviewOpLabel').textContent = 'Retiro a Restar:'; ch.textContent = `-${fmtMxn(amt)}`; ch.style.color = 'var(--expense)'; }
  else { nv = $('gbmCapitalAmount').value === '' ? cur : amt; $('gbmCapPreviewOpLabel').textContent = 'Diferencia:'; ch.textContent = fmtMxn(nv - cur); ch.style.color = 'var(--usd-color)'; }
  $('gbmCapPreviewCurrent').textContent = fmtMxn(cur);
  $('gbmCapPreviewResult').textContent = fmtMxn(nv);
}
function handleSaveGbmCapital(e) {
  e.preventDefault();
  const amt = parseFloat($('gbmCapitalAmount').value);
  if (isNaN(amt) || amt < 0) return;
  if (S.invested === null) S.invested = 0;
  const mode = currentGbmCapMode;
  if (mode === 'set') {
    S.invested = amt - transferNet('gbm');
  } else {
    if (amt <= 0) return;
    const acct = $('gbmCapSource').value;
    if (acct) {
      if (mode === 'withdraw' && amt > gbmLiquid() + 0.001 &&
        !confirm(`Tu saldo líquido en GBM es ${fmtMxn(gbmLiquid())}. ¿Registrar el retiro de todos modos?`)) return;
      S.transfers.push({
        id: uid(), ts: Date.now(),
        from: mode === 'deposit' ? acct : 'gbm',
        to: mode === 'deposit' ? 'gbm' : acct,
        a: round2(amt), d: today(),
        n: mode === 'deposit' ? 'Depósito a GBM' : 'Retiro de GBM'
      });
    } else {
      S.invested = mode === 'deposit' ? num(S.invested) + amt : num(S.invested) - amt;
      if (investedTotal() < 0) S.invested = -transferNet('gbm');
    }
  }
  saveState();
  closeModal('gbmCapitalModal');
  render();
  toast('📈 Capital GBM actualizado');
}

function openLiquidAdjust() {
  const cur = gbmLiquid();
  openValueModal({
    title: '💵 Ajustar Saldo Líquido GBM',
    label: 'Saldo líquido real en tu cuenta GBM ($ MXN)',
    hint: `Actual registrado: ${fmtMxn(cur)}. Es el dinero en GBM que no está invertido en acciones.`,
    value: round2(cur),
    onSave: v => {
      S.gbmCashBase = num(S.gbmCashBase) + (v - gbmLiquid());
      saveState(); render(); toast('💵 Saldo líquido actualizado');
    }
  });
}

function updateStockModalLabel() {
  const cur = $('stockCurrency').value;
  $('stockBuyPriceLabel').textContent = `Precio (${cur})`;
  updateBuySummary();
}
function updateBuySummary() {
  const box = $('buySummary');
  if (!box) return;
  const cur = $('stockCurrency').value;
  const q = parseFloat($('stockShares').value), price = parseFloat($('stockBuyPrice').value);
  if (!(q > 0) || !(price > 0)) { box.innerHTML = ''; return; }
  const gross = q * price;
  const fee = tradeFee(gross, $('stockFeePct').value, $('stockFeeIva').checked);
  const net = gross - fee;
  const qNet = q * net / gross;
  const mxnNote = cur === 'USD' ? ` <span class="sell-summary-mxn">≈ ${fmtMxn(gross * fxMult(cur))}</span>` : '';
  box.innerHTML = `
    <div><span>Monto pagado</span><span>${fmtCur(gross, cur)}${mxnNote}</span></div>
    <div><span>Comisión${$('stockFeeIva').checked ? ' + IVA' : ''}</span><span>− ${fmtCur(fee, cur)}</span></div>
    <div class="sell-summary-net"><span>Invertido en acciones</span><span>${fmtCur(net, cur)}</span></div>
    <div><span>Títulos recibidos</span><span>${fmtQty(qNet)}</span></div>`;
}
function openStockModal(currency = 'USD', stockId = null, lotIdx = null) {
  const s = stockId ? S.stocks.find(x => x.id === stockId) : null;
  const editingLot = s && lotIdx !== null && lotIdx !== undefined;
  const lot = editingLot ? s.lots[lotIdx] : null;
  $('stockEditId').value = s ? s.id : '';
  $('stockEditLot').value = editingLot ? lotIdx : '';
  $('stockCurrency').value = s ? s.c : currency;
  $('stockCurrency').disabled = !!s;
  $('stockTicker').value = s ? s.t : '';
  $('stockTicker').readOnly = !!s && !editingLot;
  $('stockShares').value = lot ? (lot.qIn ?? lot.q) : '';
  // Al editar, mostrar el precio de mercado (sin comisión) y la comisión que se usó
  $('stockBuyPrice').value = lot ? (lot.px ?? lot.b) : '';
  $('stockFeePct').value = lot ? num(lot.feePct) : (S.settings.buyFeePct ?? 0.25);
  $('stockFeeIva').checked = lot ? !!lot.feeIva : !!S.settings.buyFeeIva;
  $('stockDate').value = lot && lot.d ? lot.d : today();
  $('stockPayLiquid').checked = lot ? num(lot.paid) > 0 : false;
  $('stockModalTitle').textContent = editingLot ? `✏️ Editar compra de ${s.t}` : s ? `＋ Nueva compra de ${s.t}` : 'Agregar Compra de Acción / ETF';
  $('stockSubmitBtn').textContent = editingLot ? 'Guardar Cambios' : 'Guardar en Portafolio';
  updateStockModalLabel();
  updateBuySummary();
  openModal('stockModal', s ? 'stockShares' : 'stockTicker');
}
function handleSaveStock(e) {
  e.preventDefault();
  const cur = $('stockCurrency').value;
  const ticker = $('stockTicker').value.trim().toUpperCase();
  const q = parseFloat($('stockShares').value);
  const px = parseFloat($('stockBuyPrice').value);
  const d = $('stockDate').value || today();
  if (!ticker || isNaN(q) || q <= 0 || isNaN(px) || px <= 0) return;
  const feePct = Math.max(0, num($('stockFeePct').value));
  const feeIva = $('stockFeeIva').checked;
  const fee = tradeFee(q * px, feePct, feeIva);
  // La comisión se resta del monto pagado: recibes menos títulos por el mismo dinero.
  // Precio promedio = monto pagado / títulos recibidos.
  const gross = q * px;
  const qNet = q * (gross - fee) / gross;
  const b = gross / qNet;
  const paid = $('stockPayLiquid').checked ? round2(gross * fxMult(cur)) : 0;
  const lot = { q: qNet, b, d, paid, px, qIn: q, fee, feePct, feeIva };
  const editId = $('stockEditId').value;
  const lotIdx = $('stockEditLot').value;

  if (editId && lotIdx !== '') {
    const s = S.stocks.find(x => x.id === editId);
    if (!s || !s.lots[+lotIdx]) return;
    s.t = ticker;
    s.lots[+lotIdx] = lot;
  } else {
    let s = editId ? S.stocks.find(x => x.id === editId) : S.stocks.find(x => x.t === ticker && x.c === cur);
    if (!s) {
      s = { id: uid(), t: ticker, c: cur, p: px, lots: [], sales: [] };
      S.stocks.push(s);
    }
    s.lots.push(lot);
    S.settings.buyFeePct = feePct;
    S.settings.buyFeeIva = feeIva;
  }
  $('stockCurrency').disabled = false;
  saveState();
  closeModal('stockModal');
  render();
  toast('📈 Compra guardada');
  maybeRefreshMarket();
}
function updateStockPrice(id, val) {
  const p = parseFloat(val);
  const s = S.stocks.find(x => x.id === id);
  if (!s || isNaN(p) || p < 0) return;
  s.p = p;
  delete livePrices[id];   // ahora es un precio escrito a mano
  saveState();
  render();
}
function toggleStockHistory(id) { expandedStocks[id] = !expandedStocks[id]; render(); }
function deleteStock(id) {
  const s = S.stocks.find(x => x.id === id);
  if (!s) return;
  withUndo(`🗑️ ${s.t} eliminada con su historial`, () => {
    S.stocks = S.stocks.filter(x => x.id !== id);
    S.dividends = S.dividends.filter(d => d.stockId !== id);
  });
}
function deleteLot(id, idx) {
  const s = S.stocks.find(x => x.id === id);
  if (!s) return;
  withUndo('🗑️ Compra eliminada', () => { s.lots.splice(idx, 1); });
}

// ---------- Ajustar posición (cuadrar con GBM) ----------
// Corrige títulos y costo de toda la posición sin editar cada compra: escala los lotes
// en proporción (conservan fecha y lo pagado del saldo líquido) y guarda un registro en s.adj.
function openAdjustModal(id) {
  const s = S.stocks.find(x => x.id === id);
  if (!s) return;
  const q = stockQty(s), cost = stockCost(s);
  $('adjustStockId').value = id;
  $('adjustModalTitle').textContent = `✏️ Ajustar ${s.t}`;
  $('adjustAvgLabel').textContent = `Precio promedio (${s.c})`;
  $('adjustCostLabel').textContent = `Costo total (${s.c})`;
  $('adjustShares').value = +q.toFixed(6);
  $('adjustAvg').value = q > 0 ? +(cost / q).toFixed(4) : '';
  $('adjustCost').value = +cost.toFixed(2);
  updateAdjustSummary();
  openModal('adjustModal', 'adjustShares');
}
function updateAdjustSummary(changed) {
  const box = $('adjustSummary');
  const s = S.stocks.find(x => x.id === $('adjustStockId').value);
  if (!s || !box) return;
  const q = parseFloat($('adjustShares').value);
  let avg = parseFloat($('adjustAvg').value), cost = parseFloat($('adjustCost').value);
  if (q > 0) {
    if (changed === 'avg' && avg >= 0) { cost = q * avg; $('adjustCost').value = +cost.toFixed(2); }
    else if ((changed === 'cost' || changed === 'q') && cost >= 0) { avg = cost / q; $('adjustAvg').value = +avg.toFixed(4); }
  }
  if (!(q > 0) || !(cost >= 0)) { box.innerHTML = ''; return; }
  const q0 = stockQty(s), c0 = stockCost(s);
  const dq = q - q0, dc = cost - c0;
  const sign = n => (n > 0 ? '+' : n < 0 ? '−' : '');
  box.innerHTML = `
    <div><span>Títulos</span><span>${fmtQty(q0)} → ${fmtQty(q)}${Math.abs(dq) > 1e-9 ? ` (${sign(dq)}${fmtQty(Math.abs(dq))})` : ''}</span></div>
    <div><span>Precio promedio</span><span>${fmtCur(q0 > 0 ? c0 / q0 : 0, s.c)} → ${fmtCur(cost / q, s.c)}</span></div>
    <div><span>Costo total</span><span>${fmtCur(c0, s.c)} → ${fmtCur(cost, s.c)}${Math.abs(dc) >= 0.005 ? ` (${sign(dc)}${fmtCur(Math.abs(dc), s.c)})` : ''}</span></div>
    <div class="sell-summary-net"><span>Valor de mercado</span><span>${fmtCur(q * num(s.p), s.c)}</span></div>`;
}
function handleSaveAdjust(e) {
  e.preventDefault();
  const s = S.stocks.find(x => x.id === $('adjustStockId').value);
  if (!s) return;
  const q1 = parseFloat($('adjustShares').value);
  let c1 = parseFloat($('adjustCost').value);
  if (!(q1 > 0) || !(c1 >= 0)) return;
  const q0 = stockQty(s), c0 = stockCost(s);
  if (Math.abs(c1 - c0) < 0.005) c1 = c0;   // el campo muestra 2 decimales: no mover el costo por redondeo
  if (Math.abs(q1 - q0) < 1e-9 && Math.abs(c1 - c0) < 0.005) { closeModal('adjustModal'); toast('Sin cambios'); return; }
  closeModal('adjustModal');
  withUndo(`✏️ ${s.t} ajustada: ${fmtQty(q1)} títulos`, () => {
    if (q0 > 0 && c0 > 0) {
      const k = q1 / q0, r = c1 / c0;   // factor de títulos y de costo
      s.lots.forEach(l => {
        l.q = num(l.q) * k;
        l.b = num(l.b) * r / k;
        if (l.qIn != null) l.qIn = num(l.qIn) * k;
        if (l.px != null) l.px = num(l.px) * r / k;
      });
    } else {
      const first = s.lots.map(l => l.d).filter(Boolean).sort()[0] || today();
      const paid = s.lots.reduce((a, l) => a + num(l.paid), 0);
      s.lots = [{ q: q1, b: c1 / q1, d: first, paid }];
    }
    if (!Array.isArray(s.adj)) s.adj = [];
    s.adj.push({ id: uid(), d: today(), q0, q1, c0: round2(c0), c1: round2(c1) });
  });
}

function openSellModal(id) {
  const s = S.stocks.find(x => x.id === id);
  if (!s) return;
  const q = stockQty(s);
  $('sellStockId').value = id;
  $('sellModalTitle').textContent = `− Vender ${s.t}`;
  $('sellShares').value = '';
  $('sellShares').max = sellAllValue(q);
  $('sellMaxHint').textContent = `Tienes ${fmtQty(q)} títulos · Promedio ${fmtCur(stockAvg(s), s.c)}`;
  $('sellPriceLabel').textContent = `Precio de venta (${s.c})`;
  $('sellPrice').value = num(s.p) || '';
  $('sellDate').value = today();
  $('sellToLiquid').checked = true;
  // Comisión: por defecto 0.25% (GBM); se recuerda la última que usaste
  $('sellFeePct').value = S.settings.sellFeePct ?? 0.25;
  $('sellFeeIva').checked = !!S.settings.sellFeeIva;
  updateSellSummary();
  openModal('sellModal', 'sellShares');
}
const IVA_RATE = 0.16;
// Comisión total (en la moneda de la acción) sobre el monto bruto de la venta
function tradeFee(gross, pct, iva) {
  const p = Math.max(0, num(pct));
  return round2(gross * p / 100 * (iva ? 1 + IVA_RATE : 1));
}
function updateSellSummary() {
  const s = S.stocks.find(x => x.id === $('sellStockId').value);
  const box = $('sellSummary');
  if (!s || !box) return;
  const q = parseFloat($('sellShares').value), price = parseFloat($('sellPrice').value);
  if (!(q > 0) || !(price > 0)) { box.innerHTML = ''; return; }
  const gross = q * price;
  const fee = tradeFee(gross, $('sellFeePct').value, $('sellFeeIva').checked);
  const net = gross - fee;
  const gain = (price - stockAvg(s)) * q - fee;
  const mxnNote = s.c === 'USD' ? ` <span class="sell-summary-mxn">≈ ${fmtMxn(net * fxMult(s.c))}</span>` : '';
  box.innerHTML = `
    <div><span>Monto bruto</span><span>${fmtCur(gross, s.c)}</span></div>
    <div><span>Comisión${$('sellFeeIva').checked ? ' + IVA' : ''}</span><span>− ${fmtCur(fee, s.c)}</span></div>
    <div class="sell-summary-net"><span>Neto a recibir</span><span>${fmtCur(net, s.c)}${mxnNote}</span></div>
    <div><span>Ganancia de la venta</span><span style="color:${gain >= 0 ? 'var(--income)' : 'var(--expense)'};">${fmtCur(gain, s.c)}</span></div>`;
}
// Cantidad total redondeada a 6 decimales para evitar residuos de punto flotante (ej. 0.35290000000000005)
const sellAllValue = q => +num(q).toFixed(6);
function fillSellAll() {
  const s = S.stocks.find(x => x.id === $('sellStockId').value);
  if (!s) return;
  $('sellShares').value = sellAllValue(stockQty(s));
  updateSellSummary();
}
function handleSaveSell(e) {
  e.preventDefault();
  const s = S.stocks.find(x => x.id === $('sellStockId').value);
  if (!s) return;
  let q = parseFloat($('sellShares').value);
  const price = parseFloat($('sellPrice').value);
  const have = stockQty(s);
  // Si la cantidad coincide con todo lo que tienes, vender exactamente todo (sin residuos)
  if (Math.abs(q - have) < 1e-6) q = have;
  if (isNaN(q) || q <= 0 || isNaN(price) || price <= 0) return;
  if (q > have + 1e-9) { toast(`⚠️ Solo tienes ${fmtQty(have)} títulos.`); return; }
  const feePct = Math.max(0, num($('sellFeePct').value));
  const feeIva = $('sellFeeIva').checked;
  S.settings.sellFeePct = feePct;
  S.settings.sellFeeIva = feeIva;
  const fee = tradeFee(q * price, feePct, feeIva);
  const avg = stockAvg(s);
  const remaining = have - q;
  const paidTotal = s.lots.reduce((a, l) => a + num(l.paid), 0);
  const firstDate = s.lots.map(l => l.d).filter(Boolean).sort()[0] || null;
  // Mantener el costo promedio para los títulos restantes
  s.lots = remaining > 1e-9 ? [{ q: remaining, b: avg, d: firstDate, paid: round2(paidTotal * remaining / have) }] : [];
  s.sales.push({
    id: uid(), q, price, avg, d: $('sellDate').value || today(),
    bd: firstDate,   // fecha de la primera compra (para comparar contra el mercado)
    fee, feePct, feeIva,   // comisión de la casa de bolsa (moneda de la acción)
    mxn: round2((q * price - fee) * fxMult(s.c)),   // neto depositado
    gain: (price - avg) * q - fee,
    liquid: $('sellToLiquid').checked,
    paidRemoved: round2(paidTotal - (remaining > 1e-9 ? paidTotal * remaining / have : 0))
  });
  saveState();
  closeModal('sellModal');
  render();
  toast('💰 Venta registrada');
}
function deleteSale(stockId, saleId) {
  const s = S.stocks.find(x => x.id === stockId);
  if (!s) return;
  const x = s.sales.find(v => v.id === saleId);
  if (!x) return;
  withUndo('↩️ Venta anulada: los títulos regresaron a tu posición', () => {
    s.lots.push({ q: x.q, b: x.avg, d: x.bd || x.d, paid: num(x.paidRemoved) });
    s.sales = s.sales.filter(v => v.id !== saleId);
  });
}

function openDividendModal(stockId = null) {
  const open = S.stocks;
  if (!open.length) { toast('Primero agrega una acción a tu portafolio.'); return; }
  $('divStock').innerHTML = open.map(s => `<option value="${s.id}" ${s.id === stockId ? 'selected' : ''}>${esc(s.t)} (${s.c})</option>`).join('');
  $('divAmount').value = '';
  $('divDate').value = today();
  updateDividendLabel();
  openModal('dividendModal', 'divAmount');
}
function updateDividendLabel() {
  const s = S.stocks.find(x => x.id === $('divStock').value);
  $('divAmountLabel').textContent = `Monto neto recibido (${s ? s.c : 'USD'})`;
}
function handleSaveDividend(e) {
  e.preventDefault();
  const s = S.stocks.find(x => x.id === $('divStock').value);
  const a = parseFloat($('divAmount').value);
  if (!s || isNaN(a) || a <= 0) return;
  S.dividends.push({ id: uid(), stockId: s.id, t: s.t, c: s.c, a, mxn: round2(a * fxMult(s.c)), d: $('divDate').value || today() });
  saveState();
  closeModal('dividendModal');
  render();
  toast('💰 Dividendo registrado');
}
function deleteDividend(id) {
  withUndo('🗑️ Dividendo eliminado', () => { S.dividends = S.dividends.filter(d => d.id !== id); });
}

// ---------- Tipo de cambio ----------
function updateFxRate(val) {
  const x = parseFloat(val);
  if (isNaN(x) || x <= 0) return;
  S.fx = x;
  S.fxd = today();
  saveState();
  render();
}

async function fetchJson(url, ms = 7000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}
async function refreshFx(silent) {
  const btn = $('fxAutoBtn');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Consultando…'; }
  const sources = [
    ['https://api.frankfurter.dev/v1/latest?base=USD&symbols=MXN', j => j && j.rates && j.rates.MXN],
    ['https://api.frankfurter.app/latest?from=USD&to=MXN', j => j && j.rates && j.rates.MXN],
    ['https://open.er-api.com/v6/latest/USD', j => j && j.rates && j.rates.MXN]
  ];
  let rate = null;
  for (const [url, pick] of sources) {
    try { rate = num(pick(await fetchJson(url))); if (rate > 0) break; } catch (e) { rate = null; }
  }
  if (!isAuthenticated) return;
  if (rate > 0) {
    S.fx = Math.round(rate * 10000) / 10000;
    S.fxd = today();
    saveState();
    render();
    if (!silent) toast(`💱 Tipo de cambio actualizado: $${S.fx} MXN`);
  } else {
    if (btn) { btn.disabled = false; btn.textContent = '🔄 Actualizar automático'; }
    if (!silent) toast('⚠️ No se pudo obtener el tipo de cambio. Revisa tu conexión.');
  }
}

// ==========================================
// PRECIOS EN VIVO Y COMPARACIÓN CON EL MERCADO (desde Stocks App)
// ==========================================
// Stocks App expone /api/public/market con precios de Yahoo Finance (sin datos tuyos ni inicio de sesión).
const BENCH_KEY = 'bc_bench_v1';      // caché diaria de los índices (datos públicos, no se cifran)
const BENCH = {
  USD: { sym: '^GSPC', name: 'S&P 500' },
  MXN: { sym: '^MXX', name: 'IPC (BMV)' }
};
const MARKET_TTL = 5 * 60 * 1000;
let market = { at: 0, busy: false, ok: null, missing: [], again: false };
const livePrices = {};                // {stockId: {pct, stale}}
let benchData = null;                 // {d, series: {símbolo: [{t, c}]}}
let stocksBase = null;                // la dirección de Stocks App que respondió

function stocksBaseUrls() {
  const urls = [];
  if (stocksBase) urls.push(stocksBase);
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) urls.push('http://localhost:3000');
  const cfg = window.BC_STOCKS && window.BC_STOCKS.url;
  if (cfg) urls.push(String(cfg).replace(/\/+$/, ''));
  return [...new Set(urls)];
}

// GBM y Yahoo nombran distinto: WALMEX* (BMV) → WALMEX.MX · BRK.B → BRK-B
function yahooSymbol(s) {
  const t = String(s.t || '').trim().toUpperCase().replace(/\s+/g, '').replace(/\*+$/, '');
  if (s.c === 'MXN') return t.includes('.') ? t : `${t}.MX`;
  return /^[A-Z]+\.[A-Z]$/.test(t) ? t.replace('.', '-') : t;
}
function stocksLink(s) {
  const base = stocksBaseUrls().slice(-1)[0];
  return base ? `${base}/stock/${encodeURIComponent(yahooSymbol(s))}` : null;
}

async function marketFetch(query) {
  let lastErr = null;
  for (const base of stocksBaseUrls()) {
    try {
      const j = await fetchJson(`${base}/api/public/market?${query}`, 9000);
      stocksBase = base;
      return j;
    } catch (e) { lastErr = e; }
  }
  stocksBase = null;
  throw lastErr || new Error('Stocks App no está configurada');
}

function maybeRefreshMarket() {
  // También consulta si hay una acción nueva que todavía no tiene precio en vivo.
  const pending = S.stocks.some(s => stockQty(s) > 0 && !livePrices[s.id] && !market.missing.includes(s.t));
  if (pending || Date.now() - market.at > MARKET_TTL) refreshMarket(true);
}

async function refreshMarket(silent) {
  const open = S.stocks.filter(s => stockQty(s) > 0);
  if (!stocksBaseUrls().length) return;
  if (market.busy) { market.again = true; return; }   // se repite al terminar la consulta en curso
  market.busy = true;
  if (!silent && isAuthenticated) render();
  let ok = false, missing = [], changed = 0;
  try {
    if (open.length) {
      const syms = [...new Set(open.map(yahooSymbol))];
      const j = await marketFetch('symbols=' + encodeURIComponent(syms.join(',')));
      if (!j.quotes || !j.quotes.length) throw new Error('Stocks App no pudo leer precios');
      const bySym = new Map(j.quotes.map(q => [String(q.symbol).toUpperCase(), q]));
      if (!isAuthenticated) { market.busy = false; return; }
      open.forEach(s => {
        const q = bySym.get(yahooSymbol(s));
        const p = q ? num(q.price) : 0;
        // Si Yahoo da otra moneda, el ticker probablemente es otro: no se toca el precio.
        if (!(p > 0) || (q.currency && String(q.currency).toUpperCase() !== s.c)) { missing.push(s.t); return; }
        livePrices[s.id] = { pct: q.changePct == null ? null : num(q.changePct), stale: !!q.stale };
        if (Math.abs(p - num(s.p)) > 1e-9) { s.p = p; changed++; }
      });
    }
    ok = true;
  } catch (e) { ok = false; }
  if (ok) { try { await loadBench(); } catch (e) {} }
  const again = market.again;
  market = { at: Date.now(), busy: false, ok, missing };
  if (!isAuthenticated) return;
  if (again) { refreshMarket(silent); return; }
  if (changed) saveState();
  render();
  if (!silent) {
    if (!ok) toast('⚠️ No se pudo conectar con Stocks App. Puedes seguir escribiendo los precios a mano.', 4000);
    else toast(missing.length ? `📡 Precios actualizados. Sin precio para: ${missing.join(', ')}` : '📡 Precios actualizados', 3500);
  }
}

async function loadBench() {
  if (benchData && benchData.d === today()) return benchData;
  try {
    const c = JSON.parse(localStorage.getItem(BENCH_KEY) || 'null');
    if (c && c.d === today() && c.series) return (benchData = c);
  } catch (e) {}
  const j = await marketFetch('bench=' + encodeURIComponent(Object.values(BENCH).map(b => b.sym).join(',')));
  const series = {};
  Object.values(BENCH).forEach(b => {
    const pts = (j.bench && j.bench[b.sym]) || [];
    const clean = pts.filter(p => p && num(p.t) > 0 && num(p.c) > 0).map(p => ({ t: num(p.t), c: num(p.c) }));
    if (clean.length > 1) series[b.sym] = clean;
  });
  if (!Object.keys(series).length) throw new Error('sin datos de índices');
  benchData = { d: today(), series };
  try { localStorage.setItem(BENCH_KEY, JSON.stringify(benchData)); } catch (e) {}
  return benchData;
}

// Cierre del índice en una fecha (o el último antes). null si la fecha es anterior a los datos.
function closeOn(pts, dateIso) {
  const t = new Date(dateIso + 'T21:00:00Z').getTime();
  if (!(t >= pts[0].t - 7 * 86400000)) return null;
  let best = pts[0];
  for (const p of pts) { if (p.t <= t) best = p; else break; }
  return best.c;
}

// "Si hubieras puesto el mismo dinero en el índice, en las mismas fechas": cada compra compra
// unidades del índice y cada venta las vende. Los dividendos no se cuentan en ninguno de los dos lados.
function benchCompare(cur) {
  const b = BENCH[cur];
  const pts = benchData && benchData.series && benchData.series[b.sym];
  if (!pts) return null;
  const now = pts[pts.length - 1].c;
  let bought = 0, proceeds = 0, units = 0, value = 0, flows = 0, approx = false;
  const flow = (amount, d, sign) => {
    let px = d ? closeOn(pts, d) : null;
    if (!px) { px = pts[0].c; approx = true; }
    units += sign * amount / px;
    flows++;
  };
  S.stocks.filter(s => s.c === cur).forEach(s => {
    const first = s.lots.map(l => l.d).filter(Boolean).sort()[0] || null;
    s.lots.forEach(l => {
      const amt = num(l.q) * num(l.b);
      bought += amt;
      flow(amt, l.d, 1);
    });
    s.sales.forEach(x => {
      const cost = num(x.q) * num(x.avg);
      const bd = x.bd || first || x.d;
      if (!x.bd) approx = true;     // ventas registradas antes de guardar la fecha de compra
      bought += cost;
      flow(cost, bd, 1);
      const pr = num(x.q) * num(x.price) - num(x.fee);
      proceeds += pr;
      flow(pr, x.d, -1);
    });
    value += stockQty(s) * num(s.p);
  });
  if (!flows || bought <= 0) return null;
  const mine = value + proceeds - bought;
  const bench = units * now + proceeds - bought;
  return { cur, name: b.name, mine, bench, minePct: (mine / bought) * 100, benchPct: (bench / bought) * 100, beat: mine - bench, approx };
}

function agoText(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'hace un momento';
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `hace ${h} h` : `hace ${Math.round(h / 24)} d`;
}

function renderMarketCard() {
  if (!S.stocks.length) return '';
  const configured = stocksBaseUrls().length > 0;
  let status;
  if (!configured) status = 'Configura la dirección de Stocks App en <b>cloud-config.js</b> para traer precios en vivo.';
  else if (market.busy) status = '⏳ Consultando precios…';
  else if (market.ok === true) status = `<span class="live-dot"></span> Precios en vivo de Stocks App · ${agoText(market.at)}`;
  else if (market.ok === false) status = '⚠️ No hay conexión con Stocks App: se usan los precios que escribiste.';
  else status = 'Los precios se traen de Stocks App al abrir esta sección.';
  const missing = market.ok && market.missing.length
    ? `<div class="market-note">Sin precio para <b>${market.missing.map(esc).join(', ')}</b>: revisa que el ticker sea el de la bolsa (por ejemplo WALMEX para BMV o AAPL para EE.UU.). Mientras, puedes escribirlo a mano.</div>` : '';

  const rows = ['USD', 'MXN'].map(benchCompare).filter(Boolean);
  const label = { USD: '🇺🇸 Tus acciones de EE.UU.', MXN: '🇲🇽 Tus acciones mexicanas' };
  const cmp = rows.length ? rows.map(r => `
      <div class="bench-row ${r.beat >= 0 ? 'win' : 'lose'}">
        <div class="bench-title">${label[r.cur]} vs ${r.name}</div>
        <div class="bench-line">Tu resultado: <b style="color:${r.mine >= 0 ? 'var(--income)' : 'var(--expense)'}">${fmtCur(r.mine, r.cur)}</b> (${fmtPct(r.minePct)})</div>
        <div class="bench-line">El mismo dinero en el ${r.name}, en las mismas fechas: <b style="color:${r.bench >= 0 ? 'var(--income)' : 'var(--expense)'}">${fmtCur(r.bench, r.cur)}</b> (${fmtPct(r.benchPct)})</div>
        <div class="bench-verdict" style="color:${r.beat >= 0 ? 'var(--income)' : 'var(--expense)'}">${r.beat >= 0 ? `Le vas ganando al mercado por ${fmtCur(r.beat, r.cur)}.` : `El mercado te va ganando por ${fmtCur(-r.beat, r.cur)}.`}</div>
        ${r.approx ? '<div class="market-note">Aproximado: algunas compras o ventas no tienen fecha exacta o son de hace más de 5 años.</div>' : ''}
      </div>`).join('')
    : `<div class="market-note">${market.ok ? 'Registra compras con fecha para comparar tu portafolio contra el S&amp;P 500 y el IPC.' : 'La comparación contra el S&amp;P 500 y el IPC aparece cuando hay conexión con Stocks App.'}</div>`;

  return `
    <div class="card">
      <div class="card-title-row" style="flex-wrap:wrap; gap:8px;">
        <div class="card-title">🏁 ¿Le ganas al mercado?</div>
        ${configured ? `<button class="period-pill" onclick="refreshMarket(false)" ${market.busy ? 'disabled' : ''}>🔄 Actualizar precios</button>` : ''}
      </div>
      <div class="market-status">${status}</div>
      ${missing}
      ${cmp}
      <div class="market-note">No incluye dividendos ni comisiones. Datos de Yahoo Finance; pueden tener retraso.</div>
    </div>`;
}

// ==========================================
// PLANEACIÓN: FACTURAS, RECURRENTES, PRESUPUESTOS, METAS
// ==========================================
function openInvoiceModal(id = null) {
  const inv = id ? S.invoices.find(i => i.id === id) : null;
  const due = new Date(); due.setDate(due.getDate() + 30);
  $('invEditId').value = inv ? inv.id : '';
  $('invModalTitle').textContent = inv ? '✏️ Editar Cuenta por Cobrar' : '🧾 Nueva Cuenta por Cobrar';
  $('invClient').value = inv ? inv.client : '';
  $('invConcept').value = inv ? (inv.concept || '') : '';
  $('invAmount').value = inv ? inv.a : '';
  $('invIssued').value = inv ? inv.issued : today();
  $('invDue').value = inv ? inv.due : iso(due);
  const defAcct = inv ? inv.acct : ((S.cards.find(c => c.type !== 'credit') || {}).id || 'cash');
  $('invAccount').innerHTML = accountOptionsHtml(defAcct, { cash: true });
  $('invCategory').innerHTML = incomeCats().map(c => `<option value="${esc(c.name)}">${c.icon} ${esc(c.name)}</option>`).join('');
  $('invCategory').value = inv ? inv.cat : 'Cliente Freelance';
  openModal('invoiceModal', 'invClient');
}
function handleSaveInvoice(e) {
  e.preventDefault();
  const a = parseFloat($('invAmount').value);
  const client = $('invClient').value.trim();
  if (!client || isNaN(a) || a <= 0) return;
  const data = {
    client, concept: $('invConcept').value.trim(), a: round2(a),
    issued: $('invIssued').value || today(), due: $('invDue').value || today(),
    acct: $('invAccount').value || 'cash', cat: $('invCategory').value
  };
  if (data.due < data.issued) { toast('⚠️ El vencimiento no puede ser antes de la emisión.'); return; }
  const id = $('invEditId').value;
  if (id) { const inv = S.invoices.find(i => i.id === id); if (inv) Object.assign(inv, data); }
  else S.invoices.push(Object.assign({ id: uid(), status: 'pending' }, data));
  saveState(); closeModal('invoiceModal'); render();
  toast('🧾 Factura guardada');
}
function markInvoicePaid(id) {
  const inv = S.invoices.find(i => i.id === id);
  if (!inv) return;
  const acct = inv.acct === 'cash' || S.cards.find(c => c.id === inv.acct) ? inv.acct : (S.cards[0] ? S.cards[0].id : 'cash');
  withUndo(`✅ Cobro de ${fmtMxn(inv.a)} registrado en ${accountName(acct)}`, () => {
    inv.txRef = addMovement({ k: 'in', a: inv.a, n: `Cobro ${inv.client}${inv.concept ? ' · ' + inv.concept : ''}`, d: today(), c: inv.cat, acct, tax: defaultTaxFor(inv.cat), inv: inv.id });
    inv.status = 'paid';
    inv.paidDate = today();
  });
}
function markInvoiceUnpaid(id) {
  const inv = S.invoices.find(i => i.id === id);
  if (!inv) return;
  withUndo('↩️ Cobro anulado: se quitó el ingreso', () => {
    S.tx = S.tx.filter(t => t.inv !== id);
    S.cashTx = S.cashTx.filter(t => t.inv !== id);
    inv.status = 'pending'; inv.paidDate = null; inv.txRef = null;
  });
}
function deleteInvoice(id) {
  withUndo('🗑️ Cuenta por cobrar eliminada', () => { S.invoices = S.invoices.filter(i => i.id !== id); });
}

function fillRecCategories(selected) {
  const cats = catsFor($('recType').value);
  $('recCategory').innerHTML = cats.map(c => `<option value="${esc(c.name)}">${c.icon} ${esc(c.name)}</option>`).join('');
  $('recCategory').value = selected && cats.find(c => c.name === selected) ? selected : cats[0].name;
}
function openRecurringModal(id = null) {
  const r = id ? S.recurring.find(x => x.id === id) : null;
  $('recEditId').value = r ? r.id : '';
  $('recModalTitle').textContent = r ? '✏️ Editar Recurrente' : '🔁 Nuevo Movimiento Recurrente';
  $('recType').value = r ? r.k : 'out';
  $('recFreq').value = r ? r.freq : 'monthly';
  $('recNote').value = r ? r.n : '';
  $('recAmount').value = r ? r.a : '';
  $('recAccount').innerHTML = accountOptionsHtml(r ? r.acct : (S.cards[0] ? S.cards[0].id : 'cash'), { cash: true });
  fillRecCategories(r ? r.c : null);
  $('recNext').value = r ? r.next : today();
  openModal('recurringModal', 'recNote');
}
function handleSaveRecurring(e) {
  e.preventDefault();
  const a = parseFloat($('recAmount').value);
  const n = $('recNote').value.trim();
  const next = $('recNext').value;
  if (!n || isNaN(a) || a <= 0 || !next) return;
  const data = { k: $('recType').value, a: round2(a), n, c: $('recCategory').value, acct: $('recAccount').value || 'cash', freq: $('recFreq').value, next, day: parseIso(next).getDate() };
  const id = $('recEditId').value;
  if (id) { const r = S.recurring.find(x => x.id === id); if (r) Object.assign(r, data); }
  else S.recurring.push(Object.assign({ id: uid(), active: true }, data));
  const created = processRecurring();
  saveState(); closeModal('recurringModal'); render();
  toast(created ? `🔁 Guardado · ${created} movimiento(s) registrados` : '🔁 Recurrente guardado');
}
function toggleRecurring(id) {
  const r = S.recurring.find(x => x.id === id);
  if (!r) return;
  r.active = !r.active;
  if (r.active && r.next < today() && confirm('La próxima fecha ya pasó. ¿Moverla a hoy para no registrar pagos atrasados?')) r.next = today();
  const created = r.active ? processRecurring() : 0;
  saveState(); render();
  if (created) toast(`🔁 ${created} movimiento(s) registrados`);
}
function deleteRecurring(id) {
  withUndo('🗑️ Recurrente eliminado (los movimientos ya registrados se quedan)', () => { S.recurring = S.recurring.filter(x => x.id !== id); });
}

// ---------- Categorías propias ----------
function categoriesSettingsHtml() {
  const row = c => `
    <div class="plan-row">
      <div class="plan-row-top">
        <div class="plan-row-title"><span class="cat-dot" style="background:${esc(c.color)};"></span> ${esc(c.icon)} ${esc(c.name)}</div>
        <div class="stock-actions" style="margin-top:0;">
          <button class="mini-btn" onclick="openCategoryModal('${c.id}')" aria-label="Editar ${esc(c.name)}">✏️</button>
          <button class="mini-btn danger" onclick="deleteCategory('${c.id}')" aria-label="Eliminar ${esc(c.name)}">🗑️</button>
        </div>
      </div>
    </div>`;
  const group = (k, title) => {
    const list = customCats(k);
    return `<div class="plan-row-sub" style="margin:12px 0 6px;">${title}</div>
      ${list.length ? list.map(row).join('') : `<div class="form-hint" style="margin-bottom:6px;">Aún no tienes categorías propias de ${k === 'in' ? 'ingreso' : 'gasto'}.</div>`}`;
  };
  return `
    <div class="card">
      <div class="card-title-row" style="flex-wrap:wrap; gap:8px;">
        <div class="card-title">🏷️ Mis Categorías</div>
        <button class="period-pill active" onclick="openCategoryModal()">+ Nueva</button>
      </div>
      <p style="font-size:13px; color:var(--text-muted);">Además de las categorías de fábrica, crea las tuyas (ej. Gasolina, Mascotas, Cliente ABC). Si cambias el nombre, tus movimientos se actualizan solos.</p>
      ${group('out', 'Gastos')}
      ${group('in', 'Ingresos')}
      <p class="form-hint" style="margin-top:10px;">También puedes editar o eliminar cualquier categoría (incluso las de fábrica) con el ✏️ junto a "Categoría" al registrar un movimiento.</p>
      ${(S.hiddenCats || []).length ? `<button class="period-pill" style="margin-top:8px;" onclick="restoreBuiltinCats()">↩️ Restaurar ${S.hiddenCats.length} de fábrica eliminada${S.hiddenCats.length === 1 ? '' : 's'}</button>` : ''}
    </div>`;
}

// Abre el editor para cualquier categoría: propia (id) o de fábrica (por nombre)
function openCategoryModalFor(k, id, name) {
  if (id) return openCategoryModal(id);
  const b = (k === 'in' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES).find(c => c.name === name);
  if (b) openCategoryModal(null, k, b);
}
function openCategoryModal(id = null, type = 'out', builtin = null) {
  const c = id ? (S.customCats || []).find(x => x.id === id) : builtin;
  const editing = !!c;
  $('catEditId').value = c && c.id ? c.id : '';
  $('catBase').value = builtin ? builtin.name : '';
  $('catModalTitle').textContent = editing ? '✏️ Editar Categoría' : '🏷️ Nueva Categoría';
  $('catType').value = c && c.k ? c.k : (type === 'in' ? 'in' : 'out');
  $('catType').disabled = editing;
  $('catName').value = c ? c.name : '';
  $('catIcon').value = c ? c.icon : '';
  $('catErrorMsg').textContent = '';
  $('catDeleteBtn').classList.toggle('hidden', !editing);
  $('catEditHint').classList.toggle('hidden', !editing);
  const color = c ? c.color : CAT_COLORS[(S.customCats || []).length % CAT_COLORS.length];
  $('catColor').value = color;
  $('catColorPicker').innerHTML = CAT_COLORS.map(col => `
    <button type="button" class="cat-color-btn ${col === color ? 'selected' : ''}" style="background:${col};" onclick="selectCatColor('${col}', this)" aria-label="Color ${col}" aria-pressed="${col === color}"></button>`).join('');
  openModal('categoryModal', 'catName');
}
function selectCatColor(col, btn) {
  $('catColor').value = col;
  $('catColorPicker').querySelectorAll('.cat-color-btn').forEach(b => { b.classList.remove('selected'); b.setAttribute('aria-pressed', 'false'); });
  btn.classList.add('selected');
  btn.setAttribute('aria-pressed', 'true');
}
function renameCategoryEverywhere(oldName, newName) {
  if (oldName === newName) return;
  S.tx.concat(S.cashTx, S.recurring).forEach(m => { if (m.c === oldName) m.c = newName; });
  S.invoices.forEach(i => { if (i.cat === oldName) i.cat = newName; });
  if (S.budgets[oldName] !== undefined) { S.budgets[newName] = S.budgets[oldName]; delete S.budgets[oldName]; }
}
function handleSaveCategory(e) {
  e.preventDefault();
  const id = $('catEditId').value;
  const base = $('catBase').value;
  const k = $('catType').value === 'in' ? 'in' : 'out';
  const name = $('catName').value.trim().replace(/\s+/g, ' ');
  const icon = $('catIcon').value.trim() || '📌';
  const color = $('catColor').value || '#64748b';
  const err = $('catErrorMsg');
  if (!name) { err.textContent = 'Escribe un nombre.'; return; }
  const taken = incomeCats().concat(expenseCats())
    .some(c => !(id && c.id === id) && !(base && !c.id && c.name === base) && c.name.toLowerCase() === name.toLowerCase());
  if (taken || name === ADJUST_CATEGORY) { err.textContent = 'Ya existe una categoría con ese nombre.'; return; }
  if (!Array.isArray(S.customCats)) S.customCats = [];
  const wasSelected = $('txCategory').value;
  let oldName = null;
  if (id) {
    const c = S.customCats.find(x => x.id === id);
    if (!c) return;
    oldName = c.name;
    renameCategoryEverywhere(c.name, name);
    Object.assign(c, { name, icon, color });
  } else if (base) {
    // Editar una de fábrica: se guarda como propia que ocupa su lugar
    oldName = base;
    renameCategoryEverywhere(base, name);
    S.customCats.push({ id: 'cat_' + uid(), k, name, icon, color, base });
  } else {
    S.customCats.push({ id: 'cat_' + uid(), k, name, icon, color });
  }
  saveState();
  closeModal('categoryModal');
  render();
  // Refrescar el formulario de movimiento si está abierto (nueva: dejarla seleccionada; renombrada: seguir seleccionada)
  if ($('txModal').classList.contains('open') && $('txType').value === k) {
    const sel = oldName === null ? name : (wasSelected === oldName ? name : wasSelected);
    fillTxChips(k, sel, txChipsAll || txCatEditing);
  }
  toast(oldName !== null ? '✏️ Categoría actualizada' : '🏷️ Categoría creada');
}
// Elimina una categoría (propia o de fábrica). Los movimientos que ya la usan conservan su nombre.
function deleteCategory(id, baseName = null) {
  const c = id ? (S.customCats || []).find(x => x.id === id) : null;
  const base = c ? c.base : baseName;
  const name = c ? c.name : baseName;
  if (!name) return;
  const k = c ? c.k : (INCOME_CATEGORIES.some(x => x.name === baseName) ? 'in' : 'out');
  if (catsFor(k).length <= 1) { toast('⚠️ Debe quedar al menos una categoría'); return; }
  withUndo(`🗑️ Categoría "${name}" eliminada (tus movimientos conservan el nombre)`, () => {
    if (c) S.customCats = S.customCats.filter(x => x.id !== id);
    if (base) {
      if (!Array.isArray(S.hiddenCats)) S.hiddenCats = [];
      if (!S.hiddenCats.includes(base)) S.hiddenCats.push(base);
    }
    delete S.budgets[name];
  });
  if ($('txModal').classList.contains('open') && $('txType').value === k) {
    const sel = $('txCategory').value;
    fillTxChips(k, sel === name ? catsFor(k)[0].name : sel, txChipsAll || txCatEditing);
  }
}
function deleteCategoryFromModal() {
  const id = $('catEditId').value, base = $('catBase').value;
  closeModal('categoryModal');
  deleteCategory(id || null, id ? null : base);
}
function restoreBuiltinCats() {
  withUndo('↩️ Categorías de fábrica restauradas', () => { S.hiddenCats = []; });
}

function setBudget(catIdx, val) {
  const cat = expenseCats()[catIdx];
  if (!cat) return;
  const v = parseFloat(val);
  if (isNaN(v) || v <= 0) delete S.budgets[cat.name];
  else S.budgets[cat.name] = round2(v);
  saveState(); render();
}

function openGoalModal(id = null) {
  const g = id ? S.goals.find(x => x.id === id) : null;
  $('goalEditId').value = g ? g.id : '';
  $('goalModalTitle').textContent = g ? '✏️ Editar Meta' : '🎯 Nueva Meta de Ahorro';
  $('goalName').value = g ? g.name : '';
  $('goalTarget').value = g ? g.target : '';
  $('goalSaved').value = g ? g.saved : 0;
  $('goalDue').value = g ? (g.due || '') : '';
  openModal('goalModal', 'goalName');
}
function handleSaveGoal(e) {
  e.preventDefault();
  const name = $('goalName').value.trim();
  const target = parseFloat($('goalTarget').value);
  if (!name || isNaN(target) || target <= 0) return;
  const data = { name, target: round2(target), saved: round2(Math.max(0, parseFloat($('goalSaved').value) || 0)), due: $('goalDue').value || null };
  const id = $('goalEditId').value;
  if (id) { const g = S.goals.find(x => x.id === id); if (g) Object.assign(g, data); }
  else S.goals.push(Object.assign({ id: uid() }, data));
  saveState(); closeModal('goalModal'); render();
  toast('🎯 Meta guardada');
}
function contributeGoal(id) {
  const g = S.goals.find(x => x.id === id);
  if (!g) return;
  openValueModal({
    title: `＋ Abonar a "${g.name}"`,
    label: 'Monto a abonar ($ MXN)',
    hint: 'Usa un número negativo si sacaste dinero de esta meta.',
    btn: 'Guardar Abono',
    onSave: v => {
      const before = g.saved;
      g.saved = round2(Math.max(0, g.saved + v));
      saveState(); render();
      if (before < g.target && g.saved >= g.target) toast(`🏆 ¡Meta "${g.name}" cumplida!`, 4000);
      else toast('🎯 Abono registrado');
    }
  });
}
function deleteGoal(id) {
  withUndo('🗑️ Meta eliminada', () => { S.goals = S.goals.filter(x => x.id !== id); });
}

// ==========================================
// AUTENTICACIÓN
// ==========================================
async function handleAuth(e) {
  e.preventDefault();
  const pass = $('lockPassInput').value.trim();
  const err = $('lockErrorMsg');
  const btn = $('lockSubmitBtn');
  const setLoading = on => { if (btn) { btn.disabled = on; if (on) btn.textContent = '⏳ Verificando…'; } };
  unlockedSnapshot = null;
  // Con sincronización activa: traer primero la versión más reciente de la nube
  // (sin esperar más de unos segundos: si la red está lenta se abre con la copia local)
  if (typeof cloudWaitBeforeUnlock === 'function' && typeof Cloud !== 'undefined' && Cloud.client) {
    setLoading(true);
    await cloudWaitBeforeUnlock();
  }
  const vault = readVault();
  const legacy = readLegacy();
  const wrong = () => {
    setLoading(false);
    render();
    const e2 = $('lockErrorMsg');
    if (typeof faceIdOnWrongPassword === 'function' && faceIdOnWrongPassword()) {
      render();
      const e3 = $('lockErrorMsg');
      if (e3) e3.textContent = '⚠️ Tu contraseña cambió en otro dispositivo. Escríbela y vuelve a activar Face ID en Ajustes.';
      return;
    }
    if (e2) e2.textContent = '❌ Contraseña incorrecta. Toca "Ver pista" para recordarla.';
  };

  try {
    if (vault) {
      setLoading(true);
      if (vault.plain) {
        if (pass !== vault.pass) return wrong();
        session = { key: null, salt: null, iter: 0, hint: vault.hint || '', plain: true, pass };
        S = normalizeState(JSON.parse(vault.data));
      } else {
        if (!hasCrypto) { err.textContent = '⚠️ Abre la app desde el archivo local o https para descifrar tus datos.'; setLoading(false); return; }
        const salt = b64ToBuf(vault.salt);
        const iter = vault.iter || PBKDF2_ITER;
        const key = await deriveKey(pass, salt, iter);
        let json;
        try { json = await decryptText(key, vault.iv, vault.ct); } catch (x) { return wrong(); }
        session = { key, salt, iter, hint: vault.hint || '', plain: false, pass: null };
        S = normalizeState(JSON.parse(json));
        unlockedSnapshot = JSON.stringify(S);
      }
    } else if (legacy && legacy.pass) {
      // Migración del formato anterior (contraseña en texto plano)
      if (pass !== String(legacy.pass).trim()) return wrong();
      setLoading(true);
      await createSession(pass, legacy.passHint || '');
      S = normalizeState(legacy);
      isAuthenticated = true;
      await persist();
      if (readVault()) localStorage.removeItem(LEGACY_KEY);
      toast('🔐 Tus datos ahora están cifrados', 4000);
    } else {
      // Primer uso
      const confirmP = ($('lockPassConfirm') || {}).value || '';
      const hint = (($('lockPassHint') || {}).value || '').trim();
      if (pass.length < 4) { err.textContent = '⚠️ La contraseña debe tener al menos 4 caracteres.'; return; }
      if (pass !== confirmP.trim()) { err.textContent = '❌ Las contraseñas no coinciden.'; $('lockPassConfirm').value = ''; $('lockPassConfirm').focus(); return; }
      if (!hint) { err.textContent = '⚠️ La pista es obligatoria.'; $('lockPassHint').focus(); return; }
      if (hint.toLowerCase().includes(pass.toLowerCase())) { err.textContent = '⚠️ La pista no debe contener la contraseña.'; $('lockPassHint').focus(); return; }
      setLoading(true);
      await createSession(pass, hint);
      S = normalizeState(legacy || {});
      isAuthenticated = true;
      await persist();
      if (legacy && readVault()) localStorage.removeItem(LEGACY_KEY);
    }
  } catch (x) {
    console.error(x);
    setLoading(false);
    err.textContent = '⚠️ Error al abrir tus datos: ' + (x && x.message ? x.message : x);
    return;
  }
  onUnlocked();
}

function onUnlocked() {
  isAuthenticated = true;
  lastActivity = Date.now();
  reportMonth = thisMonth();
  if (typeof cloudAfterUnlock === 'function') cloudAfterUnlock(unlockedSnapshot);
  const created = processRecurring();
  saveState();
  render();
  if (created) toast(`🔁 Se registraron ${created} movimiento(s) recurrente(s)`, 4000);
  if (S.settings.autoFx && S.fxd !== today() && navigator.onLine !== false) refreshFx(true);
  if (navigator.onLine !== false) maybeRefreshMarket();
}

async function lockSession() {
  if (!isAuthenticated) return;
  await saveChain;
  if (typeof cloudOnLock === 'function') cloudOnLock();
  document.querySelectorAll('.toast.has-action').forEach(el => el.remove());
  fabOpen = false;
  S = defaultState();
  session = emptySession();
  isAuthenticated = false;
  selectedBankCardId = null;
  closeAllModals();
  render();
}

function togglePassVisibility(id, btn) {
  const inp = $(id);
  if (!inp) return;
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  btn.textContent = show ? '🙈' : '👁️';
}

function showPasswordHintModal() {
  const vault = readVault();
  const legacy = readLegacy();
  const hint = vault ? vault.hint : (legacy ? legacy.passHint : '');
  $('hintModalText').innerHTML = hint
    ? `💡 "${esc(hint)}"`
    : `<span style="color:var(--text-muted); font-size:14px;">No configuraste una pista.</span>`;
  openModal('hintModal');
}

function openChangePassModal() {
  ['cpCurrentPass', 'cpNewPass', 'cpConfirmPass'].forEach(id => { $(id).value = ''; });
  $('cpHintInput').value = session.hint || '';
  $('cpErrorMsg').textContent = '';
  openModal('changePassModal', 'cpCurrentPass');
}

async function handleSaveNewPassword(e) {
  e.preventDefault();
  const cur = $('cpCurrentPass').value.trim();
  const np = $('cpNewPass').value.trim();
  const cp = $('cpConfirmPass').value.trim();
  const hint = $('cpHintInput').value.trim();
  const err = $('cpErrorMsg');
  const btn = $('cpSubmitBtn');

  // Verificar contraseña actual
  let ok = false;
  const vault = readVault();
  if (session.plain) ok = cur === session.pass;
  else if (vault && hasCrypto) {
    try {
      const key = await deriveKey(cur, b64ToBuf(vault.salt), vault.iter || PBKDF2_ITER);
      await decryptText(key, vault.iv, vault.ct);
      ok = true;
    } catch (x) { ok = false; }
  }
  if (!ok) { err.textContent = '❌ La contraseña actual no es correcta.'; $('cpCurrentPass').focus(); return; }
  if (np.length < 4) { err.textContent = '⚠️ La nueva contraseña debe tener al menos 4 caracteres.'; return; }
  if (np !== cp) { err.textContent = '❌ Las nuevas contraseñas no coinciden.'; return; }
  if (!hint) { err.textContent = '⚠️ La pista es obligatoria.'; return; }
  if (hint.toLowerCase().includes(np.toLowerCase())) { err.textContent = '⚠️ La pista no debe contener la contraseña.'; return; }

  btn.disabled = true;
  btn.textContent = '⏳ Cifrando…';
  await saveChain;
  if (typeof cloudRememberKey === 'function') cloudRememberKey();
  await createSession(np, hint);
  await persist();
  const hadFaceId = typeof faceIdEnabled === 'function' && faceIdEnabled();
  if (hadFaceId) faceIdForget();
  btn.disabled = false;
  btn.textContent = 'Guardar Nueva Contraseña & Pista';
  closeModal('changePassModal');
  render();
  toast(hadFaceId ? '🔐 Contraseña actualizada. Vuelve a activar ' + faceIdName() + ' en Ajustes.' : '🔐 Contraseña y pista actualizadas', hadFaceId ? 5000 : 2800);
}

// Bloqueo automático
let lastActivity = Date.now();
['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'wheel'].forEach(ev =>
  window.addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true }));
setInterval(() => {
  if (!isAuthenticated) return;
  const min = num(S.settings.autoLockMin);
  if (min > 0 && Date.now() - lastActivity > min * 60000) {
    lockSession();
    toast('🔒 Sesión bloqueada por inactividad');
  }
}, 15000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && isAuthenticated && S.settings.lockOnHide) lockSession();
});
window.addEventListener('beforeunload', () => { /* los guardados son inmediatos */ });

// ==========================================
// RESPALDO / EXPORTAR / IMPORTAR / REINICIAR
// ==========================================
function downloadBlob(content, type, filename) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// Copia de los datos para respaldo: nunca incluye la clave de Stocks App
function backupState() {
  const o = JSON.parse(JSON.stringify(S));
  if (o.settings) delete o.settings.stocksKey;
  return o;
}
async function exportDataJSON() {
  if (session.plain || !session.key) { exportDataJSONPlain(); return; }
  try {
    const { iv, ct } = await encryptText(session.key, JSON.stringify(backupState()));
    const file = { app: 'budget-control', kind: 'backup', v: 2, enc: true, created: new Date().toISOString(), salt: bufToB64(session.salt), iter: session.iter, iv, ct };
    downloadBlob(JSON.stringify(file), 'application/json', `budget_control_respaldo_cifrado_${today()}.json`);
    toast('🔐 Respaldo cifrado descargado');
  } catch (e) {
    toast('⚠️ No se pudo crear el respaldo: ' + (e && e.message ? e.message : e), 5000);
  }
}
function exportDataJSONPlain() {
  downloadBlob(JSON.stringify(backupState(), null, 2), 'application/json', `budget_control_respaldo_SIN_CIFRAR_${today()}.json`);
  toast('💾 Respaldo sin cifrar descargado: guárdalo en un lugar seguro', 4000);
}

// Ventana para pedir una contraseña (respaldo cifrado o versión anterior con otra contraseña)
let passPromptHandler = null;
function askPassword({ title, text, onSubmit }) {
  $('passPromptTitle').textContent = title;
  $('passPromptText').textContent = text;
  $('passPromptInput').value = '';
  $('passPromptInput').type = 'password';
  $('passPromptMsg').textContent = '';
  passPromptHandler = onSubmit;
  openModal('passPromptModal', 'passPromptInput');
}
async function handlePassPrompt(e) {
  e.preventDefault();
  const pass = $('passPromptInput').value;
  if (!pass || !passPromptHandler) return;
  const btn = $('passPromptBtn');
  btn.disabled = true;
  $('passPromptMsg').textContent = '⏳ Verificando…';
  try {
    const ok = await passPromptHandler(pass);
    if (ok === false) { $('passPromptMsg').textContent = '❌ Contraseña incorrecta.'; return; }
    closeModal('passPromptModal');
  } finally { btn.disabled = false; }
}

// Descifra un respaldo/versión {salt, iter, iv, ct}: primero con la clave actual, si no, pidiendo la contraseña
async function decryptWithKeyOrAsk(box, title, onPlain) {
  if (session.key && session.salt && box.salt === bufToB64(session.salt)) {
    try { onPlain(await decryptText(session.key, box.iv, box.ct)); return; } catch (e) { /* se pide la contraseña */ }
  }
  if (!hasCrypto) { toast('⚠️ Este navegador no puede descifrar el archivo.'); return; }
  askPassword({
    title,
    text: 'Se creó con otra contraseña. Escribe la contraseña que usabas en ese momento.',
    onSubmit: async pass => {
      try {
        const key = await deriveKey(pass, b64ToBuf(box.salt), box.iter || PBKDF2_ITER);
        const json = await decryptText(key, box.iv, box.ct);
        setTimeout(() => onPlain(json), 0);
        return true;
      } catch (x) { return false; }
    }
  });
}

// Reemplaza todos los datos por otros (respaldo o versión anterior), conservando la clave de Stocks App
function replaceAllData(data, msg) {
  const keep = S.settings && S.settings.stocksKey;
  withUndo(msg, () => {
    S = normalizeState(data);
    if (keep && !S.settings.stocksKey) S.settings.stocksKey = keep;
    processRecurring();
  });
}

function exportTransactionsCSV() {
  const q = v => `"${String(v === undefined || v === null ? '' : v).replace(/"/g, '""')}"`;
  let csv = '﻿Tipo,Fecha,Concepto,Cuenta,Destino,Categoria,Monto_MXN,Impuesto_%\n';
  allMovements().sort(sortAsc).forEach(m => {
    const tipo = m.src === 'tr' ? 'Transferencia' : m.k === 'in' ? 'Ingreso' : 'Gasto';
    const cuenta = m.src === 'tr' ? accountName(m.from) : accountName(m.acct);
    const destino = m.src === 'tr' ? accountName(m.to) : '';
    const monto = m.src === 'tr' ? m.a : (m.k === 'in' ? m.a : -m.a);
    csv += [q(tipo), q(m.d), q(m.n), q(cuenta), q(destino), q(m.c || ''), monto, m.tax || ''].join(',') + '\n';
  });
  downloadBlob(csv, 'text/csv;charset=utf-8', `movimientos_${today()}.csv`);
  toast('📄 CSV descargado');
}

function importDataJSON(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = evt => {
    try {
      const imported = JSON.parse(evt.target.result);
      e.target.value = '';
      const restore = data => {
        const valid = data && typeof data === 'object' &&
          ['cards', 'tx', 'cashTx', 'stocks', 'budget', 'transfers'].some(k => data[k] !== undefined);
        if (!valid) { toast('⚠️ El archivo no tiene el formato correcto.'); return; }
        if (!confirm('Esto REEMPLAZARÁ todos tus datos actuales por los del respaldo. Tu contraseña actual se conserva. ¿Continuar?')) return;
        replaceAllData(data, '✅ Respaldo restaurado');
      };
      if (imported && imported.enc && imported.ct) {
        decryptWithKeyOrAsk(imported, '🔐 Abrir Respaldo Cifrado', json => {
          try { restore(JSON.parse(json)); } catch (x) { toast('⚠️ El respaldo está dañado.'); }
        });
      } else {
        restore(imported);
      }
    } catch (err) {
      toast('⚠️ Error al leer el archivo JSON.');
    }
  };
  reader.readAsText(file);
}

async function resetAllData() {
  if (!confirm('⚠️ ¿Seguro que deseas BORRAR TODOS los datos y la contraseña? Esta acción no se puede deshacer.')) return;
  if (!confirm('Última confirmación: ¿descargaste un respaldo? Presiona Aceptar para borrar todo.')) return;
  await saveChain;
  if (typeof cloudBeforeReset === 'function') await cloudBeforeReset();
  try { localStorage.removeItem(VAULT_KEY); localStorage.removeItem(LEGACY_KEY); } catch (x) {}
  if (typeof faceIdForget === 'function') faceIdForget();
  S = defaultState();
  session = emptySession();
  isAuthenticated = false;
  selectedBankCardId = null;
  currentTab = 'overview';
  closeAllModals();
  render();
}

// Funciones antiguas mantenidas por compatibilidad
function editInvestedPrompt() { openGbmCapitalModal('set'); }

// ==========================================
// PWA (solo funciona al servir por http/https)
// ==========================================
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW:', err));
  });
}

// Iniciar
render();
hideBootSplash();

// Quitar la pantalla de carga en cuanto la app ya se dibujó
function hideBootSplash() {
  const el = document.getElementById('bootSplash');
  if (!el) return;
  el.classList.add('hide');
  setTimeout(() => el.remove(), 350);
}

// ==========================================
// iPhone: mantener la barra inferior pegada abajo
// ==========================================
// En Safari de iOS, después de escribir en un campo (al cerrarse el teclado) o al
// volver a la app, la barra fija a veces se queda "flotando" a media pantalla.
// Mientras el teclado está abierto la ocultamos, y al cerrarlo forzamos a iOS a
// recalcular la posición de los elementos fijos.
(function keepBottomBarFixed() {
  const root = document.documentElement;
  const isTextField = el => !!el && (
    el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' ||
    (el.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset|file|range|color|hidden)$/i.test(el.type))
  );
  const nudge = () => {
    // Un scroll "en el mismo lugar" hace que iOS vuelva a acomodar lo que está fijo.
    window.scrollTo(window.scrollX, window.scrollY);
  };
  let t = 0;
  document.addEventListener('focusin', e => {
    if (isTextField(e.target)) { clearTimeout(t); root.classList.add('kb-open'); }
  });
  document.addEventListener('focusout', () => {
    clearTimeout(t);
    t = setTimeout(() => {
      if (isTextField(document.activeElement)) return;
      root.classList.remove('kb-open');
      nudge();
    }, 80);
  });
  // Si el campo desaparece (se cerró una ventana o se redibujó la pantalla) no siempre
  // llega "focusout": revisamos de nuevo para nunca dejar la barra escondida.
  const sync = () => {
    if (root.classList.contains('kb-open') && !isTextField(document.activeElement)) {
      root.classList.remove('kb-open');
      nudge();
    }
  };
  window.addEventListener('scroll', sync, { passive: true });
  document.addEventListener('touchstart', () => setTimeout(sync, 0), { passive: true });
  document.addEventListener('click', () => setTimeout(sync, 0));
  if (window.visualViewport) {
    let raf = 0;
    window.visualViewport.addEventListener('resize', () => {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; sync(); if (!root.classList.contains('kb-open')) nudge(); });
    });
  }
  window.addEventListener('pageshow', nudge);
  window.addEventListener('orientationchange', () => setTimeout(nudge, 300));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(nudge, 50); });
})();

// ==========================================
// SINCRONIZACIÓN DE ACCIONES CON STOCKS APP (ida y vuelta)
// ==========================================
// Con la clave de Stocks App (Configuración → Budget Control):
//  · Budget → Stocks App: cada cambio en GBM se manda solo (las empresas entran a la lista y al Portafolio).
//  · Stocks App → Budget: lo que se agrega, corrige o borra en el Portafolio de Stocks App queda esperando allá;
//    Budget lo recoge al abrirse (y antes de cada envío), lo aplica aquí y lo confirma.
//  · Si la misma empresa cambió en las dos apps, gana el cambio más reciente.
const STOCKS_SYNC_KEY = 'bc_stocks_sync_v1';     // huella de lo último enviado (no contiene datos)
const STOCKS_SENT_KEY = 'bc_stocks_sent_v1';     // huella por empresa de lo último que Stocks App aceptó
const STOCKS_DIRTY_KEY = 'bc_stocks_dirty_v1';   // empresas cambiadas aquí que aún no se mandan → cuándo cambiaron
const stocksSync = { timer: null, busy: false, again: false, status: '', at: 0, loops: 0 };

function stocksSyncOps(s) {
  const ops = [];
  // Al vender, Budget junta las compras en un solo lote: la compra de lo vendido se reconstruye con su costo promedio.
  s.sales.forEach(x => {
    ops.push({ kind: 'buy', shares: num(x.q), price: num(x.avg), date: x.bd || x.d });
    ops.push({ kind: 'sell', shares: num(x.q), price: num(x.price), date: x.d });
  });
  s.lots.forEach(l => ops.push({ kind: 'buy', shares: num(l.q), price: num(l.b), date: l.d }));
  return ops;
}
function stocksSyncPayload() {
  const bySym = new Map();
  S.stocks.forEach(s => {
    const sym = yahooSymbol(s);
    if (!sym) return;
    bySym.set(sym, (bySym.get(sym) || []).concat(stocksSyncOps(s)));
  });
  return { stocks: [...bySym].map(([symbol, ops]) => ({ symbol, ops })) };
}
function stocksSyncHash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return String(h >>> 0);
}
function stocksSyncKey() { return String((S.settings && S.settings.stocksKey) || '').trim(); }
function stocksLsGet(k) { try { const v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' ? v : null; } catch (e) { return null; } }
function stocksLsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

// Huella por empresa del estado actual
function stocksSymHashes(payload) {
  const h = {};
  payload.stocks.forEach(x => { h[x.symbol] = stocksSyncHash(JSON.stringify(x.ops)); });
  return h;
}
// Anota cuándo cambió aquí cada empresa que difiere de lo último mandado (para decidir quién gana un choque)
function stocksMarkDirty() {
  const sent = stocksLsGet(STOCKS_SENT_KEY);
  if (!sent) return;   // aún no hay referencia: el primer envío la crea
  const cur = stocksSymHashes(stocksSyncPayload());
  const dirty = stocksLsGet(STOCKS_DIRTY_KEY) || {};
  let changed = false;
  new Set(Object.keys(cur).concat(Object.keys(sent))).forEach(sym => {
    if (cur[sym] !== sent[sym] && !dirty[sym]) { dirty[sym] = Date.now(); changed = true; }
  });
  if (changed) stocksLsSet(STOCKS_DIRTY_KEY, dirty);
}

function stocksSyncSchedule(force) {
  if (!isAuthenticated || !stocksSyncKey()) return;
  if (stocksSync.applying) return;
  stocksMarkDirty();
  clearTimeout(stocksSync.timer);
  stocksSync.timer = setTimeout(() => stocksSyncNow(!!force), force ? 0 : 1500);
}

async function stocksFetch(path, key, opts) {
  let last = { ok: false, status: 0, j: { error: 'No se pudo conectar con Stocks App' } };
  for (const base of stocksBaseUrls()) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 15000);
      const r = await fetch(`${base}${path}`, Object.assign({ signal: ctrl.signal, cache: 'no-store' }, opts, {
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }
      })).finally(() => clearTimeout(t));
      const j = await r.json().catch(() => ({}));
      last = { ok: r.ok, status: r.status, j };
      if (r.ok || r.status === 401 || r.status === 400) break;   // la clave o los datos están mal: no tiene caso probar otra dirección
    } catch (e) { /* probar la siguiente dirección */ }
  }
  return last;
}

// Stocks App y GBM nombran distinto: WALMEX.MX → WALMEX (MXN) · BRK-B → BRK.B
function stocksFromYahoo(sym) {
  if (/\.MX$/.test(sym)) return { t: sym.replace(/\.MX$/, ''), c: 'MXN' };
  return { t: /^[A-Z]+-[A-Z]$/.test(sym) ? sym.replace('-', '.') : sym, c: 'USD' };
}

// Deja la empresa `sym` igual a la lista de operaciones de Stocks App, tocando solo lo que cambió:
// las compras y ventas que siguen igual conservan su comisión, lo pagado del saldo y demás datos de Budget.
function stocksApplyRemote(sym, remoteOps) {
  const k6 = n => (+num(n)).toFixed(6), k4 = n => (+num(n)).toFixed(4);
  const R = remoteOps
    .filter(o => (o.kind === 'buy' || o.kind === 'sell') && num(o.shares) > 0 && num(o.price) >= 0)
    .map(o => ({ kind: o.kind, q: num(o.shares), p: num(o.price), d: o.date || null, used: false }));
  const take = (kind, q, p, d, strictDate) => {
    const o = R.find(x => !x.used && x.kind === kind && k6(x.q) === k6(q) && k4(x.p) === k4(p) && (!strictDate || (x.d || '') === (d || '')));
    if (o) o.used = true;
    return o;
  };
  let s = S.stocks.find(x => yahooSymbol(x) === sym);
  if (!s && !R.length) return false;
  if (!s) {
    const n = stocksFromYahoo(sym);
    s = { id: uid(), t: n.t, c: n.c, p: R[R.length - 1].p, lots: [], sales: [] };
    S.stocks.push(s);
  }
  const keepSale = new Set(), keepLot = new Set();
  for (const strict of [true, false]) {
    s.sales.forEach(x => {
      if (keepSale.has(x.id)) return;
      const b = take('buy', x.q, x.avg, x.bd || x.d, strict);
      const v = b && take('sell', x.q, x.price, x.d, strict);
      if (v) keepSale.add(x.id); else if (b) b.used = false;
    });
    s.lots.forEach((l, i) => { if (!keepLot.has(i) && take('buy', l.q, l.b, l.d, strict)) keepLot.add(i); });
  }
  const before = s.lots.length + s.sales.length;
  s.sales = s.sales.filter(x => keepSale.has(x.id));
  s.lots = s.lots.filter((l, i) => keepLot.has(i));
  let changed = s.lots.length + s.sales.length !== before;

  // Lo nuevo de Stocks App, en orden de fecha (compras antes que ventas del mismo día). Sin comisión ni movimiento de
  // saldo al comprar; las ventas, como en Budget, depositan el neto en el saldo líquido.
  R.filter(o => !o.used)
    .sort((a, b) => String(a.d || '').localeCompare(String(b.d || '')) || (a.kind === 'buy' ? -1 : 1))
    .forEach(o => {
      changed = true;
      if (o.kind === 'buy') { s.lots.push({ q: o.q, b: o.p, d: o.d || today(), paid: 0, px: o.p, qIn: o.q, fee: 0, feePct: 0, feeIva: false }); return; }
      const have = stockQty(s);
      if (have <= 1e-9) return;
      const q = Math.min(o.q, have);
      const avg = stockAvg(s);
      const remaining = have - q;
      const paidTotal = s.lots.reduce((a, l) => a + num(l.paid), 0);
      const firstDate = s.lots.map(l => l.d).filter(Boolean).sort()[0] || null;
      s.lots = remaining > 1e-9 ? [{ q: remaining, b: avg, d: firstDate, paid: round2(paidTotal * remaining / have) }] : [];
      s.sales.push({
        id: uid(), q, price: o.p, avg, d: o.d || today(), bd: firstDate,
        fee: 0, feePct: 0, feeIva: false,
        mxn: round2(q * o.p * fxMult(s.c)),
        gain: (o.p - avg) * q,
        liquid: true,
        paidRemoved: round2(paidTotal - (remaining > 1e-9 ? paidTotal * remaining / have : 0))
      });
    });
  // Se borró todo en Stocks App: quitar la empresa (si no tiene dividendos registrados)
  if (!s.lots.length && !s.sales.length && !S.dividends.some(d => d.stockId === s.id)) {
    S.stocks = S.stocks.filter(x => x !== s);
    changed = true;
  }
  return changed;
}

// Recoge lo que cambiaste en Stocks App, lo aplica y lo confirma. Devuelve las empresas aplicadas.
async function stocksPullChanges(key) {
  const r = await stocksFetch('/api/budget-sync/changes', key, { method: 'GET' });
  if (!r.ok || !Array.isArray(r.j.changes)) return { ok: false, msg: r.j.error || ('Error ' + r.status), applied: [] };
  const changes = r.j.changes;
  if (!changes.length) return { ok: true, applied: [] };
  const dirty = stocksLsGet(STOCKS_DIRTY_KEY) || {};
  const applied = [];
  stocksSync.applying = true;
  try {
    changes.forEach(c => {
      const sym = String(c.symbol || '').toUpperCase();
      const at = num(c.changed_ms) || Date.parse(c.changed_at) || 0;
      if (!sym || !Array.isArray(c.ops)) return;
      if (dirty[sym] && dirty[sym] > at) return;   // aquí cambió después: gana Budget (se manda enseguida)
      if (stocksApplyRemote(sym, c.ops)) applied.push(sym);
      dirty[sym] = at || Date.now();   // hay que mandarlo de regreso para que Stocks App quede igual a Budget
    });
    if (applied.length) { saveState(); render(); }
  } finally { stocksSync.applying = false; }
  stocksLsSet(STOCKS_DIRTY_KEY, dirty);
  await stocksFetch('/api/budget-sync/changes', key, {
    method: 'POST', body: JSON.stringify({ ack: changes.map(c => ({ symbol: c.symbol, changed_at: c.changed_at })) })
  });
  if (applied.length) {
    toast(`📥 Cambios de Stocks App aplicados: ${applied.join(', ')}`, 4000);
    maybeRefreshMarket();
  }
  return { ok: true, applied };
}

async function stocksSyncNow(force) {
  const key = stocksSyncKey();
  if (!isAuthenticated || !key) return;
  if (stocksSync.busy) { stocksSync.again = true; return; }
  if (navigator.onLine === false) { stocksSync.status = 'Sin internet · se sincroniza al reconectar'; return; }
  stocksSync.busy = true;
  let msg = '', ok = false, skipped = [];
  try {
    // Si Stocks App aún no tiene la parte de ida y vuelta, se sigue mandando como antes
    const pulled = await stocksPullChanges(key).catch(() => ({ ok: false, applied: [] }));

    const payload = stocksSyncPayload();
    const body = JSON.stringify(payload);
    const hash = stocksSyncHash(key + '|' + body);
    let last = null;
    try { last = localStorage.getItem(STOCKS_SYNC_KEY); } catch (e) {}
    if (!force && last === hash) {
      ok = true;
      msg = pulled.applied.length ? `Recibido de Stocks App · ${pulled.applied.join(', ')}` : 'Al día';
    } else {
      const r = await stocksFetch('/api/budget-sync', key, { method: 'POST', body });
      if (r.ok && r.j.ok) {
        ok = true;
        skipped = Array.isArray(r.j.skipped) ? r.j.skipped : [];
        msg = `Sincronizado · ${r.j.symbols} empresa(s)` + (r.j.watchlist_added ? `, ${r.j.watchlist_added} nueva(s) en tu lista` : '');
        // Lo que Stocks App aceptó ya está igual en las dos apps
        const cur = stocksSymHashes(payload);
        const sent = stocksLsGet(STOCKS_SENT_KEY) || {};
        const dirty = stocksLsGet(STOCKS_DIRTY_KEY) || {};
        new Set(Object.keys(cur).concat(Object.keys(sent))).forEach(sym => {
          if (skipped.includes(sym)) return;
          if (cur[sym]) sent[sym] = cur[sym]; else delete sent[sym];
          delete dirty[sym];
        });
        stocksLsSet(STOCKS_SENT_KEY, sent);
        stocksLsSet(STOCKS_DIRTY_KEY, dirty);
        // Si Stocks App tenía un cambio nuevo de alguna empresa, se recoge en la siguiente vuelta
        try { if (skipped.length) localStorage.removeItem(STOCKS_SYNC_KEY); else localStorage.setItem(STOCKS_SYNC_KEY, hash); } catch (e) {}
      } else {
        msg = r.j.error || ('Error ' + r.status);
      }
    }
  } catch (e) {
    msg = (e && e.message) || 'No se pudo conectar con Stocks App';
  }
  stocksSync.busy = false;
  stocksSync.at = Date.now();
  stocksSync.status = (ok ? '✅ ' : '⚠️ ') + msg;
  if (force) toast(ok ? '🔄 Acciones sincronizadas con Stocks App' : '⚠️ ' + msg, 3500);
  const el = $('stocksSyncStatus');
  if (el) el.textContent = stocksSync.status;
  if (skipped.length && stocksSync.loops < 3) { stocksSync.loops++; stocksSync.again = true; } else stocksSync.loops = 0;
  if (stocksSync.again) { stocksSync.again = false; clearTimeout(stocksSync.timer); stocksSync.timer = setTimeout(() => stocksSyncNow(false), 1500); }
}

function saveStocksKey() {
  const v = ($('stocksKeyInput').value || '').trim();
  if (v && !/^[a-f0-9]{32,128}$/i.test(v)) { toast('⚠️ Esa clave no parece válida. Cópiala de nuevo desde Stocks App.'); return; }
  S.settings.stocksKey = v.toLowerCase();
  saveState();
  render();
  if (v) stocksSyncSchedule(true);
  else toast('Conexión con Stocks App desactivada');
}

function stocksSyncSettingsHtml() {
  const key = stocksSyncKey();
  return `
    <div class="card">
      <div class="card-title-row"><div class="card-title">🔗 Conexión con Stocks App</div></div>
      <p style="font-size:13.5px; color:var(--text-muted); margin-bottom:12px;">Tus acciones de GBM quedan iguales en las dos apps: lo que cambias aquí se manda solo a Stocks App, y lo que agregas, corriges o borras en el Portafolio de Stocks App llega aquí al abrir Budget. Si cambiaste la misma empresa en las dos, gana el cambio más reciente. Saca la clave en Stocks App → Configuración → Budget Control → <b>Copiar clave</b>.</p>
      <label class="form-label" for="stocksKeyInput">Clave de Stocks App</label>
      <input id="stocksKeyInput" type="password" class="input-field" autocomplete="off" spellcheck="false" placeholder="Pega aquí la clave" value="${esc(key)}">
      <div class="stock-actions" style="margin-top:10px;">
        <button class="mini-btn" onclick="saveStocksKey()">💾 Guardar</button>
        ${key ? `<button class="mini-btn" onclick="stocksSyncSchedule(true)">🔄 Sincronizar ahora</button>` : ''}
      </div>
      ${key ? `<span class="form-hint" id="stocksSyncStatus" style="margin-top:8px;">${esc(stocksSync.status || 'Conectado')}</span>` : ''}
    </div>`;
}

window.addEventListener('online', () => stocksSyncSchedule());
// Al volver a la app, recoger lo que hayas cambiado en Stocks App mientras tanto
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && isAuthenticated && Date.now() - stocksSync.at > 20000) stocksSyncSchedule();
});
