# Trabajo en equipo (fuente del capítulo 20)

Texto escrito a mano del capítulo. Los pasos (pie y captura) los genera el
tour `e2e/tours/20-equipo.tour.ts`. Liomar trabaja con su compañero de QA,
Jorge L. Meneses Yero, que actúa desde su propio equipo: se une al workspace,
revisa y aprueba. Es la única persona del manual además de Liomar
(NC-052, enmendada). Todas las capturas son del Pharos de Liomar.

## Para qué sirve

Hasta aquí, Liomar ha trabajado solo, en su workspace «Personal». Este
capítulo enseña a trabajar con otras personas en un **workspace compartido**,
que vive en el servidor:

- crear el workspace y llevar a él un proyecto con todo lo que tiene;
- invitar a una o varias personas con un rol: quien tiene cuenta en el
  servidor recibe la invitación en Pharos y la acepta allí; quien no la
  tiene, un código de un solo uso;
- ver quién es miembro, cambiar su rol o quitarlo;
- pedirle que **revise y apruebe** tu trabajo: con la «Aprobación
  independiente», nadie aprueba lo que escribió;
- repartir el trabajo (un defecto se asigna a un miembro, que recibe el
  aviso) y enterarte de lo que hace el equipo: las notificaciones y la
  auditoría.

En este ejemplo, Liomar crea «Equipo QA», lleva allí el proyecto «Pharos» e
invita a Jorge como Test Analyst. Jorge revisa la checklist de humo de la
versión desde su equipo y, cuando Liomar lo hace Test Manager, aprueba
también el plan. Las capturas son siempre de Liomar: lo que hace Jorge se ve
con su nombre en los avisos, en la revisión y en la auditoría.

Un workspace compartido necesita conexión con el servidor para crearlo,
invitar, cambiar roles o mover proyectos. El trabajo de cada día (escribir,
ejecutar, revisar) sigue funcionando sin conexión y se envía al sincronizar.

## Qué puede hacer cada rol

Cada miembro tiene un rol en cada workspace (en «Personal» eres siempre Test
Manager). «¿Qué puede hacer cada rol?», en «Miembros y roles», lo resume:

| Rol | Qué puede hacer |
| --- | --- |
| Test Manager | Todo lo de un Test Analyst y, además, gestiona miembros, invitaciones y reglas, elimina el workspace, lleva proyectos al workspace, aprueba planes, crea los tokens de CI y los webhooks, y ve la auditoría del workspace. |
| Test Analyst | Escribe requisitos, casos y ciclos, edita el plan, ejecuta, importa resultados, gestiona defectos y aprueba casos (no planes). |
| Automation Engineer | Escribe casos y configuraciones, ejecuta, importa resultados y gestiona defectos. |
| Product Owner | Escribe requisitos, crea defectos (no los edita) y añade adjuntos; ve todo lo demás. |
| Viewer (solo lectura) | Ve y exporta todo, pero no cambia nada. |

Con la **«Aprobación independiente»** activada (lo está al crear un
workspace compartido), un caso lo aprueba un Test Manager o un Test Analyst
que no sea su autor, y un plan, un Test Manager que no sea su autor. Las
aprobaciones de antes no cambian.

Un workspace siempre tiene al menos un Test Manager: Pharos no deja quitar ni
bajar de rol al último. Con dos, el equipo no se queda sin quien gestione el
workspace, apruebe planes o reasigne los tokens de CI si alguien se va.

## Atajos de teclado

| Tecla | Dónde | Qué hace |
| --- | --- | --- |
| Esc | «Crear workspace», «Compartir…» e «Invitar» | Cierra el diálogo sin cambiar nada |
| Esc | «Invitación creada» o «Invitaciones creadas» | Cierra el diálogo: los códigos ya no se vuelven a ver |
| ↓ ↑ e Intro | «Nombre o correo», con sugerencias | Elige una persona sugerida |
| Intro o coma | «Nombre o correo», sin sugerencia elegida | Añade lo escrito como una persona sin cuenta |
| Retroceso | «Nombre o correo» vacío | Quita la última persona añadida |

## Si algo no sale

