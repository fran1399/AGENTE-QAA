# M-45.8.4 — Decisión Release Candidate

**Fecha:** 2026-12-16 · **Decisión: `READY LOCAL + EXTERNAL VALIDATION PENDING`**

No se declara `RELEASE CANDIDATE` (faltan P0 de publicación y verificaciones externas P1)
ni, por supuesto, `PRODUCTION READY`. Tampoco `READY FOR RELEASE CANDIDATE VALIDATION`
en sentido estricto, porque esa validación exige CI sobre *este* árbol (hoy el remoto
verde es de `df6b65a`, anterior al trabajo M-45.7.x/M-45.8.3 sin versionar).

## Justificación por criterio (definidos en M-45.8.2 §6)

| Dimensión | Evidencia | Estado |
|---|---|---|
| Funcionalidad | 651 tests en el árbol; tres modos reales demostrados (serial reciente con los LLM verdes en M-45.8.3; en esta pasada solo fallaron por cuota externa) | PASS (local) |
| Seguridad | Controles M-45.7.x verificados en local; externos NOT VERIFIED con fail-closed | PASS local / NOT VERIFIED externo |
| Calidad | Serial 651/651 en M-45.8.3; en esta pasada 645 pass + 3 fail 429 clasificados; sin cobertura medida | PASS con limitación |
| Rendimiento | Límites por diseño (timeouts/topes) ejercitados; sin benchmarks | Limitado |
| Instalación | Copia limpia reproducible (M-45.6) sobre el árbol base; el árbol actual suma regresiones verdes locales | PASS (local) |
| Compatibilidad | Formatos aditivos v1→v2, contratos intactos, suites históricas verdes | PASS |
| Recuperación | Backup/restore SHA-256 verificado; recuperación tras reinicio probada | PASS |
| Documentación | Informes por fase + esta decisión; README publicado y consistente | PASS |
| CI/CD | Determinista verde en remoto sobre `df6b65a`; **este árbol nunca corrió en CI**; autónomo sin secreto | **FAIL (para RC)** hasta M-45.9 |
| Evidencias | Suites, artefactos CI publicados, escaneos sin secretos | PASS |
| Operación | Despliegue de referencia endurecido (Dockerfile/compose) **sin build real** | NOT VERIFIED |

## Condiciones para pasar a READY FOR RELEASE CANDIDATE VALIDATION

1. **M-45.9:** versionar/publicar este árbol (o su subconjunto auditado) y obtener CI
   determinista verde **sobre ese commit**, con artefactos.
2. Re-correr la paralela completa **sin el bloqueo de cuota** (reset o proveedor pago)
   y dejarla verde sobre el mismo árbol.
3. Verificaciones externas mínimas del plan M-45.8.2 (§5): sandbox Docker real, 1 KMS real,
   1 IdP real con MFA, 3 conectores autenticados, TLS de CA + proxy desplegado.

Cumplidas 1–2 sin 3, el estado correcto sigue siendo `READY LOCAL + EXTERNAL VALIDATION PENDING`
(versión publicable y verificable, sin afirmaciones empresariales). Recién con 1+2+3
corresponde evaluar `RELEASE CANDIDATE` — nunca `PRODUCTION READY` sin validación independiente.
