/**
 * M-41.1 - TaskExecutor M-26 conectado al runtime real de agentes.
 *
 * No reemplaza M-26: implementa su interfaz TaskExecutor. Cada tarea de la
 * mision se ejecuta como una tarea real del AgentRuntimeService y produce
 * evidencia en disco. Un resultado del agente NO se marca como Test Case
 * validado automaticamente.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { TaskExecutor } from '../orchestration/autonomous-orchestrator.js';
import type { Mission, MissionTask, TaskExecutionResult } from '../orchestration/mission-contracts.js';
import { AgentRuntimeService, redact } from './agent-runtime.js';

interface ParsedAgentResult {
  valid: boolean;
  blocked: boolean;
  summary: string;
  findings: string[];
  evidence: string[];
  confidence: 'HIGH' | 'MEDIUM' | 'LOW' | null;
  reason?: string;
}

function parseAgentResult(text: string): ParsedAgentResult {
  const embedded = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  // M-58: algunos modelos concatenan arrays hermanos dentro de evidence/findings
  // (`["a"],["b"]`). Se intenta una reparacion acotada como ultimo recurso sin
  // aceptar resultados incompletos: el objeto reparado debe cumplir el contrato.
  const repaired = embedded
    .replace(/\],\s*\[/g, ',')
    .replace(/,\s*([}\]])/g, '$1');
  const candidates = [
    text.trim(),
    text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim(),
    embedded,
    repaired,
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      const valid = typeof parsed.summary === 'string'
        && Array.isArray(parsed.findings)
        && Array.isArray(parsed.evidence)
        && ['HIGH', 'MEDIUM', 'LOW'].includes(String(parsed.confidence))
        && typeof parsed.blocked === 'boolean';
      if (!valid) continue;
      return {
        valid: true,
        blocked: parsed.blocked === true,
        summary: parsed.summary as string,
        findings: (parsed.findings as unknown[]).map(String),
        evidence: (parsed.evidence as unknown[]).map(String),
        confidence: parsed.confidence as 'HIGH' | 'MEDIUM' | 'LOW',
        ...(parsed.block_reason ? { reason: String(parsed.block_reason) } : {}),
      };
    } catch { /* siguiente candidato */ }
  }
  return { valid: false, blocked: false, summary: '', findings: [], evidence: [], confidence: null, reason: 'La salida no cumple el contrato JSON declarado.' };
}

export class AgentRuntimeTaskExecutor implements TaskExecutor {
  constructor(
    private readonly runtime: AgentRuntimeService,
    private readonly options: {
      evidenceDir: string;
      actor: string;
      timeoutMs?: number;
    },
  ) {}

