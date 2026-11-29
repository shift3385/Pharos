# ADR-0042 · Revisión de los workspaces compartidos frente al sync de 0.4 (TEN-01, SYNC-07, SYNC-04b)

- **Estado:** Aceptado (decisión del usuario, 2026-11-17: «Sí, apruebo»,
  el borrador y las siete recomendaciones del plan de la pista W). Revisa
  [ADR-0019](0019-diseno-workspaces-compartidos.md), que pedía revisarse «al
  planificar SYNC-07». Mantiene su decisión (modelo A) y cambia el cómo en los
  puntos marcados **[cambia]**.
- **Ya decidido por el usuario (2026-11-17):** modelo A (un rol por
  workspace; un proyecto se comparte moviéndolo) y **sin RLS de Postgres en
  0.5.0**: el aislamiento se prueba con tests.

## Contexto: qué ha cambiado desde ADR-0019

El sync de 0.2–0.4 añadió piezas que el boceto de 2026-10-28 no conocía:

- **Puerta por funcionalidades.** VERSIONING §6.5 ya no distingue clientes
  por un número de protocolo, sino por la cabecera `x-pharos-sync-features`
  (`stable-steps`, `runs`, `cycles`, `defects`…) y por `features` en las
  respuestas. Un `protocol: 2` en el cuerpo sería un segundo mecanismo para lo
  mismo.
- **La web escribe en `documents`** (EJE-06, AUD-01b): `domain.store.ts`,
  `audit.store.ts` y `key_blocks` filtran por `user_id`, igual que el sync.
  La web escribe `workspaceId: "local"` en cada documento
  (`domain.service.ts`).
- **El `workspaceId` de las cargas no significa nada hoy.** El escritorio
  manda el UUID aleatorio de su «My workspace» (`ensure_workspace`), distinto
  en cada equipo, y la web manda `"local"`. Al aplicar un pull, el escritorio
  lo ignora y escribe en su propio workspace (`apply_page`).
- **La cadena de auditoría** hashea `chainWorkspaceId` pero no la ubicación
  (`workspaceId`, fuera de la cabecera: `audit.chain.ts::header`). Mover o
  reasignar la ubicación de un evento no rompe la cadena.
- **`documents_seq` es una secuencia global**, y el orden de visibilidad lo
  garantiza el candado por usuario (`LOCK_USER_SQL`).
- **En el escritorio, la visibilidad y los permisos son «dueño del
  proyecto»:** `project::owns` (48 llamadas) y `oplog::owner_of` (que firma
  cada fila del oplog con el dueño, FIX-07).

## Decisión

### 1. Modelo (sin cambios de fondo)

- Tipos `personal` (uno por usuario, no admite miembros), `shared` y `local`
  (solo en el equipo; nunca viaja).
- Roles por workspace: `test_manager`, `test_analyst`,
  `automation_engineer`, `product_owner`, `viewer`, con la tabla de permisos
  de ADR-0019.
  - **[precisión]** El «auditor» del criterio de salida de 0.5.0 es el rol
    `viewer`. La UI lo llama «Viewer (solo lectura)».
  - **[precisión]** Un workspace siempre tiene al menos un Test Manager: el
    servidor rechaza quitar o degradar al último.
- **[cambia] Una sola fuente para la matriz de permisos:**
  `src/shared/contracts/workspace-roles.json`, con capacidades con nombre
  (`members.manage`, `case.edit`, `case.approve`, …). La leen el servidor, el
  cliente TS y Rust (`include_str!`), y un test de paridad lo comprueba. Es la
  API de roles para las pistas C y K (§8).

### 2. Protocolo: funcionalidad `workspaces`, no `protocol: 2` **[cambia]**

- El cliente 0.5 anuncia `workspaces` en `x-pharos-sync-features`, y el
  servidor 0.5 la lista en `features`. No hay campo `protocol` en el cuerpo.
- Rutas nuevas, que exigen sesión, versión soportada y `workspaces`:
  - `GET /workspaces`: pertenencias, roles y miembros visibles;
  - `POST /workspaces`, `PATCH /workspaces/:id` (nombre),
    `DELETE /workspaces/:id` (solo un `shared` sin proyectos vivos);
  - `POST /workspaces/:id/invitations`, `DELETE …/invitations/:inv`,
    `POST /invitations/accept` con `{ code }`;
  - `PATCH /workspaces/:id/members/:user` (rol), `DELETE …/members/:user`
    (quitar, o salir uno mismo);
  - `POST /workspaces/:id/move-project` con `{ projectId }`.
- El sync existente toma el workspace de la petición:
  - `POST /sync/push` lleva `workspaceId` en el cuerpo;
  - `GET /sync/pull?workspace=<id>&since=<seq>`: un cursor por workspace;
  - `POST /sync/key-blocks` lleva `workspaceId`.
- **Respuesta del push:** añade
  `rejected: [{ entity, entityId, reason, workspaceId? }]`. Un delta
  rechazado no escribe nada. `reason` es:
  - `forbidden`: el rol no lo permite;
  - `moved`: la entidad vive en otro workspace del usuario, cuyo id se
    devuelve;
  - `not_found`: vive en un workspace al que el usuario no pertenece. No se
    dice cuál.
- **Baja o workspace borrado:** `403 workspace_revoked` en push, pull y
  key-blocks de ese workspace.
- **Escritorio 0.5 con un servidor 0.4** (sin `workspaces` en `features`):
  sigue con el sync de hoy, un solo workspace y sin UI de miembros, y avisa
  «Este servidor no admite workspaces compartidos».

### 3. Una app 0.4 frente a un servidor 0.5: solo lectura **[cambia]**

