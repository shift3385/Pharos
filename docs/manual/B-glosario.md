<!-- Generado por `npm run manual` desde docs/manual/fuentes/glosario.md. No lo edites a mano: edita la fuente. -->

# Apéndice B. Glosario

## A

**Administrador del servidor.** Un rol de todo el servidor, no de un
workspace: gestiona las cuentas en «Administración › Usuarios». Un Test
Manager no lo es por serlo, y serlo no da acceso a los proyectos de nadie.
Capítulos [1](01-acceso.md "1. Acceso y cuenta") y [15](15-administracion.md "15. Administración").

**Alias.** El nombre con el que Pharos te nombra: en el menú lateral, el menú
de usuario, los miembros de un workspace, las revisiones y los avisos. No es
tu nombre oficial. Capítulo [1](01-acceso.md "1. Acceso y cuenta").

**Aprobación independiente.** La regla del workspace que dice quién aprueba:
activada, nadie aprueba lo que escribió. Desactivada (siempre en «Personal»),
aprueba también el autor y queda como «aprobación propia». Solo la cambia un
Test Manager. Capítulos [5](05-plan.md "5. Plan de pruebas"), [8](08-casos.md "8. Casos de prueba") y [20](20-equipo.md "20. Trabajo en equipo").

**Auditoría.** El registro de cada cambio de tu cuenta: quién lo hizo, qué
cambió, el antes y el después, y si el registro está íntegro. Está en
«Administración › Auditoría»; el Test Manager ve también lo de los demás
miembros. Capítulos [15](15-administracion.md "15. Administración") y [20](20-equipo.md "20. Trabajo en equipo").

## B

**Banda de riesgo.** Los tramos que convierten el nivel de riesgo de un
requisito (probabilidad × impacto, de 1 a 25) en bajo, medio o alto. Por
defecto, bajo hasta 4 y medio hasta 12; se cambian en «Ajustes del proyecto».
Capítulos [7](07-requisitos.md "7. Requisitos"), [13](13-trazabilidad.md "13. Trazabilidad") y [14](14-ajustes.md "14. Ajustes del proyecto").

**Baseline.** Una foto fija de un conjunto de casos, cada uno con su revisión
exacta y su estado, por ejemplo la regresión de una versión. No se edita ni
se borra, y se puede comparar con el estado actual o con otra. Capítulo [8](08-casos.md "8. Casos de prueba").

**Básico avanzado.** El tipo de caso que repite el mismo escenario con varios
datos, uno por fila de su tabla de ejemplos. En Gherkin es un «Scenario
Outline» con «Examples». Capítulo [8](08-casos.md "8. Casos de prueba").

## C

**Campo personalizado.** Un campo que tu equipo añade a los casos o a los
defectos de un proyecto (texto, número, fecha, selección, usuario…). Se define
en «Ajustes del proyecto», con su nombre, su clave fija y si es obligatorio.
Capítulo [14](14-ajustes.md "14. Ajustes del proyecto").

**Carpeta de descarga.** La carpeta donde Pharos guarda lo que exportas: el
plan, los informes, la matriz o el proyecto en ZIP. Se elige en
«Administración › General» y es de cada equipo. Capítulos [4](04-proyectos.md "4. Proyectos") y [15](15-administracion.md "15. Administración").

**Caso de prueba.** Describe cómo comprobar un comportamiento: precondiciones,
pasos y resultado esperado. Tiene un ID con el prefijo del proyecto
(`PH-001`) que no cambia, y enlaza los requisitos que comprueba.
Capítulo [8](08-casos.md "8. Casos de prueba").

**Ciclo de prueba.** Los casos que se ejecutan en una ronda concreta (una
regresión, un sprint), contra una build y un entorno, en unas
configuraciones. Pasa por «Planificado», «Activo» y «Cerrado».
Capítulo [9](09-ciclos.md "9. Ciclos de prueba").

