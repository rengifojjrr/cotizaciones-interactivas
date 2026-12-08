-- Cielo Mobile: control, reparto y seguimiento de los locales de Cuba (la página está en cielo-mobile/ de este repo).
--
-- Supabase compartido (CLAUDE.md, reglas 1, 2 y 7): todo lleva el prefijo cielo_ (bucket cielo-fotos, función de
-- borde cielo-fotos) y nada toca lo de otra app. No usa auth.users (regla 6): cada persona entra con su enlace
-- personal, una llave al azar de la que aquí solo se guarda el sha256. Las tablas no se leen desde fuera: todo pasa
-- por las funciones cielo_* (security definer), que comprueban la llave y el rol antes de leer o escribir.
-- Roles, de más a menos: admin (personas y enlaces) > editor (todo lo de los locales) > encargado (solo los locales
-- que tiene asignados, sin reasignarlos) > lector (solo mira).

create table if not exists public.cielo_personas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(btrim(nombre)) between 1 and 120),
  telefono text check (telefono is null or length(telefono) <= 40),
  correo text check (correo is null or length(correo) <= 160),
  zona text check (zona is null or length(zona) <= 200),
  notas text check (notas is null or length(notas) <= 2000),
  rol text check (rol in ('admin', 'editor', 'encargado', 'lector')),   -- null: no entra (solo se le asignan locales)
  llave_hash bytea unique,
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  ultimo_acceso timestamptz
);

create table if not exists public.cielo_tiendas (
  id text primary key check (id ~ '^CM-[0-9]{3,4}$'),
  provincia text not null check (length(btrim(provincia)) between 1 and 80),
  municipio text not null check (length(btrim(municipio)) between 1 and 80),
  tipo text not null check (tipo in ('Provincial', 'Municipal', 'Especial', 'Adicional')),
  nombre text not null check (length(btrim(nombre)) between 1 and 200),
  direccion text not null check (length(btrim(direccion)) between 1 and 400),
  identificada boolean not null default false,
  fuente text,
  nota text,
  lat double precision not null check (lat between 19 and 24),
  lng double precision not null check (lng between -86 and -73),
  -- De dónde sale el punto: el centro del municipio, una oficina de OpenStreetMap (sin confirmar) o fijado a mano.
  ubicacion text not null default 'municipio' check (ubicacion in ('municipio', 'osm', 'mano')),
  ubicacion_detalle text check (ubicacion_detalle is null or length(ubicacion_detalle) <= 300),
  estado text not null default 'sin_confirmar'
    check (estado in ('sin_confirmar', 'disponible', 'reservada', 'descartada')),
  etapa text not null default 'por_visitar'
    check (etapa in ('por_visitar', 'visitado', 'negociando', 'firmado', 'abierto')),
  etapa_fechas jsonb not null default '{}'::jsonb,           -- {"visitado": "2026-12-10", …}: cuándo llegó a cada etapa
  encargado uuid references public.cielo_personas(id) on delete set null,
  notas text check (notas is null or length(notas) <= 5000),
  direccion_confirmada boolean not null default false,
  apta_venta boolean,                                       -- null: todavía no se sabe
  metros integer check (metros is null or metros between 1 and 100000),
  visitada date,
  creado_por uuid references public.cielo_personas(id) on delete set null,
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid references public.cielo_personas(id) on delete set null
);
create index if not exists cielo_tiendas_encargado_idx on public.cielo_tiendas (encargado);

create table if not exists public.cielo_fotos (
  id uuid primary key default gen_random_uuid(),
  tienda_id text not null references public.cielo_tiendas(id) on delete cascade,
  ruta text not null unique check (ruta ~ '^CM-[0-9]{3,4}/[0-9a-f-]{36}\.(jpg|png|webp)$'),
  etiqueta text not null default 'otra' check (etiqueta in ('fachada', 'interior', 'entorno', 'documento', 'otra')),
  bytes integer,
  subida_por uuid references public.cielo_personas(id) on delete set null,
  quien text,
  en timestamptz not null default now()
);
create index if not exists cielo_fotos_tienda_idx on public.cielo_fotos (tienda_id, en);

