-- Cielo Mobile: control y asignación de los locales de Cuba (la página está en cielo-mobile/ de este repo).
--
-- Supabase compartido (CLAUDE.md, reglas 1 y 2): todo lleva el prefijo cielo_ y nada toca lo de otra app.
-- No usa auth.users (regla 6): cada persona entra con su enlace personal, una llave al azar de la que aquí solo
-- se guarda el sha256. Las tablas no se leen desde fuera: todo pasa por las funciones cielo_* (security definer),
-- que comprueban la llave y el rol (admin > editor > lector) antes de leer o escribir.

create table if not exists public.cielo_personas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(btrim(nombre)) between 1 and 120),
  telefono text check (telefono is null or length(telefono) <= 40),
  correo text check (correo is null or length(correo) <= 160),
  zona text check (zona is null or length(zona) <= 200),
  notas text check (notas is null or length(notas) <= 2000),
  rol text check (rol in ('admin', 'editor', 'lector')),   -- null: no entra a la página (solo se le asignan locales)
  llave_hash bytea unique,
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  ultimo_acceso timestamptz
);

create table if not exists public.cielo_tiendas (
  id text primary key check (id ~ '^CM-[0-9]{3,4}$'),
  provincia text not null,
  municipio text not null,
  tipo text not null check (tipo in ('Provincial', 'Municipal', 'Especial')),
  nombre text not null check (length(btrim(nombre)) between 1 and 200),
  direccion text not null check (length(btrim(direccion)) between 1 and 400),
  identificada boolean not null default false,
  fuente text,
  nota text,
  lat double precision not null check (lat between 19 and 24),
  lng double precision not null check (lng between -86 and -73),
  ubicacion_exacta boolean not null default false,
  estado text not null default 'sin_confirmar'
    check (estado in ('sin_confirmar', 'disponible', 'reservada', 'descartada')),
  encargado uuid references public.cielo_personas(id) on delete set null,
  notas text check (notas is null or length(notas) <= 5000),
  direccion_confirmada boolean not null default false,
  apta_venta boolean,                                       -- null: todavía no se sabe
  metros integer check (metros is null or metros between 1 and 100000),
  visitada date,
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid references public.cielo_personas(id) on delete set null
);
create index if not exists cielo_tiendas_encargado_idx on public.cielo_tiendas (encargado);

create table if not exists public.cielo_cambios (
  id bigint generated always as identity primary key,
  tienda_id text references public.cielo_tiendas(id) on delete cascade,
  persona_id uuid references public.cielo_personas(id) on delete set null,
  quien text,                                               -- el nombre de entonces
  que text not null check (que in ('tienda', 'persona', 'enlace')),
  cambio jsonb not null,
  en timestamptz not null default now()
);
create index if not exists cielo_cambios_tienda_idx on public.cielo_cambios (tienda_id, en desc);

alter table public.cielo_personas enable row level security;
alter table public.cielo_tiendas enable row level security;
alter table public.cielo_cambios enable row level security;
-- Sin políticas: desde la API nadie lee ni escribe las tablas directamente.
revoke all on table public.cielo_personas, public.cielo_tiendas, public.cielo_cambios from public, anon, authenticated;
revoke all on sequence public.cielo_cambios_id_seq from public, anon, authenticated;

-- ── Piezas internas (no se llaman desde la página) ─────────────────────────────────────────────────────────

create or replace function public.cielo__llave_nueva()
returns text language sql volatile set search_path = '' as $$
  select 'cm_' || translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_')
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
  if (case r.rol when 'admin' then 3 when 'editor' then 2 else 1 end)
     < (case p_min when 'admin' then 3 when 'editor' then 2 else 1 end) then
    raise exception 'permiso' using errcode = '42501';
  end if;
  if r.ultimo_acceso is null or r.ultimo_acceso < now() - interval '5 minutes' then
    update public.cielo_personas set ultimo_acceso = now() where id = r.id;
  end if;
  return r;
