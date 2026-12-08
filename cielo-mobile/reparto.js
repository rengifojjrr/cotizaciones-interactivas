'use strict';
// Cielo Mobile · reparto, informes para cada encargado, descargas, equipo y locales nuevos. Usa lo de app.js.

let contornoCuba = null;
async function contorno() {
  if (!contornoCuba) {
    try { contornoCuba = await (await fetch('cuba.json')).json(); } catch { contornoCuba = { coordinates: [] }; }
  }
  return contornoCuba;
}

const enlaceCorto = t => (t.ubicacion === 'municipio' ? enlaceMapa(t) : `https://maps.google.com/?q=${t.lat},${t.lng}`);
const tel = p => String((p && p.telefono) || '').replace(/\D/g, '');
const primerNombre = p => String((p && p.nombre) || '').split(' ')[0];
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const avancePct = l => (l.length ? Math.round((100 * l.reduce((s, t) => s + ETAPA[t.etapa].i, 0)) / (4 * l.length)) : 0);
const CORTO = { por_visitar: 'Por visitar', visitado: 'Visitados', negociando: 'Negociando', firmado: 'Firmados', abierto: 'Abiertos' };
const locales = id => tiendas.filter(t => (id ? t.encargado === id : !t.encargado));

function cuentas(l) {
  const c = { n: l.length, sinFotos: l.filter(t => !nFotos(t.id)).length };
  for (const [k] of ETAPAS) c[k] = l.filter(t => t.etapa === k).length;
  c.visitados = l.filter(t => ETAPA[t.etapa].i >= 1).length;
  c.firmados = l.filter(t => ETAPA[t.etapa].i >= 3).length;
  return c;
}

// ── Reparto ───────────────────────────────────────────────────────────────────────────────────────────────
$('bReparto').onclick = () => { pintarReparto(); $('dReparto').showModal(); };

function pintarReparto() {
  const total = cuentas(tiendas);
  const sinEnc = locales(null);
  const propio = id => yo && id === yo.id;
  const puedeVer = id => puedeRepartir() || propio(id);
  const filas = personas
    .map(p => ({ p, l: locales(p.id) }))
    .filter(x => x.l.length || (x.p.activo && (!x.p.rol || x.p.rol === 'encargado')))
    .sort((a, b) => b.l.length - a.l.length || a.p.nombre.localeCompare(b.p.nombre, 'es'));
  const fila = (nombre, l, id, p) => {
    const c = cuentas(l);
    const acc = !l.length ? '' : `<button data-ver="${id}">Ver</button>` + (puedeVer(id === '-' ? null : id)
      ? `<button data-informe="${id}">Informe</button>${p && tel(p) ? `<button data-wa="${id}">WhatsApp</button>` : `<button data-texto="${id}">Texto</button>`}<button data-csv="${id}">Excel</button>`
      : '');
    return `<tr><td><strong>${esc(nombre)}</strong>${p && p.zona ? `<br><small>${esc(p.zona)}</small>` : ''}</td><td class="n">${c.n}</td>` +
      ETAPAS.map(([k]) => `<td class="n">${c[k] || ''}</td>`).join('') +
      `<td class="n">${c.sinFotos || ''}</td><td><div class="barra" title="${avancePct(l)} %"><i style="width:${avancePct(l)}%"></i></div></td><td class="acc">${acc}</td></tr>`;
  };
  const reparte = puedeRepartir();
  const provs = ordenProvincias().map(pv => {
    const l = tiendas.filter(t => t.provincia === pv);
    const c = cuentas(l);
    const asig = l.filter(t => t.encargado).length;
    return `<tr><td><a href="#" data-prov="${esc(pv)}">${esc(pv)}</a></td><td class="n">${c.n}</td><td class="n">${asig}</td>` +
      `<td class="n">${c.n - asig || ''}</td><td class="n">${c.visitados || ''}</td><td class="n">${c.firmados || ''}</td>` +
      `<td><div class="barra"><i style="width:${avancePct(l)}%"></i></div></td>` +
      (reparte ? `<td class="acc"><button data-rprov="${esc(pv)}">Repartir</button></td>` : '') + '</tr>';
  }).join('');
  $('repartoCuerpo').innerHTML = `
    ${reparte ? `<div class="fila rp-entrada"><button class="primario" id="rRepartir">Repartir por zonas</button>
      <span class="muted">Una región, varias provincias o unos municipios a una persona, de una vez.</span></div>` : ''}
    <div class="tarjetas">
      <div><strong>${total.n}</strong><span>Locales</span></div>
      <div><strong>${total.n - sinEnc.length}</strong><span>Repartidos (${pct(total.n - sinEnc.length, total.n)} %)</span></div>
      <div><strong>${sinEnc.length}</strong><span>Sin encargado</span></div>
      <div><strong>${total.visitados}</strong><span>Visitados</span></div>
      <div><strong>${total.firmados}</strong><span>Firmados o abiertos</span></div>
      <div><strong>${avancePct(tiendas)} %</strong><span>Avance general</span></div>
    </div>
    <h3>Por persona</h3>
    <div class="tabla"><table class="reparto"><thead><tr><th>Persona</th><th class="n">Locales</th>${ETAPAS.map(([k]) => `<th class="n">${CORTO[k]}</th>`).join('')}<th class="n">Sin fotos</th><th>Avance</th><th></th></tr></thead>
    <tbody>${filas.map(({ p, l }) => fila(p.nombre + (p.activo ? '' : ' (inactiva)'), l, p.id, p)).join('')}
    ${sinEnc.length ? fila('Sin encargado', sinEnc, '-', null) : ''}</tbody></table></div>
    <p class="muted">«Informe» abre una hoja para imprimir o guardar en PDF con los locales numerados en el orden sugerido de visita,
      un mapa y lo que falta en cada uno. «WhatsApp» prepara un mensaje con la lista para que se lo mandes tú.</p>
    ${puedeRepartir() ? '<div class="fila"><button id="rTodo" class="primario">Informe de todo el reparto</button><button id="rExcel">Descargar todo (Excel)</button></div>' : ''}
    <h3>Por provincia</h3>
    <div class="tabla"><table class="reparto"><thead><tr><th>Provincia</th><th class="n">Locales</th><th class="n">Repartidos</th><th class="n">Sin encargado</th><th class="n">Visitados</th><th class="n">Firmados</th><th>Avance</th>${reparte ? '<th></th>' : ''}</tr></thead>
    <tbody>${provs}</tbody></table></div>`;
  if ($('rTodo')) $('rTodo').onclick = () => informeTodo();
  if ($('rRepartir')) $('rRepartir').onclick = () => abrirRepartir();
  if ($('rExcel')) $('rExcel').onclick = () => exportar(ordenarPor('lugar', tiendas), 'Cielo_Mobile_todos');
}

