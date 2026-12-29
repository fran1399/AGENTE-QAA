# M-39 - CI/CD

## Inspeccion

`.github/workflows/ci.yml` existe y declara Node 24, Python, Playwright, typecheck, tests, Python, integracion, demos, matriz de navegadores y subida de artefactos.

## Validacion local

- Typecheck: PASS.
- Builds: PASS.
- Health check: PASS.
- Configuracion del workflow: revisada localmente; no se ejecuto en GitHub Actions.

## Estado

**NOT VERIFIED** para CI remoto. No hay remote autorizado, run ID, URL ni artefactos del pipeline en esta sesion. No se creo release ni tag.

## Criterios de release propuestos

Bloquear si falla typecheck, build, suite completa, contratos, health check o pruebas de seguridad. Publicar siempre reportes/artefactos, incluso en fallo. Un PASS remoto requiere evidencia verificable del run.
