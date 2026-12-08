# Cielo Mobile · mapa, reparto y avance de los locales

Página: `https://rengifojjrr.github.io/cotizaciones-interactivas/cielo-mobile/`

Parte del boceto que hizo Sandy (7/12/2026) y lo vuelve usable por todo el equipo: los cambios ya no quedan en un solo
navegador, sino en el Supabase del proyecto (`vajbsfgojtunamhrzrpf`), con historial de quién cambió qué.

## Qué hace

- **Mapa** (Leaflet + OpenStreetMap, sin clave) con los 168 territorios del registro y los que añada el equipo.
  Borde negro = punto confirmado en el sitio; cuadrado claro = centro del municipio; el resto, la oficina de ETECSA
  que aparece en OpenStreetMap (95 puntos, con el porqué y el enlace en cada local). Con 120 puntos o menos en la
  lista, cada punto lleva su número y se dibuja la ruta.
- **Filtros**: buscar, provincia, municipio, disponibilidad, avance, encargado, tipo, identificada, punto, fotos,
  «le falta…», «cerca de mí» (radio) y «solo lo que se ve en el mapa». Orden por número, lugar, avance, último
  cambio, distancia o **ruta** (vecino más cercano + 2-opt, desde tu posición o desde el oeste). Cambios en bloque
  sobre la lista filtrada (encargado, disponibilidad, avance).
- **Avance** por local: por visitar → visitado → negociando → firmado → abierto, con la fecha en que llegó a cada paso.
- **Fotos** de la visita (fachada, interior, entorno, documento, otra), reducidas en el teléfono a 1600 px.
- **Reparto e informes**: resumen por persona y por provincia; por cada persona, su informe (para imprimir o guardar
  como PDF, con mapa y casillas de «por hacer»), el texto listo para WhatsApp y su Excel. También el informe de todo
  el reparto.
- **Repartir** (editor o administrador): a una persona, de una vez, una región (Occidente, Centro, Oriente), varias
  provincias o solo algunos municipios. Por omisión solo los locales sin encargado; con «Todos» también se los quita a
  quien los tenga (y lo pregunta). Se abre desde la cabecera, desde cada persona del equipo («Repartir») y desde cada
  provincia en «Reparto e informes». Si la persona tiene escrita su zona («Oriente», «Granma y Holguín»), un clic la marca.
  Cada local cambiado queda en el historial.
- **Nada obligatorio salvo lo mínimo**: de una persona solo el nombre; de un local nuevo, la provincia y el municipio
  (sin punto queda en el centro de su municipio; sin nombre, «Local por identificar»; sin dirección, «Dirección por
  confirmar»). Lo demás se rellena luego.
- **Añadir local**: uno que no está en la lista recibe el siguiente `CM-` (tipo «Adicional»), con punto del GPS,
  elegido en el mapa o sin punto.
- **Sin señal**: la página y los datos quedan en el teléfono; los cambios y las fotos esperan en una cola y salen solos
  al volver la señal. «Mapa ligero» cambia las teselas por el contorno de Cuba. Se puede instalar en la pantalla de
  inicio (la primera vez hay que abrir el enlace personal dentro de la app instalada).

## Acceso y roles

No usa `auth.users`. Cada persona entra con su enlace personal (`…/cielo-mobile/#k=cm_…`); en la base solo queda el
sha256 de la llave. Desactivar a alguien o quitarle el acceso anula su enlace al momento.

| Rol | Puede |
|---|---|
| Administrador | todo, más personas y enlaces |
| Puede editar | asignar, cambiar cualquier local, añadir locales, borrar fotos |
| Encargado | ve todo; cambia y sube fotos solo en sus locales (no los reasigna ni añade) |
| Solo mira | ve todo y descarga |

Con la base sin personas, la página ofrece «Crear administrador» una sola vez.

## Piezas

- **Datos** (`public.cielo_*`): `cielo_tiendas`, `cielo_personas`, `cielo_fotos`, `cielo_cambios` (historial). Todo
  pasa por funciones `security definer` con la llave; las tablas no se leen directo. Migraciones:
  `supabase/migrations/20261208*_cielo_mobile*.sql` (estructura, los 168 locales, los 95 puntos de OSM y
  `…150000_cielo_mobile_repartir.sql`: `cielo_asignar` y el alta con lo mínimo).
- **Fotos**: bucket público `cielo-fotos` (lectura) y función de borde `cielo-fotos`
  (`supabase/functions/cielo-fotos/index.ts`), la única que escribe en él, con la llave de servicio, tras comprobar
  la llave y el permiso en la base.
- **Página**: `index.html`, `app.js` (pantalla, mapa, local), `reparto.js` (reparto, informes, Excel, personas,
  añadir local), `red.js` (conexión, cola sin señal), `sw.js` (guardado en el teléfono; subir `VERSION` en cada cambio
  de la página).

## Pruebas (nunca contra Supabase)

```bash
bash supabase/tests/cielo_mobile.sh                 # Postgres.app local: migraciones dos veces + permisos y reglas
node --test supabase/tests/cielo_fotos.test.mjs     # la función de fotos con un Supabase falso
```

Supabase compartido: todo lleva el prefijo `cielo_` (tablas, funciones, bucket y función de borde) y no toca nada de
otra app (ver CLAUDE.md). Puntos de OpenStreetMap © OpenStreetMap contributors (ODbL).
