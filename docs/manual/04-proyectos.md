<!-- Generado por `npm run manual` desde e2e/tours/04-proyectos.tour.ts y docs/manual/fuentes/proyectos.md. No lo edites a mano: edita la fuente. -->

# 4. Proyectos

## Para qué sirve

Un **proyecto** es el producto, o la versión de un producto, que pruebas. Todo
lo demás vive dentro de él:

- su plan de pruebas;
- su tablero de tareas;
- sus requisitos y sus casos;
- los ciclos, las ejecuciones y los defectos;
- la matriz de trazabilidad.

Lo primero es crear el proyecto. Después, Pharos te lleva de la mano: un
proyecto nuevo se abre en su **plan de pruebas**, el punto de partida natural.
Uno que ya existe se abre en su **Tablero**, donde está el trabajo del día a
día.

«Proyectos» lista los proyectos del **workspace** elegido en el selector de la
parte de arriba del menú lateral (capítulo 2). En «Personal», tu espacio
propio, están los tuyos.

«Nuevo proyecto» crea el proyecto en el workspace elegido. Con un workspace
compartido elegido, el asistente dice «Se creará en «…».» y todos sus
miembros lo ven, cada uno con su rol. Para crear proyectos en un workspace
compartido hay que ser su Test Manager. También funciona sin conexión: el
proyecto llega al servidor en la siguiente sincronización.

Un proyecto de «Personal» se comparte con tu equipo llevándolo a un workspace
compartido con «Compartir con un workspace…». Está en su menú «⋯» de la lista
y en «Ajustes» del proyecto, en la tarjeta «Workspace» (capítulo 20).

En este manual, Liomar crea dos proyectos:

- **Pharos** (prefijo `PH`): la propia aplicación.
- **API de sincronización** (prefijo `API`): el servidor con el que Pharos
  sincroniza.

## Paso a paso

### 4.1. La lista de proyectos, vacía

Todo en Pharos vive dentro de un proyecto: el plan, los requisitos, los casos, los ciclos, las ejecuciones y los defectos. Un proyecto es el producto (o la versión) que pruebas. «Proyectos», en el menú lateral, lista los tuyos; sin ninguno, la lista invita a crear el primero con «Nuevo proyecto».

![La lista de proyectos, vacía](img/proyectos/01-proyectos-vacio.png)

### 4.2. Nuevo proyecto: cómo empezar

«Nuevo proyecto» (aquí o en el Inicio) abre un asistente en una ventana. Arriba, los pasos; en el primero, «Cómo empezar», eliges entre «Proyecto en blanco», que empieza con los ajustes por defecto, y «A partir de uno existente», que reutiliza los ajustes de otro de tus proyectos. Sin proyectos todavía, la segunda opción está desactivada y dice por qué. Las flechas cambian de opción e Intro pasa al paso siguiente, como «Siguiente».

![Nuevo proyecto: cómo empezar](img/proyectos/02-nuevo-proyecto.png)

### 4.3. El nombre es obligatorio

Un proyecto en blanco pasa directamente a «Datos generales»: el nombre, el prefijo de las claves de sus casos y los dígitos del número, los mismos campos que en «Ajustes del proyecto». Si pulsas «Crear proyecto» sin escribir el nombre, Pharos lo indica bajo el campo («Este campo es obligatorio.») y en un resumen al pie, y no crea nada. «Cancelar» o Esc cierran el asistente; si ya habías escrito o elegido algo, antes preguntan si quieres descartarlo.

![El nombre es obligatorio](img/proyectos/03-nombre-obligatorio.png)

### 4.4. Crear un proyecto

