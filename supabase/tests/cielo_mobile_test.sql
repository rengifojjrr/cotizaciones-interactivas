-- Lo corre supabase/tests/cielo_mobile.sh después de aplicar las migraciones. Cada comprobación lanza un error si falla.
\set ON_ERROR_STOP 1

-- La semilla: 168 territorios, 15 cabeceras, 126 con oficina identificada, todo «sin confirmar».
do $$ begin
  assert (select count(*) from public.cielo_tiendas) = 168, 'deben ser 168 locales';
  assert (select count(*) from public.cielo_tiendas where tipo = 'Provincial') = 15, '15 provinciales';
  assert (select count(*) from public.cielo_tiendas where tipo = 'Especial') = 1, '1 especial';
  assert (select count(*) from public.cielo_tiendas where identificada) = 126, '126 identificadas';
  assert (select count(*) from public.cielo_tiendas where estado <> 'sin_confirmar') = 0, 'todo sin confirmar';
  assert (select count(*) from public.cielo_tiendas where ubicacion_exacta) = 0, 'ninguna ubicación es exacta';
  assert (select count(*) from public.cq_otra_app) = 0, 'la tabla de otra app sigue ahí';
end $$;

create temp table t_llaves (quien text primary key, llave text, id uuid);
grant all on t_llaves to anon;

set role anon;

-- Desde fuera no se leen ni se escriben las tablas.
do $$ begin
  begin perform 1 from public.cielo_tiendas limit 1; raise exception 'anon leyó cielo_tiendas';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.cielo_personas limit 1; raise exception 'anon leyó cielo_personas';
  exception when insufficient_privilege then null; end;
  begin insert into public.cielo_cambios (que, cambio) values ('tienda', '{}'); raise exception 'anon escribió';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo__llave_nueva(); raise exception 'anon llamó a una pieza interna';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo__persona('x', 'lector'); raise exception 'anon llamó a cielo__persona';
  exception when insufficient_privilege then null; end;
end $$;

-- Sin administrador todavía; el primero se crea una sola vez.
do $$ declare r jsonb; begin
  assert (public.cielo_estado() ->> 'hay_admin')::boolean = false, 'al principio no hay admin';
  r := public.cielo_primer_admin('Juan');
  assert r ->> 'llave' like 'cm\_%' and length(r ->> 'llave') = 35, 'llave con forma rara: ' || (r ->> 'llave');
  insert into t_llaves values ('juan', r ->> 'llave', (r ->> 'id')::uuid);
  assert (public.cielo_estado() ->> 'hay_admin')::boolean, 'ya hay admin';
  begin perform public.cielo_primer_admin('Intruso'); raise exception 'se creó un segundo primer admin';
  exception when insufficient_privilege then null; end;
end $$;

-- Entrar y leer.
do $$ declare j text := (select llave from t_llaves where quien = 'juan'); d jsonb; begin
  assert public.cielo_entrar(j) ->> 'rol' = 'admin', 'Juan entra como admin';
  d := public.cielo_datos(j);
  assert jsonb_array_length(d -> 'tiendas') = 168, '168 locales en los datos';
  assert jsonb_array_length(d -> 'personas') = 1, 'una persona';
  assert not (d -> 'personas' -> 0 ? 'llave_hash'), 'nunca sale el hash';
  begin perform public.cielo_datos('cm_llave-que-no-existe-xxxxxxxxxxxxxxx'); raise exception 'entró con una llave falsa';
  exception when invalid_authorization_specification then null; end;
  begin perform public.cielo_datos(null); raise exception 'entró sin llave';
  exception when invalid_authorization_specification then null; end;
end $$;

