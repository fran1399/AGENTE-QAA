# M-51 — Deuda Técnica

> **Estado:** identificada y documentada.  
> **Fecha:** 2026-12-19  
> **Clasificación:** P0 (crítico), P1 (alto), P2 (medio), P3 (bajo).

## 1. Deuda P0 (crítico, impide lanzamiento a producción)

| ID | Descripción | Impacto | Mitigación |
|----|-------------|---------|------------|
| T-P0-01 | Ninguna dependencia externa verificada (Docker, KMS, IdP, conectores, CA/proxy, CI secreto) | No se puede declarar producción validada | Verificar E-01 a E-07 con infraestructura autorizada |
| T-P0-02 | Trabajo en working tree sin commit/push | No hay baseline versionada para M-46 a M-50 | Autorizar commit/push y obtener CI remoto verde |

## 2. Deuda P1 (alto, requiere corrección antes de lanzamiento)

| ID | Descripción | Impacto | Mitigación |
|----|-------------|---------|------------|
| T-P1-01 | M-49 sin pruebas dirigidas ni informe final | Inteligencia QA sin validación de pruebas automatizadas | Crear `automation/tests/m49-*.spec.ts` y `docs/M49-FINAL-REPORT.md` |
| T-P1-02 | Facturación comercial es sandbox local (NOT VERIFIED) | No se puede cobrar de verdad ni usar en producción comercial | Integrar proveedor de facturación real autorizado |
| T-P1-03 | No hay benchmarks de rendimiento en infraestructura real | No se puede afirmar escalabilidad ni latencia de producción | Ejecutar pruebas de carga en entorno autorizado |
| T-P1-04 | Persistencia basada en archivos JSON (una instancia por root) | Escalabilidad limitada; sin base de datos centralizada | Evaluar migración a base de datos si se requiere multiinstancia |
| T-P1-05 | No hay pruebas con lectores de pantalla reales | Accesibilidad no universalmente verificable | Pruebas con tecnologías de asistencia en entorno autorizado |

## 3. Deuda P2 (medio, requiere decisión explícita)

| ID | Descripción | Impacto | Mitigación |
|----|-------------|---------|------------|
| T-P2-01 | Contratos Python `automation` bundle INVALID (preexistente, no M-26/M-27/M-50) | Gate de contratos automation no estricto | Saneamiento de manifiestos legacy o exclusión explícita del gate |
| T-P2-02 | Suite paralela puede tener flakiness bajo contención de LLM | Ejecuciones paralelas pueden fallar por latencia externa | Usar suite serial como gate de corrección; investigar causa raíz si se requiere paralelo estable |
| T-P2-03 | Documentación dispersa (informes históricos M-01 a M-45) | Riesgo de confusión entre estado actual e histórico | Mantener `ESTADO-REAL-PROYECTO.md` como única fuente de verdad operativa |
| T-P2-04 | Vistas de administración comercial solo en API, no en Dashboard | Falta de UI para planes, entitlements, suscripciones | Crear vistas de Dashboard para administración comercial (post-M-51) |

## 4. Deuda P3 (bajo, mejora futura)

| ID | Descripción | Impacto | Mitigación |
|----|-------------|---------|------------|
| T-P3-01 | No hay scheduler periodico para evaluación de calidad continua | Alertas no se disparan automáticamente | Implementar scheduler post-M-51 si se requiere |
| T-P3-02 | Notificaciones EMAIL/WEBHOOK no configuradas | No hay notificación externa de alertas | Configurar canales externos con credenciales verificadas |
| T-P3-03 | No hay centro de ayuda integrado en el producto | Los usuarios deben consultar docs externos | Evaluar centro de ayuda integrado post-M-51 |
| T-P3-04 | Eventos de producto específico (onboarding, activación) no instrumentados | Analítica de producto con datos incompletos | Emitir eventos desde Dashboard y API M-50 |

## 5. Correcciones aplicadas en M-51

Ninguna corrección de código fue necesaria durante M-51. No se identificaron defectos P0/P1 demostrables en el código existente. Todas las deudas documentadas son limitaciones conocidas o mejoras futuras, no defectos.

## 6. Decisión sobre deuda

La deuda técnica identificada no bloquea el cierre del roadmap M-01 a M-51. Las deudas P0 (despliegue y versión) requieren autorización para commit/push y verificación externa. Las deudas P1-P3 pueden abordarse en etapa de mantenimiento post-M-51.