Escribe el nombre del producto que vas a probar. En este ejemplo, Liomar crea «Pharos»: el equipo de QA prueba la propia aplicación. A la vez que escribes, Pharos sugiere el prefijo de las claves de sus casos, sacado del nombre y libre entre tus proyectos (para «Pharos», «PHA-»). Puedes cambiarlo antes de crear, como hace Liomar, que lo acorta a «PH-», o después, en sus ajustes (capítulo 14): «✓ Libre» confirma que ningún otro proyecto lo usa, y sus casos serán PH-001, PH-002… Dos proyectos no pueden tener prefijos que se solapen: iguales, o uno que empiece por el otro (como «PH-» y «PHA-»). Si escribes uno así, Pharos dice con qué proyecto choca y no lo crea.

![Crear un proyecto](img/proyectos/04-crear-proyecto.png)

### 4.5. La cabecera del proyecto

«Crear proyecto» lo crea y lo abre en su «Plan de pruebas», todavía sin guardar y con los valores por defecto de algunos pasos, porque es lo primero que conviene escribir (capítulo 5). Todas las secciones del proyecto comparten su cabecera: la insignia con el prefijo de sus claves (aquí «PH»), el nombre, el estado de su plan («Sin plan», «Plan borrador», «Plan en revisión», «Plan aprobado» o «Plan obsoleto»; el plan cuenta en cuanto se guarda, aunque el panel ya diga «Borrador») y una línea con sus casos, sus requisitos y «Fin del plan», la última fecha del calendario del plan, cuando el plan la tiene. A la derecha van los botones de la sección abierta (aquí, los del plan). En el móvil solo quedan los botones, para ganar espacio.

![La cabecera del proyecto](img/proyectos/05-cabecera.png)

### 4.6. Crear con Intro

Para ir más rápido, en «Datos generales» escribe el nombre y pulsa Intro en lugar de «Crear proyecto». En este ejemplo, el segundo proyecto es «API de sincronización», el servidor con el que se sincroniza Pharos. Como el primero, se abre en su «Plan de pruebas».

![Crear con Intro](img/proyectos/06-segundo-proyecto.png)

### 4.7. Cancelar el asistente

«Cancelar» o Esc cierran el asistente sin crear nada. Si ya habías escrito o elegido algo (aquí, «A partir de uno existente»), Pharos pregunta antes: «Descartar» lo pierde y «Seguir creando» vuelve al asistente tal como estaba.

![Cancelar el asistente](img/proyectos/07-descartar-proyecto.png)

### 4.8. A partir de otro proyecto: qué copiar

Con «A partir de uno existente», el asistente tiene un paso más, «Qué copiar». Eliges el «Proyecto de origen» (con su prefijo y sus casos) y, debajo, lo que quieres llevarte, todo marcado: los campos personalizados, los dígitos del número de caso, el «Historial en el plan exportado», las «Bandas de riesgo» y la retención de evidencias. Cada casilla muestra el valor que tiene el origen (por ejemplo, «3 · PH-001» para los dígitos). Desmarca lo que no quieras. Nunca se copian el nombre, el prefijo ni los datos: plan, casos, requisitos, ciclos, ejecuciones, defectos y tablero. En la web, la retención de evidencias aparece desactivada, porque es un ajuste de la app de escritorio.

![A partir de otro proyecto: qué copiar](img/proyectos/08-copiar-ajustes.png)

### 4.9. A partir de otro proyecto: datos generales

«Siguiente» lleva a «Datos generales» con lo copiado ya puesto: los dígitos del origen aparecen marcados «copiado de Pharos» y se pueden cambiar. El nombre y el prefijo son los del proyecto nuevo (en este ejemplo, Liomar prepara «Versión 0.7.0», la siguiente versión de Pharos, con el prefijo «V07-»), y debajo un resumen dice qué más se copiará. «Atrás» vuelve a «Qué copiar» sin perder lo elegido.

![A partir de otro proyecto: datos generales](img/proyectos/09-copiar-datos-generales.png)

### 4.10. Ajustes copiados

