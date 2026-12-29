# M-45.8.3 — Validación

**Fecha:** 2026-12-16

## Por corrección (reproducción → corrección → aceptación)

| ID | Antes | Corrección | Después |
|---|---|---|---|
| F-01 | Probe CloudWatch enviaba `x-api-key` (invención); un verificador SigV4 real lo rechaza 401 | `signCloudWatchRequest` (AWS4-HMAC-SHA256, servicio `logs`, fecha/firma canónicas) + rama de probe dedicada con credenciales del vault | `m4583-sigv4` 2/2 PASS: firma bien formada; servidor que recalcula HMAC acepta la correcta (`AUTHENTICATED`) y rechaza la incorrecta; secreto nunca en respuestas |
| F-02 | Paralelas con timeouts LLM 150s > 120s solo bajo carga (M-44.1, M-45.7.5) | Partición CI determinista/autónoma documentada en el workflow (sin tocar timeouts de producto) | Regresión de esta misión: serial limpia; paralela con el único fail de cuota (abajo) |
| F-03 | README citaba 620/620 | Conteos a 651/651 (es/en) | `grep` = 2 citas correctas |

## Regresión ejecutada

| Validación | Resultado |
|---|---|
| Typecheck | **PASS** |
| Builds runner/pipeline/API/Dashboard | **PASS** |
| Dirigidas (m4574+m38+m39+m43-enterprise+m4572) | **49/49 PASS** |
| Nuevas (m4583-sigv4) | **2/2 PASS** |
| Serial completa (`--workers=1`, 651 tests) | **651/651 PASS** (11.4m) |
| Paralela intento 1 (651 tests) | **649 PASS, 1 FAIL, 1 DID NOT RUN** — fail: `m42.4` t3 (autónomo UI) |
| Reproducción aislada de `m42.4` t3 | **FAIL idéntico** (qa-lead FAILED ~3s, misión BLOCKED) |
| Sonda CLI única | **429 `FreeUsageLimitError`, retryAfter ≈3842s** → `ENVIRONMENT_BLOCKED` |

Clasificación del fail de paralela: **ENVIRONMENT_BLOCKED** (cuota del proveedor LLM),
no `PRODUCT_BUG` (mismo código verde en serial) ni de test. Por la regla de no insistir
cuando el proveedor está degradado/agotado, **no se repitió la paralela completa** en
esta misión: queda como regresión pendiente de re-corrida tras el reset de cuota
(≈1h desde la sonda) o con proveedor pago, sin cambios de código.

## Tres modos, aislamiento, permisos, conectores, autenticación, transporte

Dentro de la serial 651/651 (incluidos manual/visual/autónomo, aislamiento entre
proyectos, RBAC, probes autenticados, OIDC local y TLS local). La paralela solo difiere
en el test de cuota señalado, cuyo comportamiento es idéntico al documentado en M-44.1.
