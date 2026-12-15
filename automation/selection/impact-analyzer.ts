/**
 * M-22 — Analizador de impacto y selector inteligente de pruebas.
 *
 * Reutiliza (no duplica) los subsistemas existentes:
 *  - ProjectKnowledgeBase.recall(projectId, categories) para mapear archivos a
 *    componentes (SCREEN / ROUTE / API_ENDPOINT / COMPONENT) y obtener los
 *    `related_test_cases` de cada componente.
 *  - ProjectExecutionHistory + prioritizeTests(history) para ordenar por
 *    riesgo histórico real (APP_BUG reciente > test estable).
 *
 * Reglas de evidencia (AGENTS.md):
 *  - Sin conocimiento suficiente → scope UNKNOWN, confianza < 0.5 y
 *    regresión completa recomendada. Una selección incompleta NUNCA se
 *    presenta como exhaustiva.
 *  - Cambios en archivos core (config / package.json) → BROAD + regresión.
 *  - Toda inclusión y exclusión lleva una razón verificable.
 */
import { ProjectKnowledgeBase } from '../memory/knowledge.js';
import type { KnowledgeCategory, KnowledgeEntry } from '../memory/knowledge.js';
import { ProjectExecutionHistory } from '../memory/history.js';
import { prioritizeTests } from '../memory/prioritization.js';
import type { TestPriorityScore } from '../memory/prioritization.js';
import type { ChangedFile, ImpactAnalysis, SelectionResult, SelectionScope } from './selection-base.js';

/** Categorías de conocimiento que pueden representar un componente afectado. */
const RELEVANT_CATEGORIES: KnowledgeCategory[] = [
  'SCREEN',
  'ROUTE',
  'API_ENDPOINT',
  'COMPONENT',
];

/** Archivos cuyo cambio afecta a todo el proyecto (no a un componente puntual). */
const CORE_FILE_NAMES = new Set<string>([
  'package.json',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'tsconfig.json',
  'jsconfig.json',
  'playwright.config.ts',
  'playwright.config.js',
  'vite.config.ts',
  'vite.config.js',
  'webpack.config.js',
  'next.config.js',
  'next.config.mjs',
  '.env',
  '.env.local',
]);

/** Umbral a partir del cual se considera BROAD por cantidad de componentes. */
const BROAD_COMPONENT_THRESHOLD = 3;
/** Umbral a partir del cual se considera BROAD por cantidad de archivos. */
const BROAD_FILE_THRESHOLD = 5;
/** Confianza mínima para aceptar un alcance como conocido. */
const MIN_CONFIDENCE = 0.5;

type RankedSelection = SelectionResult['selected'][number] & {
  /** Puntaje interno usado sólo para ordenar; no se expone en el resultado. */
  _score: number;
};