end $$;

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
  values (v_id, btrim(p_nombre), 'persona', jsonb_build_object('alta', 'primer administrador'));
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
    'personas', coalesce((select jsonb_agg(public.cielo__persona_json(p) order by lower(p.nombre))
                            from public.cielo_personas p), '[]'::jsonb));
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
  permitidas constant text[] := array['estado', 'encargado', 'notas', 'direccion_confirmada', 'apta_venta', 'metros',
    'visitada', 'nombre', 'direccion', 'identificada', 'lat', 'lng', 'ubicacion_exacta'];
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
  select * into antes from public.cielo_tiendas where id = p_id for update;
  if not found then
    raise exception 'no_existe' using errcode = 'P0002';
  end if;
  if p_datos ? 'encargado' then
    v_encargado := nullif(p_datos ->> 'encargado', '')::uuid;
    if v_encargado is not null and not exists (select 1 from public.cielo_personas where id = v_encargado) then
      raise exception 'encargado' using errcode = '22023';
    end if;
  end if;

  update public.cielo_tiendas t set
    estado = case when p_datos ? 'estado' then p_datos ->> 'estado' else t.estado end,
    encargado = case when p_datos ? 'encargado' then v_encargado else t.encargado end,
    notas = case when p_datos ? 'notas' then nullif(btrim(p_datos ->> 'notas'), '') else t.notas end,
    direccion_confirmada = case when p_datos ? 'direccion_confirmada'
      then coalesce((p_datos ->> 'direccion_confirmada')::boolean, false) else t.direccion_confirmada end,
    apta_venta = case when p_datos ? 'apta_venta' then (p_datos ->> 'apta_venta')::boolean else t.apta_venta end,
    metros = case when p_datos ? 'metros' then nullif(p_datos ->> 'metros', '')::integer else t.metros end,
    visitada = case when p_datos ? 'visitada' then nullif(p_datos ->> 'visitada', '')::date else t.visitada end,
    nombre = case when p_datos ? 'nombre' then btrim(p_datos ->> 'nombre') else t.nombre end,
    direccion = case when p_datos ? 'direccion' then btrim(p_datos ->> 'direccion') else t.direccion end,
    identificada = case when p_datos ? 'identificada'
      then coalesce((p_datos ->> 'identificada')::boolean, t.identificada) else t.identificada end,
    lat = case when p_datos ? 'lat' then (p_datos ->> 'lat')::double precision else t.lat end,
    lng = case when p_datos ? 'lng' then (p_datos ->> 'lng')::double precision else t.lng end,
    ubicacion_exacta = case when p_datos ? 'ubicacion_exacta'
      then coalesce((p_datos ->> 'ubicacion_exacta')::boolean, t.ubicacion_exacta) else t.ubicacion_exacta end,
    actualizado_en = now(),
    actualizado_por = yo.id
  where t.id = p_id
  returning * into despues;

  insert into public.cielo_cambios (tienda_id, persona_id, quien, que, cambio)
  select p_id, yo.id, yo.nombre, 'tienda',
         jsonb_object_agg(a.key, jsonb_build_object('antes', a.value, 'despues', d.value))
    from jsonb_each(to_jsonb(antes)) a
    join jsonb_each(to_jsonb(despues)) d using (key)
   where a.key not in ('actualizado_en', 'actualizado_por') and a.value is distinct from d.value
  having count(*) > 0;

  return to_jsonb(despues);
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
             limit case when p_tienda is null then 150 else 60 end) c), '[]'::jsonb);
end $$;

-- ── Permisos: solo las funciones de la página, y solo las de esta app (lista blanca, regla 2) ──────────────
revoke all on function public.cielo__llave_nueva() from public, anon, authenticated;
revoke all on function public.cielo__persona(text, text) from public, anon, authenticated;
revoke all on function public.cielo__persona_json(public.cielo_personas) from public, anon, authenticated;
revoke all on function public.cielo__hay_admin() from public, anon, authenticated;

revoke all on function public.cielo_estado() from public;
revoke all on function public.cielo_primer_admin(text) from public;
revoke all on function public.cielo_entrar(text) from public;
revoke all on function public.cielo_datos(text) from public;
revoke all on function public.cielo_guardar_tienda(text, text, jsonb) from public;
revoke all on function public.cielo_guardar_persona(text, jsonb) from public;
revoke all on function public.cielo_nuevo_enlace(text, uuid) from public;
revoke all on function public.cielo_historial(text, text) from public;

grant execute on function public.cielo_estado() to anon, authenticated;
grant execute on function public.cielo_primer_admin(text) to anon, authenticated;
grant execute on function public.cielo_entrar(text) to anon, authenticated;
grant execute on function public.cielo_datos(text) to anon, authenticated;
grant execute on function public.cielo_guardar_tienda(text, text, jsonb) to anon, authenticated;
grant execute on function public.cielo_guardar_persona(text, jsonb) to anon, authenticated;
grant execute on function public.cielo_nuevo_enlace(text, uuid) to anon, authenticated;
grant execute on function public.cielo_historial(text, text) to anon, authenticated;
