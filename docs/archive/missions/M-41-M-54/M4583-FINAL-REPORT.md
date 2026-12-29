# M-45.8.3 — Resolución controlada de bloqueantes locales · Informe final

- **Estado final: `PARTIAL`**
  (hallazgos locales seleccionados resueltos; regresión paralela bloqueada por cuota
  externa del proveedor LLM — `ENVIRONMENT_BLOCKED` con evidencia 429)
- Fecha: 2026-12-16

## Hallazgos resueltos

| ID | Corrección | Evidencia |
|---|---|---|
| F-01 (G-06) | **CloudWatch autentica con AWS SigV4 real** (antes: `x-api-key` inventado). Firma `AWS4-HMAC-SHA256` servicio `logs`, credenciales solo desde el vault envelope; secreto incorrecto → 403 del verificador; sin credenciales → bloqueado explícito, nunca “conectado” | `m4583-sigv4` 2/2 PASS; dirigidas enterprise 49/49 |
| F-02 (G-12) | Mitigación de contención LLM documentada en el workflow (partición determinista/autónoma ya vigente; timeouts de producto intactos) | Workflow + regresión §6 |
| F-03 (G-13 parcial) | Conteos del README actualizados 620→651 (es/en) | `grep` sobre README |

## Pendientes (con trazabilidad completa en `M4583-FIX-TRACEABILITY.md`)

- **BLOCKED por restricción:** G-01/G-02 (versionar/publicar está prohibido en esta misión).
- **NOT VERIFIED (externos):** G-03 Docker, G-04 KMS, G-05 IdP, G-06 resto de conectores, G-07 TLS/CA.
- **BLOCKED (externo activo):** G-08 — cuota free-tier agotada (429, reset ≈1h desde la
  sonda de esta misión): la paralela queda 649 PASS + 1 FAIL clasificado + 1 DID NOT RUN.
- **DEFERRED:** G-09…G-15 (P2/P3) sin cambios.

## Archivos modificados

`automation/integrations/enterprise/enterprise-service.ts` (SigV4), tests nuevos
`automation/tests/m4583-sigv4.spec.ts`, `.github/workflows/ci.yml` (comentario de
partición), `README.md` (conteos), documentos `docs/M4583-*.md` y maestros.
Sin commits/push (HEAD sigue `df6b65a`).

## Resultados

Typecheck/builds PASS · dirigidas 49/49 · **serial 651/651 PASS** · paralela: único fail
`m42.4` t3 por 429 (reproducido aislado, sonda CLI con `retryAfterMs≈3.842.000`).
No se redujeron workers ni se tocaron timeouts/expectativas para conseguir verdes.

## Recomendación para M-45.8.4

1. Tras el reset de cuota (o con proveedor pago), re-correr **solo** la paralela completa
   para cerrar la regresión de esta misión sin cambios de código.
2. Ejecutar **M-45.9** (autorización de publicación) para versionar todo el trabajo
   M-45.7.x+M-45.8.3 y obtener CI sobre este árbol.
3. Recién entonces, las verificaciones externas P1 en orden del plan (Docker → KMS → IdP → conectores → CA).

**M-46 no iniciado.** Sin commits, push, tags ni releases por esta tarea.
