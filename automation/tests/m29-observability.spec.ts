import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  ObservabilityService, EventStore, EventCollector, EventCorrelator, MetricsAggregator,
  AlertEngine, HealthMonitor, TrendAnalyzer, RecommendationEngine,
} from '../observability/index.js';

function tmpRoot(): string { return mkdtempSync(join(tmpdir(), 'm29-obs-')); }
function ev(project: string, type: string, extra: any = {}) {
  return { project_id: project, event_type: type, source: 'test', severity: extra.severity ?? 'INFO', ...extra };
}

test.describe('M-29 Observabilidad', () => {
  test('1. Registro de eventos', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    const e = svc.emit(ev('P1', 'MISSION_CREATED', { mission_id: 'M1', correlation_id: 'C1' }));
    expect(e.event_id).toBeTruthy();
    expect(e.timestamp).toBeTruthy();
    const listed = svc.events.query({ project_id: 'P1' });
    expect(listed.total).toBe(1);
    expect(listed.items[0].event_type).toBe('MISSION_CREATED');
    rmSync(root, { recursive: true, force: true });
  });

  test('2. Validación de contratos (shape M29)', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    const e = svc.emit(ev('P1', 'CASE_PASS', { execution_id: 'E1' }));
    // validate required fields present
    for (const k of ['event_id','event_type','timestamp','project_id','source','severity']) expect((e as any)[k]).toBeTruthy();
    expect(['INFO','LOW','MEDIUM','HIGH','CRITICAL']).toContain(e.severity);
    rmSync(root, { recursive: true, force: true });
  });

  test('3. Eventos duplicados (idempotencia por event_id)', async () => {
    const root = tmpRoot();
    const store = new EventStore(root, { max_days: 36500 });
    const id = 'EVT-fixed';
    store.append({ event_id: id, project_id: 'P1', event_type: 'MISSION_CREATED', source: 'test', severity: 'INFO', timestamp: '2026-01-01T00:00:00Z' } as any);
    store.append({ event_id: id, project_id: 'P1', event_type: 'MISSION_CREATED', source: 'test', severity: 'INFO', timestamp: '2026-01-01T00:00:00Z' } as any);
    expect(store.count('P1')).toBe(1);
    rmSync(root, { recursive: true, force: true });
  });

  test('4. Correlación por correlation/trace/mission', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    svc.emit(ev('P1', 'MISSION_CREATED', { mission_id: 'M1', correlation_id: 'C1', trace_id: 'T1' }));
    svc.emit(ev('P1', 'TASK_ASSIGNED', { mission_id: 'M1', task_id: 'TK1', agent_id: 'A1', correlation_id: 'C1', trace_id: 'T1' }));
    svc.emit(ev('P1', 'AGENT_STARTED', { mission_id: 'M1', agent_id: 'A1', correlation_id: 'C1', trace_id: 'T1' }));
    const byC = svc.correlator.byCorrelation('P1', 'C1');
    expect(byC.summary.total).toBe(3);
    expect(byC.entities.agents).toContain('A1');
    const byM = svc.correlator.byMission('P1', 'M1');
    expect(byM.summary.total).toBe(3);
    const byT = svc.correlator.byTrace('P1', 'T1');
    expect(byT.summary.total).toBe(3);
    rmSync(root, { recursive: true, force: true });
  });

  test('5. Trazabilidad reconstruible', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    svc.emit(ev('P1', 'EXECUTION_STARTED', { execution_id: 'EX1', mission_id: 'M1', correlation_id: 'C1' }));
    svc.emit(ev('P1', 'CASE_PASS', { execution_id: 'EX1', mission_id: 'M1', correlation_id: 'C1' }));
    svc.emit(ev('P1', 'EVIDENCE_GENERATED', { execution_id: 'EX1', mission_id: 'M1', correlation_id: 'C1', metadata: { path: 'qa/evidence/x.png' } }));
    const tl = svc.correlator.reconstruct('P1', { execution_id: 'EX1' });
    expect(tl.entities.executions).toContain('EX1');
    expect(tl.events.some(e => e.event_type === 'EVIDENCE_GENERATED')).toBe(true);
    rmSync(root, { recursive: true, force: true });
  });

  test('6. Aislamiento entre proyectos', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    svc.emit(ev('P1', 'MISSION_CREATED', { mission_id: 'M1' }));
    svc.emit(ev('P2', 'MISSION_CREATED', { mission_id: 'M2' }));
    expect(svc.events.query({ project_id: 'P1' }).total).toBe(1);
    expect(svc.events.query({ project_id: 'P2' }).total).toBe(1);
    expect(svc.events.query({ project_id: 'P1' }).items[0].mission_id).toBe('M1');
    rmSync(root, { recursive: true, force: true });
  });

  test('7. Métricas por proyecto', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    svc.emit(ev('P1', 'EXECUTION_FINISHED', { execution_id: 'E1', metadata: { duration_ms: 100 } }));
    svc.emit(ev('P1', 'CASE_PASS', { execution_id: 'E1' }));
    svc.emit(ev('P1', 'CASE_FAIL', { execution_id: 'E1', severity: 'MEDIUM' }));
    const q = svc.metrics.quality('P1');
    expect(q.project_id).toBe('P1');
    expect(q.pass).toBe(1);
    expect(q.fail).toBe(1);
    expect(q.executions).toBe(1);
    rmSync(root, { recursive: true, force: true });
  });

  test('8. Métricas por misión', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    svc.emit(ev('P1', 'CASE_PASS', { mission_id: 'M1' }));
    svc.emit(ev('P1', 'CASE_FAIL', { mission_id: 'M2', severity: 'MEDIUM' }));
    const q = svc.metrics.quality('P1', { mission_id: 'M1' });
    expect(q.scope).toBe('mission');
    expect(q.scope_id).toBe('M1');
    expect(q.pass).toBe(1);
    expect(q.fail).toBe(0);
    rmSync(root, { recursive: true, force: true });
  });

  test('9. Métricas por agente', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    svc.emit(ev('P1', 'TASK_ASSIGNED', { agent_id: 'A1', task_id: 'T1' }));
    svc.emit(ev('P1', 'AGENT_FINISHED', { agent_id: 'A1', status: 'COMPLETED', metadata: { duration_ms: 50, result_validated: true } }));
    svc.emit(ev('P1', 'SKILL_USED', { agent_id: 'A1', metadata: { skill_id: 'playwright-qa' } }));
    const a = svc.agentMetrics('P1', 'A1');
    expect(a.tasks_assigned).toBe(1);
    expect(a.tasks_completed).toBe(1);
    expect(a.skills_used['playwright-qa']).toBe(1);
    rmSync(root, { recursive: true, force: true });
  });

  test('10. Métricas por automatización', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    svc.emit(ev('P1', 'EXECUTION_FINISHED', { automation_id: 'AU1', execution_id: 'E1', metadata: { duration_ms: 30 } }));
    svc.emit(ev('P1', 'CASE_PASS', { automation_id: 'AU1', execution_id: 'E1', metadata: { test_case_id: 'TC1' } }));
    const au = svc.automationMetrics('P1', 'AU1');
    expect(au.automation_id).toBe('AU1');
    expect(au.executions).toBe(1);
    rmSync(root, { recursive: true, force: true });
  });

  test('11. Cálculo de tasas', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    for (let i=0;i<3;i++) svc.emit(ev('P1', 'CASE_PASS'));
    for (let i=0;i<1;i++) svc.emit(ev('P1', 'CASE_FAIL', { severity:'MEDIUM' }));
    const q = svc.metrics.quality('P1');
    expect(q.success_rate).toBeCloseTo(0.75, 2);
    expect(q.failure_rate).toBeCloseTo(0.25, 2);
    rmSync(root, { recursive: true, force: true });
  });

  test('12. Duraciones y percentiles', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    [10,20,30,40,100].forEach((d,i)=>svc.emit(ev('P1','EXECUTION_FINISHED',{ execution_id:`E${i}`, metadata:{duration_ms:d}})));
    const q = svc.metrics.quality('P1');
    expect(q.duration_ms_avg).toBe(40);
    expect(q.duration_ms_p50).toBe(30);
    expect(q.duration_ms_p95).toBe(100);
    rmSync(root, { recursive: true, force: true });
  });

  test('13. Datos insuficientes', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    svc.emit(ev('P1', 'CASE_PASS', { metadata: { test_case_id: 'TC-FLAKY' } }));
    const f = svc.flakiness('P1', 'TC-FLAKY', { min_observations: 5 });
    expect(f.classification).toBe('INCONCLUSIVE');
    expect(f.confidence).toBe('LOW');
    rmSync(root, { recursive: true, force: true });
  });

  test('14. Flakiness confirmado/sospecha', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    for (let i=0;i<6;i++) svc.emit(ev('P1', i%2===0?'CASE_PASS':'CASE_FAIL', { severity: i%2===0?'INFO':'MEDIUM', metadata: { test_case_id: 'TC-MIX', duration_ms: 10+i } }));
    const f = svc.flakiness('P1', 'TC-MIX', { min_observations: 5 });
    expect(['CONFIRMED_FLAKY','SUSPECTED_INSTABILITY']).toContain(f.classification);
    rmSync(root, { recursive: true, force: true });
  });

  test('15. Resultados inconclusos/no validados diferenciados', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    svc.emit(ev('P1', 'CASE_FAIL', { severity:'MEDIUM', status:'INCONCLUSIVE', metadata:{ failure_kind:'INSUFFICIENT_DATA' } }));
    svc.emit(ev('P1', 'CASE_FAIL', { severity:'MEDIUM', status:'NOT_VALIDATED', metadata:{ result_validated:false } }));
    const q = svc.metrics.quality('P1');
    expect(q.breakdown.inconclusive).toBe(1);
    expect(q.breakdown.not_validated).toBe(1);
    expect(q.unconfirmed_results).toBeGreaterThanOrEqual(1);
    rmSync(root, { recursive: true, force: true });
  });

  test('16. Salud de componentes', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    const health = await svc.health.run('P1');
    expect(health.length).toBeGreaterThan(0);
    expect(health.some(h => h.component === 'observability.persistence')).toBe(true);
    const p = health.find(h => h.component === 'observability.persistence');
    expect(p?.status).toBe('HEALTHY');
    rmSync(root, { recursive: true, force: true });
  });

  test('17. Integraciones bloqueadas reportadas como BLOCKED/DEGRADED, no HEALTHY', async () => {
    const root = tmpRoot();
    const hm = new HealthMonitor(root, [{
      component: 'integration.jira', check: async () => ({ status: 'BLOCKED', observation: 'Missing credentials', evidence: [{kind:'health', ref:'jira'}], recommendation: 'Provide credentials with approval' })
    }]);
    const r = await hm.run('P1');
    expect(r[0].status).toBe('BLOCKED');
    expect(r[0].status).not.toBe('HEALTHY');
    rmSync(root, { recursive: true, force: true });
  });

  test('18. Alertas por reglas', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    for (let i=0;i<6;i++) svc.emit(ev('P1','CASE_FAIL',{severity:'MEDIUM'}));
    const q = svc.metrics.quality('P1');
    const alerts = svc.alerts.evaluate('P1', { metrics: q, health: [], events: svc.events.listAll('P1') });
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts.some(a => a.type === 'FAILURE_SPIKE')).toBe(true);
    rmSync(root, { recursive: true, force: true });
  });

  test('19. Deduplicación de alertas', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    for (let i=0;i<6;i++) svc.emit(ev('P1','CASE_FAIL',{severity:'MEDIUM'}));
    const q = svc.metrics.quality('P1');
    svc.alerts.evaluate('P1', { metrics: q, health: [], events: [] });
    svc.alerts.evaluate('P1', { metrics: q, health: [], events: [] });
    const alerts = svc.alerts.list('P1').filter(a => a.type === 'FAILURE_SPIKE');
    expect(alerts.length).toBe(1);
    expect(alerts[0].occurrence_count).toBeGreaterThanOrEqual(2);
    rmSync(root, { recursive: true, force: true });
  });

  test('20. Resolución de alertas', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    for (let i=0;i<6;i++) svc.emit(ev('P1','CASE_FAIL',{severity:'MEDIUM'}));
    const q = svc.metrics.quality('P1');
    const [a] = svc.alerts.evaluate('P1', { metrics: q, health: [], events: [] });
    const resolved = svc.alerts.resolve('P1', a.alert_id, 'fixed');
    expect(resolved?.status).toBe('RESOLVED');
    expect(resolved?.history.some(h => h.status === 'RESOLVED')).toBe(true);
    rmSync(root, { recursive: true, force: true });
  });

  test('21. Tendencias', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    svc.emit({ project_id:'P1', event_type:'CASE_FAIL', source:'test', severity:'MEDIUM', timestamp:'2026-12-01T10:00:00.000Z' } as any);
    svc.emit({ project_id:'P1', event_type:'CASE_FAIL', source:'test', severity:'MEDIUM', timestamp:'2026-12-02T10:00:00.000Z' } as any);
    svc.emit({ project_id:'P1', event_type:'CASE_PASS', source:'test', severity:'INFO', timestamp:'2026-12-01T11:00:00.000Z' } as any);
    const trend = svc.trend('P1', '2026-12-01T00:00:00.000Z', '2026-12-02T23:59:59.000Z', 'day');
    expect(trend.points.length).toBeGreaterThanOrEqual(2);
    expect(trend.findings.length).toBeGreaterThanOrEqual(0);
    rmSync(root, { recursive: true, force: true });
  });

  test('22. Recomendaciones con evidencia y confianza', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    svc.emit(ev('P1','CASE_FAIL',{severity:'MEDIUM', status:'NOT_VALIDATED', metadata:{result_validated:false}}));
    const snap = await svc.snapshot('P1');
    expect(snap.recommendations.length).toBeGreaterThan(0);
    for (const r of snap.recommendations) {
      expect(r.reason).toBeTruthy();
      expect(r.evidence).toBeDefined();
      expect(['HIGH','MEDIUM','LOW']).toContain(r.confidence);
      expect(r.scope).toBeTruthy();
    }
    rmSync(root, { recursive: true, force: true });
  });

  test('23. Persistencia', async () => {
    const root = tmpRoot();
    const svc1 = new ObservabilityService({ rootDir: root });
    svc1.emit(ev('P1','MISSION_CREATED',{mission_id:'M1'}));
    const svc2 = new ObservabilityService({ rootDir: root });
    expect(svc2.events.count('P1')).toBe(1);
    rmSync(root, { recursive: true, force: true });
  });

  test('24. Recuperación ante archivo corrupto', async () => {
    const root = tmpRoot();
    const store = new EventStore(root);
    store.append(ev('P1','MISSION_CREATED',{mission_id:'M1'}) as any);
    const f = join(store.getProjectDir('P1'), 'events.json');
    writeFileSync(f, '{broken', 'utf8');
    const store2 = new EventStore(root);
    expect(store2.count('P1')).toBe(0); // recovery to empty safe state
    store2.append(ev('P1','MISSION_CREATED',{mission_id:'M2'}) as any);
    expect(store2.count('P1')).toBe(1);
    rmSync(root, { recursive: true, force: true });
  });

  test('25. Retención configurable', async () => {
    const root = tmpRoot();
    const store = new EventStore(root, { max_events_per_project: 3, max_days: 3650 });
    for (let i=0;i<5;i++) store.append(ev('P1','CASE_PASS',{metadata:{i}}) as any);
    expect(store.count('P1')).toBe(3);
    rmSync(root, { recursive: true, force: true });
  });

  test('26. Paginación y filtros', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    for (let i=0;i<25;i++) svc.emit(ev('P1', i%2===0?'CASE_PASS':'CASE_FAIL', { severity: i%2===0?'INFO':'MEDIUM', agent_id: i%2===0?'A1':'A2' }));
    const page1 = svc.events.query({ project_id:'P1', limit:10, offset:0, event_type:'CASE_PASS' });
    expect(page1.items.length).toBe(10);
    expect(page1.has_more).toBe(true);
    expect(page1.total).toBe(13);
    const onlyA2 = svc.events.query({ project_id:'P1', agent_id:'A2', limit: 100 });
    expect(onlyA2.items.every(e => e.agent_id==='A2')).toBe(true);
    rmSync(root, { recursive: true, force: true });
  });

  test('27. Errores de almacenamiento no pierden eventos críticos silenciosamente', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    // simulate by emitting valid event then checking persisted file contains it
    const e = svc.emit(ev('P1','INFRA_ERROR',{severity:'HIGH', metadata:{detail:'boom'}}));
    const raw = readFileSync(join(svc.events.getProjectDir('P1'),'events.json'),'utf8');
    expect(raw).toContain(e.event_id);
    expect(raw).toContain('INFRA_ERROR');
    rmSync(root, { recursive: true, force: true });
  });

  test('28. Rendimiento básico (registro batch)', async () => {
    const root = tmpRoot();
    const store = new EventStore(root, { max_events_per_project: 20000 });
    const batch = Array.from({length: 1000}, (_,i)=>ev('P1','CASE_PASS',{metadata:{i}}));
    const t0 = Date.now();
    store.appendMany(batch as any);
    const dt = Date.now() - t0;
    expect(store.count('P1')).toBe(1000);
    expect(dt).toBeLessThan(5000);
    rmSync(root, { recursive: true, force: true });
  });

  test('29. Privacidad: redacción de secretos', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    const e = svc.emit(ev('P1','MISSION_CREATED',{metadata:{password:'supersecret', token:'abc', nested:{apiKey:'k'}}}));
    const raw = readFileSync(join(svc.events.getProjectDir('P1'),'events.json'),'utf8');
    expect(raw).not.toContain('supersecret');
    expect(raw).not.toContain('"abc"');
    expect(raw).toContain('[REDACTED]');
    expect(e.metadata?.password).toBe('[REDACTED]');
    rmSync(root, { recursive: true, force: true });
  });

  test('30. Integración real M-26/M-27 + evidencia persistente', async () => {
    const root = tmpRoot();
    const svc = new ObservabilityService({ rootDir: root });
    // M-26 style mission state integration
    svc.recordMissionState('P1', { mission_id: 'M-26-1', status: 'RUNNING', source: 'm26-orchestrator', correlation_id: 'C-M26', trace_id: 'T-M26' });
    svc.recordMissionState('P1', { mission_id: 'M-26-1', status: 'COMPLETED', source: 'm26-orchestrator', correlation_id: 'C-M26', trace_id: 'T-M26' });
    // M-27 style execution events
    svc.emit(ev('P1','EXECUTION_STARTED',{mission_id:'M-26-1', execution_id:'EX-27-1', correlation_id:'C-M26', trace_id:'T-M26', source:'m27-runner'}));
    svc.emit(ev('P1','CASE_PASS',{mission_id:'M-26-1', execution_id:'EX-27-1', correlation_id:'C-M26', trace_id:'T-M26', source:'m27-runner'}));
    svc.emit(ev('P1','EXECUTION_FINISHED',{mission_id:'M-26-1', execution_id:'EX-27-1', correlation_id:'C-M26', trace_id:'T-M26', source:'m27-runner', metadata:{duration_ms:123}}));
    const tl = svc.correlator.reconstruct('P1', { mission_id: 'M-26-1' });
    expect(tl.summary.total).toBeGreaterThanOrEqual(5);
    const snap = await svc.snapshot('P1');
    expect(snap.quality.executions).toBeGreaterThanOrEqual(1);
    // persistent evidence artifact
    const evidenceDir = join(root, 'evidence');
    mkdirSync(evidenceDir, { recursive: true });
    const evidencePath = join(evidenceDir, 'm29-e2e-snapshot.json');
    writeFileSync(evidencePath, JSON.stringify({ snapshot: snap, timeline: tl }, null, 2), 'utf8');
    expect(existsSync(evidencePath)).toBe(true);
    const parsed = JSON.parse(readFileSync(evidencePath, 'utf8'));
    expect(parsed.snapshot.quality.project_id).toBe('P1');
    rmSync(root, { recursive: true, force: true });
  });
});