const ordenarPor = (modo, l) => {
  if (modo === 'ruta') return ruta(l);
  const op = ordenProvincias();
  return [...l].sort((x, y) => op.indexOf(x.provincia) - op.indexOf(y.provincia) || x.municipio.localeCompare(y.municipio, 'es'));
};

$('repartoCuerpo').addEventListener('click', e => {
  const rpv = e.target.closest('button[data-rprov]');
  if (rpv) return abrirRepartir({ provincias: [rpv.dataset.rprov] });
  const b = e.target.closest('button[data-ver],button[data-informe],button[data-wa],button[data-texto],button[data-csv],a[data-prov]');
  if (!b) return;
  e.preventDefault();
  const id = b.dataset.ver ?? b.dataset.informe ?? b.dataset.wa ?? b.dataset.texto ?? b.dataset.csv;
  const p = id && id !== '-' ? persona(id) : null;
  const l = ruta(locales(p ? p.id : null));
  if (b.dataset.prov) {
    $('dReparto').close();
    limpiarFiltros();
    $('fMios').checked = false;
    $('fProvincia').value = b.dataset.prov;
    prepararMunicipios();
    render(true);
  } else if (b.dataset.ver != null) {
    $('dReparto').close();
    limpiarFiltros();
    $('fMios').checked = false;
    $('fEncargado').value = id;
    $('fOrden').value = 'ruta';
    render(true);
    $('mapa').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } else if (b.dataset.informe != null) {
    abrirInforme([{ p, l }], p ? `Locales de ${p.nombre}` : 'Locales sin encargado');
  } else if (b.dataset.wa != null) {
    window.open(`https://wa.me/${tel(p)}?text=${encodeURIComponent(textoWhatsApp(p, l))}`, '_blank', 'noopener');
  } else if (b.dataset.texto != null) {
    copiar(textoWhatsApp(p, l));
  } else if (b.dataset.csv != null) {
    exportar(l, `Cielo_Mobile_${(p ? p.nombre : 'sin_encargado').replace(/[^\p{L}\p{N}]+/gu, '_')}`);
  }
});

function textoWhatsApp(p, l) {
  const cab = p ? `Hola ${primerNombre(p)}, estos son tus locales de Cielo Mobile (${l.length}), en el orden sugerido para visitarlos:`
    : `Locales de Cielo Mobile sin encargado (${l.length}):`;
  const filas = l.map((t, i) => [
    `${i + 1}. ${t.municipio}, ${t.provincia} (${t.id}) · ${ETAPA[t.etapa].t}`,
    `${t.identificada ? t.nombre + ', ' : ''}${t.direccion}`,
    enlaceCorto(t),
  ].join('\n'));
  const pie = p && p.rol ? 'Cuando visites uno, marca el avance y sube las fotos en el mapa con tu enlace' : '';
  return [cab, ...filas, pie].filter(Boolean).join('\n\n');
}

// ── Informe para imprimir o guardar en PDF ────────────────────────────────────────────────────────────────
function svgMapa(l, cuba) {
  if (!l.length) return '';
  let la0 = Math.min(...l.map(t => t.lat)), la1 = Math.max(...l.map(t => t.lat));
  let lo0 = Math.min(...l.map(t => t.lng)), lo1 = Math.max(...l.map(t => t.lng));
  const pad = Math.max(0.12, (lo1 - lo0) * 0.08, (la1 - la0) * 0.08);
  la0 -= pad; la1 += pad; lo0 -= pad; lo1 += pad;
  if (lo1 - lo0 < 1.2) { const m = (lo0 + lo1) / 2; lo0 = m - 0.6; lo1 = m + 0.6; }
  if (la1 - la0 < 0.7) { const m = (la0 + la1) / 2; la0 = m - 0.35; la1 = m + 0.35; }
  if (lo1 - lo0 > 7) { lo0 = -85.1; lo1 = -74; la0 = Math.min(la0, 19.7); la1 = Math.max(la1, 23.4); }
  const kx = Math.cos(((la0 + la1) / 2) * Math.PI / 180);
  const W = 760;
  let s = W / ((lo1 - lo0) * kx);
  let H = (la1 - la0) * s;
  if (H > 460) { s *= 460 / H; H = 460; }
  const w = (lo1 - lo0) * kx * s;
  const X = lng => ((lng - lo0) * kx * s).toFixed(1), Y = lat => ((la1 - lat) * s).toFixed(1);
  const tierra = (cuba.coordinates || []).map(pol => pol.map(anillo => 'M' + anillo.map(([x, y]) => `${X(x)} ${Y(y)}`).join('L') + 'Z').join('')).join('');
  const linea = l.map(t => `${X(t.lng)},${Y(t.lat)}`).join(' ');
  const r = l.length > 40 ? 7 : 9;
  const pts = l.map((t, i) => `<g><circle cx="${X(t.lng)}" cy="${Y(t.lat)}" r="${r}" fill="${ETAPA[t.etapa].c}" stroke="#fff" stroke-width="1.5"/>` +
    `<text x="${X(t.lng)}" y="${Y(t.lat)}" dy="0.35em" text-anchor="middle" font-size="${r + 1}" font-weight="700" fill="#fff">${i + 1}</text></g>`).join('');
  return `<svg class="mapa" viewBox="0 0 ${w.toFixed(0)} ${H.toFixed(0)}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Mapa de los locales">` +
    `<rect width="100%" height="100%" fill="#dde9f2"/><path d="${tierra}" fill="#fbfbf7" stroke="#8aa2bb" stroke-width="0.8"/>` +
    `<polyline points="${linea}" fill="none" stroke="#0b4f9c" stroke-width="1.6" stroke-dasharray="5 5" opacity=".7"/>${pts}</svg>`;
}

