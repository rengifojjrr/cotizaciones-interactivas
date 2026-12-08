'use strict';
// Cielo Mobile · la conexión. Llamadas a Supabase con plazo (internet malo), los datos guardados en el aparato para
// trabajar sin señal y la cola de lo que queda por enviar (cambios en localStorage, fotos en IndexedDB).

const CFG = window.CIELO || {};
const CLAVES = {
  llave: 'cielo-mobile-llave', datos: 'cielo-mobile-datos', cola: 'cielo-mobile-cola',
  prefs: 'cielo-mobile-prefs', filtros: 'cielo-mobile-filtros',
};
const FUNCIONES = CFG.funciones || `${CFG.url}/functions/v1`;
const urlFoto = ruta => `${CFG.url}/storage/v1/object/public/cielo-fotos/${ruta}`;

const errorRed = () => Object.assign(new Error('sin_red'), { code: 'red' });
const esRed = e => !!e && e.code === 'red';

async function pedir(url, init, plazo) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), plazo);
  try {
    const r = await fetch(url, { ...init, signal: ac.signal });
    const txt = await r.text();
    return { r, txt };
  } catch {
    throw errorRed();
  } finally {
    clearTimeout(t);
  }
}

function leerJson(txt) {
  try { return txt ? JSON.parse(txt) : null; } catch { return null; }
}

// Un error que vuelve a intentarse más tarde (sin señal, el servidor caído un momento) o uno definitivo.
function fallo(r, j) {
  if ([408, 429, 502, 503, 504].includes(r.status) && !(j && j.code && j.message)) return errorRed();
  return Object.assign(new Error((j && (j.message || j.error)) || `http_${r.status}`), { code: j && j.code, status: r.status });
}

async function rpc(fn, args = {}, plazo = 25000) {
  const { r, txt } = await pedir(`${CFG.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: CFG.key, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(args),
  }, plazo);
  const j = leerJson(txt);
  if (!r.ok) throw fallo(r, j);
  return j;
}

async function fotoSubir(llave, tienda, etiqueta, blob) {
  const q = new URLSearchParams({ accion: 'subir', tienda, etiqueta });
  const { r, txt } = await pedir(`${FUNCIONES}/cielo-fotos?${q}`, {
    method: 'POST',
    headers: { apikey: CFG.key, 'x-cielo-llave': llave, 'Content-Type': blob.type || 'image/jpeg' },
    body: blob,
  }, 90000);
  const j = leerJson(txt);
  if (!r.ok) throw r.status >= 500 ? errorRed() : fallo(r, j);
  return j;
}

async function fotoBorrar(llave, foto) {
  const { r, txt } = await pedir(`${FUNCIONES}/cielo-fotos?accion=borrar`, {
    method: 'POST',
    headers: { apikey: CFG.key, 'x-cielo-llave': llave, 'Content-Type': 'application/json' },
    body: JSON.stringify({ foto }),
  }, 30000);
  const j = leerJson(txt);
  if (!r.ok) throw fallo(r, j);
  return j;
}

// ── Lo guardado en el aparato ──────────────────────────────────────────────────────────────────────────────
const guardado = {
  leer(k, def = null) {
    try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch { return def; }
  },
  poner(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; }
  },
  quitar(k) { try { localStorage.removeItem(k); } catch { /* nada */ } },
};

// La cola de cambios de locales: uno por local, los cambios se juntan (lo último manda).
const cola = {
  todo() { return guardado.leer(CLAVES.cola, []) || []; },
  poner(tienda, cambios) {
    const c = cola.todo();
    const i = c.findIndex(x => x.tienda === tienda);
    if (i >= 0) c[i] = { ...c[i], cambios: { ...c[i].cambios, ...cambios }, en: Date.now() };
    else c.push({ tienda, cambios, en: Date.now(), intentos: 0 });
    guardado.poner(CLAVES.cola, c);
  },
  quitar(tienda) { guardado.poner(CLAVES.cola, cola.todo().filter(x => x.tienda !== tienda)); },
  vaciar() { guardado.quitar(CLAVES.cola); },
};

// Las fotos que esperan señal (los archivos no caben en localStorage).
const fotosCola = {
  _db: null,
  abrir() {
    if (!this._db) {
      this._db = new Promise((ok, mal) => {
        if (!window.indexedDB) return mal(new Error('sin_idb'));
        const r = indexedDB.open('cielo-mobile', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('fotos', { keyPath: 'k' });
        r.onsuccess = () => ok(r.result);
        r.onerror = () => mal(r.error);
      });
    }
    return this._db;
  },
  async hacer(modo, fn) {
    const db = await this.abrir();
    return new Promise((ok, mal) => {
      const tx = db.transaction('fotos', modo);
      const pet = fn(tx.objectStore('fotos'));
      tx.oncomplete = () => ok(pet && pet.result);
      tx.onerror = () => mal(tx.error);
      tx.onabort = () => mal(tx.error);
    });
  },
  poner(v) { return this.hacer('readwrite', s => s.put(v)); },
  async todas() { try { return (await this.hacer('readonly', s => s.getAll())) || []; } catch { return []; } },
  quitar(k) { return this.hacer('readwrite', s => s.delete(k)); },
  async vaciar() { try { await this.hacer('readwrite', s => s.clear()); } catch { /* nada */ } },
};

// La página se guarda en el aparato para abrir sin señal (solo en https o en la propia Mac).
if ('serviceWorker' in navigator && (location.protocol === 'https:' || /^(127\.0\.0\.1|localhost)$/.test(location.hostname))) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => undefined));
}
