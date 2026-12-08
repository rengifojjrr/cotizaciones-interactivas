'use strict';
// Cielo Mobile · locales de Cuba. Todo se guarda en Supabase por las funciones cielo_* (ver
// supabase/migrations/2026120813*_cielo_mobile*.sql). Aquí no hay datos: llegan con la llave personal de cada uno.
// red.js: conexión y cola sin señal · reparto.js: reparto, informes y descargas.

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

const ESTADOS = {
  sin_confirmar: { t: 'Sin confirmar', c: '#56657a' },
  disponible: { t: 'Disponible', c: '#1f9d55' },
  reservada: { t: 'Reservada', c: '#c77700' },
  descartada: { t: 'Descartada', c: '#c2414f' },
};
// El avance es un orden: un solo tono, de claro a oscuro.
const ETAPAS = [
  ['por_visitar', 'Por visitar', '#8d99a8'],
  ['visitado', 'Visitado', '#79aee6'],
  ['negociando', 'Negociando', '#3b82d0'],
  ['firmado', 'Contrato firmado', '#1a56a3'],
  ['abierto', 'Abierto', '#0b2c63'],
];
const ETAPA = Object.fromEntries(ETAPAS.map(([k, t, c], i) => [k, { k, t, c, i }]));
const ROLES = { admin: 'Administrador', editor: 'Edita y reparte', encargado: 'Encargado', lector: 'Solo mira', '': 'Sin acceso' };
const RANGO = { admin: 4, editor: 3, encargado: 2, lector: 1 };
const ETIQUETAS = { fachada: 'Fachada', interior: 'Interior', entorno: 'Entorno', documento: 'Documento', otra: 'Otra' };
const FALTAS = {
  encargado: 'encargado', visita: 'visitarlo', direccion: 'confirmar la dirección', punto: 'confirmar el punto',
  fotos: 'fotos', metros: 'metros²', apta: 'saber si es apto',
};
const CUBA = [[19.75, -85.05], [23.35, -74.05]];
const DENTRO = (lat, lng) => lat >= 19 && lat <= 24 && lng >= -86 && lng <= -73;

let llave = null, yo = null, tiendas = [], personas = [], fotos = [], sel = null;
let datosEn = null, sinSenal = false, sincronizando = false, primeraVez = true, formSucio = false;
let mapa = null, capa = null, capaRuta = null, fondoTeselas = null, fondoLigero = null;
let fijando = null, puntoNuevo = null, marcaNueva = null, miPos = null, numeros = new Map();
let fotosPendientes = [], urlsPendientes = [];
const prefs = Object.assign({ colorPor: 'estado', ligero: false }, guardado.leer(CLAVES.prefs, {}) || {});

