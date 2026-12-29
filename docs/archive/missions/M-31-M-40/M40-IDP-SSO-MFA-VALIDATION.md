# M-40 - Validacion IdP, SSO y MFA

## Local (verificado)

- Validacion criptografica de JWT HS256 y RS256 contra JWKS.
- issuer, audience, expiracion, nbf, nonce, `kid` y firma.
- `alg:none` rechazado.
- Mapeo explicito grupos -> roles; sin mapeo deniega.
- Provider deshabilitado rechazado.
- Tests M-39: PASS.

## No implementado / no verificado

- Flujo OIDC interactivo (authorization code, PKCE, state, callback).
- Cookie de sesion HttpOnly/Secure/SameSite.
- Logout federado y revocacion en IdP.
- MFA real: depende del IdP.
- IdP autorizado: no disponible.

No se declara SSO ni MFA operativos. Estado: **PARTIAL LOCAL / NOT_VERIFIED EXTERNAL**.