function bloqueInforme(p, l, cuba) {
  const c = cuentas(l);
  const largo = largoRuta(l);
  const hacer = t => faltas(t).filter(k => k !== 'encargado')
    .map(k => `<span class="cb">☐ ${k === 'metros' ? 'Metros² ______' : FALTAS[k].charAt(0).toUpperCase() + FALTAS[k].slice(1)}</span>`).join('') || '<span class="ok">✓ Completo</span>';
  const punto = t => (t.ubicacion === 'mano' ? 'punto confirmado' : t.ubicacion === 'osm' ? 'punto aproximado' : 'centro del municipio');
  const filas = l.map((t, i) => `<tr>
      <td class="num"><span style="background:${ETAPA[t.etapa].c}">${i + 1}</span></td>
      <td><b>${esc(t.municipio)}</b><br><small>${esc(t.id)} · ${esc(t.provincia)} · ${esc(t.tipo)}</small></td>
      <td>${t.identificada ? `<b>${esc(t.nombre)}</b><br>` : '<i>Oficina por identificar</i><br>'}${esc(t.direccion)}</td>
      <td>${ETAPA[t.etapa].t}<br><small>${(ESTADOS[t.estado] || {}).t}${t.metros ? ` · ${t.metros} m²` : ''}${t.apta_venta != null ? ` · ${t.apta_venta ? 'apto' : 'no apto'}` : ''}</small></td>
      <td class="hacer">${hacer(t)}</td>
      <td><a href="${esc(enlaceCorto(t))}">Abrir mapa</a><br><small>${punto(t)}</small></td>
    </tr>${t.notas ? `<tr class="notas"><td></td><td colspan="5">Notas: ${esc(t.notas)}</td></tr>` : ''}`).join('');
  return `<section>
    <h2>${p ? esc(p.nombre) : 'Sin encargado'} <small>· ${l.length} local${l.length === 1 ? '' : 'es'}</small></h2>
    ${p && (p.zona || p.telefono) ? `<p class="sub">${esc([p.zona, p.telefono].filter(Boolean).join(' · '))}</p>` : ''}
    <p class="resumen">${ETAPAS.map(([k, t, col]) => (c[k] ? `<span><i style="background:${col}"></i>${t}: <b>${c[k]}</b></span>` : '')).join('')}
      <span>Sin fotos: <b>${c.sinFotos}</b></span><span>Avance: <b>${avancePct(l)} %</b></span></p>
    ${svgMapa(l, cuba)}
    <p class="sub">Orden sugerido para visitarlos: de oeste a este, el más cercano cada vez${l.length > 1 ? ` (≈ ${kmTxt(largo)} en línea recta)` : ''}.
      El color del número es el avance.</p>
    <table><thead><tr><th>Nº</th><th>Local</th><th>Oficina y dirección</th><th>Avance</th><th>Por hacer</th><th>Mapa</th></tr></thead><tbody>${filas}</tbody></table>
  </section>`;
}

const CSS_INFORME = `
  *{box-sizing:border-box}body{font-family:Inter,system-ui,-apple-system,Segoe UI,sans-serif;color:#17304b;margin:0;padding:24px;font-size:13px}
  header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #082b55;padding-bottom:10px;margin-bottom:14px;gap:12px}
  header .marca{color:#0b4f9c;font-weight:800;letter-spacing:.5px;font-size:12px}header h1{margin:2px 0 0;font-size:22px}
  header .fecha{color:#5e7084;font-size:12px;text-align:right}
  .imprimir{position:fixed;right:16px;bottom:16px;box-shadow:0 4px 14px rgba(8,43,85,.3);background:#0b4f9c;color:#fff;border:0;border-radius:8px;padding:10px 16px;font:inherit;font-weight:700;cursor:pointer}
  h2{font-size:18px;margin:18px 0 2px}h2 small{color:#5e7084;font-weight:500}.sub{color:#5e7084;margin:2px 0 8px}
  .resumen{display:flex;flex-wrap:wrap;gap:6px 14px;margin:6px 0 10px}.resumen i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:5px;vertical-align:-1px}
  svg.mapa{width:100%;max-height:460px;background:#dde9f2;border:1px solid #d5dfe9;border-radius:8px;margin:4px 0}
  table{width:100%;border-collapse:collapse;margin-top:6px}th{font-size:11px;text-transform:uppercase;letter-spacing:.4px;color:#5e7084;text-align:left;border-bottom:2px solid #c9d6e4;padding:6px}
  td{padding:7px 6px;border-bottom:1px solid #e3e9f0;vertical-align:top}tr{page-break-inside:avoid}td small{color:#5e7084}
  td.num span{display:inline-flex;align-items:center;justify-content:center;min-width:26px;height:26px;border-radius:50%;color:#fff;font-weight:800}
  .hacer .cb{display:block;white-space:nowrap}.ok{color:#17693b;font-weight:600}tr.notas td{border-top:0;padding-top:0;color:#43566b;font-size:12px}
  a{color:#0b4f9c}section+section{page-break-before:always}.portada table td,.portada table th{text-align:right}.portada table td:first-child,.portada table th:first-child{text-align:left}
  footer{margin-top:18px;color:#5e7084;font-size:11px;border-top:1px solid #e3e9f0;padding-top:8px}
  @media print{body{padding:0}.imprimir{display:none}@page{size:A4;margin:12mm}}`;