Al pulsar «Crear proyecto», el proyecto se crea con los ajustes elegidos y un aviso lo confirma. La copia se hace una sola vez: si después cambias los ajustes de uno, el otro no cambia. Si alguna parte no se pudo copiar, el proyecto se crea igualmente y el aviso dice qué faltó, para que lo ajustes a mano en «Ajustes del proyecto» (capítulo 14) o en «Administración › Evidencias».

### 4.11. Todos los proyectos

Con proyectos, la lista muestra arriba los «Recientes» (los últimos que abriste) y debajo la tabla de todos: el estado del plan, los casos, «Ejecutado» (los casos con resultado), la cobertura de requisitos y el último acceso. Son los proyectos del workspace elegido en el menú lateral (capítulo 2): aquí, los de «Personal». Encima de la tabla, «Todos», «En curso» y «Cerrados» filtran por estado. Busca por nombre o prefijo (en este ejemplo, «sincro» deja solo «API de sincronización») y cambia el orden con el menú de orden: «Último acceso», «Nombre (A–Z)», «Última modificación», «Fin del plan», «Progreso de ejecución», «Cobertura de requisitos» o «Defectos abiertos». Con muchos proyectos, la tabla se pagina de 5, 10 o 20.

![Todos los proyectos](img/proyectos/11-lista-proyectos.png)

### 4.12. Abrir un proyecto

Haz clic en el nombre de un proyecto (en la tabla, en «Recientes» o en el Inicio) para abrirlo. Un proyecto que ya existe se abre en su «Tablero», donde está el trabajo del día a día del equipo (capítulo 6); desde ahí, el menú lateral lleva a las demás secciones.

![Abrir un proyecto](img/proyectos/12-abrir-proyecto.png)

### 4.13. Acciones de un proyecto

El menú «⋯» de cada fila reúne las acciones del proyecto: «Abrir», «Ajustes del proyecto» (capítulo 14) y «Exportar proyecto (ZIP)». Cuando eres Test Manager de un workspace compartido, aparece además «Compartir con un workspace…», que lo lleva entero a ese workspace para trabajarlo con tu equipo (capítulo 20). Se recorre con ↑ ↓ y se cierra con Esc.

![Acciones de un proyecto](img/proyectos/13-menu-fila.png)

### 4.14. Exportar un proyecto

«Exportar proyecto (ZIP)» reúne en un solo archivo el plan de pruebas (.pdf y .xlsx) y cada caso de prueba (.xlsx y .pdf): sirve como copia o para entregar el trabajo a alguien que no usa Pharos. Una ventana muestra el progreso («Generando archivos…», «Comprimiendo el ZIP…») y no se puede cerrar hasta que termina; al acabar, un aviso dice cuántos archivos se exportaron y en qué carpeta (la carpeta de descarga de «Administración › General»).

### 4.15. Exportar todos los proyectos

«Exportar todo», arriba a la derecha de la lista, hace lo mismo con todos tus proyectos a la vez, una carpeta por proyecto dentro del ZIP. Si algún PDF no se pudo generar, el aviso lo dice y el resto del ZIP se guarda igualmente.

### 4.16. Eliminar un proyecto

«Eliminar proyecto», al pie de sus ajustes, borra el proyecto con todo lo que contiene. Por eso el diálogo cuenta antes lo que se perderá (planes, casos, requisitos, tarjetas) y, para evitar un borrado por error, pide escribir el prefijo (o el nombre) antes de habilitar «Sí, eliminar todo». Esc no lo cierra: solo «Cancelar». En la app de escritorio, el proyecto va a la Papelera (Administración › General, capítulo 15) y se puede restaurar con todo lo que se borró con él hasta que se cumpla su plazo; en la web no se recupera. Para una copia fuera de Pharos, exporta antes el ZIP. En este ejemplo, Liomar elimina «Versión 0.7.0»: lo creó antes de tiempo y lo creará cuando empiece esa versión.

![Eliminar un proyecto](img/proyectos/16-eliminar-proyecto.png)