create table if not exists public.cielo_cambios (
  id bigint generated always as identity primary key,
  tienda_id text references public.cielo_tiendas(id) on delete cascade,
  persona_id uuid references public.cielo_personas(id) on delete set null,
  quien text,                                               -- el nombre de entonces
  que text not null check (que in ('tienda', 'persona', 'enlace', 'foto')),
  cambio jsonb not null,
  en timestamptz not null default now()
);
create index if not exists cielo_cambios_tienda_idx on public.cielo_cambios (tienda_id, en desc);

alter table public.cielo_personas enable row level security;
alter table public.cielo_tiendas enable row level security;
alter table public.cielo_fotos enable row level security;
alter table public.cielo_cambios enable row level security;
-- Sin políticas: desde la API nadie lee ni escribe las tablas directamente.
revoke all on table public.cielo_personas, public.cielo_tiendas, public.cielo_fotos, public.cielo_cambios
  from public, anon, authenticated;
revoke all on sequence public.cielo_cambios_id_seq from public, anon, authenticated;

-- Fotos: bucket público de lectura (nombres al azar, sin listado) en el que solo escribe la función de borde
-- cielo-fotos con la clave de servicio. Ninguna política de storage: la regla 7 no hace falta tocarla.
do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('cielo-fotos', 'cielo-fotos', true, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do nothing;
  end if;
end $$;

-- ── Piezas internas (no se llaman desde la página) ─────────────────────────────────────────────────────────

create or replace function public.cielo__llave_nueva()
returns text language sql volatile set search_path = '' as $$
  select 'cm_' || translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_')
$$;

create or replace function public.cielo__rango(p_rol text)
returns integer language sql immutable set search_path = '' as $$
  select case p_rol when 'admin' then 4 when 'editor' then 3 when 'encargado' then 2 when 'lector' then 1 else 0 end
$$;

create or replace function public.cielo__persona(p_llave text, p_min text)
returns public.cielo_personas
language plpgsql security definer set search_path = '' as $$
declare
  r public.cielo_personas;
begin
  if p_llave is null or length(p_llave) not between 20 and 100 then
    raise exception 'acceso' using errcode = '28000';
  end if;
  select * into r from public.cielo_personas
   where llave_hash = extensions.digest(p_llave, 'sha256') and activo and rol is not null;
  if not found then
    raise exception 'acceso' using errcode = '28000';
  end if;
  if public.cielo__rango(r.rol) < public.cielo__rango(p_min) then
    raise exception 'permiso' using errcode = '42501';
  end if;
  if r.ultimo_acceso is null or r.ultimo_acceso < now() - interval '5 minutes' then
    update public.cielo_personas set ultimo_acceso = now() where id = r.id;
  end if;
  return r;
end $$;

-- ¿Puede esta persona tocar este local? (el encargado, solo los suyos)
create or replace function public.cielo__puede_tienda(p_yo public.cielo_personas, p_encargado uuid)
returns boolean language sql immutable set search_path = '' as $$
  select public.cielo__rango(p_yo.rol) >= 3 or (p_yo.rol = 'encargado' and p_encargado is not null
                                                  and p_encargado = p_yo.id)
$$;

create or replace function public.cielo__persona_json(p public.cielo_personas)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'nombre', p.nombre, 'telefono', p.telefono, 'correo', p.correo, 'zona', p.zona,
    'notas', p.notas, 'rol', p.rol, 'activo', p.activo, 'tiene_enlace', p.llave_hash is not null,
    'ultimo_acceso', p.ultimo_acceso)
$$;

create or replace function public.cielo__hay_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.cielo_personas where rol = 'admin' and activo and llave_hash is not null)
$$;

-- ── Lo que llama la página ─────────────────────────────────────────────────────────────────────────────────

-- ¿Ya hay administrador? (si no, la página ofrece crear el primero)
create or replace function public.cielo_estado()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('hay_admin', public.cielo__hay_admin())
$$;

