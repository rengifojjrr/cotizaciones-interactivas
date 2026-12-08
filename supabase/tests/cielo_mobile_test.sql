-- Lo corre supabase/tests/cielo_mobile.sh después de aplicar las migraciones. Cada comprobación lanza un error si falla.
\set ON_ERROR_STOP 1

-- La semilla: 168 territorios, 15 cabeceras, 126 con oficina identificada, todo «sin confirmar» y «por visitar»;
-- 95 con el punto de una oficina de OpenStreetMap y el resto en el centro del municipio.
do $$ begin
  assert (select count(*) from public.cielo_tiendas) = 168, 'deben ser 168 locales';
  assert (select count(*) from public.cielo_tiendas where tipo = 'Provincial') = 15, '15 provinciales';
  assert (select count(*) from public.cielo_tiendas where tipo = 'Especial') = 1, '1 especial';
  assert (select count(*) from public.cielo_tiendas where identificada) = 126, '126 identificadas';
  assert (select count(*) from public.cielo_tiendas where estado <> 'sin_confirmar') = 0, 'todo sin confirmar';
  assert (select count(*) from public.cielo_tiendas where etapa <> 'por_visitar') = 0, 'todo por visitar';
  assert (select count(*) from public.cielo_tiendas where ubicacion = 'osm') = 95, '95 puntos de OSM';
  assert (select count(*) from public.cielo_tiendas where ubicacion = 'municipio') = 73, '73 en el municipio';
  assert (select count(*) from public.cielo_tiendas where ubicacion = 'osm'
           and ubicacion_detalle like 'Oficina de ETECSA en OpenStreetMap:%OSM %') = 95, 'cada punto dice de dónde sale';
  assert (select count(*) from public.cielo_tiendas where ubicacion = 'municipio' and ubicacion_detalle is not null) = 0,
    'sin detalle en los del municipio';
  assert (select count(*) from public.cq_otra_app) = 0, 'la tabla de otra app sigue ahí';
  assert (select public and file_size_limit = 3145728 from storage.buckets where id = 'cielo-fotos'), 'bucket de fotos';
  assert (select count(*) from storage.buckets) = 1, 'solo el bucket propio';
end $$;

create temp table t_llaves (quien text primary key, llave text, id uuid);
grant all on t_llaves to anon, service_role;

set role anon;

-- Desde fuera no se leen ni se escriben las tablas, ni se llaman las piezas internas ni las de fotos.
do $$ begin
  begin perform 1 from public.cielo_tiendas limit 1; raise exception 'anon leyó cielo_tiendas';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.cielo_personas limit 1; raise exception 'anon leyó cielo_personas';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.cielo_fotos limit 1; raise exception 'anon leyó cielo_fotos';
  exception when insufficient_privilege then null; end;
  begin insert into public.cielo_cambios (que, cambio) values ('tienda', '{}'); raise exception 'anon escribió';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo__llave_nueva(); raise exception 'anon llamó a una pieza interna';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo__persona('x', 'lector'); raise exception 'anon llamó a cielo__persona';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo__foto_alta('x', 'CM-001', 'CM-001/x.jpg', 'otra', 1); raise exception 'anon dio de alta una foto';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo__foto_baja('x', gen_random_uuid()); raise exception 'anon borró una foto';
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
  assert jsonb_array_length(d -> 'fotos') = 0, 'sin fotos';
  assert not (d -> 'personas' -> 0 ? 'llave_hash'), 'nunca sale el hash';
  begin perform public.cielo_datos('cm_llave-que-no-existe-xxxxxxxxxxxxxxx'); raise exception 'entró con una llave falsa';
  exception when invalid_authorization_specification then null; end;
  begin perform public.cielo_datos(null); raise exception 'entró sin llave';
  exception when invalid_authorization_specification then null; end;
end $$;

