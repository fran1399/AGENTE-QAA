# M-36 - Comparacion con K0lmenIA

Fecha: 2026-12-08.

## Fuentes y limites

- Sitio publico `https://k0lmena.com/k0lmenia/` inspeccionado con navegador: declara **12 agentes especializados**.
- Repositorio publico MIT `https://github.com/underc0delabs/k0lmenIA` inspeccionado: README/AGENTES.md declara **13 agentes** y 13 skills.
- El **ZIP K0lmenIA Pro** con 111 definiciones **no estaba disponible** en el entorno. No se inspecciono, no se copio y no se puede afirmar su contenido.
- La mision menciona 28 agentes publicos; el sitio y repo observados declaran 12/13. La diferencia se informa, no se resuelve por suposicion.

Licencia Pro: uso privado. No se incorporo ningun archivo Pro. El catalogo publico es MIT; las capacidades se usaron como referencia conceptual y se implementaron de forma independiente en la arquitectura AGENTE-QAA.

## Matriz de agentes publicos observados (13)

| Agente K0lmenIA | Especialidad | Equivalente AGENTE-QAA | Cobertura | Decision |
|---|---|---|---|---|
| documentador-proyecto | Contexto y documentacion | requirements-analyst / knowledge | PARCIAL | BACKLOG |
| analista-historias | Historias, ambigüedades | requirements-analyst | COMPLETA | INCORPORADO |
| generador-casos-manuales | Casos manuales | test-designer | PARCIAL | YA EXISTE |
| generador-casos-bdd | Gherkin | test-designer | PARCIAL | BACKLOG |
| revisor-casos | Revision de casos | qa-reviewer | PARCIAL | YA EXISTE |
| triador-bugs | Triage/duplicados | bug-analyst | PARCIAL | YA EXISTE |
| ejecutor-e2e | Ejecucion web | test-executor + M-03 | COMPLETA | YA EXISTE |
| ejecutor-api | Postman/Newman | test-executor + api-testing | PARCIAL | YA EXISTE |
| asistente-ejecucion-manual | Ejecucion guiada | exploratory-qa + Workspace | PARCIAL | BACKLOG |
| web-mapper | Automatizacion web | M-28 + test-designer | PARCIAL | YA EXISTE |
| api-mapper | Automatizacion API | api-test-designer + M-28 | PARCIAL | INCORPORADO PARCIAL |
| gestor-pruebas | Xray/k0lmenaTMT | M-25 Jira/Xray | PARCIAL | BLOQUEADO externo |
| publicador-resultados | Publicar resultados | M-30/CI reportes | PARCIAL | BACKLOG |

## Capacidades de la mision no presentes en el catalogo publico observado

Se evaluaron las 30 especialidades sugeridas. Incorporadas 8 (requirements, strategy, API design, RCA, security, accessibility, performance, evidence). Ya cubiertas o parciales: manual cases, BDD, data, selection, review, triage, E2E/API execution, exploration, observability, automation review/repair. Backlog: dependency analysis, secure code vs pentester separadas, API fuzzing, AI/LLM testing, concurrency vs resilience separadas, mobile mapper, logs analyzer, test manager, results publisher.

## Regla de decision

No se crea un agente si otro agente o motor existente cubre la capacidad, si no hay forma real de ejecutarlo, o si depende de credenciales/servicios externos no disponibles. Las 8 incorporaciones tienen archivo, permisos, skills y mapping M-26 verificables.