### 4.17. Proyecto eliminado

Al confirmar, Pharos vuelve a la lista de proyectos, que ya no lo muestra, y avisa de que se eliminó. Mientras esté en la Papelera, se puede restaurar.

## Atajos de teclado

| Tecla | Dónde | Qué hace |
| --- | --- | --- |
| ← → (o ↑ ↓) | «Cómo empezar», en «Nuevo proyecto» | Cambian entre «Proyecto en blanco» y «A partir de uno existente» |
| Intro | «Cómo empezar» | Pasa al paso siguiente, como «Siguiente» |
| Intro | «Nombre del proyecto» o «Prefijo de ID de caso», en «Datos generales» | Crea el proyecto, como «Crear proyecto» |
| Esc | El asistente «Nuevo proyecto» | Lo cierra sin crear nada; si ya habías escrito o elegido algo, antes pregunta |
| Tab | Lista | Recorre las tarjetas de «Recientes», el buscador, el orden y las filas de la tabla |
| Intro | El nombre de un proyecto | Lo abre |
| ↑ ↓ e Intro | Menú «⋯» de una fila y menú de orden | Recorren y eligen una opción |
| Esc | Un menú abierto | Lo cierra |

## Si algo no sale

- **«Este campo es obligatorio.»** Escribe un nombre antes de pulsar «Crear
  proyecto».
- **«No se pudo crear el proyecto. Inténtalo de nuevo.»** El asistente sigue
  abierto con lo que escribiste: pulsa otra vez «Crear proyecto». En la versión
  web, comprueba la conexión.
- **«A partir de uno existente» está desactivado.** Aún no tienes proyectos de
  los que copiar: crea el primero en blanco.
- **«El proyecto se creó, pero no se copió: …».** Al crear a partir de otro
  proyecto, alguna parte no se pudo copiar. El proyecto ya existe: no lo
  crees otra vez. Ajusta a mano lo que dice el aviso, los campos y los dígitos
  en «Ajustes del proyecto» (capítulo 14) o la retención en «Administración ›
  Evidencias»; los campos también se pueden traer con «Copiar de otro
  proyecto».
- **La retención de evidencias aparece desactivada en «Qué copiar».** Estás
  en la web: la retención es un ajuste de la app de escritorio y allí no se
  copia.
- **«No se pudo cargar la lista de proyectos.»** Pulsa «Reintentar».
- **«Ningún proyecto coincide con «…».»** El buscador busca en el nombre y en
  el prefijo. Borra el texto para volver a ver todos.
- **«Ejecutado» dice «—».** El proyecto aún no tiene casos o ninguno tiene
  un resultado. Al pasar el cursor se ve el recuento («3 de 4 casos con
  resultado»); es la misma cifra que «Ejecución por proyecto» del Inicio
  (capítulo 3).
- **Los filtros «En curso» y «Cerrados», y el orden «Defectos abiertos», no se
  pueden elegir.** Llegan en una próxima versión: los proyectos aún no tienen
  estado abierto o cerrado.
- **«No se pudo exportar «…».»** Pulsa «Reintentar». Si el aviso dice que
  algún PDF no se pudo generar, el ZIP se guarda igualmente sin ese archivo.
- **«Sí, eliminar todo» no se activa.** Escribe exactamente la palabra que
  pide el diálogo: el prefijo del proyecto sin su separador (por ejemplo, `PH`)
  o, si no tiene prefijo, su nombre.
- **«Nuevo proyecto» está desactivado.** Estás en un workspace compartido en
  el que no eres Test Manager: debajo del botón se dice tu rol. Pide a un
  Test Manager que cree el proyecto, o créalo en «Personal» y compártelo
  después con «Compartir con un workspace…».
- **Creé un proyecto y no lo ve mi equipo.** Se creó en «Personal», que solo
  ves tú. Llévalo al workspace del equipo con «Compartir con un
  workspace…», desde su «⋯» o desde «Ajustes» del proyecto.