// ── Utilidades ────────────────────────────────────────────────────────────────────────────────────────────
const rango = () => RANGO[yo && yo.rol] || 0;
const puedeRepartir = () => rango() >= 3;
const esAdmin = () => rango() === 4;
const puedeTocar = t => rango() >= 3 || (!!yo && yo.rol === 'encargado' && t.encargado === yo.id);
const tienda = id => tiendas.find(t => t.id === id);
const persona = id => personas.find(p => p.id === id);
const nombreDe = id => (persona(id) || {}).nombre || '';
const fotosDe = id => fotos.filter(f => f.tienda_id === id);
const nFotos = id => fotosDe(id).length + fotosPendientes.filter(f => f.tienda === id).length;
const numId = t => Number(String(t.id).slice(3));
const misLocales = () => (yo ? tiendas.filter(t => t.encargado === yo.id) : []);
const enlaceDe = k => `${location.origin}${location.pathname}#k=${encodeURIComponent(k)}`;
const paginaDe = id => `${location.origin}${location.pathname}?t=${id}`;
const hoyISO = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const fecha = s => (s ? new Date(s).toLocaleString('es', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const fechaCorta = s => (s ? new Date(s + (s.length === 10 ? 'T12:00' : '')).toLocaleDateString('es', { day: 'numeric', month: 'short' }) : '');
const hora = ms => new Date(ms).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

function km(a, b) {
  const R = 6371, r = x => (x * Math.PI) / 180;
  const la1 = a.lat ?? a[0], lo1 = a.lng ?? a[1], la2 = b.lat ?? b[0], lo2 = b.lng ?? b[1];
  const dLa = r(la2 - la1), dLo = r(lo2 - lo1);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(la1)) * Math.cos(r(la2)) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const kmTxt = d => (d < 10 ? d.toFixed(1).replace('.', ',') : Math.round(d)) + ' km';

function faltas(t) {
  const f = [];
  if (!t.encargado) f.push('encargado');
  if (t.etapa === 'por_visitar') f.push('visita');
  if (!t.direccion_confirmada) f.push('direccion');
  if (t.ubicacion !== 'mano') f.push('punto');
  if (!nFotos(t.id)) f.push('fotos');
  if (t.metros == null) f.push('metros');
  if (t.apta_venta == null) f.push('apta');
  return f;
}

// Con el punto del centro del municipio se busca por la dirección; con un punto real, por las coordenadas.
function enlaceMapa(t, ir = false) {
  const destino = t.ubicacion === 'municipio'
    ? (t.identificada ? `${t.nombre}, ${t.direccion}, ${t.municipio}, Cuba` : `${t.municipio}, ${t.provincia}, Cuba`)
    : `${t.lat},${t.lng}`;
  return ir
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destino)}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(destino)}`;
}

function textoUbicacion(t) {
  if (t.ubicacion === 'mano') return 'Punto confirmado en el mapa.';
  if (t.ubicacion === 'osm') {
    const m = String(t.ubicacion_detalle || '').match(/OSM (node|way|relation)\/(\d+)/);
    const det = esc(String(t.ubicacion_detalle || '').replace(/ · OSM .*$/, '').replace(/^Oficina de ETECSA en OpenStreetMap: /, ''));
    const ver = m ? ` <a href="https://www.openstreetmap.org/${m[1]}/${m[2]}" target="_blank" rel="noopener noreferrer">ver en OpenStreetMap</a>` : '';
    return `Punto aproximado: una oficina de ETECSA que aparece en OpenStreetMap (${det}).${ver} Confírmalo en el sitio.`;
  }
  return 'El punto es el centro del municipio, no la oficina.';
}

function motivo(e) {
  const m = String((e && e.message) || '');
  const M = {
    acceso: 'Ese enlace ya no sirve. Pide uno nuevo al administrador.',
    permiso: 'Tu acceso no permite hacer eso.',
    ultimo_admin: 'Tiene que quedar al menos un administrador con enlace.',
    ya_hay_admin: 'Ya hay un administrador: pídele tu enlace.',
    sin_rol: 'Primero dale acceso a esa persona (y que esté activa).',
    nombre: 'Escribe un nombre.',
    sin_red: 'Sin conexión.',
    no_existe: 'Eso ya no existe. Recarga la página.',
    encargado: 'Esa persona ya no está en el equipo.',
    municipio: 'Escribe el municipio.',
    datos: 'Faltan datos: revisa lo que marcaste.',
    sin_punto_base: 'Para añadirlo sin punto falta actualizar la base. Mientras tanto marca el punto: «Estoy aquí» o «Elegir en el mapa».',
    provincia: 'Elige una provincia de la lista.',
    muchas_fotos: 'Ese local ya tiene 40 fotos.',
    grande: 'La foto es demasiado grande.',
    tipo: 'Eso no es una foto (JPG, PNG o WebP).',
    vacia: 'La foto está vacía.',
  };
  if (M[m]) return M[m];
  if (/check constraint|violates|invalid input|out of range|not-null|^campo /i.test(m)) return 'Algún dato no es válido (revisa números, fechas y nombres).';
  return 'No se pudo: ' + m;
}

function aviso(t, mal = false) {
  const el = $('toast');
  // Con un cuadro abierto el aviso va dentro de él: si no, queda tapado detrás.
  const abierto = [...document.querySelectorAll('dialog[open]')].pop();
  (abierto || document.body).appendChild(el);
  el.textContent = t;
  el.className = 'toast' + (mal ? ' mal' : '');
  el.style.display = 'block';
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => { el.style.display = 'none'; }, mal ? 6500 : 3200);
}

async function copiar(t) {
  try { await navigator.clipboard.writeText(t); aviso('Copiado'); } catch { prompt('Copia:', t); }
}

function miUbicacion() {
  return new Promise((ok, mal) => {
    if (!navigator.geolocation) return mal(new Error('Este aparato no da la ubicación.'));
    navigator.geolocation.getCurrentPosition(
      p => ok({ lat: p.coords.latitude, lng: p.coords.longitude, prec: p.coords.accuracy }),
      e => mal(new Error(e.code === 1 ? 'No diste permiso para usar la ubicación.' : 'No se pudo saber dónde estás. Prueba al aire libre.')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
  });
}

// ── Entrada ───────────────────────────────────────────────────────────────────────────────────────────────
async function inicio() {
  const h = new URLSearchParams(location.hash.slice(1));
  const k = h.get('k');
  if (k) {
    localStorage.setItem(CLAVES.llave, k);
    history.replaceState(null, '', location.pathname + location.search);   // la llave no se queda en la barra
  }
  llave = localStorage.getItem(CLAVES.llave);
  if (!llave) return pantallaEntrada();
  fotosPendientes = await fotosCola.todas();
  try {
    await enviarPendientes();
    await cargar();
  } catch (e) {
    if (e.message === 'acceso') {
      localStorage.removeItem(CLAVES.llave);
      llave = null;
      return pantallaEntrada('Ese enlace ya no sirve. Pide uno nuevo al administrador.');
    }
    if (esRed(e) && usarGuardado()) return;
    pantallaEntrada(motivo(e) + ' Recarga la página cuando tengas señal.');
  }
}

async function pantallaEntrada(msg) {
  $('app').hidden = true;
  $('acciones').hidden = true;
  $('red').hidden = true;
  $('entrada').hidden = false;
  $('entradaMsg').hidden = !msg;
  $('entradaMsg').textContent = msg || '';
  $('enlaceNuevo').hidden = true;
  let hayAdmin = true;
  try { hayAdmin = !!(await rpc('cielo_estado', {}, 15000)).hay_admin; } catch { /* sin red: se ofrece pegar el enlace */ }
  $('primerAdmin').hidden = hayAdmin;
  $('pedirEnlace').hidden = !hayAdmin;
}

$('bCrearAdmin').onclick = async () => {
  const nombre = $('nombreAdmin').value.trim();
  if (!nombre) return aviso('Escribe tu nombre.', true);
  $('bCrearAdmin').disabled = true;
  try {
    const r = await rpc('cielo_primer_admin', { p_nombre: nombre });
    llave = r.llave;
    localStorage.setItem(CLAVES.llave, llave);
    $('primerAdmin').hidden = true;
    $('entradaMsg').hidden = true;
    $('enlaceTexto').textContent = enlaceDe(llave);
    $('enlaceNuevo').hidden = false;
  } catch (e) {
    aviso(motivo(e), true);
    pantallaEntrada(motivo(e));
  } finally {
    $('bCrearAdmin').disabled = false;
  }
};
$('bCopiarPropio').onclick = () => copiar(enlaceDe(llave));
$('bEntrarYa').onclick = () => { $('entrada').hidden = true; inicio(); };
$('bPegar').onclick = () => {
  const v = $('pegarEnlace').value.trim();
  const m = v.match(/[#&?]k=([^&\s]+)/);
  const k = m ? decodeURIComponent(m[1]) : (/^cm_[\w-]{20,}$/.test(v) ? v : '');
  if (!k) return aviso('Eso no parece un enlace del mapa.', true);
  localStorage.setItem(CLAVES.llave, k);
  $('pegarEnlace').value = '';
  inicio();
};
$('bSalir').onclick = async () => {
  const n = cola.todo().length + fotosPendientes.length;
  if (!confirm(n ? `Hay ${n} cambio(s) sin enviar y se perderán. ¿Cerrar sesión igual?` : '¿Cerrar sesión en este aparato? Para volver necesitarás tu enlace.')) return;
  localStorage.removeItem(CLAVES.llave);
  guardado.quitar(CLAVES.datos);
  cola.vaciar();
  await fotosCola.vaciar();
  location.href = location.pathname;
};

// ── Datos, señal y cola ───────────────────────────────────────────────────────────────────────────────────
const huella = k => String(k || '').slice(-10);

async function cargar() {
  const d = await rpc('cielo_datos', { p_llave: llave });
  datosEn = Date.now();
  sinSenal = false;
  guardado.poner(CLAVES.datos, { k: huella(llave), en: datosEn, d });
  aplicarDatos(d);
}

function usarGuardado() {
  const g = guardado.leer(CLAVES.datos);
  if (!g || g.k !== huella(llave)) return false;
  datosEn = g.en;
  sinSenal = true;
  aplicarDatos(g.d);
  aviso('Sin conexión: trabajas con los datos guardados en este aparato.');
  return true;
}

function aplicarUno(t, cambios) {
  const n = { ...t, ...cambios, _pend: true };
  if ('lat' in cambios || 'lng' in cambios) { n.ubicacion = 'mano'; n.ubicacion_detalle = null; }
  if (cambios.etapa && cambios.etapa !== t.etapa && !(t.etapa_fechas || {})[cambios.etapa]) {
    n.etapa_fechas = { ...(t.etapa_fechas || {}), [cambios.etapa]: hoyISO() };
  }
  if (cambios.etapa === 'visitado' && t.etapa === 'por_visitar' && !t.visitada && !('visitada' in cambios)) n.visitada = hoyISO();
  return n;
}

function aplicarCola(lista) {
  const c = cola.todo();
  if (!c.length) return lista;
  const m = new Map(c.map(x => [x.tienda, x.cambios]));
  return lista.map(t => (m.has(t.id) ? aplicarUno(t, m.get(t.id)) : t));
}

function aplicarDatos(d) {
  yo = d.yo;
  personas = d.personas || [];
  fotos = d.fotos || [];
  tiendas = aplicarCola(d.tiendas || []);
  mostrarApp();
}

function reemplazarTienda(n) {
  const pend = cola.todo().find(x => x.tienda === n.id);
  const fila = pend ? aplicarUno(n, pend.cambios) : n;
  if (tiendas.some(t => t.id === n.id)) tiendas = tiendas.map(t => (t.id === n.id ? fila : t));
  else tiendas = [...tiendas, fila];
}

// Guarda un cambio; sin señal, lo deja en la cola del aparato y lo muestra ya hecho.
async function guardarCambios(t, cambios, soloCola = false) {
  if (!soloCola) {
    try {
      reemplazarTienda(await rpc('cielo_guardar_tienda', { p_llave: llave, p_id: t.id, p_datos: cambios }, 20000));
      return 'ok';
    } catch (e) {
      if (!esRed(e)) throw e;
    }
  }
  cola.poner(t.id, cambios);
  reemplazarTienda(t);
  sinSenal = true;
  mostrarRed();
  return 'cola';
}

let enviando = false;
async function enviarPendientes() {
  if (enviando || !llave) return;
  enviando = true;
  let rechazados = 0;
  try {
    for (const p of cola.todo()) {
      try {
        const nueva = await rpc('cielo_guardar_tienda', { p_llave: llave, p_id: p.tienda, p_datos: p.cambios }, 20000);
        cola.quitar(p.tienda);
        reemplazarTienda(nueva);
      } catch (e) {
        if (esRed(e)) throw e;
        if (e.message === 'acceso') throw e;
        cola.quitar(p.tienda);
        rechazados++;
        aviso(`No se guardó lo de ${p.tienda}: ${motivo(e)}`, true);
      }
    }
    for (const f of await fotosCola.todas()) {
      try {
        const nueva = await fotoSubir(llave, f.tienda, f.etiqueta, f.blob);
        await fotosCola.quitar(f.k);
        fotos.push(nueva);
      } catch (e) {
        if (esRed(e)) throw e;
        await fotosCola.quitar(f.k);
        aviso(`Una foto de ${f.tienda} no se subió: ${motivo(e)}`, true);
      }
    }
  } finally {
    enviando = false;
    fotosPendientes = await fotosCola.todas();
  }
  return rechazados;
}

async function sincronizar(manual = false) {
  if (sincronizando || !llave || !yo) return;
  sincronizando = true;
  try {
    const antes = cola.todo().length + fotosPendientes.length;
    await enviarPendientes();
    await cargar();
    if (manual || antes) aviso(antes ? 'Todo enviado.' : 'Al día.');
  } catch (e) {
    if (esRed(e)) {
      sinSenal = true;
      if (manual) aviso('Sigue sin conexión. Se enviará solo cuando vuelva la señal.', true);
    } else if (e.message === 'acceso') {
      inicio();
    }
  } finally {
    sincronizando = false;
    mostrarRed();
  }
}

function mostrarRed() {
  const n = cola.todo().length + fotosPendientes.length;
  const el = $('red');
  if (!yo || (!sinSenal && !n)) { el.hidden = true; return; }
  el.hidden = false;
  el.className = 'red' + (sinSenal ? ' sin' : '');
  el.innerHTML = (sinSenal ? `<strong>Sin conexión.</strong> Trabajas con los datos de las ${hora(datosEn || Date.now())}. ` : '') +
    (n ? `<strong>${n}</strong> cambio(s) guardado(s) en este aparato, por enviar. ` : '') +
    '<button id="bEnviar" class="link">Intentar ahora</button>';
  $('bEnviar').onclick = () => sincronizar(true);
}

window.addEventListener('online', () => sincronizar());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && yo) sincronizar(); });
setInterval(() => { if (yo && (sinSenal || cola.todo().length || fotosPendientes.length)) sincronizar(); }, 30000);
setInterval(() => { if (yo && document.visibilityState === 'visible') sincronizar(); }, 180000);

// ── Pantalla principal ────────────────────────────────────────────────────────────────────────────────────
function mostrarApp() {
  $('entrada').hidden = true;
  $('app').hidden = false;
  $('acciones').hidden = false;
  $('yo').textContent = `${yo.nombre} · ${ROLES[yo.rol || '']}`;
  $('bActividad').hidden = rango() < 3;
  $('bNuevo').hidden = !puedeRepartir();
  $('bRepartir').hidden = !puedeRepartir();
  $('bPersonas').textContent = esAdmin() ? 'Equipo y enlaces' : 'Equipo';
  const mios = misLocales().length;
  $('cajaMios').hidden = !mios && yo.rol !== 'encargado';
  $('fMiosTxt').textContent = `Solo mis locales (${mios})`;
  $('bMios').hidden = !mios;
  prepararFiltros();
  if (primeraVez) {
    restaurarFiltros();
    if (!guardado.leer(CLAVES.filtros) && (yo.rol === 'encargado' || (mios && !puedeRepartir()))) $('fMios').checked = true;
  }
  $('bMios').textContent = $('fMios').checked ? 'Ver todos' : `Mis locales (${mios})`;
  $('colorPor').value = prefs.colorPor;
  $('ligero').checked = !!prefs.ligero || (primeraVez && sinSenal);
  iniciarMapa();
  render(primeraVez);
  mostrarRed();
  if (primeraVez) {
    primeraVez = false;
    const t = new URLSearchParams(location.search).get('t');
    if (t && tienda(t)) seleccionar(t);
  } else if (sel && tienda(sel) && !formSucio && !fijando) {
    pintarDetalle(tienda(sel));
  }
}

// Las provincias de oeste a este (por la longitud media de sus locales).
function ordenProvincias() {
  const s = {};
  for (const t of tiendas) (s[t.provincia] ||= []).push(t.lng);
  return Object.keys(s).sort((a, b) => s[a].reduce((x, y) => x + y, 0) / s[a].length - s[b].reduce((x, y) => x + y, 0) / s[b].length);
}

function opciones(sel_, lista, valor) {
  sel_.innerHTML = lista.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
  sel_.value = lista.some(([v]) => v === valor) ? valor : (lista[0] ? lista[0][0] : '');
}

function prepararFiltros() {
  opciones($('fProvincia'), [['', 'Todas'], ...ordenProvincias().map(p => [p, p])], $('fProvincia').value);
  prepararMunicipios();
  opciones($('fEstado'), [['', 'Toda'], ...Object.entries(ESTADOS).map(([k, v]) => [k, v.t])], $('fEstado').value);
  opciones($('fEtapa'), [['', 'Todo'], ...ETAPAS.map(([k, t]) => [k, t]), ['+visitado', 'Visitados o más'], ['+firmado', 'Firmados o abiertos']], $('fEtapa').value);
  const cuenta = id => tiendas.filter(t => t.encargado === id).length;
  opciones($('fEncargado'), [['', 'Todos'], ['+', 'Con encargado'], ['-', 'Sin encargado'],
    ...personas.map(p => [p.id, `${p.nombre} (${cuenta(p.id)})${p.activo ? '' : ' · inactiva'}`])], $('fEncargado').value);
  prepararMasivo();
  pintarLeyenda();
}

function prepararMunicipios() {
  const p = $('fProvincia').value;
  const ms = [...new Set(tiendas.filter(t => !p || t.provincia === p).map(t => t.municipio))].sort((a, b) => a.localeCompare(b, 'es'));
  opciones($('fMunicipio'), [['', p ? 'Todos' : 'Todos (elige provincia)'], ...ms.map(m => [m, m])], $('fMunicipio').value);
}

function prepararMasivo() {
  const c = $('masivoCampo').value;
  const v = $('masivoValor').value;
  if (c === 'encargado') opciones($('masivoValor'), [['', '— elige persona —'], ['-', 'Quitar encargado'], ...personas.filter(p => p.activo).map(p => [p.id, p.nombre])], v);
  else if (c === 'estado') opciones($('masivoValor'), [['', '— elige —'], ...Object.entries(ESTADOS).map(([k, x]) => [k, x.t])], v);
  else opciones($('masivoValor'), [['', '— elige —'], ...ETAPAS.map(([k, t]) => [k, t])], v);
}

const FILTROS = ['q', 'fProvincia', 'fMunicipio', 'fEstado', 'fEtapa', 'fEncargado', 'fTipo', 'fIdent', 'fPunto', 'fFotos', 'fFalta', 'fRadio', 'fOrden'];
const MARCAS = ['fMios', 'fVisible'];
const POR_DEFECTO = { fOrden: 'id' };

function guardarFiltros() {
  const f = {};
  for (const i of FILTROS) f[i] = $(i).value;
  for (const i of MARCAS) f[i] = $(i).checked;
  guardado.poner(CLAVES.filtros, f);
}
function restaurarFiltros() {
  const f = guardado.leer(CLAVES.filtros);
  if (!f) return;
  for (const i of FILTROS) {
    if (f[i] == null) continue;
    $(i).value = f[i];
    if (i === 'fProvincia') prepararMunicipios();
  }
  for (const i of MARCAS) $(i).checked = !!f[i];
  if (f.fVisible) $('masFiltros').open = true;
}

function base() {
  return $('fMios').checked && yo ? tiendas.filter(t => t.encargado === yo.id) : tiendas;
}

function filtradas() {
  const q = norm($('q').value);
  const v = i => $(i).value;
  const [p, mu, e, et, en, ti, id, pu, fo, fa, ra] = ['fProvincia', 'fMunicipio', 'fEstado', 'fEtapa', 'fEncargado', 'fTipo', 'fIdent', 'fPunto', 'fFotos', 'fFalta', 'fRadio'].map(v);
  const limites = $('fVisible').checked && mapa ? mapa.getBounds() : null;
  return base().filter(t =>
    (!q || norm(`${t.id} ${t.municipio} ${t.provincia} ${t.nombre} ${t.direccion} ${nombreDe(t.encargado)} ${t.notas || ''}`).includes(q)) &&
    (!p || t.provincia === p) && (!mu || t.municipio === mu) && (!e || t.estado === e) &&
    (!et || (et === '+visitado' ? ETAPA[t.etapa].i >= 1 : et === '+firmado' ? ETAPA[t.etapa].i >= 3 : t.etapa === et)) &&
    (!en || (en === '-' ? !t.encargado : en === '+' ? !!t.encargado : t.encargado === en)) &&
    (!ti || t.tipo === ti) && (!id || (id === 'si') === !!t.identificada) &&
    (!pu || (pu === '!mano' ? t.ubicacion !== 'mano' : t.ubicacion === pu)) &&
    (!fo || (fo === 'si') === nFotos(t.id) > 0) &&
    (!fa || faltas(t).includes(fa)) &&
    (!ra || !miPos || km(miPos, t) <= Number(ra)) &&
    (!limites || limites.contains([t.lat, t.lng])));
}

// Ruta de visita: el más cercano cada vez y luego se deshacen los cruces (2-opt). En línea recta, orientativa.
function ruta(lista, desde = null) {
  const resto = [...lista];
  if (resto.length < 2) return resto;
  const out = [];
  let cur;
  if (desde) cur = { lat: desde.lat, lng: desde.lng };
  else { resto.sort((a, b) => a.lng - b.lng); cur = resto.shift(); out.push(cur); }
  while (resto.length) {
    let bi = 0, bd = Infinity;
    resto.forEach((t, i) => { const d = km(cur, t); if (d < bd) { bd = d; bi = i; } });
    cur = resto.splice(bi, 1)[0];
    out.push(cur);
  }
  const camino = desde ? [{ lat: desde.lat, lng: desde.lng, _ini: true }, ...out] : out;
  let mejora = true, vueltas = 0;
  while (mejora && vueltas++ < 25) {
    mejora = false;
    for (let i = 0; i < camino.length - 2; i++) {
      for (let j = i + 2; j < camino.length; j++) {
        const a = camino[i], b = camino[i + 1], c = camino[j], d = camino[j + 1];
        const antes = km(a, b) + (d ? km(c, d) : 0);
        const despues = km(a, c) + (d ? km(b, d) : 0);
        if (despues + 1e-6 < antes) {
          const tramo = camino.slice(i + 1, j + 1).reverse();
          camino.splice(i + 1, tramo.length, ...tramo);
          mejora = true;
        }
      }
    }
  }
  return camino.filter(x => !x._ini);
}
const largoRuta = (l, desde) => l.reduce((s, t, i) => s + (i ? km(l[i - 1], t) : desde ? km(desde, t) : 0), 0);

function ordenar(a) {
  const o = $('fOrden').value;
  const b = [...a];
  if (o === 'lugar') {
    const op = ordenProvincias();
    b.sort((x, y) => op.indexOf(x.provincia) - op.indexOf(y.provincia) || (x.tipo === 'Provincial' ? -1 : 0) - (y.tipo === 'Provincial' ? -1 : 0) ||
      x.municipio.localeCompare(y.municipio, 'es') || numId(x) - numId(y));
  } else if (o === 'avance') {
    b.sort((x, y) => ETAPA[x.etapa].i - ETAPA[y.etapa].i || numId(x) - numId(y));
  } else if (o === 'cambio') {
    b.sort((x, y) => String(y.actualizado_en || '').localeCompare(String(x.actualizado_en || '')) || numId(x) - numId(y));
  } else if (o === 'distancia' && miPos) {
    b.sort((x, y) => km(miPos, x) - km(miPos, y));
  } else if (o === 'ruta') {
    return ruta(b, miPos);
  } else {
    b.sort((x, y) => numId(x) - numId(y));
  }
  return b;
}

[...FILTROS, ...MARCAS].forEach(i => $(i).addEventListener(i === 'q' ? 'input' : 'change', () => {
  if (i === 'fProvincia') prepararMunicipios();
  if (i === 'fMios') $('bMios').textContent = $('fMios').checked ? 'Ver todos' : `Mis locales (${misLocales().length})`;
  if ((i === 'fOrden' && ($(i).value === 'distancia')) && !miPos) pedirMiPos();
  render(!['fOrden', 'fVisible'].includes(i));
}));
$('bLimpiar').onclick = () => { limpiarFiltros(); render(true); };
function limpiarFiltros() {
  for (const i of FILTROS) $(i).value = POR_DEFECTO[i] || '';
  $('fVisible').checked = false;
  prepararMunicipios();
}
$('bMios').onclick = () => {
  $('fMios').checked = !$('fMios').checked;
  $('fMios').dispatchEvent(new Event('change'));
};
$('bCerca').onclick = () => pedirMiPos(true);

async function pedirMiPos(ordenarPorDistancia = false) {
  $('bCerca').disabled = true;
  $('bCerca').textContent = 'Buscando…';
  try {
    miPos = await miUbicacion();
    if (ordenarPorDistancia && $('fOrden').value !== 'ruta') $('fOrden').value = 'distancia';
    if (!DENTRO(miPos.lat, miPos.lng)) aviso('Estás fuera de Cuba: las distancias se miden desde donde estás.');
    render(true);
  } catch (e) {
    aviso(e.message, true);
  } finally {
    $('bCerca').disabled = false;
    $('bCerca').textContent = miPos ? '📍 Ubicación tomada' : '📍 Usar mi ubicación';
  }
}

// ── Pintar ────────────────────────────────────────────────────────────────────────────────────────────────
const colorDe = t => (prefs.colorPor === 'etapa' ? ETAPA[t.etapa].c : (ESTADOS[t.estado] || ESTADOS.sin_confirmar).c);

function render(encuadrar = false) {
  const a = ordenar(filtradas());
  numeros = new Map(a.map((t, i) => [t.id, i + 1]));
  pintarStats();
  pintarLista(a);
  pintarChips();
  const reparte = puedeRepartir();
  $('masivo').hidden = !reparte || !a.length;
  $('masivoN').textContent = a.length;
  pintarMapa(a, encuadrar && !$('fVisible').checked);
  $('bMios').textContent = $('fMios').checked ? 'Ver todos' : `Mis locales (${misLocales().length})`;
  guardarFiltros();
}

function pintarStats() {
  const b = base();
  const n = f => b.filter(f).length;
  const mios = $('fMios').checked;
  const s = [
    [b.length, mios ? 'Mis locales' : 'Locales', 'todo'],
    ...(mios ? [] : [[n(t => !t.encargado), 'Sin encargado', 'fEncargado=-']]),
    [n(t => t.etapa === 'por_visitar'), 'Por visitar', 'fEtapa=por_visitar'],
    [n(t => ETAPA[t.etapa].i >= 1), 'Visitados', 'fEtapa=+visitado'],
    [n(t => t.etapa === 'negociando'), 'Negociando', 'fEtapa=negociando'],
    [n(t => ETAPA[t.etapa].i >= 3), 'Firmados o abiertos', 'fEtapa=+firmado'],
    [n(t => !nFotos(t.id)), 'Sin fotos', 'fFotos=no'],
    [n(t => t.ubicacion !== 'mano'), 'Punto por confirmar', 'fPunto=!mano'],
  ];
  $('stats').innerHTML = s.map(([v, t, k]) => `<button class="stat" data-k="${k}"><strong>${v}</strong><span>${t}</span></button>`).join('');
}

$('stats').onclick = e => {
  const b = e.target.closest('[data-k]');
  if (!b) return;
  limpiarFiltros();
  const [i, v] = b.dataset.k.split('=');
  if (v != null) {
    $(i).value = v;
    if (['fFotos', 'fPunto'].includes(i)) $('masFiltros').open = true;
  }
  render(true);
};

function pintarLista(a) {
  const ruta_ = $('fOrden').value === 'ruta';
  const largo = ruta_ && a.length > 1 ? ` · ruta ≈ ${kmTxt(largoRuta(a, miPos))} en línea recta` : '';
  $('cuenta').textContent = `${a.length} de ${base().length} ${$('fMios').checked ? 'de tus locales' : 'locales'}${largo}`;
  $('lista').innerHTML = a.length ? a.map((t, i) => {
    const est = ESTADOS[t.estado] || ESTADOS.sin_confirmar;
    const et = ETAPA[t.etapa];
    const enc = t.encargado ? `<span class="tag enc">👤 ${esc(nombreDe(t.encargado))}</span>` : '<span class="tag sin">Sin encargado</span>';
    const nf = nFotos(t.id);
    return `<button class="row ${sel === t.id ? 'active' : ''}" data-id="${t.id}">` +
      `<span class="num" style="--c:${colorDe(t)}">${i + 1}</span><span class="rtxt">` +
      `<strong>${esc(t.municipio)} <small class="cm">${esc(t.id)}</small></strong>` +
      `<small>${esc(t.provincia)} · ${esc(t.identificada ? t.nombre : 'Oficina por identificar')}</small>` +
      `<span class="tag est" style="background:${est.c}">${est.t}</span><span class="tag etapa" style="--c:${et.c}">${et.t}</span>${enc}` +
      (nf ? `<span class="tag">📷 ${nf}</span>` : '') +
      (miPos ? `<span class="tag">${kmTxt(km(miPos, t))}</span>` : '') +
      (t._pend ? '<span class="tag pend">⏳ por enviar</span>' : '') + '</span></button>';
  }).join('') : '<div class="empty">No hay locales con estos filtros.</div>';
}

$('lista').onclick = e => { const b = e.target.closest('[data-id]'); if (b) seleccionar(b.dataset.id, true); };

const NOMBRES_FILTRO = {
  q: 'Buscar', fProvincia: 'Provincia', fMunicipio: 'Municipio', fEstado: 'Disponibilidad', fEtapa: 'Avance',
  fEncargado: 'Encargado', fTipo: 'Tipo', fIdent: 'Oficina', fPunto: 'Punto', fFotos: 'Fotos', fFalta: 'Le falta', fRadio: 'Cerca',
};
function pintarChips() {
  const ch = [];
  let mas = 0;
  for (const [i, n] of Object.entries(NOMBRES_FILTRO)) {
    const el = $(i);
    if (!el.value) continue;
    if (['fTipo', 'fIdent', 'fPunto', 'fFotos', 'fFalta', 'fRadio'].includes(i)) mas++;
    const txt = i === 'q' ? `«${el.value}»` : el.options[el.selectedIndex].text;
    ch.push(`<button class="chip" data-quitar="${i}">${esc(n)}: ${esc(txt)} ✕</button>`);
  }
  if ($('fVisible').checked) { mas++; ch.push('<button class="chip" data-quitar="fVisible">Solo lo visible ✕</button>'); }
  if ($('fRadio').value && !miPos) ch.push('<span class="chip aviso-chip">Pulsa «Usar mi ubicación» para filtrar por distancia</span>');
  $('chips').innerHTML = ch.join('');
  $('nMas').textContent = mas ? `(${mas})` : '';
  $('bLimpiar').hidden = !ch.length;
}
$('chips').onclick = e => {
  const b = e.target.closest('[data-quitar]');
  if (!b) return;
  const i = b.dataset.quitar;
  if (i === 'fVisible') $(i).checked = false; else $(i).value = '';
  if (i === 'fProvincia') prepararMunicipios();
  render(true);
};

function pintarLeyenda() {
  const colores = prefs.colorPor === 'etapa' ? ETAPAS.map(([, t, c]) => [t, c]) : Object.values(ESTADOS).map(v => [v.t, v.c]);
  $('leyenda').innerHTML = colores.map(([t, c]) => `<span><i class="dot" style="background:${c}"></i>${t}</span>`).join('') +
    '<span class="sep"></span><span><i class="anillo mano"></i>Punto confirmado</span>' +
    '<span><i class="anillo osm"></i>Aproximado (OpenStreetMap)</span><span><i class="anillo municipio"></i>Centro del municipio</span>' +
    '<span><i class="dot palido"></i>Oficina por identificar</span>';
}

$('colorPor').onchange = () => { prefs.colorPor = $('colorPor').value; guardado.poner(CLAVES.prefs, prefs); pintarLeyenda(); render(); if (sel) pintarDetalle(tienda(sel)); };
$('ligero').onchange = () => { prefs.ligero = $('ligero').checked; guardado.poner(CLAVES.prefs, prefs); aplicarFondo(); };

// ── Mapa ──────────────────────────────────────────────────────────────────────────────────────────────────
const PIE = 'El número es el orden de la lista. Toca un punto para ver el local.';

function iniciarMapa() {
  if (mapa) return aplicarFondo();
  if (!window.L) {
    $('mapaPie').textContent = 'El mapa no cargó (sin conexión). La lista funciona igual.';
    $('mapa').hidden = true;
    return;
  }
  mapa = L.map('mapa', { zoomSnap: 0.5, minZoom: 5, maxBounds: [[17, -88], [26, -71]], preferCanvas: true });
  fondoTeselas = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    referrerPolicy: 'strict-origin-when-cross-origin',   // sin «Referer», OpenStreetMap bloquea las teselas
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  });
  aplicarFondo();
  mapa.fitBounds(CUBA);
  capaRuta = L.layerGroup().addTo(mapa);
  capa = L.layerGroup().addTo(mapa);
  $('mapaPie').textContent = PIE;
  if (window.ResizeObserver) new ResizeObserver(() => mapa.invalidateSize()).observe($('mapa'));
  setTimeout(() => { mapa.invalidateSize(); if (!sel) mapa.fitBounds(CUBA); }, 80);
  mapa.on('click', e => {
    if (!fijando) return;
    ponerPunto(e.latlng.lat, e.latlng.lng, 'Punto marcado.');
  });
  mapa.on('moveend', () => { if ($('fVisible').checked) render(); });
}

async function aplicarFondo() {
  if (!mapa) return;
  if ($('ligero').checked) {
    fondoTeselas.remove();
    if (!fondoLigero) {
      try {
        const g = await (await fetch('cuba.json')).json();
        fondoLigero = L.geoJSON(g, { interactive: false, style: { color: '#7f97b0', weight: 1, fillColor: '#fbfbf7', fillOpacity: 1 } });
      } catch {
        aviso('No se pudo cargar el contorno de Cuba.', true);
      }
    }
    if (fondoLigero && $('ligero').checked) { fondoLigero.addTo(mapa); fondoLigero.bringToBack(); }
    $('mapa').classList.add('ligero');
  } else {
    if (fondoLigero) fondoLigero.remove();
    fondoTeselas.addTo(mapa);
    $('mapa').classList.remove('ligero');
  }
}

function pintarMapa(a, encuadrar) {
  if (!mapa) return;
  capa.clearLayers();
  capaRuta.clearLayers();
  const conNumero = a.length <= 120;
  a.forEach((t, i) => {
    const activa = t.id === sel;
    const color = colorDe(t);
    let m;
    if (conNumero) {
      const cls = ['mk', `u-${t.ubicacion}`, t.identificada ? '' : 'noid', activa ? 'act' : '', t._pend ? 'pend' : ''].join(' ');
      m = L.marker([t.lat, t.lng], {
        icon: L.divIcon({ className: 'mk-caja', html: `<div class="${cls}" style="--c:${color}">${i + 1}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }),
        keyboard: false, zIndexOffset: activa ? 1000 : 0, riseOnHover: true,
      });
    } else {
      m = L.circleMarker([t.lat, t.lng], {
        radius: activa ? 11 : (t.tipo === 'Provincial' ? 8 : 6.5),
        color: activa ? '#ffbd32' : (t.ubicacion === 'mano' ? '#111' : '#fff'),
        weight: activa ? 4 : (t.ubicacion === 'mano' ? 2.5 : 1.5),
        dashArray: t.ubicacion === 'municipio' ? '3 3' : null,
        fillColor: color, fillOpacity: t.identificada ? 0.95 : 0.4,
      });
    }
    const leyenda = prefs.colorPor === 'etapa' ? ETAPA[t.etapa].t : (ESTADOS[t.estado] || {}).t;
    m.bindTooltip(`${i + 1}. ${esc(t.municipio)} · ${esc(leyenda)}${t.encargado ? ' · ' + esc(nombreDe(t.encargado)) : ''}`);
    m.on('click', ev => { if (fijando) return; L.DomEvent.stopPropagation(ev); seleccionar(t.id, true); });
    m.addTo(capa);
  });
  if ($('fOrden').value === 'ruta' && a.length > 1) {
    const pts = (miPos ? [[miPos.lat, miPos.lng]] : []).concat(a.map(t => [t.lat, t.lng]));
    L.polyline(pts, { color: '#0b4f9c', weight: 2.5, opacity: 0.65, dashArray: '6 6', interactive: false }).addTo(capaRuta);
  }
  if (miPos) L.circleMarker([miPos.lat, miPos.lng], { radius: 7, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1, interactive: false }).addTo(capaRuta);
  if (encuadrar) {
    if (a.length && a.length < tiendas.length) mapa.fitBounds(L.latLngBounds(a.map(t => [t.lat, t.lng])).pad(0.25), { maxZoom: 12 });
    else if (a.length) mapa.fitBounds(CUBA);
  }
}

