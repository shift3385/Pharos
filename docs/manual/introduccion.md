<!-- Generado por `npm run manual` desde docs/manual/fuentes/introduccion.md. No lo edites a mano: edita la fuente. -->

# Introducción

## Qué es Pharos

Pharos es una aplicación para gestionar las pruebas de software de un
proyecto, de principio a fin: el plan de pruebas, los requisitos, los casos de
prueba, los ciclos, la ejecución de las pruebas, los defectos y la
trazabilidad entre todos ellos. Sigue las normas y el vocabulario de la
profesión (ISO/IEC/IEEE 29119 y el temario ISTQB), así que lo que preparas en
Pharos se entiende fuera de Pharos.

Resuelve un problema habitual: que las pruebas de un proyecto acaben
repartidas entre hojas de cálculo, documentos y correos, sin saber qué se
probó, qué falta ni qué requisito cubre cada caso. En Pharos todo queda en un
mismo sitio, enlazado y con su historial.

Pharos guarda tus datos cifrados en tu equipo, así que puedes seguir
trabajando sin conexión, y los sincroniza con un servidor cuando la hay. Un
asistente de IA, que es opcional, te ayuda a redactar requisitos, casos y
partes del plan; nada de lo que propone se guarda sin que lo aceptes.

## Formas de usar Pharos

- **La app de escritorio**, en Windows. Trabaja también sin conexión y se
  sincroniza al recuperarla.
- **La versión web**, desde el navegador, cuando quien administra Pharos ha
  publicado un servidor. No hay nada que instalar: entras con la dirección que
  te den.

## Qué cubre este manual

Este manual explica, pantalla a pantalla, cómo se **usa** Pharos: entrar,
moverse por la aplicación y trabajar en cada parte, del plan de pruebas a las
integraciones. También dice qué hacer cuando algo no sale y recoge todos los
atajos de teclado y un glosario en dos apéndices. Al final, «Soporte y
contacto» dice a quién escribir si algo falla y qué incluir.

No cubre la instalación de la app, los requisitos del equipo ni la puesta en
marcha de un servidor: eso va en el manual de instalación y despliegue. Si la
app no está instalada o no sabes a qué servidor conectarte, pregunta a quien
administra Pharos en tu organización.

## A quién va dirigido

A todas las personas que usan Pharos, cada una según lo que hace:

- **Quien trabaja solo.** En su workspace «Personal» es siempre Test Manager:
  puede hacerlo todo.
- **Los miembros de un workspace compartido**, según su rol:
  - **Test Manager:** dirige las pruebas. Gestiona los miembros y las reglas
    del workspace, aprueba los planes y configura las integraciones.
  - **Test Analyst:** diseña y ejecuta las pruebas. Escribe requisitos, casos y
    ciclos, edita el plan, ejecuta, importa resultados, gestiona defectos y
    aprueba casos.
  - **Automation Engineer:** escribe casos y configuraciones, ejecuta, importa
    los resultados de las pruebas automáticas y gestiona defectos.
  - **Product Owner:** escribe requisitos, informa de defectos y añade
    adjuntos; ve todo lo demás.
  - **Viewer:** consulta y exporta, pero no cambia nada.
- **Quien administra el servidor:** gestiona las cuentas de usuario, la
  seguridad y la auditoría del servidor.

El capítulo 20 explica con detalle qué puede hacer cada rol.

## Qué capítulos te interesan

El manual se organiza en cinco partes. Cada número lleva a su capítulo; al
pasar el ratón por encima se ve su nombre.

| Parte | Capítulos | Para quién |
| --- | --- | --- |
| Primeros pasos | [1](01-acceso.md "1. Acceso y cuenta") · [2](02-navegacion.md "2. La aplicación de un vistazo") · [3](03-inicio.md "3. Inicio") · [18](18-movil.md "18. Pantallas estrechas y móvil") · [19](19-errores.md "19. Si algo sale mal") | Todos |
| Organizar el proyecto | [4](04-proyectos.md "4. Proyectos") · [5](05-plan.md "5. Plan de pruebas") · [6](06-tablero.md "6. Tablero") · [14](14-ajustes.md "14. Ajustes del proyecto") | Test Manager |
| Diseñar las pruebas | [7](07-requisitos.md "7. Requisitos") · [8](08-casos.md "8. Casos de prueba") · [13](13-trazabilidad.md "13. Trazabilidad") · [17](17-ia.md "17. Asistente de IA") | Test Analyst, Product Owner, Automation Engineer |
| Ejecutar y registrar | [9](09-ciclos.md "9. Ciclos de prueba") · [10](10-ejecuciones.md "10. Ejecuciones e importación de resultados") · [11](11-ejecucion-manual.md "11. Ejecución manual") · [12](12-defectos.md "12. Defectos") · [16](16-evidencias.md "16. Evidencias") | Test Analyst, Automation Engineer, Product Owner |
| Equipo y servidor | [15](15-administracion.md "15. Administración") · [20](20-equipo.md "20. Trabajo en equipo") · [21](21-integraciones.md "21. Integraciones") | Test Manager, administrador del servidor, Automation Engineer |

## Lo que se da por sabido

- Manejar un ordenador y un navegador: ventanas, menús, copiar y pegar.
- Los conceptos generales de las pruebas de software: plan de pruebas, caso de
  prueba, ciclo, ejecución y defecto. El manual explica cómo los trata Pharos,
  no la teoría.
- No hace falta programar. Solo el capítulo 21 (integraciones con la
  integración continua) supone algo de experiencia técnica.

## Cómo leer este manual

**El ejemplo.** Todo el manual cuenta una sola historia: Liomar Rodríguez,
responsable de QA, prueba la propia aplicación Pharos con su proyecto
«Pharos», desde el plan de pruebas hasta los defectos. En los capítulos de
equipo aparece su compañero Jorge L. Meneses Yero y, en la administración del
servidor, la cuenta «Administrador». Cada capítulo usa lo que crearon los
anteriores, así que leídos en orden se entienden mejor; también puedes ir
directo al que necesites.

**Cada capítulo** empieza con una entradilla: para qué sirve y qué aprendes en
él. Sigue con «Paso a paso» (cada paso con su captura) y termina con los
atajos de teclado, «Si algo no sale», el móvil, consejos y «Véase también».

**Convenciones:**

| Así se ve | Qué significa |
| --- | --- |
| «Nuevo caso» | Un texto tal como aparece en pantalla |
| **«Guardar»** | Un botón, enlace u opción que pulsas |
| Ctrl+K, Intro, Esc | Una tecla o una combinación de teclas |
| «Administración › Seguridad» | Un camino: abre lo primero y, dentro, lo segundo |
| Una palabra en **negrita** | Lo importante de una frase |

---

[Índice](README.md) · [Acceso y cuenta](01-acceso.md) →
