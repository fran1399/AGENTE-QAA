# M-39 - OIDC, SSO y MFA

## Implementado

`automation/security/oidc-validator.ts`:

- Configuracion de proveedor OIDC con issuer, audience, JWKS, algoritmos, clock skew, role claim y mapeo grupo -> rol.
- Validacion de JWT: estructura, `alg` permitido (nunca `none`), `kid`, firma RS256/HS256, `iss`, `aud`, `exp`, `nbf`, `nonce` y `sub`.
- Mapeo explicito de grupos a roles internos; sin mapeo -> denegacion.
- Readiness declara MFA delegada al IdP y NO verificada.

## Verificado localmente

Tokens de prueba HS256 y RS256, firma invalida, expirado, audience incorrecta, proveedor deshabilitado y grupo no mapeado.

## No implementado / no verificado

- Flujo interactivo de login OIDC (redirect, code exchange, state/PKCE).
- Cookie HttpOnly de sesion OIDC en el Dashboard.
- MFA real: depende del IdP externo.
- Proveedor de identidad real.

El Dashboard mantiene Bearer en memoria; no se declara SSO empresarial operativo.
