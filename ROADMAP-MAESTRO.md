# Roadmap maestro — QANTERA

> **Fecha:** 2026-12-29 (cierre de release M-59)
> **Versión vigente:** `1.0.0`
> **Alcance:** M-01 a M-59 completados localmente; trabajo post-1.0 orientado a desbloquear producción y validaciones externas.
> **Regla:** este roadmap no promete capacidades no verificadas; cada pendiente externo requiere credenciales, entorno autorizado y evidencia real.

---

## 1. Estado de versión

- **v1.0.0 preparada para commit/tag de release** (sin commit, tag ni push ejecutados por restricción de la misión M-59).
- Release local/controlado: **APTO** con las condiciones documentadas en `docs/development/M58-FUNCTIONAL-CLOSURE.md` (sección L) y `RELEASE_NOTES.md`.
- Producción plena: **NO APTA** hasta cerrar los bloqueos externos de la sección 3.

---

## 2. Etapas completadas

| Etapa | Módulos | Estado | Hito verificado |
|---|---|---|---|
| **Núcleo y contratos** | M-01–M-10 | Completado local | QA Core Python (45 schemas), runner base Playwright, auto-healing, verificación de datos, contexto por proyecto |
| **Inteligencia y análisis** | M-11–M-25 | Completado local | Adaptadores, matriz de navegadores, visual/a11y, memoria/conocimiento, métricas, diagnóstico e integraciones preparadas |
| **Orquestación autónoma** | M-26–M-30 | Completado local | Orquestador M-26, runner E2E M-27, generación M-28, observabilidad M-29, pipeline M-30 |
| **Plataforma visual** | M-31–M-33 | Completado local | API central M-31, Dashboard M-32, Workspace M-33 |
| **Seguridad y calidad continua** | M-34–M-37 | Completado local | Administración/seguridad, alertas, evaluación de agentes, auditoría y trazabilidad |
| **Enterprise y hardening** | M-38–M-43 | Completado local (externos NO VERIFIED) | Conectores con vault cifrado, claves/OIDC/CSP, backup/restore, TLS opcional, revocación |
| **Producto inteligente** | M-44–M-45 | Completado local | Studio QA, recomendaciones/consistencia, generación, consolidación y baseline reproducible |
| **Despliegue y readiness** | M-46–M-52 | Completado local (externos NO VERIFIED) | Arquitectura de despliegue, release process, aislamiento, auditorías de readiness e integridad |
| **Experiencia y cierre funcional** | M-55–M-58 | Completado local | Rediseño UX simple/avanzado, centro operativo, Asistente IA persistente, organizaciones/invitaciones reales, coordinación multiagente real |
| **Cierre de release v1.0.0** | M-59 | Completado local | Versión 1.0.0, `.env.example`, `RELEASE_NOTES.md`, documentación coherente, limpieza conservadora y validaciones de cierre |

---

## 3. Backlog post-1.0 (no iniciado)

Estos puntos corresponden a bloqueos reales registrados en M-58/M-59; no forman parte de v1.0.0 y requieren decisión, entorno y credenciales externas:

1. **Integraciones externas (0/10 operativas):** configurar credenciales de mínimo privilegio y ejecutar probes reales para Jira/Xray, GitHub Actions, GitLab, Figma, CloudWatch y bases de datos; pasar de `NOT_VERIFIED` a operativo solo con evidencia real.
2. **Entrega de invitaciones por correo:** configurar proveedor de email y reemplazar `delivery.status=NOT_CONFIGURED`.
3. **Endurecimiento productivo:** `QAA_INTEGRATION_MASTER_KEY`, TLS/reverse proxy, tokens productivos hasheados, KMS/HSM, IdP OIDC interactivo con MFA.
4. **CI remoto del release:** ejecutar el workflow de GitHub Actions sobre el commit de release y registrar run/URL.
5. **Sandbox con contenedores:** validar el proveedor Docker en un entorno con daemon real.
6. **Persistencia escalable / multiinstancia:** evaluar almacenamiento compartido si se requiere más de una instancia por root.
7. **Validaciones no funcionales:** carga/rendimiento y pentest externo autorizado.
8. **E2E multimensaje real:** segundo pedido encadenado en la misma conversación del Asistente con misión completa (hoy cubierto por tests M-58 #5/#8).
9. **Lint:** definir herramienta/reglas si se desea un script `npm run lint` (no se agregó en M-59 para no sumar dependencias innecesarias).

---

## 4. Criterios de salida para producción plena

- Integraciones requeridas por el negocio con credenciales reales, probes `verified:true` y operación registrada.
- Correo de invitaciones operativo con entrega verificada.
- TLS/reverse proxy desplegado, master key y tokens productivos gestionados fuera del repo.
- CI remoto en verde sobre el commit/tag de release.
- Pruebas de carga y seguridad externas aprobadas según política de riesgo.
- Revisión independiente final con evidencia vigente.

---

## 5. Referencias

- [`ESTADO-REAL-PROYECTO.md`](ESTADO-REAL-PROYECTO.md) — estado vigente por dominio y pendientes.
- [`RELEASE_NOTES.md`](RELEASE_NOTES.md) — alcance y condiciones de v1.0.0.
- [`docs/development/M58-FUNCTIONAL-CLOSURE.md`](docs/development/M58-FUNCTIONAL-CLOSURE.md) — cierre funcional y evidencia real.
- [`docs/development/M59-FINAL-REPORT.md`](docs/development/M59-FINAL-REPORT.md) — informe final de release M-59.
- [`docs/archive/missions/index.md`](docs/archive/missions/index.md) — informes históricos M-01 a M-54.
