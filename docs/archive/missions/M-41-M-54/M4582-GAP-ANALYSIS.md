# M-45.8.2 — Análisis consolidado de brechas (reemisión)

**Fecha:** 2026-12-16 · Fuentes consolidadas sin duplicar hallazgos:
`M4576-FINAL-REPORT.md` (20 controles), `M4581-FINAL-REPORT.md` (RC-F01…F12),
`M45-FINAL-REPORT.md`, `M456-FINAL-REPORT.md`, `M44-FINAL-REPORT.md` (actualizado por M-44.1),
`M43-FINAL-REPORT.md`. Reemisión de la primera pasada de M-45.8.2 incorporando esos
orígenes; el contenido verificable no cambia.

## Matriz consolidada

| ID | Origen | Sev. | Dominio | Hallazgo | Evidencia | Impacto | Dependencias | Esfuerzo | Estado |
|---|---|---|---|---|---|---|---|---|---|
| G-01 | M4581 RC-F01 · M456 · M45 | CRITICAL | Versionado | Árbol M-45.7.x (10 mod. + 28 untracked) sin versionar; HEAD remoto `df6b65a` | `git status`: 47 entradas | Sin baseline reproducible desde GitHub | Autorización de publicación | S | Abierto |
| G-02 | M4581 RC-F07 · M456 | HIGH | CI | CI verde es sobre el árbol anterior; este árbol nunca corrió en remoto; job autonomous sin secreto | Runs SUCCESS hasta `df6b65a`; `gh secret list` vacío | La evidencia remota no cubre el código actual | G-01 + secreto E-07 | S | Abierto |
| G-03 | M4576 #1–4 · M4581 RC-F02 · M45.7.1 | HIGH | Sandbox | Proveedor Docker fail-closed implementado; aislamiento real nunca ejercido (sin daemon; imagen inexistente) | m4571 6/6 con docker falso | Sin aislamiento de SO demostrado | Infra Docker (E-01) | M | NOT VERIFIED |
| G-04 | M4576 #8 · M4581 RC-F03 · M43/M45.7.2 | HIGH | Cripto | KMS/HSM externo sin verificar; backend local en el host | m4572 6/6 local; KMS CLI fail-closed | KEK fuera del host no demostrado | Credenciales KMS (E-02) | M–L | NOT VERIFIED |
| G-05 | M4576 #9–11 · M4581 RC-F04 · M43 | HIGH | Identidad | OIDC/MFA completos vs IdP local; sin IdP real | m4573 6/6 | SSO/MFA no comprobables | IdP + MFA del proveedor (E-03) | M | NOT VERIFIED |
| G-06 | M4576 #12 · M4581 RC-F05 · M38/M43 | HIGH | Integraciones | 10 conectores sin autenticar contra servicios reales; CloudWatch sin SigV4; DBs solo TCP | m4574 6/6 vs proveedores locales | Integración empresarial no demostrada | Cuentas por proveedor (E-04) | M (×3 prioritarios) | NOT VERIFIED |
| G-07 | M4576 #14–17 · M4581 RC-F06 · M43 | HIGH | Transporte/despliegue | TLS fail-closed PASS local; sin CA real ni proxy; Dockerfile/compose sin build real | m4575 5/5 | Sin superficie HTTPS productiva demostrada | CA + proxy + Docker (E-05/E-06) | M | NOT VERIFIED |
| G-08 | M44.1 · M4576 · M4581 RC-F08 | MEDIUM | Dependencia externa | Proveedor LLM free-tier: cuota/latencia causan timeouts de tarea en paralela (flakes clasificados) | Paralelas M-44.1/M-45.7.5 con 1 fail LLM; PASS aislado y en serial | Intermitencia de la validación autónoma | Proveedor pago/estable (E-08) | S (provisión) | Abierto |
| G-09 | M45 · M4576 #14 | MEDIUM | Arquitectura | Multiinstancia no soportada (stores de archivos, una instancia por root) | Documentado en baseline | Límite de escala/HA | Decisión de producto (M-47 evalúa) | L | Abierto (aceptado hoy) |
| G-10 | M43 · M4576 | MEDIUM | Seguridad | Token del Dashboard solo en memoria (XSS mitigado por CSP, no eliminado) | Diseño desde M-32 | Ventana de robo de sesión vía XSS futuro | Hardening futuro si se expone a terceros | M | Aceptado documentado |
| G-11 | M4581 (calidad) | MEDIUM | Calidad | Sin medición de cobertura ni benchmarks continuos | Revisión M-45.8.1 §calidad | Suficiencia no auditable por métrica | Tooling de coverage (decisión) | M | Abierto |
| G-12 | M45.6.1 · M44.1 | MEDIUM | Calidad/infra | Flakiness residual: matrices Firefox/WebKit (teardown) y latencia LLM en paralela | Clasificada TEST_INFRASTRUCTURE; PASS repetido | Ruido en regresión paralela | G-08 (+ runners estables) | S–M | Abierto |
| G-13 | M45/M4581 | LOW | Deuda técnica | Superficie triple de Jira (skill/adaptador/conector); 33 TODO/FIXME sin clasificar; header del README cita 620 (hoy 649) | Auditoría M-45.0/M-45.8.1 | Mantenimiento/confusión menor | — | S | Abierto |
| G-14 | M4573 | LOW | Funcionalidad | Refresh tokens OIDC no cableados; botón de login OIDC ausente en Dashboard (sin IdP) | Informe M-45.7.3 | Renovación por re-login; SSO invisible en UI hasta tener IdP | E-03 | S–M | Diferido |
| G-15 | M45 | LOW | Documentación | Slug `test-data` compartido por agente y skill | Inventario M-45.8.1 | Fricción de navegación | — | XS | Abierto |

## Lectura P0/P1/P2/P3

- **P0 (bloqueantes):** G-01, G-02. Sin baseline publicada ni CI sobre este árbol no hay candidato auditable.
- **P1 (necesarios para RC confiable):** G-03, G-04, G-05, G-06 (prioritarios), G-07, G-08.
- **P2 (importantes):** G-11, G-12, G-14, resto de conectores de G-06.
- **P3 (evolución):** G-09, G-10 (si se publicita a terceros), G-13, G-15 y M-47→M-51.

Ninguna severidad fue rebajada respecto de sus fuentes; la deduplicación unió
presentaciones (p. ej. RC-F02/RF-F03… y controles #1–#17 de M-45.7.6 describen los
mismos frentes externos) sin eliminar evidencia: cada fila cita sus orígenes.