-- Solo funciona mientras no haya ningún administrador: crea el primero y le devuelve su llave (una vez).
create or replace function public.cielo_primer_admin(p_nombre text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_llave text;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('cielo_primer_admin'));
  if public.cielo__hay_admin() then
    raise exception 'ya_hay_admin' using errcode = '42501';
  end if;
  if p_nombre is null or length(btrim(p_nombre)) not between 1 and 120 then
    raise exception 'nombre' using errcode = '22023';
  end if;
  v_llave := public.cielo__llave_nueva();
  insert into public.cielo_personas (nombre, rol, llave_hash)
  values (btrim(p_nombre), 'admin', extensions.digest(v_llave, 'sha256'))
  returning id into v_id;
  insert into public.cielo_cambios (persona_id, quien, que, cambio)
  values (v_id, btrim(p_nombre), 'persona', jsonb_build_object('alta', btrim(p_nombre), 'rol', 'admin'));
  return jsonb_build_object('id', v_id, 'llave', v_llave);
end $$;

create or replace function public.cielo_entrar(p_llave text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return public.cielo__persona_json(public.cielo__persona(p_llave, 'lector'));
end $$;

create or replace function public.cielo_datos(p_llave text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  yo public.cielo_personas;
begin
  yo := public.cielo__persona(p_llave, 'lector');
  return jsonb_build_object(
    'yo', public.cielo__persona_json(yo),
    'tiendas', coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.cielo_tiendas t), '[]'::jsonb),
    -- Las notas y el correo de las personas solo los ve el administrador.
    'personas', coalesce((select jsonb_agg(case when yo.rol = 'admin' then public.cielo__persona_json(p)
                                                else public.cielo__persona_json(p)
                                                     - array['notas', 'correo', 'ultimo_acceso', 'tiene_enlace'] end
                                           order by lower(p.nombre))
                            from public.cielo_personas p), '[]'::jsonb),
    'fotos', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'tienda_id', f.tienda_id, 'ruta', f.ruta,
                                          'etiqueta', f.etiqueta, 'quien', f.quien, 'subida_por', f.subida_por,
                                          'en', f.en) order by f.tienda_id, f.en)
                         from public.cielo_fotos f), '[]'::jsonb));
end $$;

