# Cielo Mobile · mapa y asignación de locales

Página: `https://rengifojjrr.github.io/cotizaciones-interactivas/cielo-mobile/`

Parte del boceto que hizo Sandy (7/12/2026) y lo vuelve usable por todo el equipo: los cambios ya no quedan en un solo
navegador, sino en el Supabase del proyecto (`vajbsfgojtunamhrzrpf`), con historial de quién cambió qué.

- **Datos**: `public.cielo_tiendas` (los 168 territorios del registro), `public.cielo_personas` (encargados y quién
  entra) y `public.cielo_cambios` (historial). Migraciones en `supabase/migrations/2026120813*_cielo_mobile*.sql`.
- **Acceso**: no usa `auth.users`. Cada persona entra con su enlace personal (`…/cielo-mobile/#k=cm_…`); en la base
  solo queda el sha256 de la llave. Roles: administrador (personas y enlaces), puede editar (asignar, estados,
  notas, punto exacto) y solo mira. Desactivar a alguien o quitarle el acceso anula su enlace al momento.
- **Primer uso**: con la base vacía de personas, la página ofrece «Crear administrador» una sola vez.
- **Mapa**: Leaflet + OpenStreetMap (sin clave). Los puntos son la referencia del municipio hasta que alguien fija
  el punto exacto del local.
- **Prueba** (Postgres.app local, nunca contra Supabase): `bash supabase/tests/cielo_mobile.sh`
- Supabase compartido: todo lleva el prefijo `cielo_` y no toca nada de otra app (ver CLAUDE.md).
