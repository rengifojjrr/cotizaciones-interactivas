-- Cielo Mobile: repartir de golpe y añadir locales con lo que se sepa (pedido de Juan, 8/12/2026).
--
-- 1. cielo_asignar: asigna (o quita) el encargado de muchos locales en una sola llamada, por ejemplo todos los de
--    una región, varias provincias o unos municipios. Editor o más. Por omisión solo toca los que no tienen
--    encargado; con p_solo_libres = false también se los quita a quien los tenga. Cada local cambiado queda en el
--    historial como si se hubiera cambiado a mano.
-- 2. cielo_nueva_tienda: el nombre, la dirección y el punto ya no son obligatorios (se rellenan luego). Sin punto,
--    el local queda en el centro aproximado de su municipio (o de la provincia) y se ve como «centro del municipio».
--
-- Supabase compartido: solo funciones cielo_* (prefijo propio), con search_path vacío.

create or replace function public.cielo_asignar(p_llave text, p_ids text[], p_encargado uuid,
                                                p_solo_libres boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  yo public.cielo_personas;
  v_n integer;
begin
  yo := public.cielo__persona(p_llave, 'editor');
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 3000 then
    raise exception 'datos' using errcode = '22023';
  end if;
  if p_encargado is not null and not exists (select 1 from public.cielo_personas where id = p_encargado) then
    raise exception 'encargado' using errcode = '22023';
  end if;

  with cambiadas as (
    update public.cielo_tiendas t
       set encargado = p_encargado, actualizado_en = now(), actualizado_por = yo.id
      from public.cielo_tiendas a
     where a.id = t.id
       and t.id = any (p_ids)
       and t.encargado is distinct from p_encargado
       and (p_encargado is null or not coalesce(p_solo_libres, true) or t.encargado is null)
    returning t.id, a.encargado as antes
  ), anotadas as (
    insert into public.cielo_cambios (tienda_id, persona_id, quien, que, cambio)
    select c.id, yo.id, yo.nombre, 'tienda',
           jsonb_build_object('encargado', jsonb_build_object('antes', to_jsonb(c.antes), 'despues', to_jsonb(p_encargado)))
      from cambiadas c
    returning 1
  )
  select count(*) into v_n from anotadas;

  return jsonb_build_object(
    'asignados', v_n,
    'tiendas', coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.cielo_tiendas t where t.id = any (p_ids)),
                        '[]'::jsonb));
end $$;

-- Un local que no estaba en el registro. Editor o más. Solo la provincia y el municipio son obligatorios.
create or replace function public.cielo_nueva_tienda(p_llave text, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  yo public.cielo_personas;
  k text;
  v_id text;
  r public.cielo_tiendas;
  v_prov text;
  v_mun text;
  v_nombre text;
  v_dir text;
  v_lat double precision;
  v_lng double precision;
  v_ubic text := 'mano';
  v_detalle text;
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
  v_prov := p_datos ->> 'provincia';
  if not exists (select 1 from public.cielo_tiendas where provincia = v_prov) then
    raise exception 'provincia' using errcode = '22023';
  end if;
  v_mun := nullif(btrim(coalesce(p_datos ->> 'municipio', '')), '');
  if v_mun is null then
    raise exception 'municipio' using errcode = '22023';
  end if;
  if nullif(p_datos ->> 'encargado', '') is not null
     and not exists (select 1 from public.cielo_personas where id = (p_datos ->> 'encargado')::uuid) then
    raise exception 'encargado' using errcode = '22023';
  end if;
  v_nombre := coalesce(nullif(btrim(coalesce(p_datos ->> 'nombre', '')), ''), 'Local por identificar');
  v_dir := nullif(btrim(coalesce(p_datos ->> 'direccion', '')), '');
  v_lat := nullif(p_datos ->> 'lat', '')::double precision;
  v_lng := nullif(p_datos ->> 'lng', '')::double precision;

  if v_lat is null or v_lng is null then
    -- Sin punto: la referencia del municipio (o, si es nuevo, el centro de los locales de la provincia).
    v_lat := null;
    v_lng := null;
    select t.lat, t.lng into v_lat, v_lng from public.cielo_tiendas t
     where t.provincia = v_prov and lower(t.municipio) = lower(v_mun) and t.ubicacion = 'municipio'
     order by t.id limit 1;
    if v_lat is null then
      select avg(t.lat), avg(t.lng) into v_lat, v_lng from public.cielo_tiendas t
       where t.provincia = v_prov and lower(t.municipio) = lower(v_mun);
    end if;
    v_detalle := 'Sin punto todavía: centro aproximado del municipio.';
    if v_lat is null then
      select avg(t.lat), avg(t.lng) into v_lat, v_lng from public.cielo_tiendas t where t.provincia = v_prov;
      v_detalle := 'Sin punto todavía: centro aproximado de la provincia.';
    end if;
    v_ubic := 'municipio';
  end if;

  perform pg_advisory_xact_lock(hashtext('cielo_nueva_tienda'));
  select 'CM-' || lpad((coalesce(max(substr(id, 4)::integer), 0) + 1)::text, 3, '0') into v_id from public.cielo_tiendas;
  insert into public.cielo_tiendas (id, provincia, municipio, tipo, nombre, direccion, identificada, fuente, lat, lng,
                                    ubicacion, ubicacion_detalle, notas, encargado, creado_por, actualizado_por)
  values (v_id, v_prov, v_mun, 'Adicional', v_nombre, coalesce(v_dir, 'Dirección por confirmar'), v_dir is not null,
          'equipo', v_lat, v_lng, v_ubic, v_detalle, nullif(btrim(p_datos ->> 'notas'), ''),
          nullif(p_datos ->> 'encargado', '')::uuid, yo.id, yo.id)
  returning * into r;
  insert into public.cielo_cambios (tienda_id, persona_id, quien, que, cambio)
  values (v_id, yo.id, yo.nombre, 'tienda', jsonb_build_object('alta', r.nombre, 'municipio', r.municipio));
  return to_jsonb(r);
end $$;

revoke all on function public.cielo_asignar(text, text[], uuid, boolean) from public;
grant execute on function public.cielo_asignar(text, text[], uuid, boolean) to anon, authenticated;