- **Push:** sin `workspaces`, todo push recibe
  `426 read_only_client_version` antes de leer o escribir nada (VERSIONING
  §6.5). La razón no es solo la forma de los datos: una 0.4 no sabe de roles,
  y si pudiera enviar, un Viewer editaría.
- **Pull:** sin `workspace=`, el servidor devuelve la unión de los
  workspaces activos del usuario, ordenada por el `seq` global, con un cursor
  único (el que la 0.4 ya tiene). Para no saltarse un `seq`, la lectura toma
  en modo compartido el candado de cada uno de esos workspaces
  (`pg_advisory_xact_lock_shared`), y los escritores lo toman en exclusivo.
  - **Lo que ve.** Una 0.4 aplica en su único workspace local y filtra por
    `owner_id`. Por eso sigue viendo, en solo lectura y con las ediciones de
    sus compañeros, los proyectos que ella creó, aunque ya estén en un
    workspace compartido. Los proyectos creados por otros llegan, pero no
    los muestra hasta actualizar.
  - **Lápidas de traslado.** No se le envían: ve el proyecto movido como
    sigue, no como borrado. Se marcan con `payload.movedTo`.
  - **Auditoría.** Solo recibe eventos de auditoría de workspaces donde es
    Test Manager.
- **Límite conocido** (como en 0.2): una 0.4 con cambios pendientes se queda
  en el push con el 426 y no recibe novedades hasta actualizar. Nada se
  pierde: al actualizar, sus cambios se envían al workspace que les toque.
- `acceptedMinors` ya admite 0.4 y 0.5; no cambia.

### 4. Servidor: `documents` por workspace (migración 0019)

Todo en una transacción, en este orden:

1. Se crean `workspaces`, `workspace_members` y `workspace_invitations` como
   en ADR-0019. **[precisión]** La invitación guarda el hash SHA-256 de un
   código de 128 bits. Caduca a los 7 días, sirve una sola vez y se puede
   revocar.
2. Se crea un workspace `personal` **por cada usuario**, aunque no tenga
   documentos (así el registro no necesita un caso aparte). Cada usuario es
   su `test_manager`. A partir de aquí, el registro crea el personal en la
   misma transacción que el usuario.
3. **[cambia]** `documents.user_id` se renombra a `author_user_id`, pasa a
   admitir nulos y pierde el `ON DELETE CASCADE`: borrar una cuenta ya no
   puede borrar datos compartidos. Se añade `workspace_id`, que se rellena
   con el personal de `author_user_id`.
4. Se reescribe `payload.workspaceId` al personal con `jsonb_set`, también en
   los documentos `append_only`, porque la ubicación queda fuera de su
   contenido (`LOCATION_KEYS`) y del hash de la cadena. Hoy guarda el UUID
   aleatorio de cada equipo o `"local"` de la web. Se queda tal cual
   `chainWorkspaceId`, que es la identidad de una cadena ya hasheada.
5. Nueva clave primaria `(workspace_id, entity, entity_id)`. Los índices
   `documents_pull_idx`, `documents_project_idx` y `documents_key_idx` se
   recrean con `workspace_id` en lugar de `user_id`. Se añade
   `documents_entity_idx (entity, entity_id)` para la regla `moved` y
   `not_found` del §2.
6. **[cambia]** `key_blocks.owner_id` pasa a `workspace_id`: el del proyecto.
   Puede pedir bloques cualquier miembro con un rol que cree esa clase de
   clave.
7. **[cambia]** `audit_chain_heads` añade `workspace_id`. La cadena web pasa
   a ser una por `(usuario, workspace)` con
   `chainWorkspaceId = <workspace_id>`. La cadena `"web"` anterior se queda
   cerrada como está, en el personal, y sigue siendo verificable.
8. `LOCK_USER_SQL` pasa a `LOCK_WORKSPACE_SQL`. El candado se toma por
   workspace, y `move-project` toma los dos en orden de id, para no
   bloquearse.

**Cómo se comprueba la migración.** Con una clave primaria por usuario, el
paso a `(personal(user), entity, entity_id)` es una biyección, así que no
puede haber colisiones. El test de la migración lo comprueba con datos reales
de un servidor 0.4.

**El repositorio, la web y la auditoría** reciben un
`WorkspaceCtx { userId, workspaceId, role }` en lugar de `userId`.
`workspace_id` va en cada consulta, como pide ADR-0019. Las rutas de la web
resuelven el workspace del proyecto de la ruta, y para crear un proyecto se
indica el workspace.

### 5. Mover un proyecto (`move-project`) **[precisión]**

- **Quién puede:** quien sea Test Manager en el origen y en el destino. En la
  práctica, del personal propio a un compartido que administra.
- **Qué hace,** en una transacción:
  1. reescribe `workspace_id` y `payload.workspaceId` del proyecto y de todo
     lo que cuelga de él (`PROJECT_CHILDREN`, más revisiones de caso,
     eventos de auditoría con ese `projectId` y adjuntos), con un `seq`
     nuevo;
  2. deja en el origen una lápida por documento movido, con
     `payload.movedTo = <destino>`;
  3. mueve `key_blocks`;
  4. copia los blobs de `(origen, sha256)` a `(destino, sha256)` (§7);
  5. escribe un evento de auditoría `move` en ambos workspaces.
- **Clientes 0.5:** al recibir la lápida de traslado no borran nada.
  Esperan el documento del destino, que les llega con su propio cursor y
  cambia la ubicación local.
- **Ediciones en vuelo:** un push al origen de algo ya movido recibe
  `moved`. El cliente cambia la fila de ubicación y la reenvía al destino.

### 6. Escritorio (migración local 0040)

