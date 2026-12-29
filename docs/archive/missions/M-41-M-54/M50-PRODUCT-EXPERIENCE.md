# M-50 — Experiencia Comercial del Producto (QANTERA)

> **Estado:** implementado localmente, sin commits/push/tags/releases.  
> **Módulos previos:** M-31 (API), M-32 (Dashboard), M-34 (Identidad/RBAC), M-47 (Multi-tenancy), M-49 (Inteligencia QA).

## 1. Objetivo

Convertir QANTERA en un producto empresarial comercializable, con una experiencia clara desde el primer acceso hasta su utilización diaria y administración. Consolidar onboarding, configuración, planes, límites, administración, experiencia de usuario y capacidades comerciales.

No es una tienda visual sin lógica real: toda capacidad comercial tiene contratos, persistencia, validaciones y comportamiento verificable.

## 2. Auditoría de producto (estado actual)

| Área | Qué existe | Estado | Brecha M-50 |
|------|-----------|--------|-------------|
| Primer acceso | Login M-34 (API key / usuario+password) | READY LOCAL | No hay flujo guiado de bienvenida |
| Login | `/auth/login`, sesiones M-34 | READ LOCAL | Sin progreso de onboarding |
| Recuperación de cuenta | Restablecimiento de password M-34 | READ LOCAL | Sin flujo de recuperación guiado |
| Onboarding | No existe | FALTA | Flujo de 10 pasos (ver M50-ONBOARDING.md) |
| Selección de organización | M-47 `#/organizations` | READ LOCAL + ISOLATION VERIFIED | Sin selección guiada en primer acceso |
| Creación de proyectos | M-32 / API M-31 | READ LOCAL | Sin paso guiado de onboarding |
| Configuración de entornos | M-42.x visual catalog | READ LOCAL | Sin paso guiado de onboarding |
| Conexión de integraciones | M-48 conectores | READ LOCAL + INTEGRATIONS VERIFIED | Sin paso opcional en onboarding |
| Creación de suites | M-42.3 | READ LOCAL | Sin paso guiado de onboarding |
| Diseño y ejecución de pruebas | M-27, M-30 | READ LOCAL | Sin paso guiado de onboarding |
| Misiones autónomas | M-26 | READ LOCAL | Sin paso guiado de onboarding |
| Evidencias | M-21, reportes M-02 | READ LOCAL | Sin paso guiado de onboarding |
| Reportes | M-02 reportes JSON/HTML | READ LOCAL | Sin paso guiado de onboarding |
| Insights | M-42.4 Insights | READ LOCAL | Sin paso guiado de onboarding |
| Administración | M-34 `#/admin`, `#/security` | READ LOCAL | Sin vistas comerciales (plan, consumo, suscripción) |
| Ayuda y documentación | Docs del repositorio | READ LOCAL | Sin centro de ayuda integrado |

**Puntos de fricción identificados:**
1. No hay flujo de bienvenida para nuevos usuarios: tras el login, el usuario ve el dashboard vacío sin guía.
2. No hay planes ni límites configurables: M-47 tiene `tier` en organizaciones pero no hay catálogo de planes ni entitlements.
3. No hay límites aplicados en backend: una organización puede crear usuarios, proyectos, ejecuciones sin restricción.
4. No hay arquitectura de facturación: ni siquiera un sandbox identificable.
5. No hay vistas comerciales de administración: plan actual, consumo, límites, suscripción.

## 3. Identidad y posicionamiento

QANTERA se presenta como:

- **Propuesta de valor:** Plataforma de AI Quality Engineering con agentes especializados, automatización real (Playwright), evidencia verificable y supervisión humana obligatoria para clasificación de defectos.
- **Tres modos operativos:** Manual (interacción directa con agentes), Visual (gestión completa desde el navegador), Autónomo (objetivo delegado a `qa-lead`).
- **Diferenciadores:** NO EVIDENCE = NO CONFIRMED RESULT; FAIL ≠ APP_BUG (clasificación obligatoria); QA Core desacoplado de adaptadores; multi-tenant con aislamiento en backend.
- **Beneficios para equipos QA:** Diseño de casos, ejecución con evidencia, diagnóstico de fallos, trazabilidad requisito→caso→resultado.
- **Beneficios para organizaciones:** Aislamiento multi-tenant, RBAC, auditoría, planes y límites comerciales, sandbox de facturación.
- **Casos de uso:** Equipos QA pequeños (Free), equipos en crecimiento (Team), organizaciones con múltiples equipos y auditoría (Business), organizaciones grandes con límites personalizados (Enterprise).

No se incluyen afirmaciones comerciales no respaldadas: no hay certificaciones, cumplimiento normativo ni garantías de seguridad declaradas como existentes.

## 4. Arquitectura comercial

```
Usuario ──► Dashboard M-32 ──► API M-31 ──► CommercialService (M-50)
                                       │
                    ┌──────────┴──────────┐
                    ▼                     ▼
              Entitlements          SandboxBilling
              (límites en backend)  (facturación sandbox)
                                       │
                    ┌──────────┴──────────┐
                    ▼                     ▼
              Planes (catálogo)     Suscripciones/Facturas
                    │                     │
              M-47 Organización    Eventos idempotentes
              (tenant + tier)      (sandbox local)
```

- **Capas:** M-50 extiende M-34 (identidad), M-47 (multi-tenancy), M-31 (API) sin duplicar autenticación, permisos ni persistencia.
- **Persistencia:** `automation/.security/commercial.json` (mismo patrón de lock + escritura atómica que M-34/M-47).
- **Aplicación de límites:** En backend (API M-31), nunca decidida por el frontend.
- **Proveedor de facturación:** Sandbox local, claramente identificado, NOT VERIFIED para uso real.

## 5. Restricciones

- No cobros reales, ningún dato de tarjeta almacenado.
- Proveedor de facturación real: NOT VERIFIED hasta probar con proveedor autorizado.
- No duplicar autenticación, permisos ni métricas existentes.
- No permitir que una organización modifique sus propios entitlements sin autorización de plataforma.
- No filtrar datos entre organizaciones.
- No eliminar funcionalidades existentes.
- Sin commits/push/tags/releases sin autorización explícita.

## 6. Documentación relacionada

- `docs/archive/missions/M-41-M-54/M50-ONBOARDING.md` — Flujo de onboarding de 10 pasos
- `docs/archive/missions/M-41-M-54/M50-PLANS-AND-ENTITLEMENTS.md` — Planes, entitlements y límites
- `docs/archive/missions/M-41-M-54/M50-BILLING-ARCHITECTURE.md` — Arquitectura de facturación (sandbox)
- `docs/archive/missions/M-41-M-54/M50-PRODUCT-ANALYTICS.md` — Analítica de producto
- `docs/archive/missions/M-41-M-54/M50-FINAL-REPORT.md` — Informe final M-50