-- Cambia un local. p_datos solo con los campos que cambian; un campo desconocido se rechaza entero.
create or replace function public.cielo_guardar_tienda(p_llave text, p_id text, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  yo public.cielo_personas;
  antes public.cielo_tiendas;
  despues public.cielo_tiendas;
  k text;
  v_encargado uuid;
  v_etapa text;
  permitidas constant text[] := array['estado', 'etapa', 'encargado', 'notas', 'direccion_confirmada', 'apta_venta',
    'metros', 'visitada', 'nombre', 'direccion', 'identificada', 'lat', 'lng'];
begin
  yo := public.cielo__persona(p_llave, 'encargado');
  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'datos' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_datos) loop
    if not (k = any (permitidas)) then
      raise exception 'campo %', k using errcode = '22023';
    end if;
  end loop;
  select * into antes from public.cielo_tiendas where id = p_id for update;
  if not found then
    raise exception 'no_existe' using errcode = 'P0002';
  end if;
  if not public.cielo__puede_tienda(yo, antes.encargado) then
    raise exception 'permiso' using errcode = '42501';
  end if;
  if p_datos ? 'encargado' then
    if yo.rol = 'encargado' then
      raise exception 'permiso' using errcode = '42501';            -- el encargado no reparte
    end if;
    v_encargado := nullif(p_datos ->> 'encargado', '')::uuid;
    if v_encargado is not null and not exists (select 1 from public.cielo_personas where id = v_encargado) then
      raise exception 'encargado' using errcode = '22023';
    end if;
  end if;
  v_etapa := case when p_datos ? 'etapa' then p_datos ->> 'etapa' else antes.etapa end;

  update public.cielo_tiendas t set
    estado = case when p_datos ? 'estado' then p_datos ->> 'estado' else t.estado end,
    etapa = v_etapa,
    etapa_fechas = case when v_etapa is distinct from t.etapa and not (t.etapa_fechas ? v_etapa)
                        then t.etapa_fechas || jsonb_build_object(v_etapa, to_char(current_date, 'YYYY-MM-DD'))
                        else t.etapa_fechas end,
    encargado = case when p_datos ? 'encargado' then v_encargado else t.encargado end,
    notas = case when p_datos ? 'notas' then nullif(btrim(p_datos ->> 'notas'), '') else t.notas end,
    direccion_confirmada = case when p_datos ? 'direccion_confirmada'
      then coalesce((p_datos ->> 'direccion_confirmada')::boolean, false) else t.direccion_confirmada end,
    apta_venta = case when p_datos ? 'apta_venta' then (p_datos ->> 'apta_venta')::boolean else t.apta_venta end,
    metros = case when p_datos ? 'metros' then nullif(p_datos ->> 'metros', '')::integer else t.metros end,
    visitada = case when p_datos ? 'visitada' then nullif(p_datos ->> 'visitada', '')::date
                    when v_etapa = 'visitado' and t.etapa = 'por_visitar' and t.visitada is null then current_date
                    else t.visitada end,
    nombre = case when p_datos ? 'nombre' then btrim(p_datos ->> 'nombre') else t.nombre end,
    direccion = case when p_datos ? 'direccion' then btrim(p_datos ->> 'direccion') else t.direccion end,
    identificada = case when p_datos ? 'identificada'
      then coalesce((p_datos ->> 'identificada')::boolean, t.identificada) else t.identificada end,
    lat = case when p_datos ? 'lat' then (p_datos ->> 'lat')::double precision else t.lat end,
    lng = case when p_datos ? 'lng' then (p_datos ->> 'lng')::double precision else t.lng end,
    ubicacion = case when p_datos ? 'lat' or p_datos ? 'lng' then 'mano' else t.ubicacion end,
    ubicacion_detalle = case when p_datos ? 'lat' or p_datos ? 'lng' then null else t.ubicacion_detalle end,
    actualizado_en = now(),
    actualizado_por = yo.id
  where t.id = p_id
  returning * into despues;

  insert into public.cielo_cambios (tienda_id, persona_id, quien, que, cambio)
  select p_id, yo.id, yo.nombre, 'tienda',
         jsonb_object_agg(a.key, jsonb_build_object('antes', a.value, 'despues', d.value))
    from jsonb_each(to_jsonb(antes)) a
    join jsonb_each(to_jsonb(despues)) d using (key)
   where a.key not in ('actualizado_en', 'actualizado_por', 'etapa_fechas') and a.value is distinct from d.value
  having count(*) > 0;

  return to_jsonb(despues);
end $$;

-- Un local que no estaba en el registro (otro en el mismo municipio, un punto nuevo…). Editor o más.
create or replace function public.cielo_nueva_tienda(p_llave text, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  yo public.cielo_personas;
  k text;
  v_id text;
  r public.cielo_tiendas;
  permitidas constant text[] := array['provincia', 'municipio', 'nombre', 'direccion', 'lat', 'lng', 'notas', 'encargado'];
begin
  yo := public.cielo__persona(p_llave, 'editor');
  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'datos' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_datos) loop
    if not (k = any (permitidas)) then
      raise exception 'campo %', k using errcode = '22023';
    end if;
  end loop;
  if not exists (select 1 from public.cielo_tiendas where provincia = p_datos ->> 'provincia') then
    raise exception 'provincia' using errcode = '22023';
  end if;
  if nullif(p_datos ->> 'encargado', '') is not null
     and not exists (select 1 from public.cielo_personas where id = (p_datos ->> 'encargado')::uuid) then
    raise exception 'encargado' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('cielo_nueva_tienda'));
  select 'CM-' || lpad((coalesce(max(substr(id, 4)::integer), 0) + 1)::text, 3, '0') into v_id from public.cielo_tiendas;
  insert into public.cielo_tiendas (id, provincia, municipio, tipo, nombre, direccion, identificada, fuente, lat, lng,
                                    ubicacion, notas, encargado, creado_por, actualizado_por)
  values (v_id, p_datos ->> 'provincia', btrim(p_datos ->> 'municipio'), 'Adicional', btrim(p_datos ->> 'nombre'),
          btrim(p_datos ->> 'direccion'), true, 'equipo', (p_datos ->> 'lat')::double precision,
          (p_datos ->> 'lng')::double precision, 'mano', nullif(btrim(p_datos ->> 'notas'), ''),
          nullif(p_datos ->> 'encargado', '')::uuid, yo.id, yo.id)
  returning * into r;
  insert into public.cielo_cambios (tienda_id, persona_id, quien, que, cambio)
  values (v_id, yo.id, yo.nombre, 'tienda', jsonb_build_object('alta', r.nombre, 'municipio', r.municipio));
  return to_jsonb(r);