**Clave de recuperación de la base local.** La clave de 56 caracteres que
abre tus datos en un equipo nuevo o tras reinstalar Windows. Está en
«Administración › Seguridad». No es lo mismo que los códigos de recuperación
de la cuenta. Capítulos [1](01-acceso.md "1. Acceso y cuenta"), [15](15-administracion.md "15. Administración") y [19](19-errores.md "19. Si algo sale mal").

**CLI `pharos`.** El programa de línea de comandos que instala la app. Desde
una terminal sube informes de pruebas a un proyecto, en este equipo o en el
servidor, y `pharos doctor` comprueba que todo está bien. Capítulo [21](21-integraciones.md "21. Integraciones").

**Cobertura.** El porcentaje de requisitos cubiertos: los que tienen al menos
un caso que no está obsoleto. Un requisito sin ningún caso es un hueco de
cobertura y sale en rojo en la matriz. Capítulo [13](13-trazabilidad.md "13. Trazabilidad").

**Cobertura ponderada por riesgo.** La cobertura en la que cada requisito
pesa según su nivel de riesgo: cubrir uno de nivel 20 cuenta cinco veces más
que uno de nivel 4. Los requisitos sin riesgo evaluado se cuentan aparte.
Capítulos [13](13-trazabilidad.md "13. Trazabilidad") y [14](14-ajustes.md "14. Ajustes del proyecto").

**Código de recuperación de la cuenta.** Uno de los diez códigos de un solo
uso que Pharos te enseña una vez, al crear la cuenta, para entrar si olvidas
la contraseña. No es la clave de recuperación de la base local.
Capítulo [1](01-acceso.md "1. Acceso y cuenta").

**Configuración.** Dónde se ejecuta una prueba: navegador, sistema,
dispositivo e idioma. Se define en «Ajustes del proyecto», y ejecutar un
ciclo crea un run por cada una de sus configuraciones. Capítulos [9](09-ciclos.md "9. Ciclos de prueba") y
[14](14-ajustes.md "14. Ajustes del proyecto").

**Conflicto de sincronización.** Lo que pasa cuando el mismo campo se cambia
de dos formas en dos sitios sin sincronizar entre medias. Eliges campo a
campo «Mi versión» o «Versión del servidor»; los cambios en campos distintos
se combinan solos. Capítulo [15](15-administracion.md "15. Administración").

**Criterios de salida.** Las condiciones del plan (paso 20, «Criterios de
cierre») para dar por terminada la prueba. Cada uno es «Bloqueante» u
«Orientativo». El Inicio los evalúa, y «Cerrar ciclo…» pide justificar los
bloqueantes que no se cumplen. Capítulos [3](03-inicio.md "3. Inicio"), [5](05-plan.md "5. Plan de pruebas") y [9](09-ciclos.md "9. Ciclos de prueba").

## D

**Dataset.** Una tabla de datos con nombre, guardada en la «Biblioteca», con
una columna por parámetro y una fila por juego de datos. Un caso vinculado se
ejecuta una vez por fila y solo pasa si pasan todas. Capítulos [8](08-casos.md "8. Casos de prueba"), [11](11-ejecucion-manual.md "11. Ejecución manual")
y [13](13-trazabilidad.md "13. Trazabilidad").

**Defecto.** El registro de algo que no funciona como se esperaba, con su
severidad, su prioridad, cómo reproducirlo y sus vínculos. Avanza de «Nuevo»
a «Cerrado», y puede quedar «Rechazado» o «Aplazado». Capítulo [12](12-defectos.md "12. Defectos").

**Diagnóstico.** El ZIP que guarda «Exportar diagnóstico» para informar de un
fallo: la versión, el sistema y los registros recientes. Nunca lleva tus
datos ni tus claves. Capítulos [15](15-administracion.md "15. Administración") y [19](19-errores.md "19. Si algo sale mal").

## E

**Ejecución manual.** La prueba hecha a mano en el ejecutor: marcas cada paso
(Pasa, Falla, Bloqueado u Omitido), anotas lo obtenido y adjuntas evidencias.
Cada vez que guardas queda un intento, que ya no cambia. Capítulo [11](11-ejecucion-manual.md "11. Ejecución manual").