let informeActual = null;
async function abrirInforme(grupos, titulo, portada = '') {
  // Una ventana nueva si el navegador la deja (hay que abrirla en el mismo clic); si no, dentro de la página.
  let v = null;
  try { v = window.open('', '_blank'); } catch { v = null; }
  if (v) v.document.write('<p style="font-family:sans-serif">Preparando el informe…</p>');
  const cuba = await contorno();
  const hoy = new Date().toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${esc(titulo)} · Cielo Mobile</title><style>${CSS_INFORME}</style></head><body>
    <button class="imprimir" onclick="print()">Imprimir o guardar PDF</button>
    <header><div><div class="marca">CIELO MOBILE</div><h1>${esc(titulo)}</h1></div><div class="fecha">${hoy}<br>Preparado por ${esc(yo.nombre)}</div></header>
    ${portada}${grupos.map(g => bloqueInforme(g.p, g.l, cuba)).join('')}
    <footer>Los puntos son aproximados salvo los confirmados en el sitio. Las direcciones salen de directorios públicos: confírmalas en la visita.
      Al visitar un local, márcalo en el mapa (Avance → Visitado), confirma el punto y sube las fotos.</footer></body></html>`;
  informeActual = { html, titulo };
  if (v && !v.closed) {
    v.document.open();
    v.document.write(html);
    v.document.close();
    return;
  }
  $('informeTitulo').textContent = titulo;
  $('informeMarco').srcdoc = html;
  $('dInforme').showModal();
}
$('bInformeImprimir').onclick = () => { try { $('informeMarco').contentWindow.print(); } catch { aviso('No se pudo imprimir: usa «Descargar» y ábrelo.', true); } };
$('bInformeBajar').onclick = () => {
  if (!informeActual) return;
  const url = URL.createObjectURL(new Blob([informeActual.html], { type: 'text/html;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${informeActual.titulo.replace(/[^\p{L}\p{N}]+/gu, '_')}_${hoyISO()}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};

function informeTodo() {
  const grupos = personas.map(p => ({ p, l: ruta(locales(p.id)) })).filter(g => g.l.length)
    .sort((a, b) => a.p.nombre.localeCompare(b.p.nombre, 'es'));
  const sin = ruta(locales(null));
  if (sin.length) grupos.push({ p: null, l: sin });
  const filas = grupos.map(g => {
    const c = cuentas(g.l);
    return `<tr><td>${esc(g.p ? g.p.nombre : 'Sin encargado')}</td><td>${c.n}</td><td>${c.por_visitar}</td><td>${c.visitados}</td><td>${c.firmados}</td><td>${c.sinFotos}</td><td>${avancePct(g.l)} %</td></tr>`;
  }).join('');
  const t = cuentas(tiendas);
  const portada = `<section class="portada"><h2>Resumen del reparto</h2>
    <p class="sub">${t.n} locales · ${t.n - locales(null).length} repartidos · ${t.visitados} visitados · ${t.firmados} firmados o abiertos · avance ${avancePct(tiendas)} %</p>
    <table><thead><tr><th>Persona</th><th>Locales</th><th>Por visitar</th><th>Visitados</th><th>Firmados</th><th>Sin fotos</th><th>Avance</th></tr></thead><tbody>${filas}</tbody></table></section>`;
  abrirInforme(grupos, 'Reparto de locales', portada);
}

// ── Excel (CSV que abre Excel) ────────────────────────────────────────────────────────────────────────────
function exportar(lista, nombre) {
  const fe = (t, k) => (t.etapa_fechas || {})[k] || '';
  const cols = [
    ['n', (t, i) => i + 1], ['id', t => t.id], ['provincia', t => t.provincia], ['municipio', t => t.municipio], ['tipo', t => t.tipo],
    ['oficina', t => t.nombre], ['direccion', t => t.direccion], ['identificada', t => (t.identificada ? 'sí' : 'no')],
    ['disponibilidad', t => (ESTADOS[t.estado] || {}).t], ['avance', t => ETAPA[t.etapa].t],
    ['fecha_visitado', t => fe(t, 'visitado')], ['fecha_negociando', t => fe(t, 'negociando')],
    ['fecha_firmado', t => fe(t, 'firmado')], ['fecha_abierto', t => fe(t, 'abierto')],
    ['encargado', t => nombreDe(t.encargado)], ['whatsapp_encargado', t => ((persona(t.encargado) || {}).telefono || '').replace(/^\+/, '')],
    ['direccion_confirmada', t => (t.direccion_confirmada ? 'sí' : 'no')],
    ['apto_para_vender', t => (t.apta_venta == null ? '' : t.apta_venta ? 'sí' : 'no')],
    ['metros2', t => t.metros ?? ''], ['visitado_el', t => t.visitada || ''], ['fotos', t => nFotos(t.id)],
    ['le_falta', t => faltas(t).map(k => FALTAS[k]).join(', ')], ['notas', t => t.notas || ''],
    ['punto', t => ({ mano: 'confirmado', osm: 'aproximado (OpenStreetMap)', municipio: 'centro del municipio' }[t.ubicacion])],
    ['lat', t => t.lat], ['lng', t => t.lng], ['mapa', t => enlaceCorto(t)], ['actualizado', t => t.actualizado_en || ''],
  ];
  const celda = v => {
    let s = String(v ?? '');
    if (typeof v !== 'number' && /^[=+\-@]/.test(s)) s = "'" + s;   // que Excel no lo tome como fórmula (los números van tal cual)
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const filas = [cols.map(c => c[0]).join(';')].concat(lista.map((t, i) => cols.map(c => celda(c[1](t, i))).join(';')));
  const url = URL.createObjectURL(new Blob(['﻿' + filas.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${nombre}_${hoyISO()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
$('bExportar').onclick = () => exportar(ordenar(filtradas()), 'Cielo_Mobile_locales');

// ── Equipo ────────────────────────────────────────────────────────────────────────────────────────────────
$('bPersonas').onclick = () => { pintarPersonas(); $('dPersonas').showModal(); };

function pintarPersonas() {
  const admin = esAdmin();
  const reparte = puedeRepartir();
  const acciones = admin || reparte;
  $('personasAyuda').textContent = admin
    ? 'Quien tiene acceso entra con su enlace personal. «Enlace» crea uno nuevo (el anterior deja de servir) para mandárselo por WhatsApp. El encargado solo puede cambiar sus locales.'
    : 'El equipo y cómo va cada uno.';
  $('bNuevaPersona').hidden = !admin;
  $('fPersona').hidden = true;
  $('cajaEnlace').hidden = true;
  $('personasLista').innerHTML = personas.length ? `<div class="tabla"><table><thead><tr><th>Nombre</th><th>Zona</th><th>Locales</th><th>Avance</th><th>Acceso</th>${acciones ? '<th></th>' : ''}</tr></thead><tbody>` +
    personas.map(p => {
      const l = locales(p.id);
      return `<tr class="${p.activo ? '' : 'inactiva'}">
      <td><strong>${esc(p.nombre)}</strong>${p.telefono ? `<br><small>${esc(p.telefono)}</small>` : ''}${p.activo ? '' : '<br><small>inactiva</small>'}</td>
      <td>${esc(p.zona || '')}</td>
      <td><a href="#" data-ver="${p.id}">${l.length}</a></td>
      <td>${l.length ? `<div class="barra" title="${avancePct(l)} %"><i style="width:${avancePct(l)}%"></i></div><small>${cuentas(l).visitados} visitados</small>` : ''}</td>
      <td>${esc(ROLES[p.rol || ''])}${admin && p.rol ? `<br><small>${p.tiene_enlace ? (p.ultimo_acceso ? 'entró ' + fecha(p.ultimo_acceso) : 'enlace sin usar') : 'sin enlace'}</small>` : ''}</td>
      ${acciones ? `<td class="acc">${reparte && p.activo ? `<button data-repartir="${p.id}">Repartir</button>` : ''}${admin ? `<button data-editar="${p.id}">Editar</button>${p.rol && p.activo ? `<button data-enlace="${p.id}">Enlace</button>` : ''}` : ''}</td>` : ''}
    </tr>`;
    }).join('') + '</tbody></table></div>' : '<p class="muted">Todavía no hay personas.</p>';
}

$('personasLista').onclick = async e => {
  const rpa = e.target.closest('[data-repartir]');
  if (rpa) return abrirRepartir({ persona: rpa.dataset.repartir });
  const ver = e.target.closest('[data-ver]');
  const ed = e.target.closest('[data-editar]');
  const en = e.target.closest('[data-enlace]');
  if (ver) {
    e.preventDefault();
    $('dPersonas').close();
    limpiarFiltros();
    $('fMios').checked = false;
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
      if (p.id === yo.id) { llave = r.llave; localStorage.setItem(CLAVES.llave, llave); }
      await refrescarPersonas();
      mostrarEnlace(p, enlaceDe(r.llave));
    } catch (err) {
      aviso(esRed(err) ? 'Para crear un enlace hace falta conexión.' : motivo(err), true);
    } finally {
      en.disabled = false;
    }
  }
};

function mostrarEnlace(p, url) {
  const t = tel(p);
  const n = locales(p.id).length;
  const texto = `Hola ${primerNombre(p)}, este es tu enlace para el mapa de locales de Cielo Mobile${n ? ` (tienes ${n} asignado${n === 1 ? '' : 's'})` : ''}. Es personal, no lo compartas:\n${url}`;
  $('cajaEnlace').innerHTML = `<strong>Enlace de ${esc(p.nombre)}</strong> — se muestra solo ahora. Quien lo tenga entra como ${esc(p.nombre)}.
    <div class="enlace">${esc(url)}</div>
    <div class="fila"><button id="bCopiarEnlace">Copiar</button>
    ${t ? `<a class="boton" href="https://wa.me/${t}?text=${encodeURIComponent(texto)}" target="_blank" rel="noopener noreferrer">Mandar por WhatsApp</a>` : '<span class="muted">Sin WhatsApp guardado: cópialo y mándalo tú.</span>'}</div>`;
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
  $('pRol').value = p ? p.rol || '' : 'encargado';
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
      !confirm('Su enlace dejará de servir. Para volver a darle acceso habrá que crear uno nuevo. ¿Seguir?')) return;
  try {
    const p = await rpc('cielo_guardar_persona', { p_llave: llave, p_datos: datos });
    await refrescarPersonas();
    pintarPersonas();
    aviso(id ? 'Guardado' : `Guardado. Para darle locales: «Repartir» en su fila.`);
    if (!id && p.rol && confirm(`${p.nombre} tiene acceso. ¿Crear ya su enlace para mandárselo?`)) {
      const r = await rpc('cielo_nuevo_enlace', { p_llave: llave, p_persona: p.id });
      await refrescarPersonas();
      pintarPersonas();
      mostrarEnlace(p, enlaceDe(r.llave));
    }
  } catch (err) {
    aviso(esRed(err) ? 'Para cambiar el equipo hace falta conexión.' : motivo(err), true);
  }
};

async function refrescarPersonas() {
  await cargar();
}

// ── Local nuevo ───────────────────────────────────────────────────────────────────────────────────────────
$('bNuevo').onclick = () => {
  opciones($('nProvincia'), ordenProvincias().map(p => [p, p]), $('fProvincia').value || $('nProvincia').value);
  municipiosNuevo();
  opciones($('nEncargado'), [['', '— sin encargado —'], ...personas.filter(p => p.activo).map(p => [p.id, p.nombre])], $('nEncargado').value);
  if (fijando) pararFijar();
  puntoNuevo = null;
  $('nPunto').textContent = 'Sin punto: queda en el centro del municipio hasta que alguien lo marque.';
  $('dNuevo').showModal();
};
function municipiosNuevo() {
  const p = $('nProvincia').value;
  $('nMunicipios').innerHTML = [...new Set(tiendas.filter(t => t.provincia === p).map(t => t.municipio))].sort()
    .map(m => `<option value="${esc(m)}">`).join('');
}
$('nProvincia').onchange = municipiosNuevo;
$('nMapa').onclick = () => { $('dNuevo').close(); empezarFijar('nuevo'); };
$('nGps').onclick = async () => {
  $('nGps').disabled = true;
  try {
    const p = await miUbicacion();
    if (!DENTRO(p.lat, p.lng)) return aviso('Estás fuera de Cuba: usa «Elegir en el mapa».', true);
    puntoNuevo = [Number(p.lat.toFixed(6)), Number(p.lng.toFixed(6))];
    $('nPunto').textContent = `Punto del GPS (± ${Math.round(p.prec)} m): ${puntoNuevo[0].toFixed(5)}, ${puntoNuevo[1].toFixed(5)}`;
  } catch (e) {
    aviso(e.message, true);
  } finally {
    $('nGps').disabled = false;
  }
};
$('fNuevo').onsubmit = async e => {
  e.preventDefault();
  // Solo la provincia y el municipio son obligatorios; sin punto, el local queda en el centro de su municipio.
  const datos = {
    provincia: $('nProvincia').value, municipio: $('nMunicipio').value.trim(), nombre: $('nNombre').value.trim(),
    direccion: $('nDireccion').value.trim(), encargado: $('nEncargado').value || null, notas: $('nNotas').value.trim() || null,
  };
  if (puntoNuevo) Object.assign(datos, { lat: puntoNuevo[0], lng: puntoNuevo[1] });
  if (!datos.municipio) return aviso('Escribe el municipio.', true);

  $('nGuardar').disabled = true;
  try {
    let t;
    try {
      t = await rpc('cielo_nueva_tienda', { p_llave: llave, p_datos: datos });
    } catch (err) {
      // Una base sin la versión nueva lo pedía todo: con punto, se rellena aquí el nombre y la dirección que falten;
      // sin punto no se inventa uno (saldría como confirmado).
      if (esRed(err) || ['acceso', 'permiso', 'provincia', 'municipio', 'encargado'].includes(err.message)) throw err;
      if (!puntoNuevo) throw new Error('sin_punto_base');
      const relleno = { ...datos, nombre: datos.nombre || 'Local por identificar', direccion: datos.direccion || 'Dirección por confirmar' };
      if (JSON.stringify(relleno) === JSON.stringify(datos)) throw err;
      t = await rpc('cielo_nueva_tienda', { p_llave: llave, p_datos: relleno });
      if (!datos.direccion) t = await rpc('cielo_guardar_tienda', { p_llave: llave, p_id: t.id, p_datos: { identificada: false } });
    }
    reemplazarTienda(t);
    $('fNuevo').reset();
    pararFijar();
    $('dNuevo').close();
    aviso(`Añadido: ${t.id}`);
    prepararFiltros();
    seleccionar(t.id, true);
  } catch (err) {
    aviso(esRed(err) ? 'Para añadir un local hace falta conexión.' : motivo(err), true);
  } finally {
    $('nGuardar').disabled = false;
  }
};

// ── Repartir de golpe: una región, varias provincias o unos municipios a una persona ─────────────────────────
const REGIONES = [
  ['Occidente', ['Pinar del Río', 'Artemisa', 'La Habana', 'Mayabeque', 'Matanzas', 'Isla de la Juventud']],
  ['Centro', ['Cienfuegos', 'Villa Clara', 'Sancti Spíritus', 'Ciego de Ávila', 'Camagüey']],
  ['Oriente', ['Las Tunas', 'Holguín', 'Granma', 'Santiago de Cuba', 'Guantánamo']],
];
// Cómo se escriben las provincias y regiones en «Zona o provincias» (sin tildes ni mayúsculas).
const ZONA_ALIAS = [
  [/\boccident/, 'Occidente'], [/\bcentr(o|al)\b/, 'Centro'], [/\boriente\b|\boriental/, 'Oriente'],
  [/\bhabana\b/, 'La Habana'], [/\bisla\b/, 'Isla de la Juventud'], [/\bsantiago\b/, 'Santiago de Cuba'],
  [/\bpinar\b/, 'Pinar del Rio'], [/\bciego\b/, 'Ciego de Avila'], [/\bsancti\b|\bspiritus\b/, 'Sancti Spiritus'],
  [/\btunas\b/, 'Las Tunas'], [/\bvilla clara\b/, 'Villa Clara'],
];
const rp = { marcados: new Set(), abiertas: new Set(), hecho: null };   // claves «provincia|municipio»
const claveMun = t => `${t.provincia}|${t.municipio}`;
const munsDe = pv => [...new Set(tiendas.filter(t => t.provincia === pv).map(t => t.municipio))].sort((a, b) => a.localeCompare(b, 'es'));
const rpSeleccion = () => tiendas.filter(t => rp.marcados.has(claveMun(t)));
const rpDestino = () => { const v = $('rpPersona').value; return v === '' ? undefined : v === '-' ? null : v; };
const rpTodos = () => document.querySelector('input[name=rpModo]:checked').value === 'todos';
// Los que cambian de verdad: igual que en la base (con «solo libres», nunca se le quita un local a nadie).
const rpCambian = (l, dest, todos) => l.filter(t => (t.encargado ?? null) !== dest && (dest === null || todos || !t.encargado));
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

function quienesTienen(l) {
  const c = new Map();
  for (const t of l) if (t.encargado) c.set(t.encargado, (c.get(t.encargado) || 0) + 1);
  return [...c].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${nombreDe(id) || 'otra persona'} ${n}`).join(' · ');
}