end $$;

-- Alta (sin id) o cambio (con id) de una persona. Solo administradores.
create or replace function public.cielo_guardar_persona(p_llave text, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  yo public.cielo_personas;
  antes public.cielo_personas;
  r public.cielo_personas;
  k text;
  v_id uuid;
  v_rol text;
  v_activo boolean;
  permitidas constant text[] := array['id', 'nombre', 'telefono', 'correo', 'zona', 'notas', 'rol', 'activo'];
begin
  yo := public.cielo__persona(p_llave, 'admin');
  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'datos' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_datos) loop
    if not (k = any (permitidas)) then
      raise exception 'campo %', k using errcode = '22023';
    end if;
  end loop;
  v_id := nullif(p_datos ->> 'id', '')::uuid;

  if v_id is null then
    insert into public.cielo_personas (nombre, telefono, correo, zona, notas, rol, activo)
    values (btrim(p_datos ->> 'nombre'), nullif(btrim(p_datos ->> 'telefono'), ''),
            nullif(btrim(p_datos ->> 'correo'), ''), nullif(btrim(p_datos ->> 'zona'), ''),
            nullif(btrim(p_datos ->> 'notas'), ''), nullif(p_datos ->> 'rol', ''),
            coalesce((p_datos ->> 'activo')::boolean, true))
    returning * into r;
    insert into public.cielo_cambios (persona_id, quien, que, cambio)
    values (yo.id, yo.nombre, 'persona', jsonb_build_object('alta', r.nombre, 'rol', r.rol));
    return public.cielo__persona_json(r);
  end if;

  select * into antes from public.cielo_personas where id = v_id for update;
  if not found then
    raise exception 'no_existe' using errcode = 'P0002';
  end if;
  v_rol := case when p_datos ? 'rol' then nullif(p_datos ->> 'rol', '') else antes.rol end;
  v_activo := case when p_datos ? 'activo' then coalesce((p_datos ->> 'activo')::boolean, antes.activo)
                   else antes.activo end;
  -- Siempre queda al menos un administrador que pueda entrar.
  if antes.rol = 'admin' and antes.activo and antes.llave_hash is not null
     and (v_rol is distinct from 'admin' or not v_activo)
     and not exists (select 1 from public.cielo_personas
                      where rol = 'admin' and activo and llave_hash is not null and id <> v_id) then
    raise exception 'ultimo_admin' using errcode = '42501';
  end if;

  update public.cielo_personas p set
    nombre = case when p_datos ? 'nombre' then btrim(p_datos ->> 'nombre') else p.nombre end,
    telefono = case when p_datos ? 'telefono' then nullif(btrim(p_datos ->> 'telefono'), '') else p.telefono end,
    correo = case when p_datos ? 'correo' then nullif(btrim(p_datos ->> 'correo'), '') else p.correo end,
    zona = case when p_datos ? 'zona' then nullif(btrim(p_datos ->> 'zona'), '') else p.zona end,
    notas = case when p_datos ? 'notas' then nullif(btrim(p_datos ->> 'notas'), '') else p.notas end,
    rol = v_rol,
    activo = v_activo,
    -- Sin rol o desactivada: su enlace deja de servir (para volver hace falta uno nuevo).
    llave_hash = case when v_rol is null or not v_activo then null else p.llave_hash end
  where p.id = v_id
  returning * into r;

  insert into public.cielo_cambios (persona_id, quien, que, cambio)
  select yo.id, yo.nombre, 'persona',
         jsonb_build_object('persona', r.nombre) ||
         jsonb_object_agg(a.key, jsonb_build_object('antes', a.value, 'despues', d.value))
    from jsonb_each(public.cielo__persona_json(antes)) a
    join jsonb_each(public.cielo__persona_json(r)) d using (key)
   where a.key <> 'ultimo_acceso' and a.value is distinct from d.value
  having count(*) > 0;

  return public.cielo__persona_json(r);