- **«… aún no está en el servidor: enviándolo para moverlo…».** El proyecto se
  creó en este equipo y no se había sincronizado. Pharos lo envía y lo mueve
  sin que tengas que hacer nada. Si dice que no se pudo enviar, comprueba la
  conexión y vuelve a pulsar «Mover y compartir».
- **No veo un proyecto que sí existe.** Está en otro workspace: cámbialo en el
  selector de la parte de arriba del menú lateral.
- **Eliminé un proyecto por error.** En la app de escritorio está en la
  Papelera de «Administración › General» (capítulo 15): «Restaurar» lo
  devuelve con todo lo que se borró con él, hasta que se cumple su plazo.
- **El proyecto que buscaba ha desaparecido.** Si se eliminó en otro equipo, al
  sincronizar desaparece también aquí. Si abres un enlace a un proyecto que ya
  no existe, Pharos te lleva a la lista.

## En el móvil

- La lista muestra cada proyecto como una tarjeta: su insignia, su nombre y una
  línea con el plan, la ejecución y el último acceso.
- El menú de orden no aparece; el buscador sí.
- El menú «⋯» de cada proyecto se abre como una hoja desde abajo.
- «Nuevo proyecto» ocupa toda la pantalla, con los botones del paso abajo.
- Dentro de un proyecto, la cabecera se reduce a los botones de la sección, y
  el nombre del proyecto pasa a la barra superior.

## Consejos

- Crea un proyecto por producto o por versión importante que pruebes por
  separado (por ejemplo, «Pharos 0.6» y «Pharos 0.7»), no uno por ciclo de
  pruebas: los ciclos van dentro del proyecto (capítulo 9).
- Al crear un proyecto, Pharos sugiere un prefijo sacado del nombre y libre
  entre tus proyectos («Pharos» → `PHA-`). Ajústalo antes de crear casos, ahí
  mismo o en «Ajustes del proyecto» (capítulo 14): la clave de un caso no
  cambia una vez asignada, porque viaja como tag (por ejemplo, `@PH-001`) en
  la automatización.
- Dos prefijos se solapan si son iguales (sin contar el separador final ni
  las mayúsculas) o si uno empieza por el otro, como `PH-` y `PHA-`: Pharos no
  lo permite, porque una búsqueda o una importación por `PH` encontraría los
  casos de los dos proyectos.
- Para un proyecto parecido a otro (la versión siguiente del mismo producto,
  por ejemplo), créalo «A partir de uno existente» con ese proyecto: nace con sus
  campos personalizados, sus dígitos, su historial del plan exportado, sus
  bandas de riesgo y, en
  el escritorio, su retención de evidencias. Solo se copian ajustes, nunca el
  nombre, el prefijo ni los datos, y una sola vez: después, cada proyecto
  cambia por su cuenta. Como los proyectos se sincronizan entre tus equipos,
  no hace falta exportar los ajustes para usarlos en otro equipo.
- Exporta el ZIP como copia periódica fuera de Pharos: lleva el plan (.pdf y
  .xlsx) y cada caso (.xlsx y .pdf). La Papelera solo guarda lo eliminado en
  este equipo y durante su plazo.

## Véase también

- Capítulo 3, «Inicio»: el resumen de todos tus proyectos.
- Capítulo 5, «Plan de pruebas»: lo primero que se escribe en un proyecto
  nuevo.
- Capítulo 14, «Ajustes del proyecto».
- [Guía de pruebas de la beta](../guia-beta.md), apartado 4.3 «Plan, casos y
  exportaciones».
- [Glosario](../GLOSARIO.md): «Proyecto», «Prefijo de ID de caso», «Recientes».

---

← [Inicio](03-inicio.md) · [Índice](README.md) · [Plan de pruebas](05-plan.md) →
