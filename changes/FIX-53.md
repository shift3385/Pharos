---
section: Corregido
---

- **Desinstalar con «eliminar los datos de la aplicación» ya lo elimina todo.** Antes quedaban en el equipo la sesión iniciada y las claves que Pharos guarda en el Administrador de credenciales de Windows (base de datos, IA y línea de comandos), así que al volver a instalar la app abría con la sesión anterior. Ahora, con la casilla marcada, se eliminan la base de datos local y sus copias, la sesión, esas claves, la configuración de la línea de comandos, los registros y la caché.
- **Antes de eliminar los datos, el desinstalador lo confirma.** Si la desinstalación es parte de instalar una versión sobre otra, el aviso dice que los datos existentes no se conservarán. Con «No» se cancela la desinstalación y no se toca nada.