-- El admin da de alta a Sandy (admin), Ana (editora), Luis (lector), Pedro (encargado con enlace) y Marta (sin acceso).
do $$ declare j text := (select llave from t_llaves where quien = 'juan'); p jsonb; e jsonb; begin
  p := public.cielo_guardar_persona(j, '{"nombre":"Sandy","rol":"admin","telefono":"+1 305"}');
  e := public.cielo_nuevo_enlace(j, (p ->> 'id')::uuid);
  insert into t_llaves values ('sandy', e ->> 'llave', (p ->> 'id')::uuid);
  p := public.cielo_guardar_persona(j, '{"nombre":"Ana","rol":"editor","zona":"Occidente","notas":"prima de Sandy"}');
  e := public.cielo_nuevo_enlace(j, (p ->> 'id')::uuid);
  insert into t_llaves values ('ana', e ->> 'llave', (p ->> 'id')::uuid);
  p := public.cielo_guardar_persona(j, '{"nombre":"Luis","rol":"lector"}');
  e := public.cielo_nuevo_enlace(j, (p ->> 'id')::uuid);
  insert into t_llaves values ('luis', e ->> 'llave', (p ->> 'id')::uuid);
  p := public.cielo_guardar_persona(j, '{"nombre":"Pedro","rol":"encargado","zona":"Pinar del Río","telefono":"+53 5"}');
  e := public.cielo_nuevo_enlace(j, (p ->> 'id')::uuid);
  insert into t_llaves values ('pedro', e ->> 'llave', (p ->> 'id')::uuid);
  p := public.cielo_guardar_persona(j, '{"nombre":"Marta","zona":"Holguín"}');
  insert into t_llaves values ('marta', null, (p ->> 'id')::uuid);
  assert p ->> 'rol' is null, 'Marta no tiene acceso';
  begin perform public.cielo_nuevo_enlace(j, (p ->> 'id')::uuid); raise exception 'enlace para alguien sin rol';
  exception when invalid_parameter_value then null; end;
  begin perform public.cielo_guardar_persona(j, '{"nombre":"X","llave_hash":"\\x00"}'); raise exception 'aceptó un campo prohibido';
  exception when invalid_parameter_value then null; end;
  begin perform public.cielo_guardar_persona(j, '{"nombre":"X","rol":"jefe"}'); raise exception 'rol inventado';
  exception when check_violation then null; end;
end $$;

-- Solo el administrador ve las notas y el correo de las personas.
do $$ declare d jsonb; begin
  d := public.cielo_datos((select llave from t_llaves where quien = 'ana'));
  assert (select count(*) from jsonb_array_elements(d -> 'personas') x where x ? 'notas' or x ? 'correo') = 0,
    'la editora ve notas o correo';
  d := public.cielo_datos((select llave from t_llaves where quien = 'juan'));
  assert (select x ->> 'notas' from jsonb_array_elements(d -> 'personas') x where x ->> 'nombre' = 'Ana') = 'prima de Sandy',
    'el admin sí ve las notas';
end $$;

