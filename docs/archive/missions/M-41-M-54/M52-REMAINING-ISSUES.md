# M-52 — Defectos y Deuda Técnica Pendiente

> **Estado:** documentada.  
> **Fecha:** 2026-12-19  
> **Clasificación:** P0 (crítico), P1 (alto), P2 (medio), P3 (bajo).

## 1. Defectos P0 (crítico — compromete seguridad o integridad)

Ningún defecto P0 fue identificado en el código existente durante M-52.

| ID | Descripción | Impacto | Mitigación | Estado |
|----|-------------|---------|------------|--------|
| — | — | — | — | — |

## 2. Defectos P1 (alto — compromete una funcionalidad importante)

| ID | Descripción | Impacto | Mitigación | Estado |
|----|-------------|---------|------------|--------|
| T-P1-01 | Ninguna dependencia externa verificada (Docker, KMS, IdP, conectores, CA/proxy, secreto CI) | No se puede declarar producción validada | Verificar E-01 a E-07 con infraestructura autorizada | Pendiente (requiere autorización externa) |
| T-P1-02 | Trabajo en working tree sin commit/push | No hay baseline versionada para M-46 a M-51 | Autorizar commit/push y obtener CI remoto verde | Pendiente (requiere autorización del usuario) |
| T-P1-03 | Facturación comercial es sandbox local (NOT VERIFIED) | No se puede cobrar de verdad ni usar en producción comercial | Integrar proveedor de facturación real autorizado | Pendiente (requiere proveedor autorizado) |
| T-P1-04 | No hay benchmarks de rendimiento en infraestructura real | No se puede afirmar escalabilidad ni latencia de producción | Ejecutar pruebas de carga en entorno autorizado | Pendiente |
| T-P1-05 | Persistencia basada en archivos JSON (una instancia por root) | Escalabilidad limitada; sin base de datos centralizada | Evaluar migración a base de datos si se requiere multiinstancia | Pendiente (decisión de arquitectura) |

## 3. Defectos P2 (medio — defecto o limitación no crítica)

| ID | Descripción | Impacto | Mitigación | Estado |
|----|-------------|---------|------------|--------|
| T-P2-01 | Contratos Python `automation` bundle INVALID (preexistente, no M-26/M-27/M-50) | Gate de contratos automation no estricto | Saneamiento de manifiestos legacy o exclusión explícita del gate | Pendiente |
| T-P2-02 | Suite paralela puede tener flakiness bajo contención de LLM | Ejecuciones paralelas pueden fallar por latencia externa | Usar suite serial como gate de corrección | Pendiente |
| T-P2-03 | Documentación dispersa (informes históricos M-01 a M-45) | Riesgo de confusión entre estado actual e histórico | Mantener `ESTADO-REAL-PROYECTO.md` como única fuente de verdad | Pendiente |
| T-P2-04 | Vistas de administración comercial solo en API, no en Dashboard | Falta de UI para planes, entitlements, suscripciones | Crear vistas de Dashboard para administración comercial (post-M-51) | Pendiente |

## 4. Defectos P3 (bajo — mejora o mantenimiento)

| ID | Descripción | Impacto | Mitigación | Estado |
|----|-------------|---------|------------|--------|
| T-P3-01 | No hay scheduler periodico para evaluación de calidad continua | Alertas no se disparan automáticamente | Implementar scheduler post-M-51 si se requiere | Pendiente |
| T-P3-02 | Notificaciones EMAIL/WEBHOOK no configuradas | No hay notificación externa de alertas | Configurar canales externos con credenciales verificadas | Pendiente |
| T-P3-03 | No hay centro de ayuda integrado en el producto | Los usuarios deben consultar docs externos | Evaluar centro de ayuda integrado post-M-51 | Pendiente |
| T-P3-04 | Eventos de producto específico (onboarding, activación) no instrumentados | Analítica de producto con datos incompletos | Emitir eventos desde Dashboard y API M-50 | Pendiente |

## 5. M-49 — Limitaciones identificadas (no defectos)

| ID | Descripción | Justificación |
|----|-------------|---------------|
| M49-L1 | El motor ahora delega en M-22/M-24/M-26/M-29 cuando se inyectan como opciones | Implementación standalone mantenida como fallback cuando los servicios no se proporcionan. La inyección es opcional. |
| M49-L2 | Falta informe final M-49 (`docs/M49-FINAL-REPORT.md`) | Pendiente de redacción |

## 6. Correcciones realizadas en M-52

| ID | Archivo | Causa raíz | Resultado |
|----|---------|------------|-----------|
| M52-C1 | `automation/tests/m49-intelligence.spec.ts` (nuevo) | M-49 no tenía pruebas | 33 pruebas creadas, todas PASS |
| M52-C2 | `automation/qai-intelligence/qai-intelligence-engine.ts` | Uso innecesario de `as any` en `overall_success` y `overall_confidence` | Casts eliminados; tipos nativos usados |
| M52-C3 | `ESTADO-REAL-PROYECTO.md` línea 21 | Datos obsoletos de health check (8 agentes, 11 skills, 28 schemas) | Corregido a (16 agentes, 17 skills, 45 schemas) |
| M52-C4 | `automation/qai-intelligence/qai-contracts.ts` | M-49 declaraba reutilizar M-22/M-24/M-26/M-28/M-29 pero no tenía opciones para inyectarlos | Agregadas opciones `impact_analyzer`, `failure_diagnoser`, `agent_registry`, `automation_generator`, `recommendation_engine` a `QAIIntelligenceEngineOptions` |
| M52-C5 | `automation/qai-intelligence/qai-intelligence-engine.ts` | El motor no delegaba en M-22/M-24/M-26/M-28/M-29 a pesar de declararlo | `analyzeImpact()` usa `ChangeImpactAnalyzer.analyzeChanges()`; `diagnoseFailures()` usa `FailureDiagnoser.diagnose()`; `selectAgentsAndSkills()` usa `AgentRegistry.list()`; `recommendActions()` usa `RecommendationEngine.generate()`; `analyzeResults()` usa `evaluator.evaluateScenario()`; `runFullFlow()` usa `observer` para eventos de etapa |

## 7. Dependencias externas E-01 a E-07

| ID | Dependencia | Estado | Causa de NOT VERIFIED |
|----|-------------|--------|----------------------|
| E-01 | Daemon Docker real (sandbox de agentes) | NOT VERIFIED | Sin Docker/Podman/WSL en el entorno de desarrollo |
| E-02 | KMS/HSM externo | NOT VERIFIED | Sin CLIs (aws/az/gcloud/vault) ni credenciales |
| E-03 | IdP OIDC real + MFA | NOT VERIFIED | Sin proveedor/credenciales en el entorno |
| E-04 | Conectores autenticados (Jira, GitLab, Figma, CloudWatch, DB) | NOT VERIFIED | Sin cuentas de prueba autorizadas |
| E-05 | Certificado TLS de CA + proxy desplegado | NOT VERIFIED | Sin certificado CA real ni proxy |
| E-06 | Despliegue en host real | NOT VERIFIED | Sin infraestructura de despliegue autorizada |
| E-07 | Secreto CI para job autónomo remoto | NOT VERIFIED | `QAA_LLM_API_KEY` no configurado |

## 8. Decisión sobre deuda

La deuda técnica identificada no bloquea el cierre del roadmap M-01 a M-51 a nivel local. Las deudas P0 (despliegue y versión) requieren autorización para commit/push y verificación externa. Las deudas P1-P3 pueden abordarse en etapa de mantenimiento post-M-51.
