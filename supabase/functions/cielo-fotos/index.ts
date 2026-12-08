// Cielo Mobile · fotos de los locales.
//
// La página no puede escribir en el bucket (no hay políticas de storage): sube y borra por aquí. Esta función
// comprueba la llave personal y el permiso con las funciones cielo__foto_* de la base (solo las ejecuta la clave de
// servicio) y después escribe en el bucket cielo-fotos. Se despliega con verify_jwt = false: quien llama no tiene
// sesión de Supabase Auth; se le identifica por su llave (cabecera x-cielo-llave, nunca en la URL).
//
//   POST ?accion=subir&tienda=CM-001&etiqueta=fachada   cuerpo = la imagen (image/jpeg|png|webp, ≤ 3 MB)
//   POST ?accion=borrar                                  cuerpo = {"foto": "<uuid>"}
//
// Se prueba con Node (supabase/tests/cielo_fotos.test.mjs): solo usa fetch, Request y Response.

declare const Deno: any;

export const MAX_BYTES = 3 * 1024 * 1024;
const ETIQUETAS = new Set(['fachada', 'interior', 'entorno', 'documento', 'otra']);
const TIPOS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const ORIGENES = [/^https:\/\/rengifojjrr\.github\.io$/, /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/];

type Entorno = { url: string; key: string; fetch?: typeof fetch; uuid?: () => string };

function cors(origen: string | null): Record<string, string> {
  const ok = origen && ORIGENES.some((r) => r.test(origen));
  return {
    'Access-Control-Allow-Origin': ok ? origen! : 'https://rengifojjrr.github.io',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-client-info, x-cielo-llave',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(cuerpo: unknown, status: number, cabeceras: Record<string, string>): Response {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { ...cabeceras, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

// La imagen es lo que dice ser (por los primeros bytes, no por la cabecera).
export function tipoReal(b: Uint8Array): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP')
    return 'image/webp';
  return null;
}

function claves(key: string): Record<string, string> {
  // Las claves nuevas (sb_secret_…) van solo en apikey; la antigua (JWT) también en Authorization.
  const h: Record<string, string> = { apikey: key };
  if (key.startsWith('eyJ')) h.Authorization = `Bearer ${key}`;
  return h;
}

class Fallo extends Error {
  status: number;
  constructor(mensaje: string, status: number) {
    super(mensaje);
    this.status = status;
  }
}

const ESTADOS: Record<string, number> = { acceso: 401, permiso: 403, no_existe: 404, muchas_fotos: 409, ruta: 400 };

async function rpc(env: Entorno, fn: string, args: Record<string, unknown>): Promise<any> {
  const f = env.fetch ?? fetch;
  const r = await f(`${env.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { ...claves(env.key), 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const texto = await r.text();
  let cuerpo: any = null;
  try { cuerpo = texto ? JSON.parse(texto) : null; } catch { cuerpo = null; }
  if (!r.ok) {
    const m = String(cuerpo?.message ?? '');
    throw new Fallo(m in ESTADOS ? m : 'error', ESTADOS[m] ?? 502);
  }
  return cuerpo;
}

async function subir(req: Request, env: Entorno, llave: string, u: URL): Promise<unknown> {
  const tienda = u.searchParams.get('tienda') ?? '';
  const etiqueta = u.searchParams.get('etiqueta') || 'otra';
  if (!/^CM-[0-9]{3,4}$/.test(tienda)) throw new Fallo('tienda', 400);
  if (!ETIQUETAS.has(etiqueta)) throw new Fallo('etiqueta', 400);
  const largo = Number(req.headers.get('content-length') ?? '0');
  if (largo > MAX_BYTES) throw new Fallo('grande', 413);
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length === 0) throw new Fallo('vacia', 400);
  if (bytes.length > MAX_BYTES) throw new Fallo('grande', 413);
  const tipo = tipoReal(bytes);
  if (!tipo) throw new Fallo('tipo', 415);

  await rpc(env, 'cielo__foto_permiso', { p_llave: llave, p_tienda: tienda });

  const ruta = `${tienda}/${(env.uuid ?? (() => crypto.randomUUID()))()}.${TIPOS[tipo]}`;
  const f = env.fetch ?? fetch;
  const up = await f(`${env.url}/storage/v1/object/cielo-fotos/${ruta}`, {
    method: 'POST',
    headers: { ...claves(env.key), 'Content-Type': tipo, 'x-upsert': 'false', 'Cache-Control': 'max-age=31536000' },
    body: bytes,
  });
  if (!up.ok) throw new Fallo('almacen', 502);
  try {
    return await rpc(env, 'cielo__foto_alta', {
      p_llave: llave, p_tienda: tienda, p_ruta: ruta, p_etiqueta: etiqueta, p_bytes: bytes.length,
    });
  } catch (e) {
    // Sin registro, el archivo sobra: se borra para no dejar fotos sueltas.
    await f(`${env.url}/storage/v1/object/cielo-fotos/${ruta}`, { method: 'DELETE', headers: claves(env.key) })
      .catch(() => undefined);
    throw e;
  }
}

async function borrar(req: Request, env: Entorno, llave: string): Promise<unknown> {
  let datos: any = null;
  try { datos = await req.json(); } catch { datos = null; }
  const foto = String(datos?.foto ?? '');
  if (!/^[0-9a-f-]{36}$/.test(foto)) throw new Fallo('foto', 400);
  const ruta = await rpc(env, 'cielo__foto_baja', { p_llave: llave, p_foto: foto });
  const f = env.fetch ?? fetch;
  const r = await f(`${env.url}/storage/v1/object/cielo-fotos/${ruta}`, { method: 'DELETE', headers: claves(env.key) })
    .catch(() => null);
  return { ok: true, archivo_borrado: !!(r && r.ok) };
}

export async function manejar(req: Request, env: Entorno): Promise<Response> {
  const c = cors(req.headers.get('origin'));
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: c });
  if (req.method !== 'POST') return json({ error: 'metodo' }, 405, c);
  const llave = req.headers.get('x-cielo-llave') ?? '';
  if (llave.length < 20 || llave.length > 100) return json({ error: 'acceso' }, 401, c);
  const u = new URL(req.url);
  try {
    const accion = u.searchParams.get('accion');
    if (accion === 'subir') return json(await subir(req, env, llave, u), 200, c);
    if (accion === 'borrar') return json(await borrar(req, env, llave), 200, c);
    return json({ error: 'accion' }, 400, c);
  } catch (e) {
    if (e instanceof Fallo) return json({ error: e.message }, e.status, c);
    console.error('cielo-fotos', (e as Error)?.message);
    return json({ error: 'error' }, 500, c);
  }
}

function claveServicio(): string {
  try {
    const nuevas = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
    if (nuevas?.default) return nuevas.default;
  } catch { /* sigue con la antigua */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
}

if (typeof Deno !== 'undefined' && Deno.serve) {
  Deno.serve((req: Request) => manejar(req, { url: Deno.env.get('SUPABASE_URL') ?? '', key: claveServicio() }));
}
