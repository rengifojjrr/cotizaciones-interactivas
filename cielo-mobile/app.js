'use strict';
// Cielo Mobile · mapa y asignación de locales. Todo se guarda en Supabase por las funciones cielo_* (ver
// supabase/migrations/20261208130000_cielo_mobile.sql). Aquí no hay datos: llegan con la llave personal de cada uno.

const CFG = window.CIELO || {};
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const LS = 'cielo-mobile-llave';
const ESTADOS = {
  sin_confirmar: { t: 'Sin confirmar', c: '#56657a' },
  disponible: { t: 'Disponible', c: '#1f9d55' },
  reservada: { t: 'Reservada', c: '#1765ce' },
  descartada: { t: 'Descartada', c: '#c2414f' },
};
const ROLES = { admin: 'Administrador', editor: 'Puede editar', lector: 'Solo mira', '': 'Sin acceso' };
const CUBA = [[19.75, -85.05], [23.35, -74.05]];

let llave = null, yo = null, tiendas = [], personas = [], sel = null;
let mapa = null, capa = null, fijando = false, puntoNuevo = null, marcaNueva = null;

// ── Conexión ──────────────────────────────────────────────────────────────────────────────────────────────
async function rpc(fn, args = {}) {
  let r;
  try {
    r = await fetch(`${CFG.url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: CFG.key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(args),
    });
  } catch {
    throw Object.assign(new Error('sin_red'), { code: 'red' });
  }
  const txt = await r.text();
  let j = null;
  try { j = txt ? JSON.parse(txt) : null; } catch { /* respuesta rara */ }
  if (!r.ok) throw Object.assign(new Error((j && j.message) || `http_${r.status}`), { code: j && j.code });
  return j;
}

function motivo(e) {
  const m = String(e && e.message || '');
  if (m === 'acceso') return 'Ese enlace ya no sirve. Pide uno nuevo al administrador.';
  if (m === 'permiso') return 'Tu acceso no permite hacer eso.';
  if (m === 'ultimo_admin') return 'Tiene que quedar al menos un administrador con enlace.';
  if (m === 'ya_hay_admin') return 'Ya hay un administrador: pídele tu enlace.';
  if (m === 'sin_rol') return 'Primero dale acceso a esa persona (y que esté activa).';
  if (m === 'nombre') return 'Escribe un nombre.';
  if (m === 'sin_red') return 'Sin conexión. Inténtalo de nuevo.';
  if (m === 'no_existe') return 'Eso ya no existe. Recarga la página.';
  if (/check constraint|violates|invalid input|out of range|not-null/i.test(m)) return 'Algún dato no es válido (revisa números, fechas y nombre).';
  return 'No se pudo: ' + m;
}

function aviso(t, mal = false) {
  const el = $('toast');
  el.textContent = t;
  el.className = 'toast' + (mal ? ' mal' : '');
  el.style.display = 'block';
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => { el.style.display = 'none'; }, mal ? 6000 : 3200);
}

const puedeEditar = () => yo && (yo.rol === 'editor' || yo.rol === 'admin');
const esAdmin = () => yo && yo.rol === 'admin';
const persona = id => personas.find(p => p.id === id);
const nombreDe = id => (persona(id) || {}).nombre || '';
const enlaceDe = k => `${location.origin}${location.pathname}#k=${encodeURIComponent(k)}`;

// ── Entrada ───────────────────────────────────────────────────────────────────────────────────────────────
async function inicio() {
  const h = new URLSearchParams(location.hash.slice(1));
  const k = h.get('k');
  if (k) {
    localStorage.setItem(LS, k);
    history.replaceState(null, '', location.pathname + location.search);   // la llave no se queda en la barra
  }
  llave = localStorage.getItem(LS);
  if (!llave) return pantallaEntrada();
  try {
    await cargar();
  } catch (e) {
    if (e.message === 'acceso') {
      localStorage.removeItem(LS);
      llave = null;
      return pantallaEntrada('Ese enlace ya no sirve. Pide uno nuevo al administrador.');
    }
    pantallaEntrada(motivo(e) + ' Recarga la página para intentarlo de nuevo.');
  }
}

async function pantallaEntrada(msg) {
  $('app').hidden = true;
  $('acciones').hidden = true;
  $('entrada').hidden = false;
  $('entradaMsg').hidden = !msg;
  $('entradaMsg').textContent = msg || '';
  $('enlaceNuevo').hidden = true;
  let hayAdmin = true;
  try { hayAdmin = !!(await rpc('cielo_estado')).hay_admin; } catch { /* sin red: se ofrece pegar el enlace */ }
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
    localStorage.setItem(LS, llave);
    $('primerAdmin').hidden = true;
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
  localStorage.setItem(LS, k);
  $('pegarEnlace').value = '';
  inicio();
};
$('bSalir').onclick = () => {
  if (!confirm('¿Cerrar sesión en este navegador? Para volver necesitarás tu enlace.')) return;
  localStorage.removeItem(LS);
  location.reload();
};

async function copiar(t) {
  try { await navigator.clipboard.writeText(t); aviso('Copiado'); }
  catch { prompt('Copia el enlace:', t); }
}

// ── Datos ─────────────────────────────────────────────────────────────────────────────────────────────────
async function cargar(mantener = true) {
  const d = await rpc('cielo_datos', { p_llave: llave });
  yo = d.yo;
  tiendas = d.tiendas || [];
  personas = d.personas || [];
  $('entrada').hidden = true;
  $('app').hidden = false;
  $('acciones').hidden = false;
  $('yo').textContent = `${yo.nombre} · ${ROLES[yo.rol || '']}`;
  $('bActividad').hidden = !puedeEditar();
  prepararFiltros();
  iniciarMapa();
  render();
  if (mantener && sel && tiendas.some(t => t.id === sel)) seleccionar(sel);
}

function prepararFiltros() {
  const prov = [...new Set(tiendas.map(t => t.provincia))];
  const vP = $('fProvincia').value;
  $('fProvincia').innerHTML = '<option value="">Todas las provincias</option>' + prov.map(p => `<option>${esc(p)}</option>`).join('');
  $('fProvincia').value = prov.includes(vP) ? vP : '';
  const vE = $('fEstado').value;
  $('fEstado').innerHTML = '<option value="">Todos</option>' + Object.entries(ESTADOS).map(([k, v]) => `<option value="${k}">${v.t}</option>`).join('');
  $('fEstado').value = vE;
  const vN = $('fEncargado').value;
  $('fEncargado').innerHTML = '<option value="">Todos</option><option value="+">Con encargado</option><option value="-">Sin encargado</option>' +
    personas.map(p => `<option value="${p.id}">${esc(p.nombre)}${p.activo ? '' : ' (inactiva)'}</option>`).join('');
  $('fEncargado').value = [...$('fEncargado').options].some(o => o.value === vN) ? vN : '';
  $('masivoA').innerHTML = '<option value="">— elige persona —</option><option value="-">Quitar encargado</option>' +
    personas.filter(p => p.activo).map(p => `<option value="${p.id}">${esc(p.nombre)}</option>`).join('');
  $('leyenda').innerHTML = Object.values(ESTADOS).map(v => `<span><i class="dot" style="background:${v.c}"></i>${v.t}</span>`).join('');
}

function filtradas() {
  const q = norm($('q').value);
  const p = $('fProvincia').value, e = $('fEstado').value, ti = $('fTipo').value, en = $('fEncargado').value, id = $('fIdent').value;
  return tiendas.filter(t =>
    (!q || norm(`${t.municipio} ${t.provincia} ${t.nombre} ${t.direccion} ${t.id} ${nombreDe(t.encargado)}`).includes(q)) &&
    (!p || t.provincia === p) && (!e || t.estado === e) && (!ti || t.tipo === ti) &&
    (!en || (en === '-' ? !t.encargado : en === '+' ? !!t.encargado : t.encargado === en)) &&
    (!id || (id === 'si') === !!t.identificada));
}

['q', 'fProvincia', 'fEstado', 'fTipo', 'fEncargado', 'fIdent'].forEach(i => $(i).addEventListener(i === 'q' ? 'input' : 'change', () => render(true)));
$('bLimpiar').onclick = () => {
  ['q', 'fProvincia', 'fEstado', 'fTipo', 'fEncargado', 'fIdent'].forEach(i => { $(i).value = ''; });
  render(true);
};

// ── Pintar ────────────────────────────────────────────────────────────────────────────────────────────────
function render(encuadrar = false) {
  const a = filtradas();
  const n = (f) => tiendas.filter(f).length;
  const stats = [
    [tiendas.length, 'Territorios', ''],
    [n(t => t.encargado), 'Con encargado', 'con'],
    [n(t => !t.encargado), 'Sin encargado', '-'],
    [n(t => t.estado === 'reservada'), 'Reservadas', 'reservada'],
    [n(t => t.estado === 'disponible'), 'Disponibles', 'disponible'],
    [n(t => !t.identificada), 'Oficina por identificar', 'noid'],
  ];
  $('stats').innerHTML = stats.map(([v, t, k]) => `<button class="stat" data-k="${k}"><strong>${v}</strong><span>${t}</span></button>`).join('');
  $('cuenta').textContent = `${a.length} de ${tiendas.length} locales`;
  $('lista').innerHTML = a.length ? a.map(t => {
    const est = ESTADOS[t.estado] || ESTADOS.sin_confirmar;
    const enc = t.encargado ? `<span class="tag enc">👤 ${esc(nombreDe(t.encargado))}</span>` : '<span class="tag sin">Sin encargado</span>';
    return `<button class="row ${sel === t.id ? 'active' : ''}" data-id="${t.id}"><strong>${esc(t.municipio)}</strong>` +
      `<small>${esc(t.provincia)} · ${esc(t.identificada ? t.nombre : 'Oficina por identificar')}</small>` +
      `<span class="tag ${t.tipo === 'Provincial' ? 'prov' : 'mun'}">${esc(t.tipo)}</span>` +
      `<span class="tag est" style="background:${est.c}">${est.t}</span>${enc}</button>`;
  }).join('') : '<div class="empty">No hay locales con estos filtros.</div>';
  $('masivo').hidden = !puedeEditar() || !a.length;
  $('bMasivo').textContent = `Asignar ${a.length}`;
  pintarMapa(a, encuadrar);
}

$('stats').onclick = e => {
  const b = e.target.closest('[data-k]');
  if (!b) return;
  const k = b.dataset.k;
  ['q', 'fProvincia', 'fEstado', 'fTipo', 'fEncargado', 'fIdent'].forEach(i => { $(i).value = ''; });
  if (k === '-') $('fEncargado').value = '-';
  else if (k === 'reservada' || k === 'disponible') $('fEstado').value = k;
  else if (k === 'noid') $('fIdent').value = 'no';
  else if (k === 'con') $('fEncargado').value = '+';
  render(true);
};
$('lista').onclick = e => { const b = e.target.closest('[data-id]'); if (b) seleccionar(b.dataset.id, true); };

function iniciarMapa() {
  if (mapa || !window.L) {
    if (!window.L) $('mapaPie').textContent = 'El mapa no cargó (sin conexión con OpenStreetMap). La lista funciona igual.';
    return;
  }
  mapa = L.map('mapa', { zoomSnap: 0.5, minZoom: 5, maxBounds: [[17, -88], [26, -71]] });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(mapa);
  mapa.fitBounds(CUBA);
  capa = L.layerGroup().addTo(mapa);
  if (window.ResizeObserver) new ResizeObserver(() => mapa.invalidateSize()).observe($('mapa'));
  setTimeout(() => { mapa.invalidateSize(); if (!sel) mapa.fitBounds(CUBA); }, 60);
  mapa.on('click', e => {
    if (!fijando) return;
    const { lat, lng } = e.latlng;
    if (lat < 19 || lat > 24 || lng < -86 || lng > -73) return aviso('Ese punto queda fuera de Cuba. Acerca el mapa y pulsa sobre el local.', true);
    puntoNuevo = [Number(lat.toFixed(6)), Number(lng.toFixed(6))];
    if (marcaNueva) marcaNueva.remove();
    marcaNueva = L.marker(puntoNuevo).addTo(mapa);
    $('mapaPie').textContent = 'Punto nuevo marcado. Pulsa «Guardar cambios» para fijarlo (o vuelve a pulsar el mapa para moverlo).';
  });
}

function pintarMapa(a, encuadrar) {
  if (!mapa) return;
  capa.clearLayers();
  for (const t of a) {
    const est = ESTADOS[t.estado] || ESTADOS.sin_confirmar;
    const activa = t.id === sel;
    const m = L.circleMarker([t.lat, t.lng], {
      radius: activa ? 11 : (t.tipo === 'Provincial' ? 8 : 6.5),
      color: activa ? '#ffbd32' : (t.ubicacion_exacta ? '#111' : '#fff'),
      weight: activa ? 4 : (t.ubicacion_exacta ? 2.5 : 1.5),
      fillColor: est.c,
      fillOpacity: t.identificada ? 0.95 : 0.35,
      dashArray: t.identificada ? null : '3 3',
    });
    m.bindTooltip(`${esc(t.municipio)} · ${est.t}${t.encargado ? ' · ' + esc(nombreDe(t.encargado)) : ''}`);
    m.on('click', ev => { if (fijando) return; L.DomEvent.stopPropagation(ev); seleccionar(t.id, true); });
    m.addTo(capa);
    if (activa) m.bringToFront();
  }
  if (encuadrar && a.length && a.length < tiendas.length) {
    mapa.fitBounds(L.latLngBounds(a.map(t => [t.lat, t.lng])).pad(0.25), { maxZoom: 11 });
  } else if (encuadrar && a.length === tiendas.length) {
    mapa.fitBounds(CUBA);
  }
}

// ── Detalle de un local ───────────────────────────────────────────────────────────────────────────────────
function seleccionar(id, desdeUsuario = false) {
  const t = tiendas.find(x => x.id === id);
  if (!t) return;
  if (fijando) pararFijar();
  sel = id;
  render();
  const est = ESTADOS[t.estado] || ESTADOS.sin_confirmar;
  const q = t.identificada ? `${t.nombre}, ${t.direccion}, Cuba` : `${t.municipio}, ${t.provincia}, Cuba`;
  const editable = puedeEditar();
  const dis = editable ? '' : 'disabled';
  const opcPersonas = '<option value="">— sin encargado —</option>' + personas
    .filter(p => p.activo || p.id === t.encargado)
    .map(p => `<option value="${p.id}" ${p.id === t.encargado ? 'selected' : ''}>${esc(p.nombre)}${p.zona ? ' · ' + esc(p.zona) : ''}</option>`).join('');
  const sino = v => `<option value="" ${v == null ? 'selected' : ''}>Sin saber</option><option value="true" ${v === true ? 'selected' : ''}>Sí</option><option value="false" ${v === false ? 'selected' : ''}>No</option>`;
  const actualizado = t.actualizado_por ? `Último cambio: ${fecha(t.actualizado_en)} · ${esc(nombreDe(t.actualizado_por))}` : 'Sin cambios todavía.';
  $('detalle').innerHTML = `
    <div class="muted">${esc(t.id)} · ${esc(t.tipo)} · ${esc(t.provincia)} · <span class="tag est" style="background:${est.c}">${est.t}</span></div>
    <h2>${esc(t.municipio)}</h2>
    <p class="dir"><strong>${esc(t.nombre)}</strong><br>${esc(t.direccion)}</p>
    <p class="muted">${t.identificada ? 'Dirección de directorio público' + (t.fuente ? ' (fuente ' + esc(t.fuente) + ')' : '') + '; hay que confirmarla.' : 'Todavía no se identificó la oficina principal de este municipio.'}
      ${t.ubicacion_exacta ? ' El punto del mapa está fijado a mano.' : ' El punto del mapa es el del municipio.'}${t.nota ? '<br>' + esc(t.nota) : ''}</p>
    <div class="fila">
      <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}" target="_blank" rel="noopener noreferrer"><button type="button">Buscar en Google Maps</button></a>
      <button type="button" id="bCentrar">Centrar en el mapa</button>
      ${editable ? '<button type="button" id="bFijar">📍 Fijar el punto exacto</button>' : ''}
    </div>
    ${editable ? '' : '<div class="solo-lectura">Tu acceso es de solo lectura.</div>'}
    <form id="fTienda">
      <h3>Asignación</h3>
      <div class="two">
        <div><label for="tEstado">Estado</label><select id="tEstado" ${dis}>${Object.entries(ESTADOS).map(([k, v]) => `<option value="${k}" ${k === t.estado ? 'selected' : ''}>${v.t}</option>`).join('')}</select></div>
        <div><label for="tEncargado">Encargado</label><select id="tEncargado" ${dis}>${opcPersonas}</select></div>
      </div>
      <h3>Lo que se sabe del local</h3>
      <div class="checks">
        <div><label for="tDirConf">Dirección confirmada</label><select id="tDirConf" ${dis}><option value="false" ${!t.direccion_confirmada ? 'selected' : ''}>No</option><option value="true" ${t.direccion_confirmada ? 'selected' : ''}>Sí</option></select></div>
        <div><label for="tApta">Apta para vender</label><select id="tApta" ${dis}>${sino(t.apta_venta)}</select></div>
        <div><label for="tMetros">Metros²</label><input id="tMetros" type="number" min="1" max="100000" inputmode="numeric" value="${t.metros ?? ''}" ${dis}></div>
        <div><label for="tVisitada">Visitada el</label><input id="tVisitada" type="date" value="${t.visitada ?? ''}" ${dis}></div>
      </div>
      <details ${t.identificada ? '' : 'open'}>
        <summary class="muted" style="margin-top:14px;cursor:pointer">Corregir nombre o dirección de la oficina</summary>
        <label for="tNombre">Oficina</label><input id="tNombre" maxlength="200" value="${esc(t.nombre)}" ${dis}>
        <label for="tDireccion">Dirección</label><input id="tDireccion" maxlength="400" value="${esc(t.direccion)}" ${dis}>
        <label class="check-inline"><input type="checkbox" id="tIdent" ${t.identificada ? 'checked' : ''} ${dis}> Oficina identificada</label>
      </details>
      <label for="tNotas">Notas de seguimiento</label>
      <textarea id="tNotas" rows="3" maxlength="5000" placeholder="Visita, contacto en el local, condiciones…" ${dis}>${esc(t.notas || '')}</textarea>
      ${editable ? '<div class="fila"><button class="primario" type="submit" id="bGuardar">Guardar cambios</button></div>' : ''}
    </form>
    <p class="muted">${actualizado}</p>
    <div class="historial" id="historial"><span class="muted">Cargando historial…</span></div>`;
  $('bCentrar').onclick = () => { if (mapa) mapa.setView([t.lat, t.lng], Math.max(mapa.getZoom(), 12)); };
  if (editable) {
    $('bFijar').onclick = () => (fijando ? pararFijar() : empezarFijar());
    $('fTienda').onsubmit = ev => { ev.preventDefault(); guardarTienda(t); };
  }
  if (desdeUsuario && innerWidth < 900) $('detalle').scrollIntoView({ behavior: 'smooth', block: 'start' });
  cargarHistorial(t.id);
}

function empezarFijar() {
  fijando = true;
  puntoNuevo = null;
  $('mapa').classList.add('fijando');
  $('mapaPie').classList.add('alerta');
  $('mapaPie').textContent = 'Pulsa en el mapa el sitio exacto del local (acerca bastante). Luego «Guardar cambios».';
  if ($('bFijar')) $('bFijar').textContent = 'Cancelar el punto';
  if (innerWidth < 900) $('mapa').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function pararFijar() {
  fijando = false;
  puntoNuevo = null;
  if (marcaNueva) { marcaNueva.remove(); marcaNueva = null; }
  $('mapa').classList.remove('fijando');
  $('mapaPie').classList.remove('alerta');
  $('mapaPie').textContent = 'El color es el estado del local. Relleno pálido = oficina por identificar.';
  if ($('bFijar')) $('bFijar').textContent = '📍 Fijar el punto exacto';
}

async function guardarTienda(t) {
  const v = {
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
  if (!v.nombre || !v.direccion) return aviso('La oficina y la dirección no pueden quedar vacías.', true);
  if (v.metros != null && !(Number.isInteger(v.metros) && v.metros >= 1 && v.metros <= 100000)) return aviso('Los metros tienen que ser un número entero.', true);
  const cambios = {};
  for (const [k, val] of Object.entries(v)) if ((t[k] ?? null) !== val) cambios[k] = val;
  if (puntoNuevo) Object.assign(cambios, { lat: puntoNuevo[0], lng: puntoNuevo[1], ubicacion_exacta: true });
  if (!Object.keys(cambios).length) return aviso('No hay cambios que guardar.');
  $('bGuardar').disabled = true;
  try {
    const nueva = await rpc('cielo_guardar_tienda', { p_llave: llave, p_id: t.id, p_datos: cambios });
    tiendas = tiendas.map(x => (x.id === t.id ? nueva : x));
    pararFijar();
    aviso('Guardado');
    seleccionar(t.id);
  } catch (e) {
    aviso(motivo(e), true);
    if (e.message === 'acceso') inicio();
  } finally {
    if ($('bGuardar')) $('bGuardar').disabled = false;
  }
}

$('bMasivo').onclick = async () => {
  const a = filtradas();
  const destino = $('masivoA').value;
  if (!destino) return aviso('Elige a quién asignarlos.', true);
  const enc = destino === '-' ? null : destino;
  const pendientes = a.filter(t => (t.encargado || null) !== enc);
  if (!pendientes.length) return aviso('Ya están todos así.');
  const quien = enc ? nombreDe(enc) : 'nadie (quitar encargado)';
  if (!confirm(`¿Asignar ${pendientes.length} local(es) a ${quien}?`)) return;
  $('bMasivo').disabled = true;
  let ok = 0, mal = 0;
  for (const t of pendientes) {
    try {
      const nueva = await rpc('cielo_guardar_tienda', { p_llave: llave, p_id: t.id, p_datos: { encargado: enc } });
      tiendas = tiendas.map(x => (x.id === t.id ? nueva : x));
      ok++;
      $('bMasivo').textContent = `${ok}/${pendientes.length}…`;
    } catch (e) {
      mal++;
      if (e.message === 'acceso' || e.message === 'permiso') { aviso(motivo(e), true); break; }
    }
  }
  $('bMasivo').disabled = false;
  render();
  if (sel) seleccionar(sel);
  aviso(mal ? `Asignados ${ok}; ${mal} no se pudieron.` : `Asignados ${ok}.`, !!mal);
};

// ── Historial ─────────────────────────────────────────────────────────────────────────────────────────────
const CAMPOS = {
  estado: 'estado', encargado: 'encargado', notas: 'notas', direccion_confirmada: 'dirección confirmada',
  apta_venta: 'apta para vender', metros: 'metros²', visitada: 'visitada', nombre: 'oficina', direccion: 'dirección',
  identificada: 'identificada', lat: 'punto', lng: 'punto', ubicacion_exacta: 'punto exacto', rol: 'acceso',
  activo: 'activa', telefono: 'WhatsApp', zona: 'zona', correo: 'correo', tiene_enlace: 'enlace',
};
function valor(k, v) {
  if (v == null || v === '') return '—';
  if (k === 'estado') return (ESTADOS[v] || {}).t || v;
  if (k === 'encargado') return nombreDe(v) || '(persona borrada)';
  if (k === 'rol') return ROLES[v] || v;
  if (typeof v === 'boolean') return v ? 'sí' : 'no';
  const s = String(v);
  return s.length > 60 ? s.slice(0, 57) + '…' : s;
}
function describe(c) {
  if (c.que === 'enlace') return `enlace nuevo para ${esc(c.cambio.persona)}`;
  if (c.cambio.alta) return `alta de ${esc(c.cambio.alta)}${c.cambio.rol ? ' (' + esc(ROLES[c.cambio.rol] || c.cambio.rol) + ')' : ''}`;
  const vistos = new Set();
  const partes = [];
  for (const [k, d] of Object.entries(c.cambio)) {
    if (k === 'persona' || !d || typeof d !== 'object') continue;
    const nombre = CAMPOS[k] || k;
    if (vistos.has(nombre)) continue;
    vistos.add(nombre);
    partes.push(nombre === 'punto' ? 'punto movido en el mapa' : `${nombre}: ${esc(valor(k, d.antes))} → ${esc(valor(k, d.despues))}`);
  }
  return (c.cambio.persona ? `${esc(c.cambio.persona)}: ` : '') + partes.join('; ');
}
const fecha = s => (s ? new Date(s).toLocaleString('es', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');

async function cargarHistorial(id) {
  try {
    const h = await rpc('cielo_historial', { p_llave: llave, p_tienda: id });
    if (sel !== id || !$('historial')) return;
    $('historial').innerHTML = h.length ? '<strong>Historial</strong>' + h.map(c => `<div>${fecha(c.en)} · <strong>${esc(c.quien || '')}</strong>: ${describe(c)}</div>`).join('') : '<span class="muted">Sin historial todavía.</span>';
  } catch {
    if ($('historial')) $('historial').innerHTML = '<span class="muted">No se pudo cargar el historial.</span>';
  }
}

$('bActividad').onclick = async () => {
  $('actividadLista').innerHTML = '<p class="muted">Cargando…</p>';
  $('dActividad').showModal();
  try {
    const h = await rpc('cielo_historial', { p_llave: llave, p_tienda: null });
    $('actividadLista').innerHTML = h.length ? h.map(c => {
      const t = c.tienda && tiendas.find(x => x.id === c.tienda);
      return `<div>${fecha(c.en)} · <strong>${esc(c.quien || '')}</strong>${t ? ` · <a href="#" data-ir="${t.id}">${esc(t.municipio)}</a>` : ''}: ${describe(c)}</div>`;
    }).join('') : '<p class="muted">Nada todavía.</p>';
  } catch (e) {
    $('actividadLista').innerHTML = `<p class="muted">${esc(motivo(e))}</p>`;
  }
};
$('actividadLista').onclick = e => {
  const a = e.target.closest('[data-ir]');
  if (!a) return;
  e.preventDefault();
  $('dActividad').close();
  seleccionar(a.dataset.ir, true);
};

// ── Personas ──────────────────────────────────────────────────────────────────────────────────────────────
$('bPersonas').onclick = () => { pintarPersonas(); $('dPersonas').showModal(); };
document.querySelectorAll('[data-cerrar]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });

function pintarPersonas() {
  const admin = esAdmin();
  $('personasAyuda').textContent = admin
    ? 'Quien tiene acceso entra con su enlace personal. «Enlace» crea uno nuevo (el anterior deja de servir) para mandárselo por WhatsApp.'
    : 'El equipo y cuántos locales tiene cada uno.';
  $('bNuevaPersona').hidden = !admin;
  $('fPersona').hidden = true;
  $('cajaEnlace').hidden = true;
  const cuenta = id => tiendas.filter(t => t.encargado === id).length;
  $('personasLista').innerHTML = personas.length ? `<table><thead><tr><th>Nombre</th><th>Zona</th><th>Locales</th><th>Acceso</th>${admin ? '<th></th>' : ''}</tr></thead><tbody>` +
    personas.map(p => `<tr class="${p.activo ? '' : 'inactiva'}">
      <td><strong>${esc(p.nombre)}</strong>${p.telefono ? `<br><small>${esc(p.telefono)}</small>` : ''}${p.activo ? '' : '<br><small>inactiva</small>'}</td>
      <td>${esc(p.zona || '')}</td>
      <td><a href="#" data-ver="${p.id}">${cuenta(p.id)}</a></td>
      <td>${esc(ROLES[p.rol || ''])}${p.rol ? `<br><small>${p.tiene_enlace ? (p.ultimo_acceso ? 'entró ' + fecha(p.ultimo_acceso) : 'enlace sin usar') : 'sin enlace'}</small>` : ''}</td>
      ${admin ? `<td><button data-editar="${p.id}">Editar</button>${p.rol && p.activo ? `<button data-enlace="${p.id}">Enlace</button>` : ''}</td>` : ''}
    </tr>`).join('') + '</tbody></table>' : '<p class="muted">Todavía no hay personas.</p>';
}

$('personasLista').onclick = async e => {
  const ver = e.target.closest('[data-ver]');
  const ed = e.target.closest('[data-editar]');
  const en = e.target.closest('[data-enlace]');
  if (ver) {
    e.preventDefault();
    $('dPersonas').close();
    ['q', 'fProvincia', 'fEstado', 'fTipo', 'fIdent'].forEach(i => { $(i).value = ''; });
    $('fEncargado').value = ver.dataset.ver;
    render(true);
  } else if (ed) {
    abrirFormPersona(persona(ed.dataset.editar));
  } else if (en) {
    const p = persona(en.dataset.enlace);
    if (p.tiene_enlace && !confirm(`${p.nombre} ya tiene un enlace. Si creas uno nuevo, el anterior deja de servir. ¿Seguir?`)) return;
    en.disabled = true;
    try {
      const r = await rpc('cielo_nuevo_enlace', { p_llave: llave, p_persona: p.id });
      if (p.id === yo.id) { llave = r.llave; localStorage.setItem(LS, llave); }
      await refrescarPersonas();
      mostrarEnlace(p, enlaceDe(r.llave));
    } catch (err) {
      aviso(motivo(err), true);
    } finally {
      en.disabled = false;
    }
  }
};

function mostrarEnlace(p, url) {
  const tel = String(p.telefono || '').replace(/\D/g, '');
  const texto = `Hola ${p.nombre.split(' ')[0]}, este es tu enlace para el mapa de tiendas de Cielo Mobile. Es personal, no lo compartas:\n${url}`;
  $('cajaEnlace').innerHTML = `<strong>Enlace de ${esc(p.nombre)}</strong> — se muestra solo ahora. Quien lo tenga entra como ${esc(p.nombre)}.
    <div class="enlace">${esc(url)}</div>
    <div class="fila"><button id="bCopiarEnlace">Copiar</button>
    ${tel ? `<a href="https://wa.me/${tel}?text=${encodeURIComponent(texto)}" target="_blank" rel="noopener noreferrer"><button type="button">Mandar por WhatsApp</button></a>` : '<span class="muted">Sin WhatsApp guardado: cópialo y mándalo tú.</span>'}</div>`;
  $('cajaEnlace').hidden = false;
  $('bCopiarEnlace').onclick = () => copiar(url);
  $('cajaEnlace').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function abrirFormPersona(p) {
  $('cajaEnlace').hidden = true;
  $('fPersona').hidden = false;
  $('fPersonaTitulo').textContent = p ? `Editar a ${p.nombre}` : 'Nueva persona';
  $('pId').value = p ? p.id : '';
  $('pNombre').value = p ? p.nombre : '';
  $('pTelefono').value = p ? p.telefono || '' : '';
  $('pZona').value = p ? p.zona || '' : '';
  $('pCorreo').value = p ? p.correo || '' : '';
  $('pRol').value = p ? p.rol || '' : '';
  $('pActivo').checked = p ? p.activo : true;
  $('pNotas').value = p ? p.notas || '' : '';
  $('pNombre').focus();
}
$('bNuevaPersona').onclick = () => abrirFormPersona(null);
$('bCancelarPersona').onclick = () => { $('fPersona').hidden = true; };
$('fPersona').onsubmit = async e => {
  e.preventDefault();
  const id = $('pId').value;
  const datos = {
    nombre: $('pNombre').value.trim(), telefono: $('pTelefono').value.trim(), zona: $('pZona').value.trim(),
    correo: $('pCorreo').value.trim(), rol: $('pRol').value, activo: $('pActivo').checked, notas: $('pNotas').value.trim(),
  };
  if (!datos.nombre) return aviso('Escribe el nombre.', true);
  if (id) datos.id = id;
  const antes = id ? persona(id) : null;
  if (antes && antes.tiene_enlace && (!datos.rol || !datos.activo) &&
      !confirm(`Su enlace dejará de servir. Para volver a darle acceso habrá que crear uno nuevo. ¿Seguir?`)) return;
  try {
    const p = await rpc('cielo_guardar_persona', { p_llave: llave, p_datos: datos });
    await refrescarPersonas();
    pintarPersonas();
    aviso('Guardado');
    if (!id && p.rol) {
      if (confirm(`${p.nombre} tiene acceso. ¿Crear ya su enlace para mandárselo?`)) {
        const r = await rpc('cielo_nuevo_enlace', { p_llave: llave, p_persona: p.id });
        await refrescarPersonas();
        pintarPersonas();
        mostrarEnlace(p, enlaceDe(r.llave));
      }
    }
  } catch (err) {
    aviso(motivo(err), true);
  }
};

async function refrescarPersonas() {
  const d = await rpc('cielo_datos', { p_llave: llave });
  yo = d.yo; personas = d.personas || []; tiendas = d.tiendas || tiendas;
  $('yo').textContent = `${yo.nombre} · ${ROLES[yo.rol || '']}`;
  prepararFiltros();
  render();
  if (sel) seleccionar(sel);
}

// ── Descargar (Excel abre el CSV) ─────────────────────────────────────────────────────────────────────────
$('bExportar').onclick = () => {
  const cols = [
    ['id', t => t.id], ['provincia', t => t.provincia], ['municipio', t => t.municipio], ['tipo', t => t.tipo],
    ['oficina', t => t.nombre], ['direccion', t => t.direccion], ['identificada', t => (t.identificada ? 'sí' : 'no')],
    ['estado', t => (ESTADOS[t.estado] || {}).t], ['encargado', t => nombreDe(t.encargado)],
    ['whatsapp_encargado', t => (persona(t.encargado) || {}).telefono || ''],
    ['direccion_confirmada', t => (t.direccion_confirmada ? 'sí' : 'no')],
    ['apta_para_vender', t => (t.apta_venta == null ? '' : t.apta_venta ? 'sí' : 'no')],
    ['metros2', t => t.metros ?? ''], ['visitada', t => t.visitada || ''], ['notas', t => t.notas || ''],
    ['lat', t => t.lat], ['lng', t => t.lng], ['punto_exacto', t => (t.ubicacion_exacta ? 'sí' : 'no')],
    ['actualizado', t => t.actualizado_en || ''],
  ];
  const celda = v => {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = "'" + s;                    // que Excel no lo tome como fórmula
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const filas = [cols.map(c => c[0]).join(';')].concat(filtradas().map(t => cols.map(c => celda(c[1](t))).join(';')));
  const url = URL.createObjectURL(new Blob(['﻿' + filas.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `Cielo_Mobile_locales_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};

window.addEventListener('hashchange', () => { if (/[#&]k=/.test(location.hash)) inicio(); });
inicio();