-- La editora asigna, cambia el estado y el avance; queda en el historial con el antes y el después.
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
  assert t ->> 'ubicacion' = 'osm', 'CM-001 tenía el punto de OSM';
  h := public.cielo_historial(a, 'CM-001');
  assert jsonb_array_length(h) = 1, 'un cambio en el historial';
  assert h -> 0 ->> 'quien' = 'Ana', 'lo hizo Ana';
  assert h -> 0 -> 'cambio' -> 'estado' ->> 'antes' = 'sin_confirmar'
     and h -> 0 -> 'cambio' -> 'estado' ->> 'despues' = 'reservada', 'antes y después del estado';
  -- Guardar lo mismo otra vez no ensucia el historial.
  perform public.cielo_guardar_tienda(a, 'CM-001', '{"estado":"reservada"}');
  assert jsonb_array_length(public.cielo_historial(a, 'CM-001')) = 1, 'sin cambios no se anota nada';
  -- El avance guarda el día en que llegó a cada etapa; al pasar a «visitado» pone la fecha si no había.
  t := public.cielo_guardar_tienda(a, 'CM-002', '{"etapa":"visitado"}');
  assert t -> 'etapa_fechas' ->> 'visitado' = to_char(current_date, 'YYYY-MM-DD'), 'fecha de la etapa';
  assert (t ->> 'visitada')::date = current_date, 'visitada puesta sola';
  t := public.cielo_guardar_tienda(a, 'CM-002', '{"etapa":"negociando"}');
  assert t -> 'etapa_fechas' ? 'visitado' and t -> 'etapa_fechas' ? 'negociando', 'se conservan las fechas';
  begin perform public.cielo_guardar_tienda(a, 'CM-002', '{"etapa":"vendido"}'); raise exception 'etapa inventada';
  exception when check_violation then null; end;
  -- Una oficina por identificar que se identifica, con el punto fijado a mano.
  t := public.cielo_guardar_tienda(a, 'CM-016', '{"nombre":"OC Consolación","direccion":"Calle Real 12","identificada":true,"lat":22.5,"lng":-83.51}');
  assert (t ->> 'identificada')::boolean and t ->> 'ubicacion' = 'mano' and t ->> 'ubicacion_detalle' is null,
    'identificada con punto a mano';
  -- Lo que no vale se rechaza entero.
  begin perform public.cielo_guardar_tienda(a, 'CM-003', '{"estado":"vendida"}'); raise exception 'estado inventado';
  exception when check_violation then null; end;
  begin perform public.cielo_guardar_tienda(a, 'CM-003', '{"provincia":"Miami"}'); raise exception 'campo no permitido';
  exception when invalid_parameter_value then null; end;
  begin perform public.cielo_guardar_tienda(a, 'CM-003', '{"ubicacion":"osm"}'); raise exception 'la ubicación la pone el servidor';
  exception when invalid_parameter_value then null; end;
  begin perform public.cielo_guardar_tienda(a, 'CM-003', '{"lat":40}'); raise exception 'punto fuera de Cuba';
  exception when check_violation then null; end;
  begin perform public.cielo_guardar_tienda(a, 'CM-003', '{"encargado":"00000000-0000-0000-0000-000000000000"}');
    raise exception 'encargado que no existe';
  exception when invalid_parameter_value then null; end;
  begin perform public.cielo_guardar_tienda(a, 'CM-999', '{"estado":"disponible"}'); raise exception 'local que no existe';
  exception when no_data_found then null; end;
  assert (select count(*) from jsonb_array_elements(public.cielo_datos(a) -> 'tiendas') x
           where x ->> 'id' = 'CM-003' and x ->> 'estado' = 'sin_confirmar') = 1, 'CM-003 sigue igual';
  -- La editora no administra personas ni enlaces.
  begin perform public.cielo_guardar_persona(a, '{"nombre":"Otro"}'); raise exception 'editora creó persona';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo_nuevo_enlace(a, pedro); raise exception 'editora creó enlace';
  exception when insufficient_privilege then null; end;
end $$;

-- El encargado toca solo lo suyo y no reparte.
do $$
declare
  p text := (select llave from t_llaves where quien = 'pedro');
  ana uuid := (select id from t_llaves where quien = 'ana');
  t jsonb;
begin
  t := public.cielo_guardar_tienda(p, 'CM-001', '{"etapa":"visitado","notas":"Local vacío, buen frente"}');
  assert t ->> 'etapa' = 'visitado' and (t ->> 'visitada')::date = '2026-12-10', 'Pedro avanza lo suyo (la fecha ya estaba)';
  t := public.cielo_guardar_tienda(p, 'CM-001', '{"lat":22.4181,"lng":-83.6941}');
  assert t ->> 'ubicacion' = 'mano' and t ->> 'ubicacion_detalle' is null, 'el punto confirmado en el sitio';
  begin perform public.cielo_guardar_tienda(p, 'CM-003', '{"notas":"x"}'); raise exception 'Pedro tocó un local ajeno';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo_guardar_tienda(p, 'CM-001', jsonb_build_object('encargado', ana));
    raise exception 'Pedro reasignó';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo_guardar_tienda(p, 'CM-001', '{"encargado":null}'); raise exception 'Pedro se lo quitó';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo_nueva_tienda(p, '{"provincia":"Holguín","municipio":"Moa","nombre":"X","direccion":"Y","lat":20.6,"lng":-74.9}');
    raise exception 'el encargado creó un local';
  exception when insufficient_privilege then null; end;
  assert jsonb_array_length(public.cielo_datos(p) -> 'tiendas') = 168, 'el encargado ve todo el mapa';
end $$;

-- Locales nuevos: los añade la editora, con el siguiente número.
do $$
declare
  a text := (select llave from t_llaves where quien = 'ana');
  marta uuid := (select id from t_llaves where quien = 'marta');
  t jsonb;