function ponerPunto(lat, lng, texto) {
  if (!DENTRO(lat, lng)) return aviso('Ese punto queda fuera de Cuba.', true);
  puntoNuevo = [Number(lat.toFixed(6)), Number(lng.toFixed(6))];
  if (marcaNueva) marcaNueva.remove();
  if (mapa) {
    marcaNueva = L.marker(puntoNuevo, { icon: L.divIcon({ className: 'mk-caja', html: '<div class="pin">📍</div>', iconSize: [30, 30], iconAnchor: [15, 28] }) }).addTo(mapa);
    if (mapa.getZoom() < 15) mapa.setView(puntoNuevo, 16);
  }
  if (fijando === 'nuevo') {
    $('nPunto').textContent = `Punto: ${puntoNuevo[0].toFixed(5)}, ${puntoNuevo[1].toFixed(5)}`;
    fijando = null;
    $('mapa').classList.remove('fijando');
    $('mapaPie').classList.remove('alerta');
    $('mapaPie').textContent = PIE;
    $('dNuevo').showModal();
    return;
  }
  $('mapaPie').textContent = `${texto} Pulsa «Guardar cambios» para fijarlo (o vuelve a tocar el mapa para moverlo).`;
}

// ── Un local ──────────────────────────────────────────────────────────────────────────────────────────────
function seleccionar(id, desdeUsuario = false) {
  const t = tienda(id);
  if (!t) return;
  if (fijando === 'tienda') pararFijar();
  sel = id;
  formSucio = false;
  render();
  pintarDetalle(t);
  history.replaceState(null, '', `${location.pathname}?t=${encodeURIComponent(id)}`);
  if (desdeUsuario && innerWidth < 900) $('detalle').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function pintarDetalle(t) {
  urlsPendientes.forEach(u => URL.revokeObjectURL(u));
  urlsPendientes = [];
  const editable = puedeTocar(t);
  const reparte = puedeRepartir();
  const dis = editable ? '' : 'disabled';
  const est = ESTADOS[t.estado] || ESTADOS.sin_confirmar;
  const et = ETAPA[t.etapa];
  const n = numeros.get(t.id);
  const opcPersonas = '<option value="">— sin encargado —</option>' + personas
    .filter(p => p.activo || p.id === t.encargado)
    .map(p => `<option value="${p.id}" ${p.id === t.encargado ? 'selected' : ''}>${esc(p.nombre)}${p.zona ? ' · ' + esc(p.zona) : ''}</option>`).join('');
  const sino = v => `<option value="" ${v == null ? 'selected' : ''}>Sin saber</option><option value="true" ${v === true ? 'selected' : ''}>Sí</option><option value="false" ${v === false ? 'selected' : ''}>No</option>`;
  const actualizado = t.actualizado_por ? `Último cambio: ${fecha(t.actualizado_en)} · ${esc(nombreDe(t.actualizado_por))}` : 'Sin cambios todavía.';
  const falta = faltas(t);
  const enc = persona(t.encargado);
  const origen = t.fuente === 'equipo' ? 'Local añadido por el equipo.'
    : t.identificada ? `Dirección de directorio público${t.fuente ? ' (fuente ' + esc(t.fuente) + ')' : ''}; hay que confirmarla.`
      : 'Todavía no se identificó la oficina principal de este municipio.';
  $('detalle').innerHTML = `
    <div class="muted">${n ? `<span class="num" style="--c:${colorDe(t)}">${n}</span> ` : ''}${esc(t.id)} · ${esc(t.tipo)} · ${esc(t.provincia)}</div>
    <h2>${esc(t.municipio)}</h2>
    <p class="dir"><strong>${esc(t.nombre)}</strong><br>${esc(t.direccion)}</p>
    <div class="tags"><span class="tag est" style="background:${est.c}">${est.t}</span><span class="tag etapa" style="--c:${et.c}">${et.t}</span>
      ${t.encargado ? `<span class="tag enc">👤 ${esc(nombreDe(t.encargado))}</span>` : '<span class="tag sin">Sin encargado</span>'}
      ${t._pend ? '<span class="tag pend">⏳ guardado en el aparato, por enviar</span>' : ''}</div>
    <p class="muted">${origen} ${textoUbicacion(t)}${t.nota ? '<br>' + esc(t.nota) : ''}</p>
    ${falta.length ? `<p class="faltan">Falta: ${falta.map(k => FALTAS[k]).join(' · ')}</p>` : '<p class="completo">✓ Todo completo</p>'}
    <div class="fila acciones-local">
      <a class="boton" href="${enlaceMapa(t)}" target="_blank" rel="noopener noreferrer">Google Maps</a>
      <a class="boton" href="${enlaceMapa(t, true)}" target="_blank" rel="noopener noreferrer">Cómo llegar</a>
      <button type="button" id="bCentrar">Centrar</button>
      <button type="button" id="bCompartir">Compartir</button>
      ${enc && enc.telefono && enc.id !== (yo && yo.id) ? `<button type="button" id="bAvisar">Mandar a ${esc(enc.nombre.split(' ')[0])}</button>` : ''}
    </div>
    ${editable ? `<div class="fila acciones-local"><button type="button" id="bAqui">📡 Estoy aquí: usar mi ubicación como punto</button>
      <button type="button" id="bFijar">📍 Marcar el punto en el mapa</button></div>` : ''}
    <div class="avance" aria-label="Avance">${ETAPAS.map(([k, txt], i) => `<div class="paso ${i <= et.i ? 'hecho' : ''}" style="--c:${ETAPAS[i][2]}"><span>${txt}</span><small>${fechaCorta((t.etapa_fechas || {})[k]) || '&nbsp;'}</small></div>`).join('')}</div>
    ${editable ? '' : `<div class="solo-lectura">${yo && yo.rol === 'encargado' ? 'Este local no es tuyo: solo puedes mirarlo.' : 'Tu acceso es de solo lectura.'}</div>`}
    <form id="fTienda">
      <div class="two">
        <div><label for="tEtapa">Avance</label><select id="tEtapa" ${dis}>${ETAPAS.map(([k, txt]) => `<option value="${k}" ${k === t.etapa ? 'selected' : ''}>${txt}</option>`).join('')}</select></div>
        <div><label for="tEstado">Disponibilidad</label><select id="tEstado" ${dis}>${Object.entries(ESTADOS).map(([k, v]) => `<option value="${k}" ${k === t.estado ? 'selected' : ''}>${v.t}</option>`).join('')}</select></div>
      </div>
      <label for="tEncargado">Encargado</label><select id="tEncargado" ${reparte ? '' : 'disabled'}>${opcPersonas}</select>
      <h3>Lo que se sabe del local <small class="opc">(todo opcional: se rellena cuando se sepa)</small></h3>
      <div class="checks">
        <div><label for="tDirConf">Dirección confirmada</label><select id="tDirConf" ${dis}><option value="false" ${!t.direccion_confirmada ? 'selected' : ''}>No</option><option value="true" ${t.direccion_confirmada ? 'selected' : ''}>Sí</option></select></div>
        <div><label for="tApta">Apto para vender</label><select id="tApta" ${dis}>${sino(t.apta_venta)}</select></div>
        <div><label for="tMetros">Metros²</label><input id="tMetros" type="number" min="1" max="100000" inputmode="numeric" value="${t.metros ?? ''}" ${dis}></div>
        <div><label for="tVisitada">Visitado el</label><input id="tVisitada" type="date" value="${t.visitada ?? ''}" ${dis}></div>
      </div>
      <details ${t.identificada ? '' : 'open'}>
        <summary class="muted">Corregir el nombre o la dirección de la oficina</summary>
        <label for="tNombre">Oficina</label><input id="tNombre" maxlength="200" value="${esc(t.nombre)}" ${dis}>
        <label for="tDireccion">Dirección</label><input id="tDireccion" maxlength="400" value="${esc(t.direccion)}" placeholder="Dirección por confirmar" ${dis}>
        <label class="check-inline"><input type="checkbox" id="tIdent" ${t.identificada ? 'checked' : ''} ${dis}> Oficina identificada</label>
      </details>
      <label for="tNotas">Notas de seguimiento</label>
      <textarea id="tNotas" rows="3" maxlength="5000" placeholder="Visita, contacto en el local, condiciones…" ${dis}>${esc(t.notas || '')}</textarea>
      ${editable ? '<div class="fila"><button class="primario" type="submit" id="bGuardar">Guardar cambios</button></div>' : ''}
    </form>
    <h3>Fotos <small class="muted" id="nFotosTxt"></small></h3>
    <div class="fotos" id="fotos"></div>
    ${editable ? `<div class="fila subir"><select id="fEtiqueta" aria-label="Qué muestra">${Object.entries(ETIQUETAS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      <label class="boton" for="fArchivo">📷 Añadir fotos</label><input type="file" id="fArchivo" accept="image/*" multiple class="oculto">
      <small id="subiendo" class="muted"></small></div>` : ''}
    <p class="muted">${actualizado}</p>
    <div class="historial" id="historial"><span class="muted">Cargando historial…</span></div>`;
  pintarFotos(t);
  $('bCentrar').onclick = () => { if (mapa) { mapa.setView([t.lat, t.lng], Math.max(mapa.getZoom(), 14)); $('mapa').scrollIntoView({ behavior: 'smooth', block: 'center' }); } };
  $('bCompartir').onclick = () => compartir(t);
  if ($('bAvisar')) $('bAvisar').onclick = () => compartir(t, enc);
  if (editable) {
    $('bFijar').onclick = () => (fijando ? pararFijar() : empezarFijar());
    $('bAqui').onclick = async () => {
      $('bAqui').disabled = true;
      try {
        const p = await miUbicacion();
        if (!DENTRO(p.lat, p.lng)) return aviso('Estás fuera de Cuba: ese no puede ser el punto del local.', true);
        fijando = 'tienda';
        ponerPunto(p.lat, p.lng, `Punto tomado del GPS (± ${Math.round(p.prec)} m).`);
        $('mapaPie').classList.add('alerta');
      } catch (e) {
        aviso(e.message, true);
      } finally {
        if ($('bAqui')) $('bAqui').disabled = false;
      }
    };
    $('fTienda').onsubmit = ev => { ev.preventDefault(); guardarTienda(t); };
    $('fTienda').oninput = () => { formSucio = true; };
    $('fArchivo').onchange = ev => anadirFotos(t, [...ev.target.files], $('fEtiqueta').value);
  }
  cargarHistorial(t.id);
}

function compartir(t, a = null) {
  const et = ETAPA[t.etapa];
  const texto = [`${t.id} · ${t.municipio} (${t.provincia})`, t.identificada ? t.nombre : 'Oficina por identificar', t.direccion,
    `Avance: ${et.t} · ${(ESTADOS[t.estado] || {}).t}`, `Mapa: ${enlaceMapa(t)}`, `En la app: ${paginaDe(t.id)}`].join('\n');
  const tel = a ? String(a.telefono || '').replace(/\D/g, '') : '';
  if (!a && navigator.share) return navigator.share({ text: texto }).catch(() => undefined);
  window.open(`https://wa.me/${tel}?text=${encodeURIComponent(texto)}`, '_blank', 'noopener');
}

function empezarFijar(modo = 'tienda') {
  fijando = modo;
  puntoNuevo = null;
  $('mapa').classList.add('fijando');
  $('mapaPie').classList.add('alerta');
  $('mapaPie').textContent = 'Toca en el mapa el sitio exacto del local (acerca bastante).' + (modo === 'tienda' ? ' Luego «Guardar cambios».' : '');
  if ($('bFijar') && modo === 'tienda') $('bFijar').textContent = 'Cancelar el punto';
  $('mapa').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function pararFijar() {
  fijando = null;
  puntoNuevo = null;
  if (marcaNueva) { marcaNueva.remove(); marcaNueva = null; }
  $('mapa').classList.remove('fijando');
  $('mapaPie').classList.remove('alerta');
  $('mapaPie').textContent = PIE;
  if ($('bFijar')) $('bFijar').textContent = '📍 Marcar el punto en el mapa';
}

async function guardarTienda(t) {
  const v = {
    etapa: $('tEtapa').value,
    estado: $('tEstado').value,
    encargado: $('tEncargado').value || null,
    direccion_confirmada: $('tDirConf').value === 'true',
    apta_venta: $('tApta').value === '' ? null : $('tApta').value === 'true',
    metros: $('tMetros').value === '' ? null : Number($('tMetros').value),
    visitada: $('tVisitada').value || null,
    nombre: $('tNombre').value.trim(),
    direccion: $('tDireccion').value.trim(),
    identificada: $('tIdent').checked,
    notas: $('tNotas').value.trim() || null,
  };
  if (!puedeRepartir()) delete v.encargado;
  // Nada es obligatorio: sin nombre se queda el que tenía; sin dirección, «Dirección por confirmar».
  if (!v.nombre) delete v.nombre;
  if (!v.direccion) v.direccion = 'Dirección por confirmar';
  if (v.metros != null && !(Number.isInteger(v.metros) && v.metros >= 1 && v.metros <= 100000)) return aviso('Los metros tienen que ser un número entero.', true);
  const cambios = {};
  for (const [k, val] of Object.entries(v)) if ((t[k] ?? null) !== val) cambios[k] = val;
  if (puntoNuevo) Object.assign(cambios, { lat: puntoNuevo[0], lng: puntoNuevo[1] });
  if (!Object.keys(cambios).length) return aviso('No hay cambios que guardar.');
  $('bGuardar').disabled = true;
  try {
    const r = await guardarCambios(t, cambios);
    pararFijar();
    formSucio = false;
    aviso(r === 'ok' ? 'Guardado' : 'Sin señal: quedó guardado en este aparato y se enviará solo.');
    prepararFiltros();
    seleccionar(t.id);
  } catch (e) {
    aviso(motivo(e), true);
    if (e.message === 'acceso') inicio();
  } finally {
    if ($('bGuardar')) $('bGuardar').disabled = false;
  }
}

// ── Fotos ─────────────────────────────────────────────────────────────────────────────────────────────────
function pintarFotos(t) {
  const fs = fotosDe(t.id);
  const pend = fotosPendientes.filter(f => f.tienda === t.id);
  const puedeBorrar = f => rango() >= 3 || (yo && yo.rol === 'encargado' && f.subida_por === yo.id && t.encargado === yo.id);
  $('nFotosTxt').textContent = fs.length + pend.length ? `(${fs.length + pend.length})` : '';
  const html = fs.map(f => `<figure class="foto"><button type="button" data-ver="${f.id}"><img loading="lazy" src="${esc(urlFoto(f.ruta))}" alt="${esc(ETIQUETAS[f.etiqueta] || '')}"></button>` +
    `<figcaption>${esc(ETIQUETAS[f.etiqueta] || '')} · ${esc(f.quien || '')} · ${fechaCorta(String(f.en).slice(0, 10))}` +
    `${puedeBorrar(f) ? ` <button type="button" class="link" data-borrar="${f.id}" title="Borrar la foto">Borrar</button>` : ''}</figcaption></figure>`)
    .concat(pend.map(f => {
      const u = URL.createObjectURL(f.blob);
      urlsPendientes.push(u);
      return `<figure class="foto pend"><img src="${u}" alt=""><figcaption>${esc(ETIQUETAS[f.etiqueta] || '')} · ⏳ por enviar</figcaption></figure>`;
    })).join('');
  $('fotos').innerHTML = html || '<p class="muted">Todavía no hay fotos de este local.</p>';
  $('fotos').onclick = async e => {
    const ver = e.target.closest('[data-ver]');
    const bo = e.target.closest('[data-borrar]');
    if (ver) {
      const f = fotos.find(x => x.id === ver.dataset.ver);
      $('fotoGrande').src = urlFoto(f.ruta);
      $('fotoTitulo').textContent = `${t.municipio} · ${ETIQUETAS[f.etiqueta] || ''}`;
      $('fotoPie').textContent = `Subida por ${f.quien || '—'} el ${fecha(f.en)}`;
      $('dFoto').showModal();
    } else if (bo) {
      if (!confirm('¿Borrar esta foto? No se puede deshacer.')) return;
      bo.disabled = true;
      try {
        await fotoBorrar(llave, bo.dataset.borrar);
        fotos = fotos.filter(x => x.id !== bo.dataset.borrar);
        aviso('Foto borrada');
        pintarFotos(t);
        render();
        cargarHistorial(t.id);
      } catch (err) {
        aviso(esRed(err) ? 'Para borrar una foto hace falta conexión.' : motivo(err), true);
        bo.disabled = false;
      }
    }
  };
}

// Las fotos se achican en el teléfono antes de subir (≈ 1600 px, JPEG): menos datos con internet malo.
async function reducir(file, max = 1600) {
  let img;
  try {
    img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    img = await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = mal; i.src = URL.createObjectURL(file); });
  }
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * k));
  c.height = Math.max(1, Math.round(img.height * k));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  let q = 0.74, b = null;
  do { b = await new Promise(ok => c.toBlob(ok, 'image/jpeg', q)); q -= 0.12; } while (b && b.size > 2.8e6 && q > 0.3);
  if (!b) throw new Error('foto');
  return b;
}