- `workspaces` añade `kind` (`local | personal | shared`), `server_user_id`
  (la cuenta del servidor a la que pertenece la copia), `my_role` (caché; la
  autoridad es el servidor) y `revoked_at`. Hay una tabla espejo
  `workspace_members` (solo lectura), y `oplog.workspace_id`. El cursor pasa
  a `cursor:<user>:<workspace>`.
- **[cambia] La visibilidad deja de ser «dueño del proyecto»:**
  - en un workspace `personal` o `shared`, ve quien es miembro, según
    `workspace_members`;
  - en el `local`, sigue mandando `owner_id`, como hoy y con FIX-07.

  `project::owns` pasa a `access::require(conn, user, project_id, cap)`, y
  `oplog::owner_of` pasa a `workspace_of`. La fila del oplog la firma quien
  hace el cambio, no el dueño del proyecto: en un workspace compartido, el
  dueño del proyecto es otro.
- **Una sola comprobación de rol antes de escribir:** en `journal::record`,
  por donde pasa todo cambio (oplog y auditoría), con la capacidad derivada
  de `(entidad, op)`. La UI desactiva lo que el rol no permite, con un
  `title` que lo explica. Un delta rechazado por el servidor (rol cambiado
  sin conexión) va al panel de conflictos como «Rechazado por permisos», con
  «Descartar».
- **[cambia] Primer sync con `workspaces`,** con copia SEC-06 antes:
  1. Para cada cuenta del equipo, sus filas del workspace `local`
     (`owner_id` = cuenta) pasan al personal de esa cuenta, que da
     `GET /workspaces`. Así se respeta FIX-07 cuando dos cuentas comparten
     equipo.
  2. Los cursores vuelven a 0, y ese primer ciclo hace **pull antes que
     push** en todos los workspaces del usuario. El pull reubica en su
     workspace compartido lo que ya se movió en el servidor.
  3. Se envían los pendientes. Como `build_pending` construye la carga desde
     la fila actual, ya llevan el `workspaceId` correcto.
  4. **«Sin acceso».** Un proyecto que el servidor conocía (`sync_base`) y
     que no llegó en ningún workspace se marca «Sin acceso en el servidor»:
     solo lectura, se puede exportar o borrar y nunca se envía. Es lo que le
     pasa a una 0.4 a la que quitaron de un workspace antes de actualizar.

  Si no hay servidor, el workspace sigue siendo `local`.
- **Baja** (`workspace_revoked`): aviso «Ya no eres miembro de «X»; su copia
  en este equipo se eliminará» y, al aceptarlo, se borra la copia local y sus
  pendientes (decisión 2 de ADR-0019). La tarjeta permite exportar antes.

### 7. SYNC-04b: plantillas y adjuntos por hash (migraciones 0020 y 0046)

- **Servidor (0020):** `blobs (workspace_id, sha256, size, mime, storage_key,
  uploaded_by, uploaded_at, PK (workspace_id, sha256))`, como en ADR-0014.
  - **Almacén:** en disco, en `BLOB_DIR` (por defecto `server/data/blobs`).
    S3 o MinIO quedan detrás de una interfaz `BlobStore`. El cifrado en
    reposo depende del volumen (decisión 2 de ADR-0014) y queda documentado
    en la guía de despliegue de la pista D.
  - **Endpoints:** `POST /blobs/missing`, `PUT /blobs/:sha256` (el servidor
    verifica el hash y aplica el límite de 200 MB) y `GET /blobs/:sha256`,
    todos con `?workspace=`, la pertenencia y la capacidad de lectura o de
    adjuntar.
  - **Retención:** al caducar en el servidor, se borra el blob y el
    `attachment` conserva `blob_purged_at`.
- **`attachment` y `template` pasan a sincronizarse** como entidades LWW.
  - Los bytes nunca van por el oplog: se suben después del push de los
    metadatos y se bajan bajo demanda. La opción «disponible sin conexión»
    por proyecto es de ADR-0014.
  - Las plantillas son del workspace. **[cambia]** ADR-0014 las dejaba como
    BLOB en la BD; la migración local 0046 (antes reservada como 0041) las
    pasa al almacén de evidencias (`templates.file` → blob + `sha256`), así
    que viajan por el mismo camino.
  - La puerta es la funcionalidad `blobs`. Sin ella, ni se envían metadatos
    de adjuntos ni se piden bytes.

### 8. API de roles para otras pistas (C: SEC-09; K: CAS-02)

- **Servidor (`server/src/modules/workspaces/`):**
  - `can(role, cap): boolean`, con el `Capability` tipado desde el JSON;
  - `requireCapability(cap, { from: "param" | "query" | "body" | "project" })`,
    un preHandler de Fastify que deja
    `req.workspace = { id, role, kind }` o responde `403 forbidden` o
    `403 workspace_revoked`;
  - `membership(q, userId, workspaceId)`;
  - `managedMembers(q, managerId)`: los usuarios de los workspaces
    `shared` en los que `managerId` es Test Manager.
- **Escritorio (Rust):** `access::require(conn, user, workspace_or_project, cap)`.
- **Cliente (TS):** `useWorkspaceRole(workspaceId)` devuelve
  `{ role, can(cap) }`, y `<RequireCapability cap>` envuelve la UI.
- **CAS-02 (interfaz de K).** K define `ApproverCheck` en TS, en el
  servidor y como trait de Rust:

  ```ts
  interface ApprovalRequest {
    workspaceId;
    projectId;
    caseId;
    authorId;
    approverId;
  }
  type ApprovalVerdict =
    | { ok: true; selfApproval: boolean }
    | { ok: false; reason: "author" | "role" | "notMember" };
  ```

  K arranca con `otherThanAuthor(memberCount = 1)`. W registra con
  `setApproverCheck` la regla del usuario, `workspaceApproverCheck`:
  1. sin pertenencia, `notMember`;
  2. con un rol sin `case.approve` (solo `test_manager` y `test_analyst` lo
     tienen), `role`;
  3. si quien aprueba es el autor, `author`;
  4. en otro caso, `{ ok: true, selfApproval: false }`.

  En un workspace `personal` o `local`, que solo tiene un miembro, se
  conserva la regla de K y queda `selfApproval: true`: si no, nadie podría
  aprobar nunca.
