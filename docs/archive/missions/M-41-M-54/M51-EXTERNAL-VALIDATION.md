# M-51 — Validación Externa

> **Estado:** pendiente.  
> **Fecha:** 2026-12-19  
> **Clasificación:** Todas las dependencias externas están `NOT VERIFIED` hasta contar con infraestructura/credenciales reales.

## 1. Matriz de dependencias externas (E-01 a E-07)

| ID | Dependencia | Estado | Bloqueo | Evidencia requerida |
|----|-------------|--------|---------|---------------------|
| E-01 | Daemon Docker real (sandbox de agentes) | NOT VERIFIED | Sin Docker/Podman/WSL en el entorno | Construir imagen `qantera/agent-runtime`, correr suite m4571 contra Docker real |
| E-02 | KMS/HSM externo | NOT VERIFIED | Sin CLIs (aws/az/gcloud/vault) ni credenciales | Adaptar/validar `KmsCliBackend` contra proveedor real |
| E-03 | IdP OIDC real + MFA | NOT VERIFIED | Sin proveedor/credenciales en el entorno | Registro de app, redirect_uri, client_secret, login+MFA de punta a punta |
| E-04 | Conectores autenticados (Jira, GitLab, Figma, CloudWatch, DB) | NOT VERIFIED | Sin cuentas de prueba autorizadas | `testConnection` con `verified:true` + operación de solo lectura |
| E-05 | Certificado TLS de CA + proxy desplegado | NOT VERIFIED | Sin certificado CA real ni proxy | Despliegue con TLS real, HSTS, CORS sin wildcard |
| E-06 | Despliegue en host real | NOT VERIFIED | Sin infraestructura de despliegue autorizada | Despliegue en staging/production con perfil production |
| E-07 | Secreto CI para job autónomo remoto | NOT VERIFIED | `QAA_LLM_API_KEY` no configurado | Provisionar secreto y despachar job `autonomous` |

## 2. Validaciones externas pendientes

1. **CI remoto:** El workflow CI está configurado y ha corrido en verde anteriormente (run `49988558125`), pero el trabajo actual está en working tree sin commit/push. Requiere autorización para publicar y obtener run ID remoto fresco.

2. **Job autónomo remoto:** Requiere `QAA_LLM_API_KEY` configurado en el repositorio. Sin este secreto, el job `autonomous` falla fast de forma explícita (no se simula).

3. **Integraciones externas reales:** Ningún conector está autenticado contra un servicio real. Todos los probes son locales o contra endpoints inválidos (`.invalid`).

4. **Sandbox Docker real:** El proveedor `DockerSandboxProvider` está implementado y fail-closed (sin daemon = tarea bloqueada), pero el aislamiento real contra un daemon Docker no se ha verificado.

5. **IdP/SSO/MFA real:** El flujo OIDC+PKCE está integrado y probado contra un IdP local firmado (arnés de protocolo), pero no contra un IdP empresarial real.

## 3. Estados honestos (no simulados)

- Ningún conector se declara operativo sin `testConnection` con `verified:true` contra un servicio real.
- Ningún proveedor de facturación real está integrado; el sandbox local está claramente identificado.
- Ninguna certificación o cumplimiento normativo se declara sin auditoría externa correspondiente.
- `NOT VERIFIED` se muestra tal cual, nunca se rellena con datos inventados.

## 4. Decisión de validación externa

**NOT VERIFIED:** Todas las dependencias externas E-01 a E-07 permanecen sin verificar hasta contar con infraestructura, credenciales y autorización para probar contra servicios reales.

## 5. Recomendación

Proveer credenciales de mínimo privilegio y entornos autorizados para verificar, en orden:
1. E-01 (Docker daemon para sandbox de agentes)
2. E-03 (IdP OIDC real con login y MFA)
3. E-04 (2-3 conectores prioritarios con evidencia de `testConnection`)
4. E-05 (TLS de CA detrás de proxy)
5. E-02 (KMS/HSM externo)
6. E-06/E-07 (despliegue real y secreto CI)