async function anadirFotos(t, files, etiqueta) {
  if (!files.length) return;
  const info = $('subiendo');
  let ok = 0, guardadas = 0, sinRed = false;
  for (const [i, f] of files.entries()) {
    if (info) info.textContent = `Preparando ${i + 1} de ${files.length}…`;
    let blob;
    try { blob = await reducir(f); } catch { aviso('No se pudo leer una de las fotos.', true); continue; }
    if (!sinRed) {
      try {
        if (info) info.textContent = `Subiendo ${i + 1} de ${files.length}…`;
        fotos.push(await fotoSubir(llave, t.id, etiqueta, blob));
        ok++;
        continue;
      } catch (e) {
        if (!esRed(e)) { aviso(motivo(e), true); break; }
        sinRed = true;
      }
    }
    try {
      await fotosCola.poner({ k: uid(), tienda: t.id, etiqueta, blob, en: Date.now() });
      guardadas++;
    } catch {
      aviso('Sin señal y sin espacio para guardar la foto en el aparato.', true);
    }
  }
  fotosPendientes = await fotosCola.todas();
  if (sinRed) { sinSenal = true; mostrarRed(); }
  if (info) info.textContent = '';
  if ($('fArchivo')) $('fArchivo').value = '';
  aviso(guardadas ? `${ok ? ok + ' subida(s); ' : ''}${guardadas} guardada(s) en el aparato: se subirán solas al volver la señal.` : `${ok} foto(s) subida(s).`);
  render();
  if (sel === t.id) { pintarFotos(t); cargarHistorial(t.id); }
}