- **Notificaciones (interfaz de R).**
  - W exporta `isMember(q, userId, workspaceId)` y
    `listMembers(q, workspaceId, { roles? })`, que devuelve
    `{ userId, role }[]` de los miembros activos. R los usa para validar los
    destinatarios y expandir `{ workspace: true }`.
  - W llama a `emitNotification(client, …)` de R dentro de su propia
    transacción.
  - `invitation.received` solo se emite si la nota de correo de la
    invitación coincide con un usuario registrado: la invitación es un
    código, y su destinatario no se conoce hasta que se acepta.
  - Al aceptar, W emite `member.joined` a los Test Manager del workspace.
    Es un tipo nuevo que se propone a R.
  - Al quitar a alguien, W emite `member.removed` a esa persona.
- **SEC-09 por administrador:** ROADMAP dice «un administrador del
  workspace». Se propone que un Test Manager solo pueda restablecer la
  contraseña de alguien que esté en `managedMembers` y que **no** sea Test
  Manager de otro workspace. Así nadie toma la cuenta de un igual. Lo decide
  C con el usuario.

### 9. Pruebas obligatorias (sin RLS)

- **Aislamiento**, en `server/test/workspaces.isolation.test.ts`: para cada
  ruta (push, pull, key-blocks, blobs, web y audit), un usuario que no es
  miembro recibe 403 o `not_found` y no lee ni escribe nada. Un Viewer ve y
  no escribe. Un miembro dado de baja recibe `workspace_revoked`. Un test
  recorre las consultas SQL del repositorio y falla si alguna sobre
  `documents` no filtra por `workspace_id`.
- **Actualización desde 0.4**, que es el test que pide ADR-0019:
  - se carga en Postgres un volcado de un servidor 0.4.0 con dos usuarios;
    uno de ellos tiene dos equipos con «My workspace» distintos, documentos
    de web (`"local"`), auditoría, bloques de claves y defectos;
  - se aplica 0019 y se comprueba el número de filas, la biyección de
    claves, el `payload.workspaceId` y que las cadenas sigan siendo válidas;
  - las dos BD locales 0.4 (en Rust, `upgrade_tests.rs`) hacen su primer
    sync 0.5. Las dos acaban con el mismo `workspace_id`, los mismos datos y
    ningún pendiente perdido;
  - un cliente con las funcionalidades de 0.4 hace pull de la unión y recibe
    426 en el push.
- **Dos usuarios** (criterio de salida, e2e contra la API en un puerto ≠
  3000): A crea un compartido, invita a B como Viewer y a C como Test
  Analyst, y mueve un proyecto. B lo ve y no puede editarlo, ni en la UI ni
  forzando el push. C edita, y A lo ve.

## Alternativas

- **`protocol: 2` en el cuerpo, como decía ADR-0019:** dos mecanismos para lo
  mismo. Se descarta en favor de la funcionalidad.
- **0.4 sirviendo solo el workspace personal:** un proyecto movido se le
  borraría (lápida de traslado). Se descarta.
- **RLS de Postgres ahora:** descartada por el usuario para 0.5.0. Se puede
  añadir encima, porque todas las consultas ya llevan `workspace_id`.
- **Cursor único para todos los workspaces en 0.5:** al unirse a un
  workspace nuevo habría que releer todo. Se descarta; solo lo usan las 0.4.

## Consecuencias

- Es la migración de servidor más grande hasta ahora. Recrea la clave
  primaria y tres índices de `documents` en una transacción, así que el sync
  se para mientras dura. Medido el 2026-11-17 en el equipo de desarrollo
  (PostgreSQL 18): 38 s con 200 000 documentos de unos 400 bytes, unos 3 min
  por millón. Se avisa en `changes/SYNC-07-incompatible.md`.
- **La web cambia:** selector de workspace y rutas con el workspace del
  proyecto.
- `project_members` local sigue sin usarse; queda para la opción B.
  `users.role` solo da el rol por defecto al crear un workspace.
- **Plan de PRs:**
  - **W1:** servidor + API de roles, para desbloquear a C y K;
  - **W2:** escritorio y UI;
  - **W3:** SYNC-04b.

  Cada PR lleva sus docs.
- **Entre W1 y W2,** el escritorio de `main` es una 0.5 que aún no anuncia
  `workspaces`, y no debe quedarse en solo lectura. Por eso W1 aplica el 426
  de solo lectura solo a las MENOR anteriores. A una compilación de la misma
  MENOR sin `workspaces` la atiende con la unión en el pull y con el push a su
  workspace personal, con comprobación de rol. Esa regla transitoria solo
  existe en compilaciones de desarrollo y W2 la quita, así que `main` no se
  rompe entre medias.

## Decisiones del usuario (2026-11-17)

Aprobó el borrador y las siete recomendaciones del plan:

1. La funcionalidad `workspaces` en `x-pharos-sync-features`, no
   `protocol: 2`.
2. Una app 0.4 queda en solo lectura, y su pull es la unión de sus
   workspaces sin las lápidas de traslado.
3. El «auditor» del criterio de salida es el rol `viewer`. Se mantiene la
   decisión 5 de ADR-0019: solo el Test Manager ve la auditoría.
4. SEC-09 por administrador: un Test Manager solo restablece a personas de
   sus workspaces compartidos que no sean Test Manager en otro. Lo hace C.