begin
  t := public.cielo_nueva_tienda(a, jsonb_build_object('provincia', 'Holguín', 'municipio', ' Moa ', 'nombre', 'Local del puerto',
         'direccion', 'Av. del Puerto 3', 'lat', 20.66, 'lng', -74.94, 'encargado', marta, 'notas', 'Lo vio Marta'));
  assert t ->> 'id' = 'CM-169' and t ->> 'tipo' = 'Adicional' and t ->> 'municipio' = 'Moa', 'CM-169 adicional';
  assert t ->> 'ubicacion' = 'mano' and (t ->> 'encargado')::uuid = marta and (t ->> 'identificada')::boolean, 'con su punto y encargada';
  t := public.cielo_nueva_tienda(a, '{"provincia":"Holguín","municipio":"Moa","nombre":"Otro","direccion":"Z","lat":20.65,"lng":-74.93}');
  assert t ->> 'id' = 'CM-170', 'el siguiente es CM-170';
  begin perform public.cielo_nueva_tienda(a, '{"provincia":"Florida","municipio":"Miami","nombre":"X","direccion":"Y","lat":22,"lng":-80}');
    raise exception 'provincia inventada';
  exception when invalid_parameter_value then null; end;
  begin perform public.cielo_nueva_tienda(a, '{"provincia":"Holguín","municipio":"Moa","nombre":"X","direccion":"Y","lat":22,"lng":-80,"estado":"disponible"}');
    raise exception 'campo no permitido al crear';
  exception when invalid_parameter_value then null; end;
  -- Solo la provincia y el municipio son obligatorios: lo demás se rellena luego.
  t := public.cielo_nueva_tienda(a, '{"provincia":"Holguín","municipio":"Moa","nombre":"","direccion":" "}');
  assert t ->> 'id' = 'CM-171' and t ->> 'nombre' = 'Local por identificar' and t ->> 'direccion' = 'Dirección por confirmar',
    'sin nombre ni dirección';
  assert not (t ->> 'identificada')::boolean and t ->> 'ubicacion' = 'municipio' and t ->> 'ubicacion_detalle' like '%municipio%',
    'sin punto queda en el centro del municipio';
  assert (select abs((x ->> 'lat')::float - (t ->> 'lat')::float) < 0.05 and abs((x ->> 'lng')::float - (t ->> 'lng')::float) < 0.05
            from jsonb_array_elements(public.cielo_datos(a) -> 'tiendas') x where x ->> 'id' = 'CM-135'),
    'cerca de la oficina de Moa';
  t := public.cielo_nueva_tienda(a, '{"provincia":"Granma","municipio":"Pueblo Nuevo","lat":20.3}');
  assert t ->> 'id' = 'CM-172' and t ->> 'ubicacion' = 'municipio' and t ->> 'ubicacion_detalle' like '%provincia%',
    'municipio nuevo y medio punto: el centro de la provincia';
  begin perform public.cielo_nueva_tienda(a, '{"provincia":"Holguín","municipio":"  "}'); raise exception 'sin municipio';
  exception when invalid_parameter_value then null; end;
  assert jsonb_array_length(public.cielo_datos(a) -> 'tiendas') = 172, 'ya son 172';
  assert (select count(*) from jsonb_array_elements(public.cielo_historial(a)) x where x -> 'cambio' ? 'alta'
           and x ->> 'tienda' like 'CM-1%') = 4, 'las altas quedan anotadas';
end $$;

-- Repartir de golpe: la editora le da Granma a Marta y luego a Pedro; por omisión no se toca lo que ya tiene alguien.
do $$
declare
  a text := (select llave from t_llaves where quien = 'ana');
  p text := (select llave from t_llaves where quien = 'pedro');
  l text := (select llave from t_llaves where quien = 'luis');
  pedro uuid := (select id from t_llaves where quien = 'pedro');
  marta uuid := (select id from t_llaves where quien = 'marta');
  granma text[];
  r jsonb;