-- El admin da de alta a Sandy (admin), a Ana (editora), a Luis (lector) y a Pedro (encargado, sin acceso).
do $$ declare j text := (select llave from t_llaves where quien = 'juan'); p jsonb; e jsonb; begin
  p := public.cielo_guardar_persona(j, '{"nombre":"Sandy","rol":"admin","telefono":"+1 305"}');
  e := public.cielo_nuevo_enlace(j, (p ->> 'id')::uuid);
  insert into t_llaves values ('sandy', e ->> 'llave', (p ->> 'id')::uuid);
  p := public.cielo_guardar_persona(j, '{"nombre":"Ana","rol":"editor","zona":"Occidente"}');
  e := public.cielo_nuevo_enlace(j, (p ->> 'id')::uuid);
  insert into t_llaves values ('ana', e ->> 'llave', (p ->> 'id')::uuid);
  p := public.cielo_guardar_persona(j, '{"nombre":"Luis","rol":"lector"}');
  e := public.cielo_nuevo_enlace(j, (p ->> 'id')::uuid);
  insert into t_llaves values ('luis', e ->> 'llave', (p ->> 'id')::uuid);
  p := public.cielo_guardar_persona(j, '{"nombre":"Pedro","zona":"Holguín"}');
  insert into t_llaves values ('pedro', null, (p ->> 'id')::uuid);
  assert p ->> 'rol' is null, 'Pedro no tiene acceso';
  begin perform public.cielo_nuevo_enlace(j, (p ->> 'id')::uuid); raise exception 'enlace para alguien sin rol';
  exception when invalid_parameter_value then null; end;
  begin perform public.cielo_guardar_persona(j, '{"nombre":"X","llave_hash":"\\x00"}'); raise exception 'aceptó un campo prohibido';
  exception when invalid_parameter_value then null; end;
end $$;

-- La editora asigna y cambia el estado; queda en el historial con el antes y el después.
do $$
declare
  a text := (select llave from t_llaves where quien = 'ana');
  pedro uuid := (select id from t_llaves where quien = 'pedro');
  t jsonb; h jsonb;
begin
  t := public.cielo_guardar_tienda(a, 'CM-001', jsonb_build_object('estado', 'reservada', 'encargado', pedro,
         'notas', ' Visitar el lunes ', 'metros', 80, 'apta_venta', true, 'visitada', '2026-12-10'));
  assert t ->> 'estado' = 'reservada' and (t ->> 'encargado')::uuid = pedro, 'asignada a Pedro';
  assert t ->> 'notas' = 'Visitar el lunes', 'notas sin espacios de más';
  assert (t ->> 'metros')::int = 80 and (t ->> 'apta_venta')::boolean, 'cuestionario guardado';
  h := public.cielo_historial(a, 'CM-001');
  assert jsonb_array_length(h) = 1, 'un cambio en el historial';
  assert h -> 0 ->> 'quien' = 'Ana', 'lo hizo Ana';
  assert h -> 0 -> 'cambio' -> 'estado' ->> 'antes' = 'sin_confirmar'
     and h -> 0 -> 'cambio' -> 'estado' ->> 'despues' = 'reservada', 'antes y después del estado';
  -- Guardar lo mismo otra vez no ensucia el historial.
  perform public.cielo_guardar_tienda(a, 'CM-001', '{"estado":"reservada"}');
  assert jsonb_array_length(public.cielo_historial(a, 'CM-001')) = 1, 'sin cambios no se anota nada';
  -- Ubicación exacta y una oficina por identificar que se identifica.
  t := public.cielo_guardar_tienda(a, 'CM-016', '{"nombre":"OC Consolación","direccion":"Calle Real 12","identificada":true,"lat":22.5,"lng":-83.51,"ubicacion_exacta":true}');
  assert (t ->> 'identificada')::boolean and (t ->> 'ubicacion_exacta')::boolean, 'identificada con punto exacto';
  -- Lo que no vale se rechaza entero.
  begin perform public.cielo_guardar_tienda(a, 'CM-002', '{"estado":"vendida"}'); raise exception 'estado inventado';
  exception when check_violation then null; end;
  begin perform public.cielo_guardar_tienda(a, 'CM-002', '{"provincia":"Miami"}'); raise exception 'campo no permitido';
  exception when invalid_parameter_value then null; end;
  begin perform public.cielo_guardar_tienda(a, 'CM-002', '{"lat":40}'); raise exception 'punto fuera de Cuba';
  exception when check_violation then null; end;
  begin perform public.cielo_guardar_tienda(a, 'CM-002', '{"encargado":"00000000-0000-0000-0000-000000000000"}');
    raise exception 'encargado que no existe';
  exception when invalid_parameter_value then null; end;
  begin perform public.cielo_guardar_tienda(a, 'CM-999', '{"estado":"disponible"}'); raise exception 'local que no existe';
  exception when no_data_found then null; end;
  assert (select count(*) from jsonb_array_elements(public.cielo_datos(a) -> 'tiendas') x
           where x ->> 'id' = 'CM-002' and x ->> 'estado' = 'sin_confirmar') = 1, 'CM-002 sigue igual';
  -- La editora no administra personas ni enlaces.
  begin perform public.cielo_guardar_persona(a, '{"nombre":"Otro"}'); raise exception 'editora creó persona';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo_nuevo_enlace(a, pedro); raise exception 'editora creó enlace';
  exception when insufficient_privilege then null; end;