function marcarProvincia(pv, si) {
  for (const m of munsDe(pv)) rp.marcados[si ? 'add' : 'delete'](`${pv}|${m}`);
}
function estadoProvincia(pv) {   // 0 nada, 1 algunos municipios, 2 entera
  const ms = munsDe(pv);
  const n = ms.filter(m => rp.marcados.has(`${pv}|${m}`)).length;
  return !n ? 0 : n === ms.length ? 2 : 1;
}

// Las provincias que nombra el campo «Zona o provincias» de una persona («Oriente», «Granma y Holguín»…).
function zonaProvincias(texto) {
  const z = norm(texto);
  if (!z) return [];
  const provs = ordenProvincias();
  const out = new Set();
  for (const pv of provs) if (z.includes(norm(pv))) out.add(pv);
  for (const [re, nombre] of ZONA_ALIAS) {
    if (!re.test(z)) continue;
    const reg = REGIONES.find(([r]) => r === nombre);
    for (const pv of reg ? reg[1] : provs.filter(x => norm(x) === norm(nombre))) if (provs.includes(pv)) out.add(pv);
  }
  return provs.filter(pv => out.has(pv));
}

function abrirRepartir({ persona: pid = '', provincias = [] } = {}) {
  if (!puedeRepartir()) return;
  rp.marcados = new Set();
  rp.abiertas = new Set();
  rp.hecho = null;
  for (const pv of provincias) marcarProvincia(pv, true);
  opciones($('rpPersona'), [['', '— elige persona —'], ...personas.filter(p => p.activo).map(p => [p.id, p.nombre]),
    ['-', 'Nadie (quitar el encargado)']], pid);
  document.querySelector('input[name=rpModo][value=libres]').checked = true;
  pintarRepartir();
  $('dRepartir').showModal();
}
$('bRepartir').onclick = () => abrirRepartir();

