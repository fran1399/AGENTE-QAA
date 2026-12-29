# M-45.8.1 — Revisión de calidad

**Fecha:** 2026-12-16 · Solo lectura; sin re-ejecuciones en esta auditoría (se reutiliza la evidencia de M-45.7.6, cuyo árbol no cambió salvo documentación).

## Inventario de pruebas

- **60 archivos spec** en `automation/tests/` (649 tests ejecutables reportados por Playwright).
- Capas: unitarios de motores (runner, pipeline, seguridad, observabilidad), integración API/servicios reales sobre stores temporales, E2E Chromium contra app+API reales, y ejecuciones LLM reales (m41.2, control-center manual, m42.4 autónomo).
- Python (QA Core) con suite propia en CI (`qa/tools/test_*.py` + integración).

## Qué prueban (honestidad)

| Tipo | Ejemplo | Valor |
|---|---|---|
| Comportamiento real | Runner contra demo autocontenida, API+Dashboard Chromium, misiones con OpenCode real | Alto: es la evidencia fuerte de las suites |
| Arnés local declarado | Docker falso (m4571), IdP local firmado (m4573), proveedores HTTP locales (m4574), certificados openssl de fixture (m4575), CLI falso (aislamiento M-43) | Medio: prueban protocolo/cableado; **nunca** se presentaron como servicio externo real |
| Mocks puros | Sustituciones de motores en tests unitarios históricos (p. ej. executor determinista en suites de pipeline) | Bajo para integración; legítimos a nivel unitario y declarados |

Regla aplicada en toda la serie: **sin resultado = sin evidencia** — los arneses se nombran como tales en cada informe de fase.

## Resultados vigentes

- Serial **649/649 PASS** y paralela **649/649 PASS** (cierre M-45.7.6, 2026-12-15/16).
- Flakiness conocida y clasificada: latencia LLM bajo paralelismo (timeouts de tarea 120s, `TEST_INFRASTRUCTURE`, PASS aislado) y teardown Firefox en matrices bajo carga. Ninguno oculto ni convertido en warning.
- Sin tests omitidos al cierre (las corridas finales no reportaron did-not-run).

## Brechas de calidad

1. **Sin cobertura medida** (no hay tool de coverage configurado): la suficiencia se juzga por comportamiento cubierto, no por porcentaje — aceptable pero no auditable por métrica.
2. **Rendimiento:** sin benchmarks continuos; solo límites por diseño (timeouts, topes).
3. **Accesibilidad/regresión visual:** cubiertas por suites M-09/M-40.5 en verde dentro de la regresión.
4. Fixtures de test con tokens falsos deliberados (documentados en M-45.6): no son secretos, pero exigen lectura explícita al commitear el trabajo de M-45.7.x.

## Conclusión de calidad

La evidencia local es **fuerte y suficiente para validar diseño y comportamiento**; no sustituye la validación externa (ver auditoría principal, RC-F02…RC-F07).
