# M-45.8.1 — Auditoría integral Release Candidate QANTERA

**Fecha:** 2026-12-16 · **Alcance:** M-01 → M-45.7.6 · **Método:** solo lectura (código, tests,
informes y estado git de esta fecha; sin modificar producto ni consumir cuota LLM).
**Conclusión: `READY WITH CONDITIONS`** (ver informe final).

## Hallazgos clasificados

Formato: ID · Dominio · Severidad · Estado. Evidencia y reproducción en la sección indicada.

| ID | Dominio | Sev. | Hallazgo | Estado |
|---|---|---|---|---|
| RC-F01 | Versionado | **CRITICAL** | Todo el trabajo M-45.7.1→M-45.7.6 (10 modificados + 28 untracked) vive solo en el working tree; `HEAD` sigue `df6b65a`. Sin baseline versionada del estado auditado no hay artefacto reproducible ni rollback por Git posible (solo existe backup externo de M-45.6.1). | FAIL (para candidato) |
| RC-F02 | Sandbox | **HIGH** | `DockerSandboxProvider` fail-closed implementado, pero el aislamiento real en contenedor nunca se ejerció (sin daemon en el entorno); por defecto rige el modo local explícitamente no aislado. | NOT VERIFIED |
| RC-F03 | Cripto/KMS | **HIGH** | Envelope + rotación verificados con backend local; ningún KMS/HSM real probado (sin CLIs ni credenciales). | NOT VERIFIED |
| RC-F04 | Identidad | **HIGH** | OIDC/MFA completos contra IdP local firmado; SSO/MFA reales sin verificar (sin proveedor). | NOT VERIFIED |
| RC-F05 | Conectores | **HIGH** | Auth real de probes verificada contra proveedores HTTP locales; los 10 conectores contra servicios reales: sin verificar (sin cuentas). CloudWatch sin SigV4; DBs solo TCP. | NOT VERIFIED |
| RC-F06 | Transporte | **HIGH** | TLS fail-closed por perfil y validación CA/hostname/expiración probadas en local; sin CA real ni proxy desplegado; Dockerfile/compose sin build real (sin daemon). | NOT VERIFIED |
| RC-F07 | CI | **HIGH** | Job determinista verde en remoto sobre `df6b65a` (runs 49468288889/…/49472098627), pero **el árbol actual (649 tests) nunca corrió en CI**: la evidencia remota es de un árbol anterior. Job `autonomous` remoto sin verificar (sin secreto). | PARTIAL → FAIL para candidato hasta publicar y re-correr |
| RC-F08 | Calidad | MEDIUM | Suite completa verde en local (649/649 serial y paralela, M-45.7.5/M-45.7.6) con modos manual/visual/autónomo reales; flakiness residual por latencia LLM bajo paralelismo (1 fail intermedio clasificado, PASS aislado y en la paralela de cierre). | PASS (local) |
| RC-F09 | Arquitectura | MEDIUM | Un único runtime/runner/orquestador/API confirmados; duplicación de adaptadores resuelta en M-45.2 (anidados re-exportan). Deuda menor: `TODO/FIXME` sin clasificar y superficie triple de Jira (skill/adaptador/conector) sin consolidar. | PASS con deuda menor |
| RC-F10 | Agentes/Skills | LOW | 16 agentes y 17 skills reales, todas referenciadas desde prompts (verificado por test). Solapamientos menores de responsabilidad (bug/root-cause, designer/strategist) contenidos por el selector. | PASS |
| RC-F11 | Operación | MEDIUM | Instalación limpia reproducida (M-45.6); backup/restore verificado; health/shutdown probados. Multiinstancia no soportada (stores de archivos, una instancia por root). | PASS con limitación |
| RC-F12 | Documentación | LOW | README actualizado y publicado refleja el estado real (16/17, 620→649 tests: el conteo del header quedó en 620 tras M-45.7.5 — desactualización menor). Informes por módulo completos; M-45.7.x sin versionar (ver RC-F01). | PASS con desactualización menor |

## Lectura ejecutiva

Lo implementado **funciona y está probado** en local de punta a punta (649/649 en ambas
corridas de cierre). Lo que separa a QANTERA de una Release Candidate verificable no es
código: es (a) **versionar y publicar** el árbol auditado para que CI lo ejercite tal cual,
y (b) **verificar contra infraestructura real** los cinco frentes externos (Docker, KMS,
IdP, conectores, CA/proxy). Ninguno de los dos bloqueos es de diseño: ambos son de
autorización/entorno.

## Recomendación

**`READY WITH CONDITIONS`** — apto para entrar a validación de Release Candidate cuando se
cumplan las condiciones P0 del plan M-45.8.2 (publicar + CI verde sobre este árbol +
verificaciones externas mínimas de la matriz en `M4576-SECURITY-TRACEABILITY.md`).
**No** declarar `READY FOR RELEASE CANDIDATE VALIDATION` sin esas evidencias, y menos
`PRODUCTION READY`.