end $$;

-- El lector solo mira.
do $$ declare l text := (select llave from t_llaves where quien = 'luis'); begin
  assert jsonb_array_length(public.cielo_datos(l) -> 'tiendas') = 168, 'el lector ve los locales';
  begin perform public.cielo_guardar_tienda(l, 'CM-003', '{"estado":"disponible"}'); raise exception 'el lector cambió algo';
  exception when insufficient_privilege then null; end;
end $$;

-- Enlace nuevo: el viejo deja de servir. Desactivar o quitar el rol cierra la puerta.
do $$
declare
  j text := (select llave from t_llaves where quien = 'juan');
  l text := (select llave from t_llaves where quien = 'luis');
  luis uuid := (select id from t_llaves where quien = 'luis');
  ana uuid := (select id from t_llaves where quien = 'ana');
  nueva text;
begin
  nueva := public.cielo_nuevo_enlace(j, luis) ->> 'llave';
  begin perform public.cielo_entrar(l); raise exception 'el enlace viejo sigue sirviendo';
  exception when invalid_authorization_specification then null; end;
  assert public.cielo_entrar(nueva) ->> 'nombre' = 'Luis', 'el nuevo sí';
  perform public.cielo_guardar_persona(j, jsonb_build_object('id', luis, 'activo', false));
  begin perform public.cielo_entrar(nueva); raise exception 'entró desactivado';
  exception when invalid_authorization_specification then null; end;
  assert not (select (x ->> 'tiene_enlace')::boolean from jsonb_array_elements(public.cielo_datos(j) -> 'personas') x
               where x ->> 'id' = luis::text), 'desactivado, sin enlace';
  perform public.cielo_guardar_persona(j, jsonb_build_object('id', ana, 'rol', null));
  begin perform public.cielo_entrar((select llave from t_llaves where quien = 'ana')); raise exception 'entró sin rol';
  exception when invalid_authorization_specification then null; end;
end $$;

-- Nunca se queda sin administrador; con otro admin, sí se puede quitar uno.
do $$
declare
  j text := (select llave from t_llaves where quien = 'juan');
  s text := (select llave from t_llaves where quien = 'sandy');
  juan uuid := (select id from t_llaves where quien = 'juan');
  sandy uuid := (select id from t_llaves where quien = 'sandy');
begin
  perform public.cielo_guardar_persona(j, jsonb_build_object('id', sandy, 'activo', false));
  begin perform public.cielo_guardar_persona(j, jsonb_build_object('id', juan, 'rol', 'editor'));
    raise exception 'se quitó el último admin';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo_guardar_persona(j, jsonb_build_object('id', juan, 'activo', false));
    raise exception 'se desactivó el último admin';
  exception when insufficient_privilege then null; end;
  assert public.cielo_entrar(j) ->> 'rol' = 'admin', 'Juan sigue siendo admin';
  assert (select count(*) from jsonb_array_elements(public.cielo_historial(j)) x where x ->> 'que' = 'persona') >= 5,
    'las altas y cambios de personas quedan anotados';
end $$;

reset role;

-- Nada de la app quedó abierto a anon por los permisos por omisión.
do $$ begin
  assert not has_table_privilege('anon', 'public.cielo_tiendas', 'select'), 'anon con select en cielo_tiendas';
  assert not has_table_privilege('anon', 'public.cielo_personas', 'select'), 'anon con select en cielo_personas';
  assert not has_table_privilege('anon', 'public.cielo_cambios', 'insert'), 'anon con insert en cielo_cambios';
  assert not has_function_privilege('anon', 'public.cielo__persona(text,text)', 'execute'), 'pieza interna abierta';
  assert has_function_privilege('anon', 'public.cielo_datos(text)', 'execute'), 'cielo_datos debe poder llamarse';
  assert (select count(*) from pg_proc where proname like 'cielo%' and prosecdef
           and not (proconfig @> array['search_path=""'])) = 0, 'toda función definer con search_path vacío';
  assert (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and c.relname not like 'cielo\_%'
             and c.relname <> 'cq_otra_app') = 0, 'no se creó nada fuera del prefijo';
end $$;
