# M-45.7.3 — Validación de identidad

**Fecha:** 2026-12-15 · **Estado: PARTIAL** (IdP local de prueba firmado; IdP real `NOT VERIFIED`)

## Pruebas nuevas (`automation/tests/m4573-oidc-identity.spec.ts`, 6/6 PASS)

Arneses: servidor HTTP local que expone discovery/JWKS/token firmando RS256 con clave
propia (kid rotables). Es un **arnés de protocolo**, explícitamente no un IdP real.

| # | Prueba | Resultado |
|---|---|---|
| 1 | Login exitoso + sesión M-34 + rol mapeado por intersección (`tester`, nunca admin JIT) + scope de proyecto (403 cross-project) + **replay de callback rechazado (401)** + logout revoca (401 después) | PASS |
| 2 | Negativos: state inventado 401 · nonce distinto 401 · firma manipulada 401 · issuer claim falso 401 · audience incorrecta 401 · token expirado 401 · verifier PKCE incorrecto → token endpoint 400 → API 503 tipado | PASS (todos rechazados) |
| 3 | Rotación JWKS | PASS (kid-2 refresca el cache; login siguiente OK) |
| 4 | MFA | PASS (sin `amr` multifactor → 403 con `require_mfa`; con `amr:[pwd,mfa]` → 200 y evidencia reportada) |
| 5 | Sin OIDC configurado | PASS (status enabled:false, login-url/callback **503**, autenticación local por API key intacta 200) |
| 6 | JIT deshabilitado sin cuenta local → 403; mapeo IdP a `admin` nunca concede admin en JIT | PASS (sin escalamiento) |

Comando: `npx playwright test automation/tests/m4573-oidc-identity.spec.ts --workers=1` → **6 passed**.

Correcciones durante el desarrollo: fixture del IdP (issuer derivado del puerto real tras
`listen`), validación de `key_version` (en M-45.7.2) y mapeo `NOT_AVAILABLE` de
`SecurityError` a `DEPENDENCY_NOT_CONFIGURED` en la API — todo en producto, sin tocar expectativas.

## Regresión dirigida

| Suite | Resultado |
|---|---|
| `m34-security`, `m34-dashboard`, `m39-enterprise-auth`, `m43-enterprise` | **51/51 PASS** |

## Regresión completa

| Corrida | Resultado |
|---|---|
| Typecheck + build API | **PASS** |
| Serial completa (638 tests) | **638/638 PASS** (11.6m) |
| Paralela completa | **638/638 PASS** (6.2m) |

Sin fallos; sin tocar workers/timeouts/expectativas.

## No verificado (honesto)

- **SSO/MFA contra un IdP real:** sin proveedor, dominio ni credenciales en el entorno.
- Renovación (refresh tokens): la sesión M-34 se renueva con re-login (incl. re-login OIDC);
  no hay refresh del IdP cableado (el callback no persiste access/refresh tokens).
- Grupos/scopes finos por proyecto desde el IdP: el mapeo soporta grupos→roles y scopes
  de configuración; políticas por tenant quedan para el despliegue concreto.