5. Un proyecto al que se perdió el acceso queda «Sin acceso»: solo lectura,
   con exportar y borrar, sin borrado automático.
6. Las plantillas pasan al almacén de evidencias y son del workspace.
7. Los blobs del servidor van en disco (`BLOB_DIR`), detrás de una
   interfaz.

## Implementación del servidor (W1, 2026-11-17)

Precisiones sobre lo decidido, sin cambiar la decisión:

- **Sin `workspaceId`, el personal.** Un push o una petición de bloques sin
  `workspaceId` va al workspace personal del usuario, aunque el cliente
  anuncie `workspaces`. Un pull sin `workspace` devuelve la unión.
- **La regla «MENOR anterior en solo lectura» va por versión.** Hasta que el
  release fije la versión 0.5.0, el servidor es 0.4.x. Mientras tanto, una
  app 0.4 publicada cuenta como «de la misma MENOR sin `workspaces`»:
  trabaja en su personal, con su rol comprobado, y recibe 426 en lugar de
  un `rejected` que no sabría leer. Desde 0.5.0 queda en solo lectura. La
  regla de la misma MENOR se queda: es inocua y W2 no necesita quitarla.
- **`moved` y `not_found` miran solo los workspaces del usuario.** Solo
  cuentan los workspaces a los que el usuario pertenece o perteneció. Los
  ids de otras cuentas siguen siendo independientes, como antes, porque
  nunca hubo unicidad global de ids. La excepción son las series de claves,
  que son por id de proyecto en todo el servidor (`key_blocks`): pedir
  bloques de un proyecto guardado en otro workspace se rechaza, como antes
  un proyecto de otra cuenta.
- **Eventos de auditoría enviados.** En un workspace compartido tienen que
  ser del propio usuario (`chainOwner`). En el personal no se comprueba,
  como hasta ahora.
- **La matriz de roles.** La fuente es
  `src/shared/contracts/workspace-roles.json`. El servidor tiene un espejo
  en `roles.ts`, porque su imagen se construye solo con `server/`, y un
  test los mantiene iguales. Rust la leerá con `include_str!` en W2.
- **La web.** Lee en todos los workspaces del usuario. Escribe en el
  workspace del proyecto, con el rol de ese workspace. Un proyecto nuevo va
  al personal hasta que W2 permita elegir dónde. **[cambia]** Ya se elige:
  ver «Enmienda NC-13».
- **Mover un proyecto.** Su evento de auditoría es un `update` del
  proyecto con `changes.workspaceId` y `summary.moved`. No es una acción
  nueva, porque el CHECK del escritorio la descartaría.
- **Ganchos para otras pistas.**
  - `createWorkspaceService` acepta `WorkspaceHooks`
    (`invitationCreated`, `memberJoined` y `memberRemoved`, dentro de la
    transacción), con las formas de evento de `notificationWorkspaceHooks`
    de R. Están conectados en `app.ts` (`notificationWorkspaceHooks` y
    `workspaceMembership(pool, { isMember, listMembers })`): una invitación
    a una cuenta registrada, una entrada y una baja llegan como
    notificaciones.
  - `invitationCreated` siempre se dispara; su `inviteeUserId` solo lleva
    un valor cuando la nota es el correo de una cuenta registrada.
  - `memberRemoved` no se dispara cuando alguien sale por su cuenta.
  - Las rutas de los botones (`WORKSPACE_PATHS`) son las de las pantallas
    de W2.
  - `workspaceApproverCheck(pool)` implementa la interfaz de K. `app.ts`
    lo instala con `setApproverCheck` al arrancar.
    - La comprobación en sí solo exige pertenecer al workspace. El resto lo
      decide su `rule`, que se puede sustituir, más las `policies` extra.
      Se evalúan en orden, y la primera que rechaza decide.
    - La regla por defecto, `roleAndNotAuthor`, es la del usuario:
      - `requiresApproverRole`: `case.approve` o `plan.approve`, según
        el `subject` de la petición (`"case"` por defecto, o `"plan"`);
      - después, `authorNeverApproves`.
    - El veredicto aprobado lleva `selfApproval` cuando quien aprueba es
      el autor.
    - PLN-08 instalará `independentApproval(pool)` como regla. Con la
      «Aprobación independiente» desactivada, cualquier miembro aprueba y
      el autor queda como autoaprobación.
    - `ApprovalRequest` gana `subject?: "case" | "plan"` (en
      `case-review.ts` y en su gemelo del cliente). El autor de un plan es
      su `created_by`.
    - El autor de un caso lo da el `createdBy` de su primera revisión
      (`test_case_revision`), que escriben el escritorio y la web. La web
      lo muestra así a todos los miembros. Antes era quien leía el caso.
    - En el escritorio, la comprobación entra con W2, que trae la copia
      local de los miembros.
- **Migraciones antiguas.** Los tests de las migraciones 0004 y 0006 las
  vuelven a aplicar en un esquema aparte, migrado hasta la anterior
  (`tests/schema-at.ts`). El test de actualización de 0.4 usa el mismo
  mecanismo.


## Implementación del escritorio (W2a, 2026-11-18)

Precisiones sobre §6, sin cambiar la decisión.

- **`owner_id` sigue siendo «la cuenta del equipo que tiene la fila» (FIX-07).**
  - Una fila de un workspace sincronizado la tiene el miembro que la bajó.
    Así las ~80 lecturas y guardas por cuenta del escritorio siguen valiendo
    para cada miembro sin reescribirlas.
  - El `ownerId` del servidor (quién creó el proyecto o la tarjeta) se
    guarda en `creator_id` y vuelve sin cambios en el push.
  - **Límite conocido:** si dos cuentas del mismo equipo son miembros del
    mismo workspace compartido, cada fila la tiene la primera cuenta que la
    bajó. El pull de la otra cuenta no toca esa fila, así que esa cuenta no
    la ve en este equipo. No se pierde nada: la que la tiene conserva sus
    cambios y sus pendientes, y la otra cuenta la ve en sus otros equipos y
    en la web.
  - Lo fija un test, y la reescritura completa por pertenencia queda en el
    ROADMAP como SYNC-07b (decisión del coordinador, 2026-11-18).
