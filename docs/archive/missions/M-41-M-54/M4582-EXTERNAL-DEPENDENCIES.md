# M-45.8.2 — Inventario de dependencias externas (reemisión)

**Fecha:** 2026-12-16 · Sin secretos en este documento: solo qué se necesita, quién lo
provee, con qué permisos mínimos y cómo se valida. Ningún valor real aparece aquí.

| ID | Elemento | Qué se necesita | Para qué | Quién lo provee | Permisos mínimos | Cómo se valida |
|---|---|---|---|---|---|---|
| E-01 | Docker daemon | Host con Docker Engine (o VM equivalente) + permisos para build/run | Sandbox real (G-03) y build de imágenes (G-07) | Dueño del host de validación | Construir imágenes propias; sin acceso al socket desde contenedores | `docker version` + suite m4571 contra daemon (límites, red, limpieza) |
| E-02 | KMS/HSM | Proveedor (AWS KMS/Azure Key Vault/GCP KMS/Vault Transit/HSM) + 1 clave con rotación | KEK fuera del host (G-04) | Dueño de la nube/on-premise | `wrap/unwrap` (encrypt/decrypt) solo sobre esa clave; jamás admin de la cuenta | `KmsCliBackend.health()` + wrap/unwrap reales + log de auditoría del proveedor |
| E-03 | IdP OIDC | Proveedor (Keycloak/Entra/Auth0…) con app registrada: `client_id`, `client_secret` (env), `redirect_uri`, grupos y MFA | SSO+MFA reales (G-05) | Dueño del tenant | Solo la app registrada; grupos de QA de prueba | Login+MFA de punta a punta; negativos 401/403; rotación JWKS observada |
| E-04 | Cuentas de conectores | Tokens/cuentas de **solo lectura** donde aplique: Jira/Xray, GitLab, Figma, CloudWatch; usuarios de BD de prueba para los 5 motores | Autenticación real (G-06) | Dueño de cada tenant | Mínimo privilegio por conector; revocables | `testConnection` → `AUTHENTICATED` + 1 operación de solo lectura registrada por conector |
| E-05 | Certificado CA + proxy | Certificado/clave de CA pública o interna para el dominio + reverse proxy (nginx/Caddy) | TLS productivo (G-07) | Dueño del dominio/infra | Solo el vhost de QANTERA | `curl` sin `-k` OK; hostname/cadena válidos; HSTS en borde |
| E-06 | Infraestructura de despliegue | VM/host con Node 24 + Python 3.12 + volúmenes persistentes (o el compose adjunto) | Corrida de producción de referencia | Dueño de la infra | Usuario no-root de despliegue | Smoke: health, login, ejecución visual de humo, backup/restore |
| E-07 | Secretos de CI | Secreto `QAA_LLM_API_KEY` en GitHub + (si aplica) mapeo de modelos en config del runner | Job `autonomous` remoto (G-02) | Dueño del repo | Solo ese secreto; nada más en workflows | `workflow_dispatch` del job autonomous en verde; secreto ausente de logs |
| E-08 | Proveedor LLM estable | Cuota pagada o API con SLA para las validaciones autónomas | Eliminar flakes por cuota/latencia (G-08) | Dueño de la cuenta | Presupuesto acotado por proyecto | Paralela autónoma verde repetida; latencia de tarea dentro del límite de misión |
| E-09 | Bases de datos de prueba | Instancias desechables PG/MySQL/MariaDB/SQLServer/Mongo con usuario de solo lectura | Probe DB con autenticación real si se requiere más que TCP (G-06) | Dueño de la infra de pruebas | Solo lectura; datos sintéticos | Conexión autenticada de aplicación + consulta de solo lectura registrada |

## Orden de provisión

1. Autorización de publicación + E-07 (desbloquea CI sobre este árbol y el smoke autónomo).
2. E-01 + E-06 (un host resuelve sandbox y despliegue de referencia).
3. E-02/E-03/E-04 por proveedor, en paralelo una vez existe el host.
4. E-05 junto al despliegue; E-09 solo si se decide autenticar DBs de verdad.

## Qué NO se necesita

- Ningún secreto en documentos, issues, commits ni en este inventario: todo por entorno,
  gestor de secretos del despliegue o Secrets de GitHub.
- No hacen falta los 10 conectores para el primer candidato: 3 verificados (E-04) bastan
  para declarar el mecanismo; el resto puede seguir `NOT VERIFIED` declarado.
