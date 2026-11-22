# Manual de usuario: cambios pendientes

Lo que cambió en la app **después** de generar el manual
(`docs/manual/README.md` dice la versión y la fecha) y que el manual todavía no
recoge del todo. Sirve para que la próxima actualización del manual parta de
esta lista y no de cero.

## La regla

- Cada cambio que nota quien usa la app y que toca algo que el manual describe,
  o que el manual debería describir, añade aquí **su entrada en el mismo
  cambio** (CONTRIBUTING.md, «Ley de documentación»). Esto vale también para
  los arreglos que no tocan el texto del manual.
- La entrada dice qué cambió, qué capítulo afecta, qué falta en el manual y si
  ya se probó en la app.
- Un cambio que no afecta al manual también se anota, con «Manual: nada».
  Así queda claro que se revisó.
- Al actualizar el manual, se aplican las entradas probadas, se regeneran sus
  capítulos (`npm run manual`) y se mueven a «Ya en el manual» con la versión
  del manual que las recoge.

## Pendientes

Manual actual: **0.6.0-beta.2**, generado el 21 de noviembre de 2026.

| Cambio | Qué cambió | Capítulo | Qué falta en el manual | Probado en la app |
| --- | --- | --- | --- | --- |
| FIX-55 ([PR #176](https://github.com/shift3385/Pharos/pull/176)) | «Eliminar workspace» al final de «Miembros y roles», solo para un Test Manager de un workspace compartido. Pide confirmación y solo elimina un workspace sin proyectos | 20, «Trabajo en equipo» | El texto ya está: el rol Test Manager, «Si algo no sale» y «Consejos». Falta ejecutar el tour 20 para la captura del paso nuevo `eliminar-workspace` y regenerar el capítulo | En la web, sí (2026-11-22). En el escritorio, no: falta comprobar que la copia del equipo se borra sin el aviso «Ya no eres miembro» |
| FIX-54 ([PR #175](https://github.com/shift3385/Pharos/pull/175)) | El servidor crea su base de datos si no existe y, si no puede, dice cómo crearla a mano | — | Manual: nada. Es la instalación del servidor; está en README.md | Sí, contra el Postgres local (2026-11-21) |
| FIX-53 (en `local/app-completa`, sin PR) | Desinstalar con «eliminar los datos de la aplicación» lo elimina todo (sesión, claves de Windows, datos), con confirmación | 19, «Si algo sale mal»; 15, «Consejos» | Añadir que, para empezar de cero en un equipo, se desinstala con esa casilla marcada, y que el desinstalador que corre es el de la versión instalada: el arreglo vale desde la versión que lo lleva. La guía de la beta ya lo cubre | Pendiente: ROADMAP dice «probar el instalador a mano» |

## Ya en el manual

Ninguna entrada todavía.