// ── Cambios a muchos ──────────────────────────────────────────────────────────────────────────────────────
$('masivoCampo').onchange = prepararMasivo;
$('bMasivo').onclick = async () => {
  const a = ordenar(filtradas());
  const campo = $('masivoCampo').value;
  let valor = $('masivoValor').value;
  if (!valor) return aviso('Elige el valor nuevo.', true);
  if (campo === 'encargado' && valor === '-') valor = null;
  const pendientes = a.filter(t => (t[campo] ?? null) !== valor);
  if (!pendientes.length) return aviso('Ya están todos así.');
  const txt = campo === 'encargado' ? (valor ? `asignar a ${nombreDe(valor)}` : 'quitarles el encargado')
    : campo === 'estado' ? `ponerlos como «${ESTADOS[valor].t}»` : `ponerlos en «${ETAPA[valor].t}»`;
  if (!confirm(`¿${txt.charAt(0).toUpperCase() + txt.slice(1)} (${pendientes.length} local(es))?`)) return;
  $('bMasivo').disabled = true;
  let ok = 0, enCola = 0, mal = 0, soloCola = false;
  for (const t of pendientes) {
    try {
      const r = await guardarCambios(t, { [campo]: valor }, soloCola);
      if (r === 'ok') ok++; else { enCola++; soloCola = true; }
      $('bMasivo').textContent = `${ok + enCola}/${pendientes.length}…`;
    } catch (e) {
      mal++;
      if (e.message === 'acceso' || e.message === 'permiso') { aviso(motivo(e), true); break; }
    }
  }
  $('bMasivo').disabled = false;
  $('bMasivo').textContent = 'Aplicar';
  prepararFiltros();
  render();
  if (sel) pintarDetalle(tienda(sel));
  aviso(`Hecho: ${ok}${enCola ? `; ${enCola} guardados en el aparato (sin señal)` : ''}${mal ? `; ${mal} no se pudieron` : ''}.`, !!mal);
};