- **El compañero no aparece en «Miembros y roles».** Comprueba que usó el
  código antes de que caducara y vuelve a abrir la página. Una invitación
  usada desaparece de «Invitaciones pendientes»; si la suya sigue ahí, aún no
  la ha usado, y si dice «Caducada», revócala y crea otra.
- **«Este código ya se usó o caducó».** Cada código sirve una vez. Revoca la
  invitación y crea otra.
- **«Nombre o correo» no sugiere a alguien.** Las sugerencias salen a partir
  de tres letras y solo con cuentas activas de este servidor que aún no son
  miembros del workspace, cinco como mucho: escribe más del nombre o el
  principio del correo. Si no tiene cuenta, escribe su correo o su nombre y
  pulsa Intro: recibirá un código. Solo un Test Manager ve sugerencias.
- **No me llega la invitación de un compañero.** Si tienes cuenta en su
  servidor, el aviso aparece en la campana con «Aceptar» y «Rechazar»; si no
  lo ves, pídele que te invite eligiéndote en «Nombre o correo». Si te mandó
  un código, úsalo en «Unirse con un código…».
- **«Esta invitación ya no está disponible».** Al pulsar «Aceptar» o
  «Rechazar» en el aviso: ya la habías respondido en otro equipo, o quien te
  invitó la revocó, o caducó. Pídele otra.
- **No veo «Compartir con un workspace…».** Aparece en el «⋯» de un proyecto
  de «Proyectos» con tu workspace «Personal» elegido, y en «Ajustes» de ese
  proyecto, en la tarjeta «Workspace». En los dos casos, solo si eres Test
  Manager de algún workspace compartido.
- **«… aún no está en el servidor: enviándolo para moverlo…».** Acabas de
  crear el proyecto y aún no se había enviado: Pharos lo envía y lo mueve sin
  que hagas nada. Si dice que no se pudo enviar, comprueba la conexión y
  vuelve a pulsar «Mover y compartir».
- **«Nuevo proyecto» está desactivado en el workspace del equipo.** Solo su
  Test Manager crea proyectos allí. Debajo del botón se dice tu rol.
- **«Aprobar versión N» está en gris.** El aviso de al lado dice por qué: eres
  su autor y el workspace pide aprobación independiente, o tu rol no aprueba
  eso (un Test Analyst aprueba casos, no planes). Pide la revisión a otra
  persona.
- **«Rechazado por permisos».** Tu rol no permite ese cambio y el servidor no
  lo guardó. «Descartar» vuelve a la versión del servidor.
- **Veo un aviso de solo lectura.** Tu rol en ese workspace es Viewer: puedes
  ver y exportar, pero no cambiar nada.
- **«Este workspace todavía tiene proyectos».** Al pulsar «Eliminar
  workspace», al final de «Miembros y roles»: Pharos solo elimina un workspace
  sin proyectos. Llévalos a otro workspace o elimínalos y vuelve a intentarlo.
- **«Ya no eres miembro de…».** Un Test Manager te quitó del workspace, o lo
  eliminó. La copia de sus proyectos en tu equipo se borra cuando lo
  confirmas; lo que no habías sincronizado no llega al servidor.

## Consejos

- Invita a cada persona con el rol más bajo que le baste: un Test Analyst ya
  puede escribir, revisar y aprobar casos.
- Ten al menos dos Test Manager en cada workspace compartido.
- Elimina un workspace solo cuando el equipo ya no lo use: sus miembros
  dejan de verlo en su próxima sincronización y no se puede deshacer.
- Manda el código de invitación por un canal privado y con caducidad corta;
  si no sabes si llegó, revócalo y crea otro.
- Al enviar algo a revisión, deja una nota que diga qué mirar: quien revisa
  la ve junto a los cambios desde la última versión revisada.
- Sincroniza antes de revisar: verás los cambios y las peticiones de los
  demás.

## Véase también

- Capítulo 8, «Casos de prueba», y capítulo 5, «Plan de pruebas»: la revisión
  y la aprobación paso a paso.
- Capítulo 21, «Integraciones»: los tokens de CI y los webhooks del
  workspace.
- Capítulo 15, «Administración»: la auditoría y las cuentas del servidor.
