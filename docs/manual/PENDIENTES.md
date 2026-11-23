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

Manual actual: **0.6.0-beta.2**, generado el 21 de noviembre de 2026.

| Cambio | Qué cambió | Capítulo | Dependen de él (`manual:impact`) | Qué falta en el manual | Probado en la app |
| --- | --- | --- | --- | --- | --- |
| FIX-55 ([PR #176](https://github.com/shift3385/Pharos/pull/176)) | «Eliminar workspace» al final de «Miembros y roles», solo para un Test Manager de un workspace compartido. Pide confirmación y solo elimina un workspace sin proyectos | 20, «Trabajo en equipo» | 21, «Integraciones»: usa «Equipo QA». El paso nuevo cancela el borrado, así que «Equipo QA» sigue existiendo y el 21 no cambia; basta con volver a recorrerlo | El texto ya está: el rol Test Manager, «Si algo no sale» y «Consejos». Falta recorrer los tours 20 y 21, tomar la captura del paso nuevo `eliminar-workspace` y regenerar el capítulo 20 | En la web, sí (2026-11-22). En el escritorio, no: falta comprobar que la copia del equipo se borra sin el aviso «Ya no eres miembro» |
| FIX-54 ([PR #175](https://github.com/shift3385/Pharos/pull/175)) | El servidor crea su base de datos si no existe y, si no puede, dice cómo crearla a mano | — | — | Manual: nada. Es la instalación del servidor; está en README.md | Sí, contra el Postgres local (2026-11-21) |
| FIX-53 (en `local/app-completa`, sin PR) | Desinstalar con «eliminar los datos de la aplicación» lo elimina todo (sesión, claves de Windows, datos), con confirmación | 19, «Si algo sale mal»; 15, «Consejos» | Ninguno: nadie usa datos del 15 ni del 19 | Añadir que, para empezar de cero en un equipo, se desinstala con esa casilla marcada, y que el desinstalador que corre es el de la versión instalada: el arreglo vale desde la versión que lo lleva. La guía de la beta ya lo cubre | Pendiente: ROADMAP dice «probar el instalador a mano» |
| NC-191 (rama `fix/nc-191-descarga-codigos`) | «Descargar .txt» de los códigos de recuperación avisa «Guardado en …» con la ruta del archivo | 1, «Acceso y cuenta»: los pasos de los códigos al registrarse y al generar otros en «Mi perfil» | Ninguno: el aviso no cambia datos que usen otros capítulos, aunque `manual:impact -- 1` los lista todos | Opcional: en el pie del paso «Guardar los códigos de recuperación», decir que Pharos avisa de dónde guardó el .txt. La captura no cambia: el tour no pulsa «Descargar .txt» | Test de componente, sí. En la app, no todavía |

## Ya en el manual

Ninguna entrada todavía.