function pintarRepartir() {
  // Al repintar se pierde el foco: se devuelve a la misma casilla o botón.
  const a = document.activeElement;
  const foco = a && $('dRepartir').contains(a) && a.dataset
    ? Object.entries(a.dataset).find(([k]) => ['prov', 'mun', 'region', 'abrir'].includes(k)) : null;

  const dest = rpDestino();
  const p = dest ? persona(dest) : null;
  const zona = p ? zonaProvincias(p.zona) : [];
  $('rpZona').hidden = !zona.length;
  $('rpZona').textContent = zona.length ? `Marcar su zona: ${zona.length > 4 ? plural(zona.length, 'provincia', 'provincias') : zona.join(', ')}` : '';

  const provs = ordenProvincias();
  $('rpRegiones').innerHTML = REGIONES.map(([r, l]) => {
    const ls = l.filter(pv => provs.includes(pv));
    if (!ls.length) return '';
    const on = ls.every(pv => estadoProvincia(pv) === 2);
    const n = tiendas.filter(t => ls.includes(t.provincia)).length;
    return `<button type="button" class="${on ? 'on' : ''}" data-region="${r}" aria-pressed="${on}">${r} <small>${n}</small></button>`;
  }).join('') + '<button type="button" data-region="*">Todo el país</button><button type="button" data-region="" class="link">Desmarcar todo</button>';

  $('rpProvincias').innerHTML = provs.map(pv => {
    const l = tiendas.filter(t => t.provincia === pv);
    const libres = l.filter(t => !t.encargado).length;
    const st = estadoProvincia(pv);
    const quien = quienesTienen(l);
    const abierta = rp.abiertas.has(pv) || st === 1;
    const ms = munsDe(pv);
    const muns = abierta ? ms.map(m => {
      const lm = l.filter(t => t.municipio === m);
      const lib = lm.filter(t => !t.encargado).length;
      const info = lm.length > 1 ? [`${lm.length} locales`] : [];
      if (lib === lm.length) info.push(lm.length > 1 ? 'libres' : 'libre');
      else { if (lib) info.push(`${lib} libre${lib === 1 ? '' : 's'}`); info.push(quienesTienen(lm)); }
      return `<label class="check"><input type="checkbox" data-mun="${esc(pv + '|' + m)}" ${rp.marcados.has(pv + '|' + m) ? 'checked' : ''}>
        ${esc(m)} <small>${esc(info.join(' · '))}</small></label>`;
    }).join('') : '';
    return `<div class="rp-prov${st ? ' on' : ''}">
      <div class="rp-fila"><label class="check"><input type="checkbox" data-prov="${esc(pv)}" ${st === 2 ? 'checked' : ''} ${st === 1 ? 'data-medio="1"' : ''}>
        <strong>${esc(pv)}</strong></label>
        <small>${plural(l.length, 'local', 'locales')} · ${libres === l.length ? 'todos libres' : `${libres} libre${libres === 1 ? '' : 's'} · ${esc(quien)}`}</small>
        ${ms.length > 1 ? `<button type="button" class="link" data-abrir="${esc(pv)}" aria-expanded="${abierta}">${abierta ? 'Ocultar municipios' : `Elegir municipios (${ms.length})`}</button>` : ''}</div>
      ${abierta ? `<div class="rp-muns">${muns}</div>` : ''}</div>`;
  }).join('');
  $('rpProvincias').querySelectorAll('input[data-medio]').forEach(i => { i.indeterminate = true; });

  const sel_ = rpSeleccion();
  const todos = rpTodos();
  const cambian = dest === undefined ? [] : rpCambian(sel_, dest, todos);
  const otros = sel_.filter(t => t.encargado && t.encargado !== dest);
  let txt;
  if (rp.hecho && !sel_.length) {
    const h = rp.hecho, ph = persona(h.pid);
    txt = `<strong>✓ ${esc(h.texto)}</strong>${ph ? ` <button type="button" data-rinforme="${ph.id}">Su informe</button>${tel(ph) ? `<button type="button" data-rwa="${ph.id}">Mandarle la lista por WhatsApp</button>` : ''}` : ''}`;
  } else if (!sel_.length) {
    txt = 'Marca una región, una provincia o unos municipios.';
  } else {
    txt = `<strong>${plural(sel_.length, 'local marcado', 'locales marcados')}</strong>`;
    if (dest === undefined) txt += ' · elige para quién';
    else if (dest === null) txt += ` · a ${cambian.length} se les quita el encargado`;
    else {
      const ya = sel_.filter(t => t.encargado === dest).length;
      if (ya) txt += ` · ${ya} ya ${ya === 1 ? 'es suyo' : 'son suyos'}`;
      if (otros.length) txt += todos ? ` · se les quitan a ${esc(quienesTienen(otros))}` : ` · ${otros.length} ${otros.length === 1 ? 'tiene' : 'tienen'} a otra persona y no se tocan`;
    }
  }
  $('rpResumen').innerHTML = txt;
  $('rpAsignar').disabled = !cambian.length;
  $('rpAsignar').textContent = dest === null ? `Quitar el encargado a ${cambian.length}`
    : dest ? `Asignar ${cambian.length} a ${primerNombre(p)}` : 'Asignar';

  if (foco) {
    const el = $('dRepartir').querySelector(`[data-${foco[0]}="${CSS.escape(foco[1])}"]`);
    if (el) el.focus();
  }
}

