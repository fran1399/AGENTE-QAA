# M-50 — Onboarding (Flujo Progresivo de 10 Pasos)

> **Estado:** implementado localmente, sin commits/push/tags/releases.  
> **Vista:** `#/onboarding` en Dashboard M-32.  
> **Cliente API:** `QaApiClient` (M-32) — consume solo la API M-31.

## 1. Objetivo

Implementar un recorrido inicial progresivo para nuevos usuarios/organizaciones, desde el primer acceso hasta la primera ejecución de pruebas y la visualización de resultados.

## 2. Los 10 pasos

| Paso | ID | Qué hace | Bloqueante |
|------|-----|----------|------------|
| 1 | `welcome` | Presentación de QANTERA y los tres modos operativos | No |
| 2 | `organization` | Crear o seleccionar organización (M-47) | Sí (requiere org_id) |
| 3 | `team` | Configurar el equipo de trabajo (M-47) | No |
| 4 | `project` | Crear el primer proyecto (API M-31) | Sí (requiere project_id) |
| 5 | `application` | Configurar aplicación y entorno (visual catalog M-42.x) | No |
| 6 | `agents` | Revisar agentes y proveedores disponibles | No |
| 7 | `integrations` | Conectar integraciones (opcional para uso local) | No (saltable) |
| 8 | `suite` | Crear una primera suite de pruebas (M-42.3) | Sí (requiere suite_id) |
| 9 | `execution` | Ejecutar la suite por primera vez (M-27/M-30) | Sí (requiere execution_id) |
| 10 | `results` | Visualizar resultados y evidencias | No |

## 3. Características del flujo

- **Progreso:** barra de progreso y contador "Paso N de 10".
- **Validaciones:** cada paso valida antes de avanzar (ej. no se puede ir a "Proyecto" sin organización).
- **Ayuda contextual:** descripción por paso y notas aclaratorias.
- **Continuar después:** el usuario puede interrumpir y retomar desde el Dashboard (`#/onboarding`).
- **Detección de configuraciones incompletas:** pasos con datos faltantes bloquean el avance con mensaje de error.
- **Recuperación del flujo:** navegación entre pasos completados y el actual.
- **Acciones recomendadas:** al finalizar, sugiere ir a "Ejecuciones" o "Centro de control".
- **Integraciones opcionales:** no se obliga a configurar integraciones externas para funcionalidades locales que no las necesitan.

## 4. Implementación

- Archivo: `automation/dashboard/views/onboarding.ts`
- Ruta: `#/onboarding` (permisos: `users:read`)
- Cliente API: `QaApiClient` (métodos M-47 y M-50 agregados)
- Toda la autorización y persistencia viven en la API M-31 y servicios M-34/M-47/M-50; el dashboard solo orquesta.

## 5. Pruebas

- Las pruebas funcionales de onboarding quedan cubiertas indirectamente por las pruebas M-47 (organizaciones, equipos, membresías), M-42.3 (suites y casos), y M-27 (ejecución real).
- No se declare PASS para onboarding E2E completo sin un servidor M-31 real ejecutado localmente.
