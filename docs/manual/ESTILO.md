# Guía de estilo del manual de usuario

Cómo se escribe el manual (`docs/manual/fuentes/` y los pies de los tours).
Recoge las decisiones del responsable de QA al revisarlo; quien escriba o
regenere un capítulo la sigue, y [REVIEW.md](REVIEW.md) la comprueba.

## Cada cosa en su sitio

- **La entradilla del capítulo** (en la fuente, «## Para qué sirve») se
  imprime sin título, justo bajo el del capítulo. Tiene siempre la misma forma,
  la del capítulo 1:
  1. Un párrafo de unas tres líneas: para qué sirve esta parte de Pharos.
  2. Un párrafo de unas tres líneas: cómo se usa, a grandes rasgos.
  3. La lista «En este capítulo aprendes a:», de tres a cinco puntos.

  Sin detalles: nada que luego explique un paso, ni lo de otros capítulos.
- **Los pasos** llevan el detalle, cuando el lector lo tiene delante en la
  captura. Lo que no cabe en el pie va en una nota del paso
  («### Paso <id>» en la fuente).
- **El glosario** (apéndice B) define los términos y aclara los que se
  confunden. El capítulo no repite definiciones: como mucho, lo enlaza en
  «Véase también».
- **Otros capítulos:** no se explica aquí lo que se ve en otro. Una remisión de
  una línea, y solo si el lector la necesita en ese momento.
- **La introducción** ya cuenta el ejemplo (Liomar prueba Pharos) y las
  convenciones: los capítulos no los repiten.

## Frases y formato

- Español de España, de «tú», frases cortas y palabras sencillas.
- «Comillas latinas» para lo que se ve en pantalla, tal cual; **«negrita»**
  para lo que se pulsa; un camino con «›»: «Administración › Seguridad».
- Las teclas, como texto normal: Ctrl+K, Intro, Esc.
- En las tablas que dicen para quién es algo, solo los roles, sin matices.
- En las partes sin número (introducción, soporte, glosario), un capítulo se
  cita como `[[N]]`: el generador pone el enlace y su nombre.
