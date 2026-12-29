# M-45.8.4 — Validación final integral y evaluación Release Candidate · Informe final

- **Decisión: `READY LOCAL + EXTERNAL VALIDATION PENDING`**
  (no RELEASE CANDIDATE, no PRODUCTION READY — justificación en `M4584-RELEASE-CANDIDATE-DECISION.md`)
- Fecha: 2026-12-16

## 1. Decisión ejecutiva

QANTERA está completa y verificada en local (mismo código que pasó 651/651 en M-45.8.3),
pero **no existe evidencia suficiente para declararla Release Candidate**: el árbol
auditado no está publicado ni ejercitado por CI remoto, y ningún mecanismo externo
(Docker, KMS, IdP, conectores, CA) se verificó contra infraestructura real.

## 2. Estado funcional
Manual, visual y autónomo demostrados con ejecución real dentro de las suites.
En esta corrida final, los 3 tests dependientes del LLM fallaron por **cuota externa
429** (sonda: `FreeUsageLimitError`, reset ≈1.17h) — clasificado `ENVIRONMENT_BLOCKED`,
no defecto de producto (serial verde con idéntico código en M-45.8.3).

## 3. Estado arquitectónico
Sin duplicaciones de motor (un runtime, un runner, un orquestador, una API, un
`IntegrationManager`); adaptadores consolidados; contratos aditivos compatibles.
Detalle en `docs/archive/missions/M-41-M-54/M4581-ARCHITECTURE-REVIEW.md` (sin cambios desde entonces salvo M-45.8.3).

## 4. Estado de seguridad
Ver `docs/archive/missions/M-41-M-54/M4584-SECURITY-RESULTS.md`: PASS local en sandbox-fail-closed, envelope,
OIDC/MFA por política, conectores-mecanismo, TLS local, RBAC/aislamiento/auditoría;
`NOT VERIFIED` en todo lo externo. Sin vulnerabilidades críticas/altas abiertas en local.

## 5. Estado de calidad
651 tests (61 specs); sin medición de cobertura por configuración (no se inventan
porcentajes); flakiness residual solo por latencia/cuota LLM y teardown de navegadores,
siempre clasificada.

## 6. Estado operativo
Instalación reproducible demostrada (copia limpia M-45.6), backup/restore verificado,
health/shutdown probados, Dockerfile/compose endurecidos **sin build real**.
Multiinstancia no soportada (una instancia por root).

## 7. CI remoto
Determinista **verde sobre `df6b65a`** (runs 49468288889, 49469599676, 49470957976,
49472098627). **Este árbol (HEAD `df6b65a` + M-45.7.x/M-45.8.3 en working tree) nunca
corrió en CI.** Job `autonomous`: omitido por diseño en pushes y **NOT VERIFIED**
(sin secreto `QAA_LLM_API_KEY` en el repo).

## 8. Resultados de pruebas (esta pasada)

| Validación | Resultado |
|---|---|
| Typecheck + builds (4) | **PASS** |
| Serial completa (651) | **645 PASS, 3 FAIL, 3 DID NOT RUN** — los 3 FAIL son los LLM-dependientes por 429; duración 21.1m |
| Paralela completa | **No re-ejecutada** tras confirmar 429 (no insistir consumiendo cuota; evidencia previa: 649/649 en M-45.7.6 y 651/651 en M-45.8.3 con el mismo código) |
| Dirigidas de seguridad previas en la serie | 40/40 PASS (M-45.7.6) |

## 9. Brechas externas

Docker real, KMS/HSM, IdP+MFA reales, cuentas de los 10 conectores (3 prioritarios en el
plan), certificado CA + proxy, proveedor LLM estable y publicación del árbol actual.
Registro accionable E-01…E-09 en `docs/archive/missions/M-41-M-54/M4582-EXTERNAL-DEPENDENCIES.md`.

## 10. Riesgos residuales

Cuota/latencia del LLM free-tier; sin sandbox de SO efectivo en local; KEK local en el
host; token del Dashboard en memoria; stores de una sola instancia; trabajo M-45.7.x+
M-45.8.3 sin versionar (riesgo de pérdida si no hay backup reciente: el último backup
externo verificado es de M-45.6.1, previo a M-45.7.x — renovarlo en M-45.9).

## 11. Evidencias

Informes M-45.7.1→M-45.7.6, M-45.8.1, M-45.8.2 (reemisión) y M-45.8.3; suites
`m4571`…`m4575` + `m4583`; artefactos de las corridas de esta pasada en
`automation/.artifacts/test-results/` (errores 429 con misión BLOCKED y eventos del runtime).

## 12. Recomendación para M-46

Ejecutar **M-45.9** primero (publicar este árbol + CI verde sobre él + re-correr la
paralela tras el reset de cuota): es el paso que convierte la evidencia local en
verificable. Después, en orden: sandbox Docker real (M-45.10) → KMS (M-45.11) →
IdP+MFA (M-45.12) → conectores prioritarios (M-45.13). **M-46 no iniciado** por esta misión.
