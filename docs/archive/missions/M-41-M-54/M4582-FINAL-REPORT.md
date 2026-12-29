# M-45.8.2 — Análisis de brechas, priorización y plan maestro de cierre · Informe final (reemisión)

- **Estado: COMPLETO como análisis/planificación** (dependencias M-45.7.6 y M-45.8.1 presentes y leídas;
  sin implementar correcciones, sin commits/push)
- Fecha: 2026-12-16

## 1. Diagnóstico ejecutivo

QANTERA está completa y verificada **en local** (649/649 serial y paralela sobre el árbol
M-45.7.x, tres modos reales, cinco frentes de seguridad cableados). No es todavía una
Release Candidate verificable por dos bloqueos no-de-código: el árbol auditado **no está
versionado ni publicado** (el CI verde remoto es de un árbol anterior) y **ningún mecanismo
externo se ejercitó contra infraestructura real**. El plan ordena esos cierres sin
duplicar trabajo: primero publicar y obtener CI sobre *este* árbol (P0), después verificar
en orden Docker → KMS → IdP → conectores → CA/proxy (P1).

## 2. Matriz consolidada

15 brechas únicas **G-01…G-15** en `docs/archive/missions/M-41-M-54/M4582-GAP-ANALYSIS.md`, deduplicadas desde
M-45.7.6 (20 controles), M-45.8.1 (RC-F01…F12), M-45, M-45.6, M-44 y M-43 — cada fila con
ID, origen, severidad, dominio, evidencia, impacto, dependencias, esfuerzo estimado y estado.
Crítica: G-01. Altas: G-02…G-07.

## 3. Priorización P0/P1/P2/P3

- **P0:** G-01/G-02 — versionar/publicar el árbol auditado + CI verde sobre él.
- **P1:** G-03 sandbox real, G-04 KMS, G-05 IdP+MFA, G-06 conectores prioritarios (3),
  G-07 TLS/CA/despliegue, G-08 proveedor LLM estable.
- **P2:** resto de conectores (7), cobertura medida (G-11), refresh tokens/botón OIDC (G-14).
- **P3:** multiinstancia (G-09), token en memoria endurecido (G-10), deuda menor (G-13/G-15).

Ninguna severidad fue rebajada para acortar el plan.

## 4. Dependencias externas

Inventario **E-01…E-09** en `docs/archive/missions/M-41-M-54/M4582-EXTERNAL-DEPENDENCIES.md` (Docker, KMS/HSM, IdP+MFA,
cuentas de Jira/GitLab/Figma/CloudWatch/DBs, certificados CA, proxy, infra de despliegue,
secreto `QAA_LLM_API_KEY`, proveedor LLM), cada uno con qué se necesita, para qué, quién lo
provee, permisos mínimos, cómo se valida y qué evidencia se espera. Sin secretos en documentos.

## 5. Plan secuencial

**M-45.9** (publicar + CI) → **M-46** (despliegue real) → **M-45.10** sandbox / **M-45.11** KMS /
**M-45.12** IdP (provisión en paralelo, componentes disjuntos) → **M-45.13** conectores → **M-47**.
Detalle por misión (objetivo, alcance, componentes, dependencias, riesgos, pruebas,
evidencias, criterios y cierre) en `docs/archive/missions/M-41-M-54/M4582-RELEASE-PLAN.md`. El roadmap **M-46→M-51 se
conserva íntegro**, con la cobertura actual de cada uno identificada y sin iniciar ninguno.

## 6. Criterios Release Candidate (sin equivalencias)

- **READY LOCAL:** código integrado + suites locales verdes + limitaciones declaradas. *(Hoy cumplido.)*
- **READY REMOTE:** baseline publicada + CI determinista verde **sobre ese árbol** + artefactos. *(Pendiente: árbol M-45.7.x.)*
- **EXTERNAL VALIDATION PENDING:** etiqueta de deuda externa explícita; acompaña a los anteriores, no aprueba nada.
- **READY FOR RELEASE CANDIDATE VALIDATION:** READY REMOTE + P1 verificado contra infraestructura real (sandbox, KMS, IdP+MFA, TLS de CA, 3 conectores) + regresión completa sobre el árbol publicado.
- **RELEASE CANDIDATE:** lo anterior con la matriz sin brechas HIGH abiertas sin declarar y evidencia reproducible por control.
- **PRODUCTION READY:** solo tras validación independiente, despliegue productivo real y aprobación de seguridad — **fuera de este plan**.

Dimensiones exigidas en cada nivel: funcionalidad, seguridad, calidad, rendimiento
(límites/timeouts probados), compatibilidad (v1→v2, formatos), recuperación
(backup/restore), documentación, CI/CD, evidencias y operación (despliegue/health/shutdown).

## 7. Riesgos residuales

Proveedor LLM free-tier (cuota/latencia), stores de una sola instancia, token en memoria,
imagen Docker del runtime aún sin construir, y el riesgo operativo de publicar sin backup
externo reciente (mitigado: renovarlo en M-45.9, como en M-45.6.1).

## 8. Roadmap posterior

Actualizados `ESTADO-REAL-PROYECTO.md` y `ROADMAP-MAESTRO.md` solo con información
verificada de esta reemisión; M-46→M-51 conservados sin iniciar ni eliminar.

## 9. Recomendación del siguiente prompt

Autorizar **M-45.9**: backup externo renovado → commit(s) del árbol M-45.7.x → push →
CI verde sobre ese árbol (y despacho `autonomous` si se provisiona el secreto).
Es el único paso que convierte la evidencia local en artefacto verificable y habilita
todo el resto del plan. **M-46 no iniciado** por esta misión.
