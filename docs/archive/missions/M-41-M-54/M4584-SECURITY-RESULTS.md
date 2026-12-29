# M-45.8.4 — Resultados de seguridad

**Fecha:** 2026-12-16 · Revalidación de los cinco frentes M-45.7 contra el código actual.
Solo se marca PASS lo probado contra infraestructura real o contra el mecanismo exacto
(servidores locales que verifican el token/firma); el resto es `NOT VERIFIED`.

| Frente | Control | Resultado | Evidencia |
|---|---|---|---|
| Sandbox | Proveedor local explícito + TMP por tarea + scrub (defecto) | PASS | m4571.5–6, m43-runtime |
| Sandbox | Docker fail-closed sin daemon (no ejecuta fuera) | PASS | m4571.2 (marcador ausente) |
| Sandbox | Aislamiento real en contenedor | **NOT VERIFIED** | Sin daemon en el entorno; cableado probado con docker falso |
| Secretos/cripto | Envelope AES-256-GCM, DEK por secreto, rotación/migración/revocación guardada | PASS | m4572 6/6 |
| KMS/HSM | Backend externo | **NOT VERIFIED** | `KmsCliBackend` fail-closed; sin CLIs ni credenciales (aws/az/gcloud/vault ausentes) |
| Identidad | OIDC PKCE + discovery/JWKS + validación completa + MFA por evidencia + anti-escalamiento | PASS (local) | m4573 6/6 contra IdP local firmado |
| Identidad | SSO/MFA contra IdP real | **NOT VERIFIED** | Sin proveedor configurado |
| Conectores | Auth HTTP real de probes (Bearer/PRIVATE-TOKEN/figma/SigV4) + SSRF guard + sin secretos en respuestas | PASS (mecanismo) | m4574 6/6, m4583-sigv4 2/2 contra servidores que verifican el secreto exacto |
| Conectores | Servicios reales (10) | **NOT VERIFIED** | Sin cuentas (verificado: sin variables de conector en el entorno) |
| TLS | Fail-closed por perfil, cadena CA→hoja, expirado/hostname/CA desconocida rechazados | PASS (local) | m4575 5/5 con openssl real |
| TLS | CA real + proxy desplegado | **NOT VERIFIED** | Sin certificado de CA ni host de despliegue |
| RBAC/aislamiento | Permisos por ruta, políticas M-34, scopes por proyecto, 403 cross-project | PASS | Suites m31/m34/m42–m44 |
| Auditoría/redacción | AuditLog sin valores; eventos sin secretos; scrub de env del agente | PASS | Suites + escaneos |
| Dependencias | `npm audit` gate high en CI; foto local 0 vulnerabilidades (2026-12-10) | PASS (foto) | CI verde sobre `df6b65a` |

## Vulnerabilidades abiertas

Ninguna **crítica/alta explotable en local** quedó sin tratar en M-45.7.x. Las brechas
altas restantes son de **verificación externa** (infraestructura/cuentas ausentes), con
controles fail-closed donde corresponde — no son fallos de implementación local.