// ── Historial y actividad ─────────────────────────────────────────────────────────────────────────────────
const CAMPOS = {
  estado: 'disponibilidad', etapa: 'avance', encargado: 'encargado', notas: 'notas', direccion_confirmada: 'dirección confirmada',
  apta_venta: 'apto para vender', metros: 'metros²', visitada: 'visitado el', nombre: 'oficina', direccion: 'dirección',
  identificada: 'identificada', lat: 'punto', lng: 'punto', ubicacion: 'punto', ubicacion_detalle: 'punto', rol: 'acceso',
  activo: 'activa', telefono: 'WhatsApp', zona: 'zona', correo: 'correo', tiene_enlace: 'enlace',
};
function valor(k, v) {
  if (v == null || v === '') return '—';
  if (k === 'estado') return (ESTADOS[v] || {}).t || v;
  if (k === 'etapa') return (ETAPA[v] || {}).t || v;
  if (k === 'encargado') return nombreDe(v) || '(persona que ya no está)';
  if (k === 'rol') return ROLES[v] || v;
  if (typeof v === 'boolean') return v ? 'sí' : 'no';
  const s = String(v);
  return s.length > 60 ? s.slice(0, 57) + '…' : s;
}
function describe(c) {
  const k = c.cambio || {};
  if (c.que === 'enlace') return `enlace nuevo para ${esc(k.persona)}`;
  if (c.que === 'foto') return `foto ${k.foto === 'borrada' ? 'borrada' : 'subida'} (${esc(ETIQUETAS[k.etiqueta] || k.etiqueta || '')})`;
  if (k.alta) return `alta de ${esc(k.alta)}${k.rol ? ' (' + esc(ROLES[k.rol] || k.rol) + ')' : ''}${k.municipio ? ' en ' + esc(k.municipio) : ''}`;
  const vistos = new Set();
  const partes = [];
  for (const [campo, d] of Object.entries(k)) {
    if (campo === 'persona' || !d || typeof d !== 'object') continue;
    const nombre = CAMPOS[campo] || campo;
    if (vistos.has(nombre)) continue;
    vistos.add(nombre);
    partes.push(nombre === 'punto' ? 'punto movido en el mapa' : `${nombre}: ${esc(valor(campo, d.antes))} → ${esc(valor(campo, d.despues))}`);
  }
  return (k.persona ? `${esc(k.persona)}: ` : '') + partes.join('; ');
}

