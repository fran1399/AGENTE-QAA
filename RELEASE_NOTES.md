# QANTERA v1.0.0 — Notas de release

**Fecha:** 2026-12-29
**Producto:** QANTERA — AI Quality Engineering Platform
**Identificador técnico:** `AGENTE-QAA`
**Versión:** `1.0.0` (`package.json`, `package-lock.json`, `VERSION`, `CHANGELOG.md`)
**Tipo de release:** release local / controlado (sin publicación, tag ni push ejecutados)

---

## 1. Resumen

QANTERA 1.0.0 consolida la plataforma de AI Quality Engineering construida en M-01 a M-58 y prepara el repositorio para su commit de release:

- QA Core en Python con contratos JSON Schema, pre-flight ejecutable y reportes FAST/DETAIL.
- 16 agentes y 17 skills de OpenCode coordinados por `qa-lead`, con runtime real, permisos declarados y evidencia en disco.
- Runner Playwright Web/API, matriz Chromium/Firefox/WebKit, auto-healing, pipeline M-30 y observabilidad.
- API central `/api/v1` con autenticación, RBAC, multi-tenant por organización/proyecto, auditoría, SSE y OpenAPI 3.1.
- Dashboard/Workspace con modo simple para QA y modo avanzado, Asistente IA persistente, Mis trabajos, Resultados, Evidencias y Administración.
- Organizaciones, equipos, invitaciones, planes y facturación sandbox.
- Catálogo Enterprise de integraciones con estados honestos y vault cifrado.

---

## 2. Novedades principales

### Cierre funcional M-58

- **Asistente IA persistente:** conversaciones y mensajes guardados en backend por `proyecto + organización + usuario`; crear conversación nueva, recuperar historial, continuar el hilo y reconsultar estado tras recargar.
- **Organizaciones sin 503:** cableado real de `SecurityService`, `TenantService`, `CommercialService` e `IntegrationRegistry`; auth/RBAC/aislamiento estricto; 401/403/404 correctos.
- **Invitaciones:** creación, listado, revocación y aceptación; la respuesta nunca expone `accept_token`; entrega por correo declarada `NOT_CONFIGURED`.
- **Coordinación multiagente real:** misión real `MIS-1798423134027-abe525` **COMPLETED 8/8** con 7 agentes, 4/4 pruebas demo reales PASS y 8 evidencias persistidas.
- **Revisión independiente:** `qa-reviewer` emitió `ACCEPT_WITH_CONDITIONS` con condiciones técnicas verificadas y condiciones de producción documentadas.
- **Modelo del revisor:** `qa-reviewer` actualizado a un modelo disponible (`opencode/nemotron-3.5-super-vl-free`).

### Release v1.0.0 (M-59)

- Versión `1.0.0` coherente en `package.json`, `package-lock.json`, `VERSION`, `CHANGELOG.md` y `RELEASE_NOTES.md`.
- `.env.example` con variables de entorno y valores ficticios (sin secretos).
- README, estado real, roadmap, índice de documentación y continuidad actualizados a v1.0.0.
- Limpieza conservadora de documentación con daño de codificación (sin borrar evidencia ni funcionalidad).
- Validaciones de cierre registradas en `docs/development/M59-FINAL-REPORT.md`.

---

## 3. Instalación rápida

Requisitos: **Node 24.x**, **npm 11.x**, **Python 3.12**. Opcional: OpenCode CLI autenticado para modos con agentes.

```bash
npm ci
npx playwright install chromium
npm run typecheck
npm run build:runner && npm run build:pipeline && npm run build:api && npm run build:dashboard
npm run health:check
```

Variables de entorno: copiar `.env.example` a `.env` y ajustar solo lo necesario. Para la API local:

```bash
cp automation/api/api.config.example.json automation/api/api.config.json
npm run build:api
node automation/.dist/api/cli.js --hash-token TU_TOKEN_LOCAL
# Pegar el hash en api.config.json y luego:
npm run api:serve        # http://127.0.0.1:3000
npm run dashboard:serve  # http://127.0.0.1:3100
```

Ver `README.md` para el flujo completo.

---

## 4. Validación de la release

Resultados vigentes registrados en M-58 y re-verificados en M-59 (detalle exacto de M-59 en `docs/development/M59-FINAL-REPORT.md`):

- Suite Playwright completa: **775/775 PASS** en M-58 (9.0m).
- E2E real del Asistente: misión **COMPLETED 8/8**, 0 errores de consola/página/respuestas, conversación recuperada tras recarga.
- `typecheck`, builds, `health:check`, `verify:env`, `test:integration`, tests Python y validación de contratos `qa`.
- `npm audit --audit-level=high`: 0 vulnerabilidades.
- Lint: no configurado (`npm run lint` no existe); no se agregaron dependencias.

---

## 5. Limitaciones conocidas y pendientes (NO bloquean el release local)

- **Integraciones externas:** 0/10 operativas; todas `INCOMPLETE / NOT_VERIFIED / NOT_TESTED` hasta contar con credenciales y configuración reales.
- **Correo de invitaciones:** `delivery.status=NOT_CONFIGURED`.
- **Producción plena:** requiere `QAA_INTEGRATION_MASTER_KEY`, TLS/reverse proxy, tokens productivos hasheados, KMS/HSM, IdP OIDC interactivo con MFA y CI remoto en verde sobre el commit de release.
- **CI remoto:** el último verde corresponde a un baseline anterior; el working tree actual no fue ejecutado remotamente.
- **Sandbox Docker:** implementado fail-closed sin daemon en este entorno.
- **Proveedor LLM:** sesión local de OpenCode con modelos free-tier sujetos a cuota/latencia; el job CI `autonomous` no está verificado.
- **Persistencia:** archivos JSON por proyecto (una instancia por root).
- **E2E multimensaje:** el segundo turno encadenado real no se ejecutó; está cubierto por tests M-58 #5/#8.

---

## 6. Notas de actualización

- No hay migraciones de base de datos: la persistencia es por archivos JSON.
- Si venías de `0.1.0`, revisá el nuevo `README.md`, `.env.example` y la configuración de API (`api.config.example.json` / `api.config.production.example.json`).
- No hubo cambios de rediseño visual en M-59; se preservan UX, rutas, agentes, skills, contratos y funcionalidades de M-55 a M-58.