/** Normaliza un path para comparación (separadores, './', extensión y case). */
function normalizePath(value: string): string {
  return value
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .split(/[?#]/)[0]
    .replace(/\.[^/.]+$/, '')
    .toLowerCase();
}

/** ¿El archivo es de configuración/core (impacto global)? */
function isCoreFile(path: string): boolean {
  const normalized = path.replace(/\\/g, '/');
  const base = normalized.split('/').pop() ?? '';
  if (CORE_FILE_NAMES.has(base.toLowerCase())) return true;
  return /\.(config|conf)\.(ts|js|mjs|cjs|json)$/i.test(base);
}

/**
 * Nombres candidatos de componente derivados por convención de path:
 * `src/components/LoginForm.tsx` → `LoginForm`; `src/components/LoginForm/index.tsx`
 * → `index` + `LoginForm`; `src/api/users.ts` → `users`.
 */
function candidateComponentNames(path: string): string[] {
  const normalized = path.replace(/\\/g, '/').replace(/^\.\//, '');
  const withoutExtension = normalizePath(normalized);
  const segments = withoutExtension.split('/').filter(Boolean);
  const names = new Set<string>();
  if (segments.length > 0) names.add(segments[segments.length - 1]);
  if (segments.length > 1) names.add(segments[segments.length - 2]);
  return [...names].filter((name) => name.length > 0);
}

function stringValue(value: Record<string, unknown>, key: string): string | undefined {
  const candidate = value[key];
  return typeof candidate === 'string' ? candidate : undefined;
}

/** ¿La entrada de conocimiento describe al archivo cambiado? */
function entryMatchesFile(entry: KnowledgeEntry, changedPath: string, candidates: string[]): boolean {
  const key = normalizePath(entry.key);
  if (candidates.some((candidate) => normalizePath(candidate) === key)) return true;

  const declaredPath = stringValue(entry.value, 'path') ?? stringValue(entry.value, 'file');
  if (declaredPath) {
    const declared = normalizePath(declaredPath);
    const changed = normalizePath(changedPath);
    if (declared === changed) return true;
    if (declared.endsWith(`/${changed}`) || changed.endsWith(`/${declared}`)) return true;
  }
  return false;
}

/** Etiqueta legible y verificable del componente afectado. */
function componentLabel(entry: KnowledgeEntry): string {
  return stringValue(entry.value, 'name') ?? entry.key;
}

function riskLevelOf(score: TestPriorityScore | undefined): string {
  if (!score) return 'UNKNOWN';
  if (score.recommended_action === 'EXECUTE_FIRST' || score.final_score >= 9) return 'HIGH';
  if (score.recommended_action === 'EXECUTE_NORMAL' || score.final_score >= 7) return 'MEDIUM';
  return 'LOW';
}

function list(values: string[]): string {
  return values.length > 0 ? values.join(', ') : 'ninguno identificado';
}

export class ChangeImpactAnalyzer {
  constructor(
    private readonly knowledge: ProjectKnowledgeBase,
    private readonly history: ProjectExecutionHistory
  ) {}

  /**
   * Mapea archivos cambiados → componentes conocidos → test cases relacionados.
   * La confianza mide la fracción de archivos no-core que pudieron mapearse a
   * conocimiento con test cases asociados.
   */
  analyzeChanges(projectId: string, changedFiles: ChangedFile[]): ImpactAnalysis {
    const entries = this.knowledge.recall(projectId, RELEVANT_CATEGORIES).entries;
    const affected = new Set<string>();
    const related = new Set<string>();
    let coreChange = false;
    let candidateCount = 0;
    let mappedCount = 0;

    for (const file of changedFiles) {
      if (isCoreFile(file.path)) {
        coreChange = true;
        continue;
      }
      candidateCount += 1;
      const candidates = candidateComponentNames(file.path);
      const matches = entries.filter(
        (entry) =>
          entry.related_test_cases.length > 0 && entryMatchesFile(entry, file.path, candidates)
      );
      if (matches.length > 0) {
        mappedCount += 1;
        for (const entry of matches) {
          affected.add(componentLabel(entry));
          for (const testCaseId of entry.related_test_cases) related.add(testCaseId);
        }
      }
    }

    let confidence: number;
    if (coreChange) {
      // Se sabe con certeza que el cambio es global, aunque no haya conocimiento.
      confidence = 0.9;
    } else if (candidateCount === 0 || entries.length === 0) {
      confidence = 0;
    } else {
      confidence = Number((mappedCount / candidateCount).toFixed(2));
    }

    let scope: SelectionScope;
    if (confidence < MIN_CONFIDENCE) scope = 'UNKNOWN';
    else if (
      coreChange ||
      affected.size >= BROAD_COMPONENT_THRESHOLD ||
      candidateCount > BROAD_FILE_THRESHOLD
    ) scope = 'BROAD';
    else scope = 'NARROW';

    return {
      changed_files: changedFiles.map((file) => ({ ...file })),
      affected_components: [...affected].sort(),
      related_test_cases: [...related].sort(),
      scope,
      confidence,
    };
  }

  /** Selecciona test cases usando el impacto y la priorización histórica real. */
  selectTests(
    projectId: string,
    analysis: ImpactAnalysis,
    allTestCases: string[]
  ): SelectionResult {
    const scores = prioritizeTests(this.history);
    const scoreByTest = new Map(scores.map((score) => [score.test_case_id, score]));
    const related = new Set(analysis.related_test_cases);
    const coreFiles = analysis.changed_files.filter((file) => isCoreFile(file.path));
    const fullRegression =
      analysis.scope === 'UNKNOWN' || analysis.confidence < MIN_CONFIDENCE || coreFiles.length > 0;

    const ranked: RankedSelection[] = allTestCases
      .filter((testCaseId) => related.has(testCaseId))
      .map((testCaseId) => {
        const score = scoreByTest.get(testCaseId);
        return {
          test_case_id: testCaseId,
          risk_level: riskLevelOf(score),
          reason: this.inclusionReason(testCaseId, analysis, score),
          _score: score?.final_score ?? -1,
        };
      })
      .sort(
        (a, b) =>
          b._score - a._score || a.test_case_id.localeCompare(b.test_case_id)
      );

    const selected: SelectionResult['selected'] = ranked.map(
      ({ _score, ...entry }): SelectionResult['selected'][number] => entry
    );
    const excluded = allTestCases
      .filter((testCaseId) => !related.has(testCaseId))
      .map((testCaseId) => ({
        test_case_id: testCaseId,
        reason:
          `Excluido: no figura entre los test cases relacionados con los componentes ` +
          `afectados [${list(analysis.affected_components)}]. ` +
          `Alcance ${analysis.scope}, confianza ${analysis.confidence}.`,
      }));

    const justification = this.buildJustification(
      projectId,
      analysis,
      selected,
      excluded,
      coreFiles,
      fullRegression
    );

    return { selected, excluded, full_regression_recommended: fullRegression, justification };
  }

  private inclusionReason(
    testCaseId: string,
    analysis: ImpactAnalysis,
    score: TestPriorityScore | undefined
  ): string {
    const priority = score
      ? `prioridad histórica ${score.final_score} (${score.recommended_action}); ${score.justification}`
      : 'sin ejecuciones previas: prioridad histórica no inferida (no se inventa evidencia)';
    return (
      `Incluido: ${testCaseId} está relacionado con los componentes afectados ` +
      `[${list(analysis.affected_components)}]. ${priority}.`
    );
  }

  private buildJustification(
    projectId: string,
    analysis: ImpactAnalysis,
    selected: SelectionResult['selected'],
    excluded: SelectionResult['excluded'],
    coreFiles: ChangedFile[],
    fullRegression: boolean
  ): string {
    const parts: string[] = [
      `Proyecto ${projectId}`,
      `alcance ${analysis.scope}`,
      `confianza ${analysis.confidence}`,
      `${analysis.changed_files.length} archivo(s) cambiado(s)`,
      `componentes afectados: ${list(analysis.affected_components)}`,
      `test cases relacionados: ${list(analysis.related_test_cases)}`,
      `seleccionados ${selected.length}, excluidos ${excluded.length}`,
      'orden por riesgo histórico verificable (prioritizeTests)',
    ];
    if (coreFiles.length > 0) {
      parts.push(`archivos core detectados: ${coreFiles.map((file) => file.path).join(', ')}`);
    }
    if (fullRegression) {
      parts.push(
        'Selección NO exhaustiva: se recomienda regresión completa antes de considerar cubierto el cambio.'
      );
    } else {
      parts.push('Selección dirigida al cambio; no sustituye una regresión completa.');
    }
    const justification = `${parts.join('. ')}.`;
    return justification.trim().length > 0 ? justification : 'Sin información suficiente para justificar la selección.';
  }
}
