## Qué cambia

<!-- Ítem del backlog (p. ej. FIX-01, IA-08) y resumen en una o dos frases. -->

## Definición de hecho (CONTRIBUTING.md)

- [ ] `npm run verify` en verde
- [ ] `cargo test` y `npm run check:rust` en verde (si se tocó Rust)
- [ ] `npm test` en `server/` en verde (si se tocó el backend)
- [ ] Probado en la app o en el navegador
- [ ] Documentación al día: README · ARCHITECTURE · ROADMAP · fragmento en `changes/` · GLOSARIO · ADR · spec · PROGRESO · `docs/manual/PENDIENTES.md` (los que apliquen)
- [ ] Migraciones y formatos según `docs/VERSIONING.md` §6 (si aplica), con el número reservado en `scripts/migration-registry.json`
- [ ] Checks de CI en verde; excepciones nuevas en las allowlists justificadas (ADR-0021)