$('dRepartir').addEventListener('change', e => {
  const i = e.target;
  if (i.dataset.prov != null) marcarProvincia(i.dataset.prov, i.checked);
  else if (i.dataset.mun != null) rp.marcados[i.checked ? 'add' : 'delete'](i.dataset.mun);
  else if (i.id !== 'rpPersona' && i.name !== 'rpModo') return;
  if (i.dataset.prov != null || i.dataset.mun != null) rp.hecho = null;
  pintarRepartir();
});
$('dRepartir').addEventListener('click', e => {
  const inf = e.target.closest('[data-rinforme]');
  const wa = e.target.closest('[data-rwa]');
  if (inf || wa) {
    const p = persona((inf || wa).dataset[inf ? 'rinforme' : 'rwa']);
    const l = ruta(locales(p.id));
    if (inf) abrirInforme([{ p, l }], `Locales de ${p.nombre}`);
    else window.open(`https://wa.me/${tel(p)}?text=${encodeURIComponent(textoWhatsApp(p, l))}`, '_blank', 'noopener');
    return;
  }
  const b = e.target.closest('button[data-region],button[data-abrir]');
  if (!b) return;
  if (b.dataset.abrir != null) {
    const pv = b.dataset.abrir;
    if (estadoProvincia(pv) === 1) return aviso('Tiene municipios marcados: desmárcalos o marca la provincia entera.');
    if (rp.abiertas.has(pv)) rp.abiertas.delete(pv); else rp.abiertas.add(pv);
  } else {
    rp.hecho = null;
    if (b.dataset.region === '*') ordenProvincias().forEach(pv => marcarProvincia(pv, true));
    else if (b.dataset.region === '') rp.marcados.clear();
    else {
      const l = REGIONES.find(([r]) => r === b.dataset.region)[1].filter(pv => munsDe(pv).length);
      const on = l.every(pv => estadoProvincia(pv) === 2);
      l.forEach(pv => marcarProvincia(pv, !on));
    }
  }
  pintarRepartir();
});
$('rpZona').onclick = () => {
  const p = persona(rpDestino());
  zonaProvincias(p && p.zona).forEach(pv => marcarProvincia(pv, true));
  rp.hecho = null;
  pintarRepartir();
};