end $$;

-- Enlace nuevo para una persona con rol (el anterior deja de servir). Se ve una sola vez.
create or replace function public.cielo_nuevo_enlace(p_llave text, p_persona uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  yo public.cielo_personas;
  r public.cielo_personas;
  v_llave text;
begin
  yo := public.cielo__persona(p_llave, 'admin');
  select * into r from public.cielo_personas where id = p_persona for update;
  if not found then
    raise exception 'no_existe' using errcode = 'P0002';
  end if;
  if r.rol is null or not r.activo then
    raise exception 'sin_rol' using errcode = '22023';
  end if;
  v_llave := public.cielo__llave_nueva();
  update public.cielo_personas set llave_hash = extensions.digest(v_llave, 'sha256') where id = r.id;
  insert into public.cielo_cambios (persona_id, quien, que, cambio)
  values (yo.id, yo.nombre, 'enlace', jsonb_build_object('persona', r.nombre));
  return jsonb_build_object('llave', v_llave);
end $$;

-- Lo último que cambió (de un local, o de todo si p_tienda es null).
create or replace function public.cielo_historial(p_llave text, p_tienda text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.cielo__persona(p_llave, 'lector');
  return coalesce((
    select jsonb_agg(jsonb_build_object('en', c.en, 'quien', c.quien, 'que', c.que,
                                        'tienda', c.tienda_id, 'cambio', c.cambio) order by c.en desc, c.id desc)
      from (select * from public.cielo_cambios
             where p_tienda is null or tienda_id = p_tienda
             order by en desc, id desc
             limit case when p_tienda is null then 200 else 60 end) c), '[]'::jsonb);
end $$;

-- ── Fotos: solo las llama la función de borde cielo-fotos (clave de servicio) ─────────────────────────────

create or replace function public.cielo__foto_permiso(p_llave text, p_tienda text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  yo public.cielo_personas;
  v_enc uuid;
begin
  yo := public.cielo__persona(p_llave, 'encargado');
  select encargado into v_enc from public.cielo_tiendas where id = p_tienda;
  if not found then
    raise exception 'no_existe' using errcode = 'P0002';
  end if;
  if not public.cielo__puede_tienda(yo, v_enc) then
    raise exception 'permiso' using errcode = '42501';
  end if;
  if (select count(*) from public.cielo_fotos where tienda_id = p_tienda) >= 40 then
    raise exception 'muchas_fotos' using errcode = '54000';
  end if;
  return jsonb_build_object('persona', yo.id, 'nombre', yo.nombre);
end $$;

create or replace function public.cielo__foto_alta(p_llave text, p_tienda text, p_ruta text, p_etiqueta text,
                                                   p_bytes integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  yo public.cielo_personas;
  f public.cielo_fotos;
begin
  perform public.cielo__foto_permiso(p_llave, p_tienda);
  yo := public.cielo__persona(p_llave, 'encargado');
  if split_part(p_ruta, '/', 1) <> p_tienda then
    raise exception 'ruta' using errcode = '22023';
  end if;
  insert into public.cielo_fotos (tienda_id, ruta, etiqueta, bytes, subida_por, quien)
  values (p_tienda, p_ruta, coalesce(nullif(p_etiqueta, ''), 'otra'), p_bytes, yo.id, yo.nombre)
  returning * into f;
  insert into public.cielo_cambios (tienda_id, persona_id, quien, que, cambio)
  values (p_tienda, yo.id, yo.nombre, 'foto', jsonb_build_object('foto', 'subida', 'etiqueta', f.etiqueta));
  return jsonb_build_object('id', f.id, 'tienda_id', f.tienda_id, 'ruta', f.ruta, 'etiqueta', f.etiqueta,
                            'quien', f.quien, 'subida_por', f.subida_por, 'en', f.en);
end $$;

-- Borra el registro y devuelve la ruta para que la función de borde borre el archivo.
create or replace function public.cielo__foto_baja(p_llave text, p_foto uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  yo public.cielo_personas;
  f public.cielo_fotos;
  v_enc uuid;
begin
  yo := public.cielo__persona(p_llave, 'encargado');
  select * into f from public.cielo_fotos where id = p_foto for update;
  if not found then
    raise exception 'no_existe' using errcode = 'P0002';
  end if;
  select encargado into v_enc from public.cielo_tiendas where id = f.tienda_id;
  if not (public.cielo__rango(yo.rol) >= 3
          or coalesce(yo.rol = 'encargado' and f.subida_por = yo.id and v_enc = yo.id, false)) then
    raise exception 'permiso' using errcode = '42501';
  end if;
  delete from public.cielo_fotos where id = f.id;
  insert into public.cielo_cambios (tienda_id, persona_id, quien, que, cambio)
  values (f.tienda_id, yo.id, yo.nombre, 'foto', jsonb_build_object('foto', 'borrada', 'etiqueta', f.etiqueta));
  return f.ruta;
end $$;

-- ── Permisos: solo las funciones de esta app, por nombre (lista blanca, regla 2) ───────────────────────────
revoke all on function public.cielo__llave_nueva() from public, anon, authenticated;
revoke all on function public.cielo__rango(text) from public, anon, authenticated;
revoke all on function public.cielo__persona(text, text) from public, anon, authenticated;
revoke all on function public.cielo__puede_tienda(public.cielo_personas, uuid) from public, anon, authenticated;
revoke all on function public.cielo__persona_json(public.cielo_personas) from public, anon, authenticated;
revoke all on function public.cielo__hay_admin() from public, anon, authenticated;
revoke all on function public.cielo__foto_permiso(text, text) from public, anon, authenticated;
revoke all on function public.cielo__foto_alta(text, text, text, text, integer) from public, anon, authenticated;
revoke all on function public.cielo__foto_baja(text, uuid) from public, anon, authenticated;
grant execute on function public.cielo__foto_permiso(text, text) to service_role;
grant execute on function public.cielo__foto_alta(text, text, text, text, integer) to service_role;
grant execute on function public.cielo__foto_baja(text, uuid) to service_role;

revoke all on function public.cielo_estado() from public;
revoke all on function public.cielo_primer_admin(text) from public;
revoke all on function public.cielo_entrar(text) from public;
revoke all on function public.cielo_datos(text) from public;
revoke all on function public.cielo_guardar_tienda(text, text, jsonb) from public;
revoke all on function public.cielo_nueva_tienda(text, jsonb) from public;
revoke all on function public.cielo_guardar_persona(text, jsonb) from public;
revoke all on function public.cielo_nuevo_enlace(text, uuid) from public;
revoke all on function public.cielo_historial(text, text) from public;

grant execute on function public.cielo_estado() to anon, authenticated;
grant execute on function public.cielo_primer_admin(text) to anon, authenticated;
grant execute on function public.cielo_entrar(text) to anon, authenticated;
grant execute on function public.cielo_datos(text) to anon, authenticated;
grant execute on function public.cielo_guardar_tienda(text, text, jsonb) to anon, authenticated;
grant execute on function public.cielo_nueva_tienda(text, jsonb) to anon, authenticated;
grant execute on function public.cielo_guardar_persona(text, jsonb) to anon, authenticated;
grant execute on function public.cielo_nuevo_enlace(text, uuid) to anon, authenticated;
grant execute on function public.cielo_historial(text, text) to anon, authenticated;
