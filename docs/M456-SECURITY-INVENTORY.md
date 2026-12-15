# M-45.6 — Inventario de seguridad del arbol (Fase B)

**Fecha:** 2026-12-15 · **Metodo:** escaneo por patrones sobre archivos del working tree
(untracked no ignorados + modificados, excluyendo binarios y `automation/generated/`).
**No se imprimieron valores**; solo rutas y tipos de hallazgo.

## Escaneo de alto riesgo (resultados)

Patrones buscados: bloques `BEGIN … PRIVATE KEY`, `AKIA[0-9A-Z]{16}`, tokens GitHub
(`ghp_…`/`github_pat_…`), claves estilo `sk-…`, y `token_sha256` con valor distinto de
placeholders todo-cero/todo-uno.

**Resultado: 0 hallazgos** en todo el conjunto escaneado.

Escaneo amplio previo (M-45.1, palabras sensibles): 82 archivos mencionan
token/secret/password/api-key. Clasificacion:

| Clase | Que es | Ejemplos | Accion |
|---|---|---|---|
| **Confirmado (secreto real)** | — | **ninguno** | — |
| Posible falso positivo | Fixtures de test con tokens inventados (`m31-admin-token`, `super-secret-value-m43` en tests de aislamiento, etc.) | `automation/tests/m31-helpers.ts`, `m43-*` | Ninguna: son valores de prueba no aptos para ningun sistema real; se conservan como fixtures |
| Documentacion/placeholders | Hashes `000…0`/`111…1` en ejemplos, instrucciones de rotacion | `api.config(.production).example.json`, docs M-34/M-38 | Ninguna |
| Requiere revision humana | Ninguno bloqueante; 82 archivos con menciones quedan inventariados en la sesion M-45.1 | — | Revision humana al commitear (muestreo) |

## Controles del arbol verificados

- `.projects/` (contextos runtime M-10) **ignorado** desde M-45; `automation/generated/`
  ignorado desde M-45.6; `.api/`, `.security/`, `.pipeline/`, `.dist/`, `.artifacts/`,
  `.runs/`, `.env*` ya ignorados. Verificado: la copia limpia de baseline (555 archivos)
  **no** contiene ninguno de estos directorios.
- Configs de ejemplo con placeholders (`token_sha256` cero/uno, subjects `replace-me`);
  la master key del vault vive solo en `QAA_INTEGRATION_MASTER_KEY` (env) o en `keys.json`
  **bajo `.api/` ignorado** (nunca en el arbol versionable).
- Hooks Git: solo 14 `.sample`, ninguno activo que pueda filtrar en commit futuro.
- Sin archivos >2MB en el conjunto de trabajo (maximo individual bajo ese umbral);
  total baseline ~5 MB.

## Bloqueos

- **Ningun bloqueo por secretos** para incorporar el arbol a un commit.
- Pendiente de decision humana (no bloqueante): `_full_suite_serial.json` (artefacto de
  corrida en raiz) — se incorporaria como evidencia historica o se ignora/elimina con autorizacion.
- Los tokens fixture de tests deben aceptarse explicitamente al commitear (son falsos por
  diseno: los harnesses los hashean en memoria; nunca habilitarlos en despliegues).
