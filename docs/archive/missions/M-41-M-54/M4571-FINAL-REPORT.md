# M-45.7.1 — Sandbox real, aislamiento de procesos y ejecución segura · Informe final

- **Estado final: `PARTIAL`**
  (proveedor sandbox implementado e integrado con fail-closed verificado; el
  **aislamiento real en contenedor queda `NOT VERIFIED`** porque este entorno no tiene
  Docker/Podman/WSL — no se simula ni se declara un sandbox inexistente)
- Fecha: 2026-12-15

## Hallazgos (Fase A — `docs/archive/missions/M-41-M-54/M4571-SECURITY-AUDIT.md`)

Inventario de procesos: runtime de agentes (spawn sin shell, scrub + TMP), runner CLI
(sync), preflight Python, Playwright con env sin depurar, comandos de manifest
(input del operador), git/tsc sync. Riesgo dominante: el proceso agente con permisos
del usuario del servidor y red/libertad de filesystem del host.

## Arquitectura implementada (Fases B–C)

Nuevo `automation/agents/sandbox-provider.ts`, integrado en el **mismo**
`AgentRuntimeService` (sin segundo runtime/runner/orquestador):

- `SandboxProvider` (interfaz): `available / prepare / wrapCommand / onCancel / cleanup`.
- `LocalSandboxProvider` (**defecto, explícito**): TMP por tarea + env depurado;
  `isolated:false` y evento `sandbox_prepared` lo declaran **no aislado**.
- `DockerSandboxProvider`: contenedor efímero `--rm` por tarea con
  `--network` (defecto `none`), `--cpus`, `--memory`, `--pids-limit`,
  `--read-only` + tmpfs `/tmp`, `--user` no privilegiado, volumenes
  workdir (rw) y repo (`:ro`), sin `--privileged` ni `docker.sock`.
  **Fail-closed**: sin daemon, `prepare()` lanza `SandboxUnavailableError`,
  la tarea queda `FAILED` con evento `sandbox_blocked` y **no se ejecuta fuera**.
- Estados reusados del runtime (`QUEUED/RUNNING/COMPLETED/FAILED/CANCELLED`) +
  eventos `sandbox_prepared`/`sandbox_blocked`; auditoria via eventos M-29 del runtime.
- Política por entorno (`QAA_SANDBOX_PROVIDER=docker|local`, imagen, red, límites,
  usuario) resuelta en `api-services` y cableada a cada runtime por proyecto;
  las tareas delegadas heredan la política del runtime (no pueden reducirla).

## Integración QANTERA (Fase D)

Manual/visual/autónomo sin cambios de contrato; regresión completa verde en modo local.
Con `QAA_SANDBOX_PROVIDER=docker` y daemon presente, las tareas de agentes correrían
en contenedor; sin daemon, fallan cerradas (verificable hoy). El runner M-27 (Playwright)
**no** se sandboxea en esta fase (su entrada son manifests del repo, no prompts).

## Pruebas (Fase E — detalle en `docs/archive/missions/M-41-M-54/M4571-VALIDATION.md`)

- Nuevas M-45.7.1: **6/6 PASS** (args Docker sin privileged/sock · fail-closed sin
  ejecutar · cableado con docker falso · cancelación `docker rm -f` · local explícito
  con TMP/limpieza · recuperación tras reinicio).
- Dirigidas de runtime: **11/11 PASS**. Typecheck y builds: **PASS**.
- **Serial 626/626 PASS** (11.3m) y **paralela 626/626 PASS** (5.3m).
- No se declara resistencia a escapes de contenedor (sin evidencia especializada ni daemon).

## Archivos

Creados: `automation/agents/sandbox-provider.ts`,
`automation/tests/m4571-sandbox.spec.ts`, `docs/archive/missions/M-41-M-54/M4571-SECURITY-AUDIT.md`,
`docs/archive/missions/M-41-M-54/M4571-VALIDATION.md`, este informe.
Modificados: `automation/agents/agent-runtime.ts` (proveedor + eventos + tmp vía handle),
`automation/api/api-services.ts` (`resolveSandboxPolicy`),
`README.md` (alcance sandbox honesto), `ESTADO-REAL-PROYECTO.md`, `ROADMAP-MAESTRO.md`.
**Sin commits/push** (restricción de la tarea): el trabajo queda en working tree.

## Limitaciones y riesgos residuales

1. **Sin daemon Docker/VM en el entorno**: aislamiento real `NOT VERIFIED` (repetir
   tests 3–4 contra Docker real es el gate de M-45.7.2).
2. El contenedor usa la **imagen configurada** (`qantera/agent-runtime:latest` por
   defecto, inexistente hasta construirla): preparar esa imagen (OpenCode CLI + node)
   es prerrequisito operativo, no incluido aquí.
3. cwd del modo local sigue siendo el repo (OpenCode descubre agentes/config desde ahí);
   en Docker el repo va `:ro` en `/repo` — las escrituras del agente deben ir a `/work`.
4. Nietos de procesos en modo local: sin tree-kill (solo hijo directo); en Docker,
   `docker rm -f` sí mata el árbol del contenedor.
5. Runner Playwright fuera del sandbox (decisión de alcance); el vector prompt→shell
   del agente es el cubierto por el proveedor.

## Recomendación para M-45.7.2

1. Entorno con Docker: construir `qantera/agent-runtime` (OpenCode + Node), correr la
   suite sandbox contra daemon real (tests 3–4 con binario real), y verificar límites
   (memoria/PIDs), red `none` (sin egress) y limpieza de contenedores huérfanos.
2. Decidir política por defecto en despliegues con daemon (`docker` fail-closed) vs local.
3. Evaluar sandbox también para el runner M-27 (Playwright) si se exponen manifests no confiables.

**M-45.7.2 no iniciado.** Sin commits, push, tags ni releases en esta tarea.
