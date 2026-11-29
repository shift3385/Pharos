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
- La entrada dice qué cambió, qué capítulo afecta, **qué capítulos dependen de
  él**, qué falta en el manual y si ya se probó en la app.
- Un cambio que no afecta al manual también se anota, con «Manual: nada».
  Así queda claro que se revisó.

## El árbol de dependencias entre capítulos

El manual es una sola historia: Liomar prueba Pharos con su proyecto «Pharos»,
y Jorge y el «Administrador» aparecen en los capítulos de equipo y de
administración. Cada capítulo crea datos que los siguientes usan. Por ejemplo,
el 20 crea «Equipo QA» y el 21 conecta sus integraciones a ese workspace. Si
un cambio toca lo que un capítulo crea, también puede cambiar lo que
encuentran los capítulos que dependen de él.

Ese árbol ya existe en el código de los tours (`e2e/tours/manifest.ts`):
`PREREQUISITES` dice qué datos crea cada capítulo (`madeBy`) y sobre qué se
construyen (`after`), y `CHAPTERS` dice qué datos lee cada uno (`uses`). No se
mantiene a mano: lo calcula este comando.

```powershell
npm run manual:impact -- 20
```

El comando da el capítulo, todos los que dependen de él y el comando
`npm run manual -- --spec …` que vuelve a recorrer esos tours. Para el 20, el
resultado es el 20 y el 21.

**Al actualizar el manual**, por cada entrada probada:

1. Se actualiza su capítulo.
2. Se revisa cada capítulo que depende de él. Si el cambio altera lo que ese
   capítulo encuentra o muestra, también se actualiza, siempre dentro de la
   misma historia (mismas personas, mismo proyecto y datos con sentido).
3. Se vuelven a recorrer los tours de todos ellos con el comando que da
   `manual:impact`, y se regeneran sus capítulos.
4. La entrada pasa a «Ya en el manual», con la versión del manual que la
   recoge.

## Pendientes

Manual actual: **0.6.0-beta.2**, generado el 22 de noviembre de 2026 (capítulos 20 y 21; el resto, del 21 de noviembre).

| Cambio | Qué cambió | Capítulo | Dependen de él (`manual:impact`) | Qué falta en el manual | Probado en la app |
| --- | --- | --- | --- | --- | --- |
| FIX-54 ([PR #175](https://github.com/shift3385/Pharos/pull/175)) | El servidor crea su base de datos si no existe y, si no puede, dice cómo crearla a mano | — | — | Manual: nada. Es la instalación del servidor; está en README.md | Sí, contra el Postgres local (2026-11-21) |
| FIX-53 ([PR #186](https://github.com/shift3385/Pharos/pull/186)) | Desinstalar con «eliminar los datos de la aplicación» lo elimina todo (sesión, claves de Windows, datos), con confirmación | 19, «Si algo sale mal»; 15, «Consejos» | Ninguno: nadie usa datos del 15 ni del 19 | Añadir que, para empezar de cero en un equipo, se desinstala con esa casilla marcada, y que el desinstalador que corre es el de la versión instalada: el arreglo vale desde la versión que lo lleva. La guía de la beta ya lo cubre | Pendiente: ROADMAP dice «probar el instalador a mano» |
| NC-191 ([PR #184](https://github.com/shift3385/Pharos/pull/184)) | «Descargar .txt» de los códigos de recuperación avisa «Guardado en …» con la ruta del archivo | 1, «Acceso y cuenta»: los pasos de los códigos al registrarse y al generar otros en «Mi perfil» | Ninguno: el aviso no cambia datos que usen otros capítulos, aunque `manual:impact -- 1` los lista todos | Opcional: en el pie del paso «Guardar los códigos de recuperación», decir que Pharos avisa de dónde guardó el .txt. La captura no cambia: el tour no pulsa «Descargar .txt» | Test de componente, sí. En la app, no todavía |
| FIX-57 ([PR #181](https://github.com/shift3385/Pharos/pull/181)) | «Nuevo proyecto» crea el proyecto en el workspace seleccionado (desactivado, con el motivo, si no eres Test Manager de él); «Compartir con un workspace…» también en «Ajustes › Workspace», y sincroniza y reintenta solo | 4 (Proyectos), 20 (Equipo): texto actualizado | 4: casi todos (`manual:impact -- 4`); 20: 21 | Capturas: nada (los tours van en «Personal» con una cuenta) | Pruebas de Rust, servidor y vitest; falta probarlo con dos cuentas |
| FIX-58 ([PR #180](https://github.com/shift3385/Pharos/pull/180)) | «Mi perfil» sin la etiqueta «Revisión» y «Guardar» solo con cambios; «Otro» en violeta en Inicio y en el progreso de runs y ciclos | 1 (Acceso y cuenta), 3 (Inicio) | `manual:impact -- 1` y `-- 3` | Repetir capturas de los capítulos 1, 3, 9, 10 y 11 (colores y perfil) | Pruebas de vitest y Rust; falta verlo en la app |
| FIX-56 ([PR #182](https://github.com/shift3385/Pharos/pull/182)) | Recuperar el acceso: pista más clara y, si la contraseña nueva es igual a la actual, el código no se gasta; espera progresiva tras fallos seguidos (3 → 30 s, 6 → 1 min, 9 → 3 min, 12 → 5 min, luego 15 min) al entrar y al recuperar; tokens personales «Sin caducidad» con aviso | 1 (Acceso y cuenta), 21 (Integraciones): texto actualizado y regenerados | `manual:impact -- 1` y `-- 21` | Capturas: ninguna nueva (ningún tour provoca los fallos ni crea un token sin caducidad) | Pruebas de servidor y vitest; falta probarlo en la app |
| FIX-59 ([PR #183](https://github.com/shift3385/Pharos/pull/183)) | «Invitar»: campo «Nombre o correo» con sugerencias de cuentas del servidor; varias personas a la vez; quien tiene cuenta acepta o rechaza desde la campana sin código, y quien no la tiene recibe su propio código con «Copiar»; estado «Rechazada» en «Invitaciones pendientes» | 20 (Equipo): texto actualizado | `manual:impact -- 20` (21) | Repetir las capturas del capítulo 20 (diálogo «Invitar», aviso con «Aceptar»/«Rechazar») y regenerar 20-equipo.md | Pruebas de servidor, vitest y Rust; falta probarlo con tres cuentas |

## Ya en el manual

| Cambio | Capítulos actualizados | Manual | Notas |
| --- | --- | --- | --- |
| FIX-55, «Eliminar workspace» | 20 (paso nuevo 20.24, «Eliminar un workspace compartido», con su captura; texto del rol Test Manager, «Si algo no sale» y «Consejos»). 21 recorrido de nuevo: no cambió su texto, solo capturas con códigos y fechas de esta ejecución | 0.6.0-beta.2, regenerado el 22 de noviembre de 2026 | Los tours 20 y 21 pasaron en la app de escritorio (38 pasos). Las fechas de esos capítulos son las de la ejecución (22 nov). Falta probar a mano en el escritorio el borrado completo: la copia del equipo se borra sin el aviso «Ya no eres miembro» |