async function cargarHistorial(id) {
  try {
    const h = await rpc('cielo_historial', { p_llave: llave, p_tienda: id }, 15000);
    if (sel !== id || !$('historial')) return;
    $('historial').innerHTML = h.length ? '<strong>Historial</strong>' + h.map(c => `<div>${fecha(c.en)} · <strong>${esc(c.quien || '')}</strong>: ${describe(c)}</div>`).join('') : '<span class="muted">Sin historial todavía.</span>';
  } catch (e) {
    if ($('historial')) $('historial').innerHTML = `<span class="muted">${esRed(e) ? 'El historial necesita conexión.' : 'No se pudo cargar el historial.'}</span>`;
  }
}

$('bActividad').onclick = async () => {
  $('actividadLista').innerHTML = '<p class="muted">Cargando…</p>';
  $('dActividad').showModal();
  try {
    const h = await rpc('cielo_historial', { p_llave: llave, p_tienda: null });
    $('actividadLista').innerHTML = h.length ? h.map(c => {
      const t = c.tienda && tienda(c.tienda);
      return `<div>${fecha(c.en)} · <strong>${esc(c.quien || '')}</strong>${t ? ` · <a href="#" data-ir="${t.id}">${esc(t.municipio)} (${t.id})</a>` : ''}: ${describe(c)}</div>`;
    }).join('') : '<p class="muted">Nada todavía.</p>';
  } catch (e) {
    $('actividadLista').innerHTML = `<p class="muted">${esc(esRed(e) ? 'La actividad necesita conexión.' : motivo(e))}</p>`;
  }
};
$('actividadLista').onclick = e => {
  const a = e.target.closest('[data-ir]');
  if (!a) return;
  e.preventDefault();
  $('dActividad').close();
  seleccionar(a.dataset.ir, true);
};

document.querySelectorAll('[data-cerrar]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });
window.addEventListener('hashchange', () => { if (/[#&]k=/.test(location.hash)) inicio(); });
document.addEventListener('DOMContentLoaded', inicio);
