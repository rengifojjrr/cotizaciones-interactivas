// Prueba de la función de borde cielo-fotos con un Supabase de mentira (sin red).
//   node --test supabase/tests/cielo_fotos.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { manejar, tipoReal, MAX_BYTES } from '../functions/cielo-fotos/index.ts';

const LLAVE = 'cm_' + 'a'.repeat(32);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]);
const UUID = '0b6f1c2e-6a4f-4f63-9d3e-1f2a3b4c5d6e';

function falso({ permiso = 200, alta = 200, almacen = 200, baja = 200, mensaje = 'permiso' } = {}) {
  const llamadas = [];
  const f = async (url, init = {}) => {
    llamadas.push({ url, method: init.method, headers: init.headers, body: init.body });
    const fn = url.split('/rpc/')[1];
    const r = (status, cuerpo) => new Response(JSON.stringify(cuerpo), { status });
    if (fn === 'cielo__foto_permiso') return permiso === 200 ? r(200, { persona: 'x', nombre: 'Pedro' }) : r(permiso, { message: mensaje });
    if (fn === 'cielo__foto_alta') return alta === 200 ? r(200, { id: UUID, ruta: JSON.parse(init.body).p_ruta }) : r(alta, { message: 'otra cosa' });
    if (fn === 'cielo__foto_baja') return baja === 200 ? r(200, 'CM-001/x.jpg') : r(baja, { message: mensaje });
    if (url.includes('/storage/v1/object/')) return new Response('{}', { status: init.method === 'DELETE' ? 200 : almacen });
    return r(404, {});
  };
  return { llamadas, env: { url: 'https://p.supabase.co', key: 'sb_secret_x', fetch: f, uuid: () => UUID } };
}

const pedir = (q, { body = JPG, llave = LLAVE, origen = 'https://rengifojjrr.github.io', metodo = 'POST' } = {}) =>
  new Request(`https://p.supabase.co/functions/v1/cielo-fotos?${q}`, {
    method: metodo, body: metodo === 'POST' ? body : undefined,
    headers: { 'x-cielo-llave': llave, origin: origen, 'content-type': 'image/jpeg' },
  });

test('reconoce la imagen por sus bytes', () => {
  assert.equal(tipoReal(JPG), 'image/jpeg');
  assert.equal(tipoReal(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'image/png');
  assert.equal(tipoReal(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  assert.equal(tipoReal(new TextEncoder().encode('<svg onload=alert(1)>')), null);
});

test('sube: permiso → archivo → registro, y la clave nueva va solo en apikey', async () => {
  const { llamadas, env } = falso();
  const r = await manejar(pedir('accion=subir&tienda=CM-001&etiqueta=fachada'), env);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).ruta, `CM-001/${UUID}.jpg`);
  assert.deepEqual(llamadas.map((l) => l.url.replace('https://p.supabase.co', '')), [
    '/rest/v1/rpc/cielo__foto_permiso', `/storage/v1/object/cielo-fotos/CM-001/${UUID}.jpg`, '/rest/v1/rpc/cielo__foto_alta',
  ]);
  for (const l of llamadas) {
    assert.equal(l.headers.apikey, 'sb_secret_x');
    assert.equal(l.headers.Authorization, undefined);
  }
  assert.equal(JSON.parse(llamadas[2].body).p_bytes, JPG.length);
  assert.equal(r.headers.get('access-control-allow-origin'), 'https://rengifojjrr.github.io');
});

test('sin permiso no toca el bucket', async () => {
  const { llamadas, env } = falso({ permiso: 403 });
  const r = await manejar(pedir('accion=subir&tienda=CM-003'), env);
  assert.equal(r.status, 403);
  assert.deepEqual(await r.json(), { error: 'permiso' });
  assert.equal(llamadas.length, 1);
});

test('llave mala o ausente: 401 sin llamar a nada', async () => {
  const { llamadas, env } = falso();
  assert.equal((await manejar(pedir('accion=subir&tienda=CM-001', { llave: 'x' }), env)).status, 401);
  const { env: env2 } = falso({ permiso: 401, mensaje: 'acceso' });
  assert.equal((await manejar(pedir('accion=subir&tienda=CM-001'), env2)).status, 401);
  assert.equal(llamadas.length, 0);
});

test('rechaza lo que no es una imagen, lo vacío, lo grande y lo mal pedido', async () => {
  const { llamadas, env } = falso();
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
  assert.equal((await manejar(pedir('accion=subir&tienda=CM-001', { body: svg }), env)).status, 415);
  assert.equal((await manejar(pedir('accion=subir&tienda=CM-001', { body: new Uint8Array() }), env)).status, 400);
  const grande = new Uint8Array(MAX_BYTES + 1); grande.set(JPG);
  assert.equal((await manejar(pedir('accion=subir&tienda=CM-001', { body: grande }), env)).status, 413);
  assert.equal((await manejar(pedir('accion=subir&tienda=../../x'), env)).status, 400);
  assert.equal((await manejar(pedir('accion=subir&tienda=CM-001&etiqueta=selfie'), env)).status, 400);
  assert.equal((await manejar(pedir('accion=otra'), env)).status, 400);
  assert.equal((await manejar(pedir('accion=subir', { metodo: 'GET' }), env)).status, 405);
  assert.equal(llamadas.length, 0);
});

test('si el registro falla, el archivo subido se borra', async () => {
  const { llamadas, env } = falso({ alta: 400 });
  const r = await manejar(pedir('accion=subir&tienda=CM-001'), env);
  assert.equal(r.status, 502);
  assert.equal(llamadas.at(-1).method, 'DELETE');
  assert.match(llamadas.at(-1).url, new RegExp(`cielo-fotos/CM-001/${UUID}\\.jpg$`));
});

test('borrar: primero el registro (con permiso), luego el archivo', async () => {
  const { llamadas, env } = falso();
  const req = new Request('https://p.supabase.co/functions/v1/cielo-fotos?accion=borrar', {
    method: 'POST', body: JSON.stringify({ foto: UUID }), headers: { 'x-cielo-llave': LLAVE, 'content-type': 'application/json' },
  });
  const r = await manejar(req, env);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, archivo_borrado: true });
  assert.equal(llamadas[1].method, 'DELETE');
  const { llamadas: l2, env: e2 } = falso({ baja: 403 });
  const req2 = new Request('https://p.supabase.co/functions/v1/cielo-fotos?accion=borrar', {
    method: 'POST', body: JSON.stringify({ foto: UUID }), headers: { 'x-cielo-llave': LLAVE },
  });
  assert.equal((await manejar(req2, e2)).status, 403);
  assert.equal(l2.length, 1, 'sin permiso no se borra el archivo');
});

test('CORS: preflight y orígenes', async () => {
  const { env } = falso();
  const r = await manejar(pedir('', { metodo: 'OPTIONS', origen: 'http://127.0.0.1:8797' }), env);
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), 'http://127.0.0.1:8797');
  assert.match(r.headers.get('access-control-allow-headers'), /x-cielo-llave/);
  const r2 = await manejar(pedir('', { metodo: 'OPTIONS', origen: 'https://malo.example' }), env);
  assert.equal(r2.headers.get('access-control-allow-origin'), 'https://rengifojjrr.github.io');
});

test('con la clave antigua (JWT) también va en Authorization', async () => {
  const { llamadas, env } = falso();
  env.key = 'eyJhbGciOi.x.y';
  await manejar(pedir('accion=subir&tienda=CM-001'), env);
  assert.equal(llamadas[0].headers.Authorization, 'Bearer eyJhbGciOi.x.y');
});