begin
  select array_agg(x ->> 'id' order by x ->> 'id') into granma
    from jsonb_array_elements(public.cielo_datos(a) -> 'tiendas') x where x ->> 'provincia' = 'Granma';
  assert cardinality(granma) = 14, 'Granma: 13 del registro y el que se añadió';
  assert (select count(*) from jsonb_array_elements(public.cielo_historial(a)) x
           where x ->> 'tienda' = any (granma) and x -> 'cambio' ? 'encargado') = 0, 'nadie había repartido Granma';
  r := public.cielo_asignar(a, array['CM-139', 'CM-140'], marta);
  assert (r ->> 'asignados')::int = 2 and jsonb_array_length(r -> 'tiendas') = 2, 'dos para Marta';
  r := public.cielo_asignar(a, granma, pedro);
  assert (r ->> 'asignados')::int = 12, 'solo los libres';
  assert jsonb_array_length(r -> 'tiendas') = 14, 'devuelve todos los pedidos';
  assert (select count(*) from jsonb_array_elements(r -> 'tiendas') x where (x ->> 'encargado')::uuid = pedro) = 12, 'doce de Pedro';
  assert (select count(*) from jsonb_array_elements(r -> 'tiendas') x where (x ->> 'encargado')::uuid = marta) = 2,
    'Marta conserva los suyos';
  r := public.cielo_asignar(a, granma, pedro);
  assert (r ->> 'asignados')::int = 0, 'repetirlo no cambia nada';
  r := public.cielo_asignar(a, granma, pedro, false);
  assert (r ->> 'asignados')::int = 2, 'con «todos» se los quita a Marta';
  assert (select count(*) from jsonb_array_elements(r -> 'tiendas') x where (x ->> 'encargado')::uuid = pedro) = 14, 'Granma entera';
  assert (select count(*) from jsonb_array_elements(public.cielo_historial(a)) x
           where x ->> 'tienda' = any (granma) and x -> 'cambio' ? 'encargado') = 16, 'cada local cambiado queda en el historial';
  assert public.cielo_historial(a, 'CM-139') -> 0 -> 'cambio' -> 'encargado' ->> 'antes' = marta::text,
    'el historial dice a quién se le quitó';
  r := public.cielo_asignar(a, array['CM-139', 'CM-999'], null);
  assert (r ->> 'asignados')::int = 1 and r -> 'tiendas' -> 0 ->> 'encargado' is null,
    'quitar el encargado; un número que no existe se ignora';
  begin perform public.cielo_asignar(p, granma, pedro); raise exception 'el encargado repartió';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo_asignar(l, granma, pedro); raise exception 'el lector repartió';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo_asignar(a, '{}'::text[], pedro); raise exception 'lista vacía';
  exception when invalid_parameter_value then null; end;
  begin perform public.cielo_asignar(a, granma, '00000000-0000-0000-0000-000000000000'); raise exception 'persona inventada';
  exception when invalid_parameter_value then null; end;
  begin perform public.cielo_asignar('cm_llave-que-no-existe-xxxxxxxxxxxxxxx', granma, pedro); raise exception 'sin llave';
  exception when sqlstate '28000' then null; end;
end $$;

-- El lector solo mira.
do $$ declare l text := (select llave from t_llaves where quien = 'luis'); begin
  assert jsonb_array_length(public.cielo_datos(l) -> 'tiendas') = 172, 'el lector ve los locales';
  begin perform public.cielo_guardar_tienda(l, 'CM-003', '{"estado":"disponible"}'); raise exception 'el lector cambió algo';
  exception when insufficient_privilege then null; end;
end $$;

reset role;
set role service_role;

-- Fotos: las piezas que usa la función de borde (con la clave de servicio).
do $$
declare
  p text := (select llave from t_llaves where quien = 'pedro');
  a text := (select llave from t_llaves where quien = 'ana');
  l text := (select llave from t_llaves where quien = 'luis');
  f jsonb; f2 jsonb; ruta text;
