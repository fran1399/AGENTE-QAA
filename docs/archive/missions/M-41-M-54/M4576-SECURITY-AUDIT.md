# M-45.7.6 — Auditoría de seguridad integral (Fases A–B)

**Fecha:** 2026-12-15 · Alcance: controles M-45.7.1 (sandbox), M-45.7.2 (claves), M-45.7.3
(identidad), M-45.7.4 (conectores), M-45.7.5 (transporte/despliegue) + transversales
M-34/M-38/M-39/M-43/M-45. Método: lectura de código + pruebas existentes; sin pruebas
destructivas ni servicios externos. La regresión se registra en `M4576-VALIDATION.md`.

## Evaluación por área

| # | Área | Hallazgo | Severidad |
|---|---|---|---|
| 1 | Sandbox | Proveedor Docker fail-closed implementado; **sin daemon no hay aislamiento real** y el modo por defecto es local explícitamente no aislado. El agente en local corre como el usuario del servidor. | **Alta** (residual) |
| 2 | Cripto/secretos | Envelope AES-256-GCM (DEK por secreto + KEK versionada) verificado; backend local guarda la KEK en el mismo host (aceptable desarrollo, no empresarial). Sin KMS/HSM real. | **Alta** (residual externo) |
| 3 | OIDC/SSO/MFA | Flujo completo contra IdP local; **sin IdP real** no hay SSO/MFA verificados. La intersección de roles evita escalamiento por claims. | **Alta** (residual externo) |
| 4 | Conectores | Auth HTTP real de probes + SSRF guard + vault envelope; **ningún conector autenticado contra su servicio real**. CloudWatch sin SigV4; DBs solo TCP. | **Alta** (residual externo) |
| 5 | TLS/despliegue | Fail-closed por perfil, validación CA/hostname/expiración demostrada con openssl local; Dockerfile/compose endurecidos **sin build real** (sin daemon). | Media |
| 6 | RBAC | Permisos por ruta + políticas M-34 (deny/aprobación) + scopes por proyecto en servidor; verificado en suites M-31/M-34/M-42–44. | Baja |
| 7 | Separación de proyectos | Stores por `data_root`; tmp/work por tarea; vaults por proyecto; cross-project 403/404 en tests. | Baja |
| 8 | Auditoría | AuditLog por request + eventos de seguridad/enterprise con actor/decisión/riesgo; sin valores secretos. | Baja |
| 9 | Logs/redacción | Scrub de env al agente (M-43), redacción de prompts/salidas, respuestas API sin secretos (asertado en tests de conectores/claves). | Baja |
| 10 | Dependencias | `npm audit` = **0 vulnerabilidades** (también gate en CI); runtime solo stdlib. | Baja |
| 11 | CI/CD | Job determinista en verde en remoto (3 corridas SUCCESS); job autónomo sin verificar (sin secreto). | Media |
| 12 | Persistencia/backups | JSON por proyecto con escritura atómica; backup/restore con SHA-256 verificado. Multiinstancia no soportada (una instancia por root). | Media |
| 13 | Recuperación | Runtime recupera interrumpidas como FAILED; vault íntegro tras rotación; restore detecta manipulación. | Baja |
| 14 | Config productiva | Ejemplo endurecido + fail-closed; secretos solo por env/volumen; el CLI cablea M-30 (M-45.1). | Media |

## Vulnerabilidades / configuraciones inseguras detectadas (y tratadas)

1. **Probe sin autenticación (M-45.7.4, corregido):** el probe HTTP histórico no enviaba
   credenciales y aun así podía leerse como “conectado”. Ahora autentica y clasifica
   401/403/429/5xx honestamente.
2. **Contexto de probe sin `resolveSecret` (M-45.7.4, corregido):** el wrapper por defecto
   descartaba el contexto y el probe caía a la vía no autenticada. Detectado por test.
3. **`updated_at` no monótono (M-45.6.1, corregido):** mismo milisegundo en CI rápido.
4. **Overflow horizontal móvil en Linux (M-45.6.1, corregido):** `min-width:auto` en grids.
5. **`key_version` ausente en decrypt (M-45.7.2, corregido):** validación de entrada agregada.
6. **Guards que exceden su dominio (M-45.7.4, corregido):** el SSRF guard no aplica a TCP.

## Riesgos residuales (sin cambios en esta auditoría)

- Agentes sin sandbox de SO en modo local (Docker fail-closed listo, no verificable aquí).
- Proveedor LLM free-tier: latencia/cuota como punto único de fallo de autonomía.
- Token del Dashboard solo en memoria (CSP mitiga XSS, no lo elimina).
- `github-actions` probe local `success:true/verified:false` (estado final correcto).
- Trabajo M-45.7.1→M-45.7.5 **sin versionar/commitear** todavía (restricción de cada tarea):
  la evidencia es local hasta el próximo commit autorizado.

## Conclusión de la auditoría

Ningún hallazgo **crítico/activo explotable en local** quedó sin tratar: los controles
implementados están cableados y probados. Los riesgos altos que quedan son **residuales
externos** (daemon Docker, KMS/HSM, IdP real, cuentas de conectores, CA/proxy reales),
todos clasificados `NOT VERIFIED` con fail-closed donde corresponde. Por eso el cierre
M-45.7 es `READY LOCAL + EXTERNAL VALIDATION PENDING`, no `READY FOR CANDIDATE`.
