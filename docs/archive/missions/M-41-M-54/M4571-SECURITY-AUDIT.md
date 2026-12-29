# M-45.7.1 — Auditoría de seguridad del runtime (Fase A)

**Fecha:** 2026-12-15 · **Entorno:** Windows 11, Node v24.21.0 · **Docker: ausente** ·
**Podman: ausente** · **WSL: no instalado** (verificado por CLI). Sin daemon de
contenedores disponible: el aislamiento real en contenedor solo puede implementarse
y probarse en modo fail-closed + wiring en este entorno (ver VALIDATION).

## Inventario de creación de procesos (codigo de produccion)

| # | Punto | Mecanismo | Control actual | Riesgo |
|---|---|---|---|---|
| 1 | `agents/agent-runtime.ts` — agentes OpenCode (manual/autonomo) | `spawn(bin,args,{shell:false,env:scrubbed+TMP})` | Sin shell, env sin secretos + TMP por tarea, timeout+kill, tope de salida, redaccion | **Alto**: proceso hijo con permisos del usuario del servidor; cwd=repo; red libre; hijos del agente no acotados |
| 2 | `orchestration/compose.ts` — runner CLI (M-30→M-27) | `spawnSync(node, runner.js …)` | Args como array, cwd repo, timeout opcional | Medio: ejecuta specs del repo (contenido confiable del mantenedor) |
| 3 | `runner/runner.ts` — preflight Python | `spawn(python, [preflight.py…])` | Args array | Bajo-medio: thresholds desde manifest (confiable) |
| 4 | `runner/runner.ts` — web_server del manifest | `spawn(cmd, cmdArgs)` | Comando viene del manifest de suite (archivo del propio repo/operador) | Medio: un manifest hostil = ejecucion de comando arbitrario; mitigado por ser input del operador, no del agente |
| 5 | `runner/runner.ts` — Playwright CLI | `spawn(node, [playwright…], {env incl. QAA_TARGET_URL})` | Env = process.env **sin scrub** | Medio: specs corren en proceso hijo con env completo del runner |
| 6 | `orchestration/git-changes.ts` | `spawnSync('git', args)` | Args array, read-only | Bajo |
| 7 | `automation/m28-validator.ts` | `spawnSync(node tsc …)` | Ruta fija de tsc del repo | Bajo |
| 8 | `scripts/verify-env.mjs` | `execSync('npm --version')` | Script dev local | Bajo (no production path) |

Tests/scripts usan `spawn` para servidores demo locales y CLIs falsos (fuera del runtime productivo).

## Matriz de amenazas

| Amenaza | Vector en QANTERA hoy | Control existente | Residual tras M-45.7.1 |
|---|---|---|---|
| Lectura de secretos del host por un agente | Env heredado → **scrub** (M-43); archivos del repo/home legibles por el proceso hijo | Scrub + redaccion de salidas | **Alto sin sandbox**: un agente con shell puede leer `~/.config/opencode`, claves del repo, etc. Mitigado solo si corre en Docker (proveedor nuevo, no verificado aqui) |
| Escritura fuera del proyecto | cwd=repoRoot; el agente puede escribir en el arbol | Permisos por agente en OpenCode (`edit: deny` en varios) | Medio-alto: depende del allowlist de herramientas de cada agente |
| Red saliente arbitraria | Sin restriccion (el CLI/hijos pueden llamar a la red) | Ninguno en local | Docker `--network none` cuando se use el proveedor docker |
| Agotamiento de recursos | CPU/memoria/PIDs sin limite de SO; timeout si existe (600s runtime, 120s por tarea M-26) | Timeouts + topes de salida | Docker `--cpus/--memory/--pids-limit` cuando aplique |
| Procesos huerfanos | `kill()` solo al hijo directo; nietos del agente pueden sobrevivir (Windows: sin tree-kill) | Timeout encadena SIGTERM→SIGKILL al hijo | Docker: `docker rm -f` mata el arbol del contenedor (cuando hay daemon) |
| Fuga entre proyectos | Stores por `data_root`; el proceso agente ve todo el repo | Aislamiento de datos en API; tmp por tarea | Docker: workdir montado por tarea; repo ro en contenedor |
| Inyeccion de shell | `shell:false` + args array en runtime/runner | Verificado | Bajo |
| Secretos en argv | Tokens viajan por header/env, no por argv; prompts redactados al persistir | scrub + redact | Bajo (argv de docker run no lleva secretos: solo nombres de env sin valor) |
| Escape de contenedor | N/A sin contenedor hoy | — | No se declara resistencia: escapes de contenedor requieren evidencia especializada (pendiente) |

## Conclusion de la fase

El unico vector de ejecucion **no confiable** es el runtime de agentes (prompts de
usuarios/autonomia). El diseño M-45.7.1 introduce un `SandboxProvider` desacoplado
con dos proveedores: `local` (comportamiento actual, explicitamente **no aislado**)
y `docker` (aislamiento real **si** hay daemon; **fail-closed** si no lo hay).
Sin daemon en este entorno, la verificacion posible hoy es: construccion de comandos,
fail-closed sin ejecutar fuera, TMP/cache de proveedor, cancelacion/limpieza del
contenedor via CLI falso de cableado, y regresion completa sin cambios de comportamiento
en modo local por defecto.
