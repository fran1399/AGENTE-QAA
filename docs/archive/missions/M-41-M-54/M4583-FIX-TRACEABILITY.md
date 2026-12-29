# M-45.8.3 — Trazabilidad de correcciones

**Fecha:** 2026-12-16 · Dependencias verificadas al inicio: `M4576-FINAL-REPORT.md` y
`M4581-FINAL-REPORT.md` presentes, matriz y plan de M-45.8.2 leídos completos.
Sin ejecuciones vivas modificando archivos al comenzar (solo procesos del entorno).

## Hallazgos seleccionados y su destino

| ID | Origen | Hallazgo | Clasificación | Corrección | Evidencia | Estado |
|---|---|---|---|---|---|---|
| F-01 | G-06 (P1) | CloudWatch autenticaba con `x-api-key` inventado; AWS real exige SigV4 | PRODUCT_BUG (mecanismo) | Firma SigV4 real (`signCloudWatchRequest`, servicio `logs`, credenciales solo desde vault envelope); probe dedicado `authenticated:true`; sin secreto → bloqueado explícito | `m4583-sigv4` 2/2 (firma bien formada; servidor que recalcula HMAC acepta la correcta y rechaza la incorrecta); dirigidas enterprise 49/49 | **RESOLVED** (mecanismo; AWS real sigue NOT VERIFIED por falta de cuenta) |
| F-02 | G-12 (P2) | Timeouts LLM en paralela por contención (120s/tarea) | TEST_INFRASTRUCTURE | Sin tocar timeouts de producto: partición determinista+autónoma ya vigente en CI, ahora documentada como mitigación en el workflow; sin reintentos ilimitados | Paralela intento 1: `m42.4` t3 timeout→BLOCKED; aislado posterior: también 429 cuota (ver abajo) | **RESOLVED como mitigación** (no elimina la dependencia externa G-08) |
| F-03 | G-13 (parcial) | Header del README citaba 620/620 (inventario actual 649→651) | TEST_BUG documental | Conteos actualizados a 651 en README (es/en) | `grep 651/651 README.md` = 2 citas | **RESOLVED** |

## Hallazgos NO seleccionados (con justificación)

| ID | Motivo | Estado |
|---|---|---|
| G-01/G-02 (P0) | Versionar/publicar está **prohibido** en esta misión (§8): preparar ≠ publicar | **BLOCKED** por restricción (camino listo de M-45.6) |
| G-03 (P1) | Sin daemon Docker en el entorno (E-01): no demostrable localmente | **NOT VERIFIED** (diferido a M-45.10) |
| G-04 (P1) | Sin credenciales KMS (E-02) | **NOT VERIFIED** (diferido a M-45.11) |
| G-05 (P1) | Sin IdP real (E-03) | **NOT VERIFIED** (diferido a M-45.12) |
| G-06 resto (P1/P2) | Sin cuentas por proveedor (E-04); DBs sin autenticación de aplicación | **NOT VERIFIED** (diferido a M-45.13) |
| G-07 (P1) | Sin CA/proxy/docker reales (E-05/E-06) | **NOT VERIFIED** (diferido a M-46) |
| G-08 (P1) | Proveedor LLM: provisión externa (E-08); ver bloqueo abajo | **BLOCKED** (externo) |
| G-09/G-10/G-11/G-14/G-15 | P2/P3 o decisión de producto: no seleccionados por alcance (§2) | **DEFERRED** |

## Bloqueo externo encontrado en la regresión (Fase 6)

Durante la suite paralela de esta misión, `m42.4` t3 falló con qa-lead `FAILED` en ~3s.
Reproducción aislada posterior: **mismo fallo**. Sonda única al CLI:

```json
{"type":"error","error":{"type":"provider.free-limit","message":"Free usage limit reached…","status":429,"retryAfterMs":3842000}}
```

Clasificación: **ENVIRONMENT_BLOCKED** (cuota free-tier agotada; reset ≈1.07h desde la
sonda). Por §5 no se insistió con reintentos que consumieran cuota: la paralela completa
queda con ese único fail clasificado (649 PASS + 1 did-not-run asociado en el intento 1);
la **serial quedó 651/651 PASS** con el mismo código, incluida la validación de los tres
modos en el resto de la suite. Repetir la paralela tras el reset (o con proveedor pago)
es el cierre pendiente de regresión, sin cambios de código.