  async execute(task: MissionTask, mission: Mission): Promise<TaskExecutionResult> {
    const started = Date.now();
    const agentId = task.assigned_agent?.agent_id ?? 'qa-lead';
    const dependencyResults = task.depends_on.map((id) => {
      const dependency = mission.plan.tasks.find((t) => t.task_id === id);
      const result = mission.results[id];
      // M-58: los especialistas dependientes necesitan los hallazgos del
      // resultado previo (p. ej. los casos de test disenados), no solo su
      // resumen. Se leen de la evidencia en disco ya persistida por el runtime.
      const priorOutputs = (result?.evidence ?? []).map((ev) => {
        try {
          const parsed = JSON.parse(readFileSync(ev.path_or_reference, 'utf8')) as Record<string, unknown>;
          const output = typeof parsed.output_redacted === 'string' ? parsed.output_redacted.trim() : '';
          return output ? output.slice(0, 6000) : null;
        } catch { return null; }
      }).filter((value): value is string => Boolean(value));
      return {
        task_id: id,
        status: dependency?.status ?? 'UNKNOWN',
        observed: result?.observed ?? null,
        result_status: result?.status ?? null,
        ...(priorOutputs.length > 0 ? { prior_agent_output: priorOutputs.join('\n---\n') } : {}),
      };
    });
    // M-58: si la mision nacio desde el Asistente, los pedidos previos de la
    // conversacion viajan como contexto de referencia para los subagentes.
    const previousRequests = Array.isArray(mission.context?.previous_requests)
      ? (mission.context.previous_requests as unknown[]).filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];
    const assistantContextLine = previousRequests.length > 0
      ? `Contexto conversacional previo del usuario (solo referencia): ${previousRequests.slice(-5).map((item) => item.slice(0, 600)).join(' | ').slice(0, 3000)}`
      : null;
    const prompt = [
      `Mision M26: ${mission.mission_id}`,
      `Objetivo de la mision: ${mission.objective}`,
      `Tarea: ${task.task_id} (${task.work_type})`,
      `Objetivo de la tarea: ${task.objective}`,
      `Criterios de aceptacion: ${task.acceptance_criteria.join(' | ') || 'no declarados'}`,
      `Evidencia requerida: ${task.required_evidence.join(', ') || 'no declarada'}`,
      '',
      'Reglas:',
      '- Trabaja solo con evidencia real del proyecto.',
      '- NO EVIDENCE = NO CONFIRMED RESULT.',
      '- FAIL != APP_BUG; no confirmes un defecto sin evidencia.',
      '- Separa expected, observed, evidence, conclusion y confidence.',
      '- No inventes resultados, logs, datos ni conexiones.',
      '- Si te falta informacion, devuelve BLOCKED/INSUFFICIENT_EVIDENCE con la razon.',
      '- RESPUESTA FINAL: responde SIEMPRE y UNICAMENTE con el JSON del contrato, sin texto antes ni despues, sin markdown. Esto aplica tambien si estas bloqueado (usa blocked=true y block_reason).',
      '- Puedes usar herramientas de solo lectura (leer archivos, buscar) para obtener evidencia real del proyecto; no modifiques archivos ni inventes datos.',
      '- Se conciso: limita las lecturas a 2-3 archivos clave y apoya el resto en los resultados de dependencias recibidos (incluido prior_agent_output).',
      '- Para tareas de ejecucion (test-executor), los comandos permitidos sin aprobacion son: `npm run build:runner`, `python qa/tools/preflight.py ...`, `python qa/tools/validate_contracts.py ...`, `npm run suite -- ...`, `node automation/.dist/runner/runner.js ...`, `npx playwright ...`, `git status --short`, `git diff`. Usalos en forma simple (sin cd, &&, ; ni pipes). No ejecutes comandos fuera de esa lista (por ejemplo ls, dir, cd, Get-ChildItem, node --version, python --version): seran rechazados por permiso. Si un comando permitido falla o es rechazado, registra el bloqueo real y responde el JSON con blocked=true.',
      ...(agentId === 'test-executor' ? [
        '- Para t-5 EXECUTION: no leas documentacion extensa ni intentes editar archivos. Ejecuta directamente con shell permitido `npm run suite -- --suite SUITE-demo-qaa-web --out automation/.runs/m58-e2e-suite-web` y luego `npm run suite -- --suite SUITE-demo-qaa-api --out automation/.runs/m58-e2e-suite-api`. El runner ejecuta pre-flight, levanta el servidor demo local y genera report.json/report.html; no necesitas crear requirements.json. Aplica las skills pre-flight y playwright-qa y usa la salida real de consola (PASS/FAIL, reportes generados) como evidencia.',
      ] : []),
      '- No agotes el tiempo en explorar: prioriza entregar el JSON final dentro del limite de la tarea.',
      '- Si un dato imprescindible falta, registralo como NOT VERIFIED en findings; usa blocked=true solo si sin ese dato no podes producir tu entregable.',
      '- En findings y evidence usa SOLO strings; nunca objetos anidados.',
      '- Maximo 8 elementos en findings y 8 en evidence; cada elemento es texto plano de hasta 500 caracteres. No uses markdown ni comillas dobles internas sin escapar.',
      '- La evidencia requerida (LOG) la captura el executor del runtime; NO la busques antes de ejecutar y no bloquees solo porque aun no exista.',
      '',
      `Resultados de dependencias: ${JSON.stringify(dependencyResults).slice(0, 16000)}`,
      ...(assistantContextLine ? ['', assistantContextLine] : []),
      'Formato obligatorio de respuesta: SOLO un JSON valido, sin markdown, con:',
      '{"summary":"string","findings":["string"],"evidence":["string"],"confidence":"HIGH|MEDIUM|LOW","blocked":false,"block_reason":"string opcional"}',
      'Ejemplo de forma valida (reemplaza los textos, no agregues claves extra ni objetos dentro de los arrays):',
      '{"summary":"resumen breve","findings":["hallazgo 1","hallazgo 2"],"evidence":["referencia 1"],"confidence":"MEDIUM","blocked":false}',
      '',
      `Contexto de entrada: ${JSON.stringify(task.inputs ?? {}).slice(0, 4000)}`,
      '',
      'RECORDATORIO FINAL: tu unica respuesta debe ser el objeto JSON valido del contrato (empezando con { y terminando con }), sin explicaciones adicionales.',
    ].join('\n');
    try {
      const created = this.runtime.start({
        agent_id: agentId,
        prompt,
        title: `M26 ${mission.mission_id} / ${task.task_id}`,
        created_by: this.options.actor,
        parent_mission_id: mission.mission_id,
      });
      const finished = await this.runtime.waitFor(created.task_id, this.options.timeoutMs ?? task.execution_limit_ms + 30_000);
      const evidenceDir = join(this.options.evidenceDir, mission.mission_id, task.task_id);
      mkdirSync(evidenceDir, { recursive: true });
      const evidenceFile = join(evidenceDir, `agent-runtime-${agentId}-${finished.task_id}.json`);
      writeFileSync(evidenceFile, JSON.stringify({
        task_id: finished.task_id,
        mission_id: mission.mission_id,
        agent_id: agentId,
        state: finished.state,
        session_id: finished.session_id,
        exit_code: finished.exit_code,
        duration_ms: finished.duration_ms,
        prompt_sha256: createHash('sha256').update(prompt).digest('hex'),
        prompt_redacted: redact(prompt).slice(0, 4000),
        output_redacted: redact(finished.output_text).slice(0, 20_000),
        error: finished.error,
        captured_at: new Date().toISOString(),
        note: 'Salida de agente sin validacion automatica de Test Case.',
      }, null, 2), 'utf8');
      const processCompleted = finished.state === 'COMPLETED';
      const hasOutput = finished.output_text.trim().length > 0;
      const parsed = processCompleted ? parseAgentResult(finished.output_text) : null;
      const validated = parsed?.valid === true && parsed.blocked === false;
      const status = !processCompleted
        ? (hasOutput ? 'FAIL' : 'BLOCKED')
        : parsed?.blocked
          ? 'BLOCKED'
          : validated
            ? 'SUCCESS'
            : 'INSUFFICIENT_EVIDENCE';
      return {
        status,
        observed: !processCompleted
          ? `Agente ${agentId} termino ${finished.state}: ${finished.error ?? 'sin detalle'}`
          : parsed?.blocked
            ? `Agente ${agentId} reporto bloqueo: ${parsed.reason ?? parsed.summary}`
            : validated
              ? `Agente ${agentId} valido su salida contra el contrato: ${parsed!.summary}`
              : `Agente ${agentId} no produjo una salida JSON valida: ${parsed?.reason ?? 'sin detalle'}`,
        evidence: [{
          evidence_id: `EV-${finished.task_id}`,
          type: 'LOG',
          path_or_reference: evidenceFile,
          summary: `Runtime ${agentId} ${finished.state}`,
          exists_on_disk: true,
          produced_by_execution: true,
        }],
        ...(status !== 'SUCCESS' ? { failure_classification: finished.error?.includes('timeout') ? 'TEST_INFRASTRUCTURE' : 'INSUFFICIENT_EVIDENCE' } : {}),
        resource_units: 1,
        duration_ms: Date.now() - started,
        tool_invoked: 'opencode run',
        tool_succeeded: processCompleted,
        result_obtained: hasOutput,
        result_validated: validated,
        trace_node_ids: [],
      };
    } catch (error) {
      return {
        status: 'BLOCKED',
        observed: `No se pudo ejecutar ${agentId}: ${error instanceof Error ? error.message : String(error)}`,
        evidence: [],
        failure_classification: 'TEST_INFRASTRUCTURE',
        resource_units: 0,
        duration_ms: Date.now() - started,
        tool_invoked: 'opencode run',
        tool_succeeded: false,
        result_obtained: false,
        result_validated: false,
        trace_node_ids: [],
      };
    }
  }
}
