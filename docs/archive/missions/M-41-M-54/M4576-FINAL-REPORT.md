# M-45.7.6 — Auditoría integral, regresión y cierre M-45.7 · Informe final

- **Estado final: `READY LOCAL + EXTERNAL VALIDATION PENDING`**
  (controles locales integrados y probados; externos genuinamente pendientes, todos
  clasificados `NOT VERIFIED` — no se declara `READY FOR CANDIDATE` ni `PRODUCTION READY`)
- Fecha: 2026-12-15

## 1. Conclusión ejecutiva

M-45.7.1→M-45.7.5 dejaron QANTERA con los controles de seguridad **realmente cableados**:
sandbox con proveedor Docker fail-closed, envelope encryption con rotación/migración,
OIDC+PKCE con sesiones M-34 e intersección de roles, probes de conectores autenticados
con guard SSRF, y transporte TLS con perfil de producción fail-closed — todo probado
localmente con suites completas limpias. Lo que falta no es código: es **infraestructura
externa** (daemon Docker, KMS/HSM, IdP real, cuentas de conectores, CA/proxy reales) y
la **versionar/publicar** del trabajo M-45.7.x (restricción de cada tarea: sin commits).

## 2. Matriz de controles (resumen; detalle en `M4576-SECURITY-TRACEABILITY.md`)

| Control | Estado |
|---|---|
| Sandbox local explícito + TMP por tarea + scrub | PASS |
| Proveedor Docker (límites/red/read-only) fail-closed | PASS (construcción) / **NOT VERIFIED** (aislamiento real) |
| Envelope + rotación/revocación/migración v1→v2 | PASS |
| KMS/HSM externo | **NOT VERIFIED** |
| OIDC (discovery, PKCE, JWKS rotado, MFA, anti-escalamiento) | PASS (local) / **NOT VERIFIED** (IdP real) |
| Auth de conectores + SSRF + aislamiento entre proyectos | PASS (mecanismo) / **NOT VERIFIED** (servicios reales, 10/10) |
| TLS (válido/expirado/desconocido/hostname) + perfil production fail-closed + headers | PASS (local) / **NOT VERIFIED** (CA/proxy reales) |
| Dockerfile/compose endurecidos | **NOT VERIFIED** (sin build: no hay daemon) |
| RBAC, auditoría, backups, CI determinista | PASS |

## 3. Riesgos principales

Altos residuales: sin sandbox de SO efectivo en local; KEK local en el host (desarrollo);
SSO/MFA y conectores sin verificar externamente; dependencia del proveedor LLM free-tier.
Ningún crítico activo en local; ningún control simulado como real.

## 4. Pruebas y resultados

- Por fase (nuevas): sandbox 6/6 · claves 6/6 · identidad 6/6 · conectores 6/6 · transporte 5/5.
- Dirigidas: 11/11 · 38/38 · 51/51 · 52/52 · 45/45.
- Completas: serial 626 → 632 → 638 → 644 → **649/649 PASS**; paralelas limpias en cada
  fase salvo la de M-45.7.5, en segundo plano al redactar (ver §6).
- Typecheck/builds PASS en cada fase. Inventario: **649 tests**.

## 5. CI remoto

El repositorio está sincronizado con `origin/main` en `df6b65a` y el job determinista
pasó en remoto (runs 49468288889, 49469599676, 49470957976, 49472098627 — todas SUCCESS
sobre commits ya publicados de M-45.6.x). El trabajo M-45.7.1→M-45.7.5 está **sin
commitear** por restricción de cada tarea: el próximo push lo someterá al mismo workflow.
El job `autonomous` remoto sigue `NOT VERIFIED` (sin secreto `QAA_LLM_API_KEY`).

## 6. Evidencias

- Código/pruebas: `automation/agents/sandbox-provider.ts`, `security/envelope-crypto.ts`,
  `security/identity-service.ts`, probes en `enterprise-service.ts`,
  `api/transport-security.ts`, `Dockerfile`, `docker-compose.example.yml`.
- Suites: `m4571-sandbox.spec.ts`, `m4572-key-management.spec.ts`,
  `m4573-oidc-identity.spec.ts`, `m4574-connectors.spec.ts`, `m4575-transport.spec.ts`.
- Docs de fase: `M4571-*`, `M4572-*`, `M4573-*`, `M4574-*`, `M4575-*` y los de esta auditoría.
- Paralela M-45.7.5: 647 PASS, 1 FAIL (`m42.4` t3 por latencia LLM bajo paralelismo,
  PASS aislado 1.2m = `TEST_INFRASTRUCTURE`), 1 DID NOT RUN (su test 4, mismo archivo serial).
- **Cierre M-45.7.6: serial 649/649 PASS y paralela 649/649 PASS** sobre el árbol actual,
  sin fallos ni did-not-run. Dirigidas de seguridad 40/40 PASS.

## 7. Brechas externas (concretas y accionables)

1. **Docker real:** construir `qantera/agent-runtime`, correr `m4571` contra daemon y
   verificar límites/red/limpieza reales.
2. **KMS/HSM:** adaptar `KmsCliBackend` al proveedor elegido con credenciales de mínimo
   privilegio; verificar wrap/unwrap + auditoría del proveedor.
3. **IdP real:** registrar la app (redirect_uri, client_secret por env, grupos) y verificar
   login+MFA de punta a punta; cablear refresh si se requiere.
4. **Conectores:** cuentas/tenants de prueba por proveedor prioritario; CloudWatch SigV4;
   auth de aplicación para bases de datos si se requiere más que TCP.
5. **TLS real:** certificado de CA + proxy desplegado (ejemplo M-43/M-45.7.5 listo).
6. **Versionar:** commit(s) del trabajo M-45.7.x + push (autorización requerida) → CI sobre ese árbol.

## 8. Recomendación para M-45.8

Cerrar primero las brechas 1–2 y 6 (sandbox verificado + KMS real + baseline publicada con
CI verde sobre el árbol actual): son las que convierten controles locales en evidencia
externa. Después, IdP y conectores prioritarios. Recién con eso evaluable:
`READY FOR CANDIDATE`. **M-45.8 no iniciado** por esta tarea.

## 9. Confirmaciones

Sin commits, push, tags ni releases en M-45.7.6 (auditoría de solo lectura salvo docs).
Sin secuencias destructivas ni acceso a servicios externos no autorizados.
`READY LOCAL + EXTERNAL VALIDATION PENDING` es el estado honesto al cierre de M-45.7.
