---
section: Corregido
---

- **El servidor crea su base de datos si no existe.** Antes, si `pharos_db` no existía, el servidor no arrancaba y había que crearla a mano. Ahora la crea al arrancar, junto con sus tablas, y lo dice en el registro: para dejar un servidor local limpio basta con borrar la base y arrancarlo de nuevo. Si no tiene permiso para crearla, se detiene con el comando `psql` y los pasos en pgAdmin para crearla a mano.
