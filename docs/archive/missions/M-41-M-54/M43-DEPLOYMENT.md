# M-43 — Deployment

**QANTERA** · 2026-12-10 · Estado: **READY LOCAL** + **EXTERNAL VALIDATION PENDING**

## Topologia soportada (una instancia)

```
                 ┌──────────────────────────────┐
  Navegador ───► │ Proxy inverso (TLS)          │  docs/M43-REVERSE-PROXY.example.conf
                 │  nginx/Caddy (certificado CA) │
                 └──────┬───────────────┬───────┘
                        │               │
                 Dashboard :3100   API M-31 :3000
                 (estatico+CSP)    (TLS opcional propio)
                        │
                 Mismo host o contenedor unico:
                 Node 24, Python 3.12 (preflight del runner),
                 OpenCode CLI (runtime de agentes), Chromium
```

- **Una sola instancia por `root_dir`/stores**: los datos de proyecto son archivos
  (`data_root` por proyecto, `root_dir` de API, store de seguridad, vault enterprise).
  No hay locks entre procesos para la mayoria de los stores: **no** correr dos APIs
  contra el mismo root. Escalar = mover stores a un almacenamiento compartido (fuera de alcance).
- TLS puede terminar en el proxy (recomendado) o en los propios servidores
  (`tls.*` en config de API; `--tls-cert/--tls-key` en Dashboard).

## Variables de entorno

| Variable | Uso | Obligatoria |
|---|---|---|
| `QAA_INTEGRATION_MASTER_KEY` | Clave maestra base64 de 32 bytes para el vault enterprise (fuente ENV del KeyProvider). Si falta, se genera `keys.json` local (desarrollo). | Recomendada en produccion |
| `OPENCODE_BIN` | Ruta al ejecutable real de OpenCode CLI (en Windows se resuelve el `.exe` del paquete si es `opencode`) | No |
| `PORT` (demo) | Puerto del servidor demo de pruebas | No |
| `CI` | CI de GitHub Actions (retries=1, workers=1 en Playwright) | Automatica en CI |

Nunca escribir estas variables ni tokens en archivos versionados. Generar hashes de API keys con:
`node automation/.dist/api/cli.js --hash-token <token>` (el token en claro solo va a ese comando).

## Configuracion

- Desarrollo: `automation/api/api.config.example.json`.
- Produccion (ejemplo, sin secretos): `automation/api/api.config.production.example.json`
  — bind `127.0.0.1`, CORS vacio (mismo origen via proxy), rate limit estricto.
- Dashboard: `node automation/.dist/dashboard/server.js --host 127.0.0.1 --port 3100 [--tls-cert ... --tls-key ...]`.
  La API a la que apunta el navegador se configura en el login (`?api=` o campo API M-31);
  con proxy, mismo origen y la CSP del Dashboard debe permitir ese origen en `connect-src`
  (hoy loopback): ajustar al desplegar el proxy (revisar `dashboard/server.ts`).

## Secuencia de despliegue

```powershell
npm ci
npm run typecheck
npm run build:runner; npm run build:pipeline; npm run build:api; npm run build:dashboard
npx playwright install chromium   # + firefox/webkit solo si se corren matrices
# 1) Backup previo (ver M43-DISASTER-RECOVERY.md)
node automation/scripts/backup-restore.mjs backup <dest> <api-root> <data-roots...>
# 2) Servicios
node automation/.dist/api/cli.js --config automation/api/api.config.production.json
node automation/.dist/dashboard/server.js --port 3100    # en otra terminal/proceso
# 3) Verificacion
#    - GET /api/v1/health 200
#    - Login en QANTERA, proyecto visible, ejecucion visual de humo
```

Notas:
- El CLI de la API **no cablea el servicio M-30 por si solo**: sin pipeline inyectado,
  `POST /executions` responde 503 honesto. Para ejecuciones reales el despliegue debe
  componer `QaApiServer` con `PipelineService` (como hacen los harnesses de test) —
  pendiente de empaquetado productivo (ver riesgos).
- Python 3.12 + Playwright browsers son necesarios para el runner/preflight.
- OpenCode CLI en PATH (o `OPENCODE_BIN`) solo si se usan agentes/autonomia.

## Health checks y supervision

- `GET /api/v1/health` (sin auth) para la API.
- Dashboard: `GET /` 200.
- Observabilidad M-29 en la UI (salud por proyecto, eventos) y auditoria M-31/M-37.

## Rollback

1. Detener API/Dashboard.
2. Restaurar el backup previo (`restore`, ver DR) en el root destino.
3. Volver al commit/release anterior del codigo y reconstruir (`npm ci` + builds).
4. Levantar y verificar health + login + una ejecucion de humo.

## Rotacion de secretos (operativa)

- **API keys de clientes**: crear nueva key (Admin M-34), distribuir, revocar la vieja (sesiones/keys).
- **Clave maestra del vault**: `POST .../enterprise-integrations/keys/rotate` (re-cifra todo);
  despues revocar la version vieja con `POST .../keys/revoke` (solo si ya no cifra nada).
- **Certificado TLS**: rotar en el proxy o en `tls.*` y reiniciar; HSTS ya emitido no se deshace.
- **Credenciales de conectores**: reconfigurar conexion enterprise (sobrescribe secretos del vault)
  y revocar la credencial en el sistema externo.

## Recursos y limites

- Rate limit de API por config (`rate_limit`).
- Timeouts de pipeline/runner por politica M-30; timeout de agentes 600s (runtime).
- Sin limites de CPU/memoria de SO en esta entrega (pendiente sandbox/contenedor).