- **Visibilidad y permisos.**
  - La visibilidad no cambia: un miembro ve lo que bajó.
  - El rol se comprueba en un solo sitio, `journal::record`, por donde pasa
    todo cambio. Una persona que escribe algo que su rol no permite recibe
    `forbidden:<capacidad>`, y la transacción se deshace.
  - No se comprueba el rol de los componentes (sync, claves, migraciones).
- **El workspace de cada fila.**
  - Las filas nuevas siguen sellándose con el workspace `local` del equipo.
    **[cambia]** Salvo un proyecto creado en un workspace compartido: ver
    «Enmienda NC-13».
  - Un trigger de la 0040 les da el workspace de su proyecto en el mismo
    insert.
  - Las baselines de suite (0042, que es posterior) se sellan en
    `case_baseline.rs`.
  - El `audit_log` admite ahora cambiar solo su ubicación, como en el
    servidor.
- **El espejo.**
  - `workspaces.kind` e `independent_approval` (este último acordado con
    PLN-08).
  - `workspace_members`, por cuenta del equipo, en lugar de `my_role` y
    `revoked_at`.
  - `oplog.workspace_id`, sellado al escribir.
  - `projects.access_lost_at` para «Sin acceso».
  - `sync_rejections` para «Rechazado por permisos».
- **Remap.**
  - `workspaces_apply` mueve las filas de la cuenta del workspace `local`
    al personal. Antes de mover nada por primera vez guarda una copia
    `pharos.db.enc.bak-<versión>-workspaces`.
  - Es idempotente y se repite en cada sync, así que un proyecto creado sin
    conexión pasa al personal en la siguiente.
- **El ciclo de sync.**
  - El cliente pide `/workspaces` solo a un servidor que ya anunció
    `workspaces`. La primera sincronización con él es la de antes.
  - Después sigue este orden, por workspace:
    1. bloques de claves en el workspace del proyecto;
    2. push agrupado por el workspace del delta;
    3. pull con su propio cursor (`cursor:<cuenta>:<workspace>`).
  - `APPLIED_SET_VERSION` pasa a 9, así que todo se vuelve a bajar una vez.
- **Rechazos.**
  - `moved` mueve la fila, y su cambio va al nuevo workspace en el
    siguiente ciclo.
  - `forbidden` y `not_found` esperan en `sync_rejections` hasta que la
    persona los descarta, y el push los retiene mientras tanto.
  - `not_found` además marca el proyecto «Sin acceso».
- **Lápidas de traslado.** No borran nada. El proyecto que llega con otro
  workspace se lleva consigo las filas que cuelgan de él.
- **Baja.** Se anuncia con `pharos:workspaces-revoked` y la copia se queda
  hasta que la persona confirma (`workspace_drop`). Los eventos de auditoría
  no se borran, porque son append-only.
- **Aprobación.** `WorkspaceApprover` instala en el escritorio la misma
  regla que el servidor, y `lib.rs` la registra al arrancar.

## Implementación de la UI (W2b, 2026-11-18)

- **Módulo `src/modules/workspaces`.**
  - `WorkspaceProvider` guarda el workspace activo, recordado por cuenta y
    por equipo.
  - `useWorkspace` y `useWorkspaceRole(id)` dan `{ role, can(cap) }` con
    la matriz compartida.
  - El selector va en el menú lateral, oculto mientras el servidor no tiene
    workspaces.
  - Rutas `/workspaces/members` y `/workspaces/join`: los `path` de las
    notificaciones de R.
  - Diálogos de crear, invitar y compartir proyecto.
  - Avisos del shell: «Solo lectura» para el Viewer y la tarjeta de baja,
    que borra la copia solo al confirmar.
- **Proyectos.**
  - «Proyectos» filtra por el workspace activo. Un proyecto que aún está en
    el workspace local del equipo se ve con el personal.
  - «Compartir con un workspace…» aparece en el menú de un proyecto
    personal, si la persona es Test Manager de algún workspace compartido.
- **Panel de conflictos.**
  - Gana «Rechazado por permisos» (`sync_rejections`), con «Descartar».
  - El contador de conflictos del escritorio las incluye.
- **Pendiente.** Los botones de cada pantalla no se desactivan uno a uno
  por rol. Lo impiden el aviso de solo lectura, el escritorio
  (`journal::record`) y el servidor, y desactivarlos pantalla por pantalla
  queda para cuando haga falta.
- **Manual.** Las pantallas nuevas están en el inventario como pendientes de
  tour (`WORKSPACES_PENDING`), porque necesitan una segunda cuenta. Las
  cubre la validación de 0.5.0 con dos personas.

## Implementación de SYNC-04b (W3, 2026-11-18)

Precisiones sobre §7, sin cambiar la decisión salvo donde se marca.

- **Migraciones: servidor 0020 y local 0046.** La reserva local 0041 pasó a
  0046 porque 0042 y 0043 llegaron antes (registro de migraciones).