// Todo en una llamada; si la base aún no tiene esa función, o no hay señal, uno por uno (sin señal, a la cola).
async function asignarMuchos(lista, dest, soloLibres) {
  let soloCola = false;
  try {
    const r = await rpc('cielo_asignar', { p_llave: llave, p_ids: lista.map(t => t.id), p_encargado: dest, p_solo_libres: soloLibres }, 30000);
    (r.tiendas || []).forEach(reemplazarTienda);
    return { ok: r.asignados, enCola: 0, mal: 0 };
  } catch (e) {
    if (esRed(e)) soloCola = true;
    else if (!(e.code === 'PGRST202' || e.status === 404)) throw e;
  }
  let ok = 0, enCola = 0, mal = 0;
  for (const t of lista) {
    try {
      const r = await guardarCambios(t, { encargado: dest }, soloCola);
      if (r === 'ok') ok++; else { enCola++; soloCola = true; }
      $('rpAsignar').textContent = `${ok + enCola}/${lista.length}…`;
    } catch (e) {
      if (e.message === 'acceso' || e.message === 'permiso') throw e;
      mal++;
    }
  }
  return { ok, enCola, mal };
}

$('rpAsignar').onclick = async () => {
  const dest = rpDestino();
  if (dest === undefined) return;
  const todos = rpTodos();
  const cambian = rpCambian(rpSeleccion(), dest, todos);
  if (!cambian.length) return;
  const quitados = cambian.filter(t => t.encargado);
  if (dest === null && !confirm(`¿Quitar el encargado a ${plural(cambian.length, 'local', 'locales')}? (${quienesTienen(cambian)})`)) return;
  if (dest !== null && quitados.length && !confirm(`Esto les quita locales a: ${quienesTienen(quitados)}. ¿Seguir?`)) return;
  $('rpAsignar').disabled = true;
  $('rpAsignar').textContent = 'Asignando…';
  let r;
  try {
    r = await asignarMuchos(cambian, dest, !todos);
  } catch (e) {
    aviso(motivo(e), true);
    pintarRepartir();
    if (e.message === 'acceso') inicio();
    return;
  }
  const n = r.ok + r.enCola;
  const nombre = dest ? nombreDe(dest) : '';
  rp.hecho = n ? { pid: dest, texto: dest ? `${plural(n, 'local', 'locales')} para ${nombre}` : `${plural(n, 'local', 'locales')} sin encargado` } : null;
  rp.marcados.clear();
  prepararFiltros();
  render();
  if (sel && tienda(sel) && !formSucio && !fijando) pintarDetalle(tienda(sel));
  if ($('dPersonas').open) pintarPersonas();
  if ($('dReparto').open) pintarReparto();
  pintarRepartir();
  aviso((dest ? `Listo: ${plural(n, 'local', 'locales')} para ${nombre}` : `Listo: ${plural(n, 'local', 'locales')} sin encargado`) +
    (r.enCola ? `; ${r.enCola} sin señal: quedaron en el aparato y se envían solos` : '') +
    (r.mal ? `; ${r.mal} no se pudieron` : '') + '.', !!r.mal);
};