**Escape.** Un defecto encontrado fuera de las pruebas, por ejemplo en
producción. Se marca con «Encontrado fuera de las pruebas (escape)» y cuenta
para el último ciclo cerrado antes de darlo de alta. Capítulos [3](03-inicio.md "3. Inicio") y [12](12-defectos.md "12. Defectos").

**Evidencia.** Un archivo adjunto (captura, vídeo, registro o traza) de una
tarjeta, un defecto, un resultado o un informe. Se guarda cifrada; en
«Administración › Evidencias», el almacén de evidencias dice cuánto ocupan, y
la retención, cuánto se conserva cada tipo. Capítulos [11](11-ejecucion-manual.md "11. Ejecución manual"), [12](12-defectos.md "12. Defectos") y [16](16-evidencias.md "16. Evidencias").

## F

**Flaky.** Un test inestable: pasó después de fallar, por ejemplo en un
reintento. La matriz lo marca con un aviso, y la tasa de flaky es una de las
métricas de cada ciclo. Capítulos [3](03-inicio.md "3. Inicio"), [10](10-ejecuciones.md "10. Ejecuciones e importación de resultados") y [13](13-trazabilidad.md "13. Trazabilidad").

## G

**Gadget.** Cada tarjeta de la pizarra del Inicio: las cifras clave, la
ejecución por proyecto, los criterios de salida, las ejecuciones diarias, las
próximas pruebas o la tendencia de ciclos. Con «Personalizar Inicio» los
mueves, cambias su tamaño o los ocultas. Capítulo [3](03-inicio.md "3. Inicio").

**Gherkin.** El lenguaje Given/When/Then en el que Pharos escribe cada caso
(salvo las checklists), sincronizado con su formulario y listo para
automatizar. La clave del caso y las de sus requisitos viajan en él como tags
(`@PH-001`, `@REQ-001`).
Capítulos [7](07-requisitos.md "7. Requisitos") y [8](08-casos.md "8. Casos de prueba").

## H

**Hallazgo.** Una regla incumplida en un sitio (un archivo y una línea, o una
página y un elemento), que traen los análisis de seguridad o accesibilidad.
Con «Triaje» lo marcas como falso positivo, riesgo aceptado o corregido.
Capítulos [10](10-ejecuciones.md "10. Ejecuciones e importación de resultados") y [13](13-trazabilidad.md "13. Trazabilidad").

## I

**Informe de cierre.** El informe final de un ciclo cerrado según
ISO/IEC/IEEE 29119-3, con su ID `TCR-…`: desviaciones, decisión de salida,
medidas, riesgos residuales y lecciones aprendidas. Se exporta en PDF y
Excel. Capítulo [9](09-ciclos.md "9. Ciclos de prueba").

**Informe de estado.** El documento que resume una ronda de pruebas para
quien decide: resultados, defectos y cobertura. Sale desde un ciclo o un run
y se exporta en PDF y Excel. Capítulos [9](09-ciclos.md "9. Ciclos de prueba") y [11](11-ejecucion-manual.md "11. Ejecución manual").

**Invitación.** Un código de un solo uso, con un rol, para que alguien entre
en un workspace compartido. Solo se ve al crearlo, caduca en 1, 7 o 30 días y
se usa con «Unirse con un código…». Capítulos [15](15-administracion.md "15. Administración") y [20](20-equipo.md "20. Trabajo en equipo").

## M

**Matriz de trazabilidad.** La tabla que cruza requisitos, casos, último
resultado y defectos para responder a «¿está probado este requisito?».
Ordena los requisitos por riesgo, de mayor a menor. Capítulo [13](13-trazabilidad.md "13. Trazabilidad").

## N

**No-go.** Véase «Veredicto».

**Nombre oficial.** Tu nombre y apellidos, guardados en tu perfil. Pharos te
nombra en pantalla con tu alias. Capítulo [1](01-acceso.md "1. Acceso y cuenta").

## P

