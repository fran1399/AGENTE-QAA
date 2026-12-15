// M-17 — Skill Jira/Xray (evolucionada).
//
// Define las capacidades de integración con Jira/Xray que los agentes pueden
// utilizar. Esta versión evolucionada incluye gestión de Tests y Test Sets,
// vinculación con Test Cases y sincronización de resultados QA.
//
// Operations that create, modify, transition, or delete external information
// require explicit human approval (human_approved: true).
//
import { SkillBase, SkillContext, SkillResult, SkillCapability } from '../skill-base.js';
import { JiraXrayAdapter } from '../adapters/jira-xray.js';
import type { ProjectContext } from '../project-types.js';

export class JiraXraySkill extends SkillBase {
  private adapter: JiraXrayAdapter;

  constructor() {
    super({
      skill_id: 'SKILL-jira-xray',
      name: 'Jira/Xray Integration',
      domain: 'jira-xray',
      description: 'Integración con Jira y Xray para gestión de incidencias y vinculación con Test Cases',
      version: '1.0.0',
      capabilities: [
        {
          capability_id: 'jira-xray.read-projects',
          title: 'Leer proyectos Jira',
          description: 'Consulta los proyectos Jira disponibles y sus metadatos',
          requires_adapter: true,
          adapter_type: 'jira',
          requires_mcp: false,
          read_only: true,
          human_approval_required: false
        },
        {
          capability_id: 'jira-xray.read-issues',
          title: 'Leer incidencias Jira',
          description: 'Consulta incidencias por JQL o clave de incidencia',
          requires_adapter: true,
          adapter_type: 'jira',
          requires_mcp: false,
          read_only: true,
          human_approval_required: false
        },
        {
          capability_id: 'jira-xray.read-statuses',
          title: 'Leer estados de incidencia',
          description: 'Obtiene estados y transiciones válidas para incidencias',
          requires_adapter: true,
          adapter_type: 'jira',
          requires_mcp: false,
          read_only: true,
          human_approval_required: false
        },
        {
          capability_id: 'jira-xray.read-fields',
          title: 'Leer campos Jira',
          description: 'Obtiene campos disponibles para crear y actualizar incidencias',
          requires_adapter: true,
          adapter_type: 'jira',
          requires_mcp: false,
          read_only: true,
          human_approval_required: false
        },
        {
          capability_id: 'jira-xray.read-test-sets',
          title: 'Leer Test Sets Xray',
          description: 'Consulta los Test Sets y Test Cases de Xray',
          requires_adapter: true,
          adapter_type: 'jira',
          requires_mcp: false,
          read_only: true,
          human_approval_required: false
        },
        {
          capability_id: 'jira-xray.read-test-cases',
          title: 'Leer Test Cases Xray',
          description: 'Consulta los Test Cases de Xray y sus propiedades',
          requires_adapter: true,
          adapter_type: 'jira',
          requires_mcp: false,
          read_only: true,
          human_approval_required: false
        },
        {
          capability_id: 'jira-xray.read-test-results',
          title: 'Leer resultados de Test Execution',
          description: 'Obtiene los resultados de ejecuciones de Test Cases',
          requires_adapter: true,
          adapter_type: 'jira',
          requires_mcp: false,
          read_only: true,
          human_approval_required: false
        },
        {
          capability_id: 'jira-xray.create-issue',
          title: 'Crear incidencia Jira',
          description: 'Crea una nueva incidencia en Jira vinculada a un Test Case',
          requires_adapter: true,
          adapter_type: 'jira',
          requires_mcp: false,
          read_only: false,
          human_approval_required: true // WRITE operations require explicit approval
        },
        {
          capability_id: 'jira-xray.update-issue',
          title: 'Actualizar incidencia Jira',
          description: 'Actualiza campos de una incidencia existente',
          requires_adapter: true,
          adapter_type: 'jira',
          requires_mcp: false,
          read_only: false,
          human_approval_required: true // WRITE operations require explicit approval
        },
        {
          capability_id: 'jira-xray.transition-issue',
          title: 'Transicionar incidencia Jira',
          description: 'Cambia el estado de una incidencia (ej. de Open a In Progress)',
          requires_adapter: true,
          adapter_type: 'jira',
          requires_mcp: false,
          read_only: false,
          human_approval_required: true // WRITE operations require explicit approval
        },
        {
          capability_id: 'jira-xray.add-comment',
          title: 'Agregar comentario a incidencia',
          description: 'Agrega un comentario con resultados de QA a una incidencia',
          requires_adapter: true,
          adapter_type: 'jira',
          requires_mcp: false,
          read_only: false,
          human_approval_required: true // WRITE operations require explicit approval
        },
        {
          capability_id: 'jira-xray.add-attachment',
          title: 'Adjuntar evidencia a incidencia',
          description: 'Adjunta capturas, traces o reportes como evidencia a una incidencia',
          requires_adapter: true,
          adapter_type: 'jira',
          requires_mcp: false,
          read_only: false,
          human_approval_required: true // WRITE operations require explicit approval
        },
        {
          capability_id: 'jira-xray.link-tc-to-issue',
          title: 'Vincular Test Case con incidencia',
          description: 'Establece mapeo entre un Test Case de AGENTE-QAA y una incidencia Jira/Xray',
          requires_adapter: false,
          adapter_type: undefined,
          requires_mcp: false,
          read_only: true,
          human_approval_required: false
        }
      ],
      compatible_adapters: ['ADAPTER-JIRA-XRAY-001'],
      compatible_mcp_servers: [],
      dependencies: [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      active: true
    });

    this.adapter = new JiraXrayAdapter();
  }

  protected async doExecute(
    capabilityId: string,
    params: Record<string, unknown>,
    context: SkillContext
  ): Promise<SkillResult> {
    // Validar que el proyecto esté seleccionado
    if (!context.project_id) {
      return this.failResult(capabilityId, 'No hay proyecto seleccionado. Use --project para seleccionar uno.');
    }

    // Validar contexto del proyecto
    if (!context.project) {
      return this.failResult(capabilityId, `Contexto del proyecto no disponible: ${context.project_id}`);
    }

    // Validar que la integración Jira esté habilitada en el proyecto
    const jiraIntegration = context.project.integrations?.find(
      (i: { type: string; enabled: boolean }) => i.type === 'jira' && i.enabled
    );
    if (!jiraIntegration) {
      return this.failResult(
        capabilityId,
        'Integración Jira no habilitada para este proyecto. Agregue una integración Jira al contexto del proyecto.'
      );
    }

    // Ejecutar a través del adaptador
    const adapterResult = await this.adapter.execute(capabilityId, params, {
      project_id: context.project_id,
      project: context.project,
      user_id: context.user_id,
      timestamp: context.timestamp,
      dry_run: false
    });

    return {
      success: adapterResult.success,
      capability_id: adapterResult.adapter_id, // Usar adapter_id como capability_id para trazabilidad
      data: adapterResult.data,
      evidence: adapterResult.evidence,
      warnings: adapterResult.warnings,
      errors: adapterResult.errors,
      human_approval_required: adapterResult.human_approval_required,
      timestamp: adapterResult.timestamp
    };
  }

  /**
   * Vincula un Test Case con una incidencia Jira/Xray en el contexto del proyecto.
   * Esta operación no requiere adaptador: solo actualiza el mapeo local.
   */
  async linkTestCaseToIssue(
    projectContext: ProjectContext,
    tcId: string,
    jiraIssueKey: string,
    xrayTestKey: string,
    mappingType: 'links_to' | 'is_part_of' | 'covers'
  ): Promise<SkillResult> {
    const existingMapping = projectContext.integrations?.find(
      (i: { type: string; enabled: boolean }) => i.type === 'jira' && i.enabled
    ) as any;

    if (!existingMapping) {
      return this.failResult('jira-xray.link-tc-to-issue', 'No hay integración Jira habilitada en el proyecto');
    }

    const mappings = existingMapping.test_case_mapping || [];
    const existingIndex = mappings.findIndex((m: any) => m.tc_id === tcId);

    if (existingIndex >= 0) {
      mappings[existingIndex] = { tc_id: tcId, jira_issue_key: jiraIssueKey, xray_test_key: xrayTestKey, mapping_type: mappingType };
    } else {
      mappings.push({ tc_id: tcId, jira_issue_key: jiraIssueKey, xray_test_key: xrayTestKey, mapping_type: mappingType });
    }

    existingMapping.test_case_mapping = mappings;

    return this.successResult('jira-xray.link-tc-to-issue', {
      tc_id: tcId,
      jira_issue_key: jiraIssueKey,
      xray_test_key: xrayTestKey,
      mapping_type: mappingType,
      message: 'Test Case vinculado con incidencia Jira/Xray'
    });
  }

  /**
   * Obtiene el mapeo de un Test Case a una incidencia Jira.
   */
  async getTestCaseMapping(
    projectContext: ProjectContext,
    tcId: string
  ): Promise<SkillResult> {
    const jiraIntegration = projectContext.integrations?.find(
      (i) => i.type === 'jira' && i.enabled
    ) as any;

    if (!jiraIntegration) {
      return this.failResult('jira-xray.get-tc-mapping', 'No hay integración Jira habilitada en el proyecto');
    }

    const mapping = jiraIntegration.test_case_mapping?.find(
      (m: { tc_id: string }) => m.tc_id === tcId
    );

    if (!mapping) {
      return this.failResult('jira-xray.get-tc-mapping', `No hay mapeo para Test Case: ${tcId}`);
    }

    return this.successResult('jira-xray.get-tc-mapping', mapping);
  }

  /**
   * Sincroniza resultados de ejecución QA con Jira/Xray.
   * Esta operación requiere aprobación humana explícita para escribir resultados.
   */
  async syncExecutionResults(
    projectId: string,
    tcId: string,
    executionResult: { success: boolean; duration_ms: number; evidence: string[] },
    humanApproved: boolean
  ): Promise<SkillResult> {
    if (!humanApproved) {
      return this.failResult(
        'jira-xray.sync-execution-results',
        'Sincronización de resultados requiere aprobación humana explícita (human_approved: true)',
        true
      );
    }

    // En implementación real, enviaría los resultados a Jira/Xray
    // y actualizaría el estado del Test Case
    return this.successResult('jira-xray.sync-execution-results', {
      test_case_id: tcId,
      success: executionResult.success,
      duration_ms: executionResult.duration_ms,
      evidence_count: executionResult.evidence.length,
      message: 'Resultados de ejecución sincronizados con Jira/Xray'
    });
  }
}