- **Servidor.**
  - `BlobStore` con una implementación en disco (`BLOB_DIR`, por defecto
    `data/blobs`): un archivo por `sha256` en `<2 hex>/<sha256>`, escrito a
    un nombre temporal y renombrado, así que nadie lee medio archivo. El
    mismo contenido otra vez no escribe nada.
  - La fila `blobs` es por workspace, así que un workspace solo sabe lo que
    tiene él: ni `missing` ni `GET` revelan lo de otro, aunque el disco lo
    tenga.
  - `PUT /blobs/:sha256` pide `attachment.add` (Test Manager, Test Analyst,
    Automation Engineer, Product Owner): las plantillas, que solo editan
    Test Manager y Test Analyst, caben en ella. El límite es `BLOB_MAX_BYTES`
    (200 MB por defecto).
  - `attachment` y `template` son LWW, con su forma comprobada
    (`BLOB_PAYLOADS`). `attachment` es hijo del proyecto: se borra con él y
    se mueve con él. Al mover, las filas `blobs` de sus contenidos se copian
    al destino; el origen conserva las suyas.
  - La puerta es la funcionalidad `blobs`: sin ella el push con adjuntos o
    plantillas recibe 400 `blobs_unsupported` y el pull no los incluye.
- **Escritorio.**
  - La 0046 añade `sha256`, `size` y `mime` a `templates`, y su paso en Rust
    (`blob_sync::migrate`) guarda cada archivo en el almacén de evidencias.
    **[precisión]** `templates.file` se vacía en lugar de borrarse: borrar
    una columna hace que SQLite revise todo el esquema, y una base antigua
    puede fallar por algo que no tiene que ver con las plantillas. El mismo
    paso encola los adjuntos que existían antes, salvo los de un borrador de
    ejecución y los caducados.
  - Cada cambio de un adjunto (añadir, quitar, pasar de un borrador a su
    resultado) deja su fila en el oplog sin evento propio
    (`Audit::Folded`): el evento ya lo deja el cambio de su dueño. Lo
    comprueba el rol (`attachment.add`), como cualquier otro cambio.
  - Las plantillas son de la cuenta que las tiene en el equipo
    (`owner_id`, como en W2a): una plantilla bajada se puede editar si el
    rol lo permite (`template.edit`). Las integradas no se sincronizan.
  - Un documento bajado cuyo contenido no está aquí crea su fila `blobs` en
    `remote_only`. El contenido de una plantilla mantiene vivo su archivo
    (`live_refs`) hasta que la plantilla se purga.
  - **[cambia]** Los bytes se suben **antes** del push de los metadatos, no
    después: así otro equipo nunca recibe un documento cuyo contenido el
    servidor aún no tiene. Si la subida falla, el documento se envía igual y
    el contenido se intenta otra vez en la siguiente sincronización.
  - **[cambia]** La bajada es, por ahora, **después de cada pull**, de todos
    los contenidos `remote_only` del workspace, no bajo demanda. Bajo demanda
    y «disponible sin conexión» por proyecto (ADR-0014) quedan pendientes.
  - Las transferencias las hace Rust (`blobs_transfer`, `server::send_bytes`,
    600 s por archivo): los bytes no pasan por el webview. Hoy un archivo
    viaja entero en memoria; el streaming queda pendiente.
- **Pendiente.** Retención en el servidor (borrar el blob y conservar
  `blob_purged_at`), bajada bajo demanda, streaming de archivos grandes y
  ver los adjuntos en la web (EJE-06b).

## Enmienda NC-13 (2026-11-28): crear un proyecto en un workspace compartido

**Problema.** En la validación de 0.6.0, con el workspace compartido «Pharos»
elegido en el selector, los dos proyectos creados acabaron en «Personal» y el
otro miembro no los vio. «Nuevo proyecto» no decía dónde crear: el proyecto se
sellaba con el workspace `local` del equipo, y el remap lo llevaba al
personal en el siguiente sync. La única vía era moverlo después con
«Compartir con un workspace…», y fallaba si el proyecto aún no estaba en el
servidor. El boceto (`docs/bocetos/0.5.0-workspaces.html`) ya mostraba
«Nuevo proyecto» dentro de un workspace compartido.

**Decisión** (aprobada por el usuario: «crear el proyecto directamente en el
workspace seleccionado si eres Test Manager de él; si no, el botón se
desactiva y explica por qué»):

- **Escritorio.** `ProjectInput` gana `workspaceId`.
  - Si es un workspace `shared`, `workspace_for_new_project` sella el
    proyecto con él, siempre que el rol de la cuenta en el espejo tenga
    `project.manage`. Si no, responde `forbidden:project.manage` y no se
    escribe nada. Un id desconocido responde `workspace not found`, en lugar
    de dejarlo en «Personal» sin decirlo.
  - Lo que cuelga del proyecto toma su workspace por los triggers de la 0040,
    y su oplog se sella con él. El push va a ese workspace.
  - `remap` no cambia: solo mueve filas del workspace `local`, así que nunca
    devuelve el proyecto al personal.
  - Con «Personal» elegido (o sin `workspaceId`) todo sigue como antes:
    `local`, y al personal en el siguiente sync.
- **Sin conexión: se crea igual.** El proyecto queda en el workspace
  compartido de este equipo y llega al servidor en el siguiente sync. Decide
  el rol del espejo, como en cualquier otro cambio sin conexión (§6). Si el
  rol cambió mientras tanto, el servidor rechaza el push con `forbidden` y el
  proyecto queda en «Rechazado por permisos», con «Descartar». Exigir conexión
  solo para esto rompería la regla de que Pharos funciona sin conexión, y no
  protege más: el servidor comprueba el rol en el push igualmente.
- **Servidor.** El push ya comprobaba `project.manage` para un proyecto
  nuevo en un compartido (`capabilityFor`): no cambia. La web
  (`POST /api/projects`) acepta también `workspaceId`: el proyecto va a ese
  workspace con el rol de allí (403 `forbidden` sin el rol o sin ser
  miembro). Sin él, al personal, como antes. Esto sustituye a «Un proyecto
  nuevo va al personal hasta que W2 permita elegir dónde» de la
  implementación W1.