**Papelera.** Donde va lo que eliminas en la app de escritorio, en
«Administración › General». Desde ella se restaura, con su clave y su
historial, hasta que se cumple la retención. En la web, lo eliminado no se
recupera. Capítulos [2](02-navegacion.md "2. La aplicación de un vistazo") y [15](15-administracion.md "15. Administración").

**Paso compartido.** Unos pasos con nombre, por ejemplo «Iniciar sesión»,
guardados en la «Biblioteca» para usarlos en muchos casos. Puede llevar
parámetros; el caso sigue su última versión o se fija en una. Capítulo [8](08-casos.md "8. Casos de prueba").

**Plan de pruebas.** El documento que dice qué se prueba, cómo, con qué
medios, quién y cuándo. Hay uno por proyecto; Pharos lo redacta en 22 pasos
según ISO/IEC/IEEE 29119-3 y se revisa y aprueba como un caso.
Capítulo [5](05-plan.md "5. Plan de pruebas").

**Por confirmar.** El estado de un caso que falló y cuyo defecto ya está
corregido: toca volver a probarlo. También es un estado del defecto, antes de
«Cerrado». Capítulos [12](12-defectos.md "12. Defectos") y [13](13-trazabilidad.md "13. Trazabilidad").

**Prefijo.** Las letras con las que empiezan las claves de los casos de un
proyecto (`PH-` da PH-001, PH-002…). Se elige al crear el proyecto y se
cambia en «Ajustes del proyecto»; dos proyectos no pueden tener prefijos que
se solapen. Capítulos [4](04-proyectos.md "4. Proyectos") y [14](14-ajustes.md "14. Ajustes del proyecto").

**Prioridad.** La urgencia de algo. En un defecto (crítica, alta, media o
baja) es la urgencia del arreglo, distinta de la severidad. Los requisitos y
los casos también tienen la suya. Capítulos [7](07-requisitos.md "7. Requisitos"), [8](08-casos.md "8. Casos de prueba") y [12](12-defectos.md "12. Defectos").

**Propuesta de la IA.** Lo que la IA sugiere: requisitos, casos o textos del
plan. Nada se aplica sin que lo aceptes, y lo aceptado lleva la marca «IA ·
pendiente de revisión» hasta que alguien lo revisa. Capítulos [7](07-requisitos.md "7. Requisitos") y [17](17-ia.md "17. Asistente de IA").

**Proveedor de IA.** El servicio que hace el trabajo de la IA, con tu propia
clave: Gemini, OpenAI, Claude, OpenRouter o uno compatible, u Ollama sin
internet. Se elige en «Administración › Motor de IA». Capítulos [15](15-administracion.md "15. Administración") y
[17](17-ia.md "17. Asistente de IA").

**Proyecto.** El producto, o la versión de un producto, que pruebas. Dentro
viven su plan, su tablero, sus requisitos, sus casos, sus ciclos, sus
ejecuciones, sus defectos y su matriz. Capítulo [4](04-proyectos.md "4. Proyectos").

## Q

**Quality gate.** Véase «Criterios de salida».

## R

**Reapertura.** Que un defecto vuelva a «Abierto» desde «Por confirmar» o
«Cerrado». Pharos cuenta las reaperturas, y su tasa es una de las métricas de
cada ciclo. Capítulos [3](03-inicio.md "3. Inicio") y [12](12-defectos.md "12. Defectos").

**Requisito.** Lo que la aplicación debe hacer y, por tanto, lo que hay que
comprobar. Tiene un ID estable (`REQ-001`), una prioridad y, si quieres, un
riesgo. Capítulo [7](07-requisitos.md "7. Requisitos").

**Revisión.** Tiene dos sentidos. El flujo en el que otra persona revisa y
aprueba un caso o un plan; y cada versión guardada de un elemento, que se
puede restaurar y que un ciclo congela al ejecutarse. Capítulos [5](05-plan.md "5. Plan de pruebas"), [8](08-casos.md "8. Casos de prueba")
y [9](09-ciclos.md "9. Ciclos de prueba").

