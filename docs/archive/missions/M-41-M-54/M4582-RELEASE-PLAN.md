# M-45.8.2 — Plan de implementación hacia Release Candidate (reemisión)

**Fecha:** 2026-12-16 · Planificación únicamente: este documento no autoriza implementar
ni publicar nada. Esfuerzos relativos (S/M/L), sin compromisos de fecha.

| ID | Objetivo | Alcance | Componentes | Dependencias | Riesgos | Pruebas | Criterios de aceptación | Evidencias | Cierre |
|---|---|---|---|---|---|---|---|---|---|
| **M-45.9** | Publicar la baseline M-45.7.x y CI verde sobre este árbol (cierra G-01/G-02) | Commit(s) del árbol actual tras re-verificar secretos; push a `main`; observar CI | Todo el árbol + backup previo | Autorización de publicación | Bajo | CI job `test` verde + artefactos; typecheck local | `origin/main` = árbol auditado y CI PASS sobre él | Run URL/ID + artefactos | READY REMOTE (determinista) |
| **M-46** | Enterprise Release & Deployment (roadmap) | Despliegue real con proxy TLS + CA, imagen Docker construida, job `autonomous` con secreto, runbook | `Dockerfile`, compose, proxy, CI | M-45.9; E-05/E-06/E-07 | Medio | Smoke de despliegue, TLS validado por cliente, health | HTTPS productivo con CA real y job autónomo verde o explícitamente omitido | Logs/artefactos de despliegue + run CI | Despliegue reproducible |
| **M-45.10** | Sandbox Docker real (G-03) | Construir `qantera/agent-runtime`; suite m4571 contra daemon real | Runtime/sandbox, imagen | Host con Docker (E-01) | Medio | Límites, red `none`, filesystem, huérfanos, cancel/limpieza | Aislamiento demostrado o brecha con evidencia | Salida de suite contra daemon | Sandbox verificado |
| **M-45.11** | KMS/HSM real (G-04) | Adaptar `KmsCliBackend` al proveedor; wrap/unwrap reales | `security/envelope-crypto.ts`, config | Credenciales KMS (E-02) | Alto (cripto) | Rotación real, revocación, auditoría del proveedor | KEK fuera del host; rotación externa verificada | Evidencia del proveedor (sin secretos) | KMS verificado |
| **M-45.12** | IdP real + MFA (G-05, G-14) | Registro de app, grupos→roles reales, MFA obligatoria, botón login Dashboard, refresh si aplica | `identity-service.ts`, Dashboard | IdP del dueño (E-03) | Medio | Login/MFA reales, negativos, logout, expiración | SSO+MFA verificados de punta a punta | Tests + auditoría IdP | Identidad verificada |
| **M-45.13** | Conectores prioritarios reales (G-06) | Jira/Xray, GitHub, GitLab autenticados (solo lectura) | `enterprise-service.ts`, vault | Cuentas (E-04) | Medio | `testConnection` verificado + 1 operación registrada c/u | 3 conectores autenticados con evidencia; resto NOT VERIFIED declarado | Respuestas sanitizadas + auditoría | Integración parcial verificada |
| **M-47** | Multi-Tenant & Team Management (roadmap) | Tenancy/equipos sobre M-34/M-42 | API, seguridad, Dashboard | M-45.9 | Medio | Regresión + aislamiento entre tenants | Criterios propios de M-47 | Suite M-47 | — |

**Secuencia:** M-45.9 → M-46 → (M-45.10 ∥ M-45.11 ∥ M-45.12, provisión en paralelo) → M-45.13 → M-47.
Sin solapamientos de componentes entre las paralelas (runtime / cripto / identidad).
Trabajos ya terminados que **no** se repiten: conectividad CLI→M-30, eventos M-29,
adaptadores unificados, skills referenciadas, envelope, OIDC completo, probes
autenticados, TLS fail-closed, baseline reproducible y CI determinista (M-45→M-45.7.5).

## Correspondencia con el roadmap M-46→M-51

- **M-46** absorbe M-45.9+M-46 de este plan (despliegue + primer CI sobre el árbol nuevo).
- **M-47** multi-tenant: base aislada por proyecto ya existe; falta el producto tenancy.
- **M-48** integraciones: mecanismo completo hoy; faltan cuentas reales (M-45.13 es su primer corte).
- **M-49** inteligencia avanzada: Studio M-44 ya cubre generación/recomendaciones/consistencia.
- **M-50** experiencia comercial: Dashboard/Workspace/Studio/Insights ya existen; pulido posterior.
- **M-51** validación final: las auditorías M-45.0/M-45.7.6/M-45.8.1 son su insumo; su cierre exige P0+P1 verificados.

Ningún módulo se elimina ni se inicia por este plan.