begin
  assert public.cielo__foto_permiso(p, 'CM-001') ->> 'nombre' = 'Pedro', 'Pedro puede subir a lo suyo';
  begin perform public.cielo__foto_permiso(p, 'CM-003'); raise exception 'Pedro sube a un local ajeno';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo__foto_permiso(l, 'CM-001'); raise exception 'el lector sube fotos';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo__foto_permiso(p, 'CM-999'); raise exception 'foto de un local que no existe';
  exception when no_data_found then null; end;
  f := public.cielo__foto_alta(p, 'CM-001', 'CM-001/0b6f1c2e-6a4f-4f63-9d3e-1f2a3b4c5d6e.jpg', 'fachada', 120000);
  assert f ->> 'etiqueta' = 'fachada' and f ->> 'quien' = 'Pedro', 'foto anotada';
  f2 := public.cielo__foto_alta(a, 'CM-001', 'CM-001/1b6f1c2e-6a4f-4f63-9d3e-1f2a3b4c5d6e.webp', '', 90000);
  assert f2 ->> 'etiqueta' = 'otra', 'sin etiqueta = otra';
  begin perform public.cielo__foto_alta(p, 'CM-001', 'CM-003/2b6f1c2e-6a4f-4f63-9d3e-1f2a3b4c5d6e.jpg', 'otra', 1);
    raise exception 'ruta de otro local';
  exception when invalid_parameter_value then null; end;
  begin perform public.cielo__foto_alta(p, 'CM-001', 'CM-001/../../secreto.jpg', 'otra', 1); raise exception 'ruta rara';
  exception when check_violation then null; end;
  begin perform public.cielo__foto_alta(p, 'CM-001', 'CM-001/3b6f1c2e-6a4f-4f63-9d3e-1f2a3b4c5d6e.jpg', 'selfie', 1);
    raise exception 'etiqueta inventada';
  exception when check_violation then null; end;
  -- Pedro no borra la foto que subió Ana; Ana (editora) sí borra la de Pedro.
  begin perform public.cielo__foto_baja(p, (f2 ->> 'id')::uuid); raise exception 'Pedro borró una foto ajena';
  exception when insufficient_privilege then null; end;
  begin perform public.cielo__foto_baja(l, (f ->> 'id')::uuid); raise exception 'el lector borró';
  exception when insufficient_privilege then null; end;
  ruta := public.cielo__foto_baja(a, (f ->> 'id')::uuid);
  assert ruta = 'CM-001/0b6f1c2e-6a4f-4f63-9d3e-1f2a3b4c5d6e.jpg', 'devuelve la ruta para borrar el archivo';
  begin perform public.cielo__foto_baja(a, (f ->> 'id')::uuid); raise exception 'borró dos veces';
  exception when no_data_found then null; end;
end $$;

reset role;
set role anon;

do $$ declare a text := (select llave from t_llaves where quien = 'ana'); d jsonb; begin
  d := public.cielo_datos(a);
  assert jsonb_array_length(d -> 'fotos') = 1 and d -> 'fotos' -> 0 ->> 'tienda_id' = 'CM-001', 'queda una foto';
  assert (select count(*) from jsonb_array_elements(public.cielo_historial(a, 'CM-001')) x where x ->> 'que' = 'foto') = 3,
    'subidas y borrados de fotos en el historial';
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

-- Nunca se queda sin administrador.
do $$
declare
  j text := (select llave from t_llaves where quien = 'juan');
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
  assert not has_table_privilege('anon', 'public.cielo_fotos', 'select'), 'anon con select en cielo_fotos';
  assert not has_table_privilege('anon', 'public.cielo_cambios', 'insert'), 'anon con insert en cielo_cambios';
  assert not has_function_privilege('anon', 'public.cielo__persona(text,text)', 'execute'), 'pieza interna abierta';
  assert not has_function_privilege('authenticated', 'public.cielo__foto_alta(text,text,text,text,integer)', 'execute'),
    'alta de fotos abierta';
  assert has_function_privilege('service_role', 'public.cielo__foto_alta(text,text,text,text,integer)', 'execute'),
    'la función de borde debe poder dar de alta';
  assert has_function_privilege('anon', 'public.cielo_datos(text)', 'execute'), 'cielo_datos debe poder llamarse';
  assert has_function_privilege('anon', 'public.cielo_nueva_tienda(text,jsonb)', 'execute'), 'cielo_nueva_tienda';
  assert has_function_privilege('anon', 'public.cielo_asignar(text,text[],uuid,boolean)', 'execute'), 'cielo_asignar';
  assert (select count(*) from pg_proc where proname like 'cielo%' and prosecdef
           and not (proconfig @> array['search_path=""'])) = 0, 'toda función definer con search_path vacío';
  assert (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and c.relname not like 'cielo\_%'
             and c.relname <> 'cq_otra_app') = 0, 'no se creó nada fuera del prefijo';
end $$;