**Rol.** Lo que puedes hacer en un workspace: Test Manager, Test Analyst,
Automation Engineer, Product Owner o Viewer (solo lectura). En «Personal»
eres siempre Test Manager. Capítulos [15](15-administracion.md "15. Administración") y [20](20-equipo.md "20. Trabajo en equipo").

**Run.** Una ejecución concreta de pruebas. Sale de un ciclo (uno por
configuración), de «Nuevo run manual» o de un informe de tu automatización
importado con «Importar informe». Capítulos [9](09-ciclos.md "9. Ciclos de prueba"), [10](10-ejecuciones.md "10. Ejecuciones e importación de resultados") y [11](11-ejecucion-manual.md "11. Ejecución manual").

## S

**Servidor.** El equipo con el que Pharos sincroniza tus datos y que
comparte los workspaces. En la app de escritorio se elige en la pantalla de
entrada, con la sesión cerrada; cada servidor tiene sus propias cuentas.
Capítulo [1](01-acceso.md "1. Acceso y cuenta").

**Severidad.** El impacto de un defecto en el sistema: crítica, mayor, menor
o trivial. No es la prioridad. Los hallazgos de un análisis también tienen
severidad. Capítulos [10](10-ejecuciones.md "10. Ejecuciones e importación de resultados") y [12](12-defectos.md "12. Defectos").

**Sin vincular.** La bandeja de «Ejecuciones» donde esperan los tests
importados que no llevan la clave de un caso. Se vinculan una sola vez y sus
resultados pasados y futuros cuentan para el caso. Capítulo [10](10-ejecuciones.md "10. Ejecuciones e importación de resultados").

**Sincronización.** El envío y la recepción de cambios entre tu equipo y el
servidor. Pharos sincroniza al entrar y al volver la conexión; el pie del
menú lateral dice cómo está, y «Sincronizar ahora» lo hace al momento.
Capítulos [2](02-navegacion.md "2. La aplicación de un vistazo") y [15](15-administracion.md "15. Administración").

## T

**Tablero.** El kanban de cada proyecto para el trabajo de QA que no es un
caso ni un defecto. Cada tarjeta avanza de «Backlog» a «Hecho», con su
prioridad, sus etiquetas y sus adjuntos. Capítulo [6](06-tablero.md "6. Tablero").

**Token de proyecto.** La credencial con la que un CI sube resultados a un
proyecto. La crea un Test Manager en «Integraciones», actúa en su nombre y
nunca puede más que su rol. Se ve una sola vez y caduca. Capítulos [15](15-administracion.md "15. Administración") y
[21](21-integraciones.md "21. Integraciones").

**Token personal.** La credencial de tu propia línea de comandos, el CLI
`pharos`. Se crea en «Mi perfil › Tokens personales», sirve para todos tus
workspaces o para uno, y se ve una sola vez. Capítulo [21](21-integraciones.md "21. Integraciones").

## V

**Veredicto.** La decisión al cerrar un ciclo: «Go», «Go con riesgos» (la
versión sale con los riesgos justificados) o «No-go» (no sale y toca repetir
la prueba). Queda con las cifras de ese momento, congeladas. Capítulos [3](03-inicio.md "3. Inicio")
y [9](09-ciclos.md "9. Ciclos de prueba").

## W

**Webhook.** Un aviso que Pharos envía a otra herramienta (Slack, un bot de
PRs, Jenkins) cuando pasa algo en el workspace, como cerrar un ciclo o
cambiar un defecto. Cada envío va firmado. Capítulo [21](21-integraciones.md "21. Integraciones").

**Workspace.** El espacio de trabajo donde viven tus proyectos. «Personal» es
el tuyo; uno compartido, en el servidor, reúne a tu equipo con un rol cada
uno. El selector de arriba del menú lateral dice en cuál estás.
Capítulos [2](02-navegacion.md "2. La aplicación de un vistazo") y [20](20-equipo.md "20. Trabajo en equipo").

---

← [Apéndice A. Atajos de teclado](A-atajos-de-teclado.md) · [Índice](README.md)