- **UI.**
  - En un compartido, el asistente dice «Se creará en «X».».
  - Sin `project.manage`, «Nuevo proyecto» se desactiva. Debajo dice por
    qué y qué hacer: pedirlo a un Test Manager, o crearlo en Personal y
    compartirlo después. Lo dice también en el `title` y en la descripción
    accesible del botón.
  - El proyecto nuevo sale en la lista en cuanto se crea, porque su fila ya
    lleva el workspace elegido.
- **Mover un proyecto personal.**
  - «Compartir con un workspace…» sale también en «Ajustes» del proyecto,
    en la tarjeta «Workspace», que dice dónde está el proyecto.
  - Si el servidor aún no tiene el proyecto (`not_found`), el diálogo
    sincroniza (`syncNow` del contexto de sync, que espera a la
    sincronización en curso) y vuelve a moverlo una vez. Solo si eso falla
    pide repetirlo, sin conexión por ejemplo.

**Pruebas.**
- Rust (`workspaces_tests.rs`): el proyecto y su caso quedan en el
  compartido, el remap no los mueve y los pendientes van allí. Sin el rol, o
  sin ser miembro, no se escribe nada. «Personal» sigue el camino local.
- Servidor (`workspaces.test.ts`): el push de un proyecto nuevo al
  compartido llega al otro miembro, y el de un Test Analyst se rechaza. La
  web crea donde se elige, con 403 sin el rol o desde fuera.
- UI: `ProjectsPage.test.tsx`, `ProjectSettings.test.tsx` y
  `workspaces.test.tsx` (sincronizar y reintentar el traslado, y el fallo).

## Enmienda: invitar a personas (NC-11, NC-12, FIX-59, 2026-11-28)

Decisión del usuario («Opción A», 2026-11-28) tras probar 0.6.0: el campo
«Para quién (nota opcional, no se envía)» del diálogo «Invitar» confundía (sí
se usaba: si era el correo exacto de una cuenta, esa cuenta recibía un aviso,
pero igual tenía que escribir el código), y no se podía invitar a varias
personas a la vez. Cambia el §4 (punto 1) y la forma de unirse; el código para
quien no tiene cuenta sigue como estaba (ADR-0019: sin SMTP).

- **«Nombre o correo».** El campo sugiere cuentas del servidor conectado
  mientras se escribe: a partir de 3 caracteres, unos 300 ms después de la
  última tecla, 5 como mucho. `GET /workspaces/:id/invitees?q=` lo responde
  solo a quien tiene `members.manage` en ese workspace compartido, y solo con
  cuentas activas que no son miembros ni uno mismo, por nombre (cualquier
  parte) o por el **inicio** del correo, con los comodines de `LIKE`
  escapados. Tiene su propio límite por cuenta (30 por minuto, después de
  autenticar). Así no se puede leer la lista de cuentas: hace falta saber
  tres letras de cada una y, aun así, salen cinco.
- **Varias personas, un rol.** `POST /workspaces/:id/invitations/batch`
  (`{ role, expiresInDays, people: [{ userId } | { text }] }`, hasta 20) crea
  una invitación por persona en una transacción:
  - una cuenta del servidor (elegida, o un texto que es exactamente su
    correo) recibe una invitación **a su nombre y sin código**
    (`invitee_id`, `token_hash` nulo): no se puede reenviar a otra persona;
    le llega `invitation.received` con `data.respond = true`;
  - cualquier otro texto (un nombre, un correo sin cuenta) recibe **su propio
    código** de un solo uso, como antes;
  - sin nadie, un código para quien lo reciba, como antes;
  - quien ya es miembro no recibe nada (`already_member` en su resultado), y
    volver a invitar a alguien con una invitación abierta la sustituye.
- **Aceptar o rechazar sin código.** `POST /invitations/:id/accept` y
  `/decline` solo los puede usar la persona invitada y solo mientras está
  abierta. Para cualquier otra persona, o si ya se usó, se rechazó, se revocó
  o caducó, la respuesta es la misma: 410 `invitation_invalid` (no dice si
  existe). Aceptar une a la persona igual que un código (`joinWith`, el mismo
  `memberJoined`). Una invitación rechazada tampoco sirve por código.
- **El aviso dice cómo acabó.** Al aceptarse, rechazarse o cerrarse
  (revocada, sustituida o usada por otra persona con su código), el servidor
  escribe `data.status` (`accepted`, `declined`, `closed`) en el aviso de la
  persona invitada y mueve su `seq`, así lo ven todos sus equipos; aceptar o
  rechazar también lo marca como leído. El hook nuevo es
  `invitationSettled`. En el escritorio, `notifications_apply_pull` ahora
  también actualiza el `data` de un aviso que ya tenía (antes, solo su estado
  de lectura).
- **Quien invita ve el estado.** «Invitaciones pendientes» muestra a quién va
  cada una («En Pharos» si es de una cuenta) y el estado nuevo «Rechazada».
- **Migración 0034** (`0034_invitation_invitees.sql`): `invitee_id`,
  `declined_at`, `token_hash` admite nulos con la restricción «código o
  persona», e índice de las abiertas por persona.
- **Compatibilidad.** El endpoint anterior (`POST /workspaces/:id/invitations`)
  sigue igual para las apps anteriores, y ahora además ata la invitación a la
  cuenta cuyo correo da la nota, que también puede aceptarla por id. Una app
  nueva frente a un servidor anterior usa ese endpoint, un código por persona.
  Una app anterior que recibe una invitación sin código no puede aceptarla: la
  persona tiene que actualizar la app.
