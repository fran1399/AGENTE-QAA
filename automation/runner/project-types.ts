// M-10 — Tipos compartidos para el contexto de proyecto.
// Centraliza las interfaces de ProjectContext para evitar duplicación
// entre módulos y permitir importación limpia desde skills y adaptadores.

export interface ProjectContext {
  project_id: string;
  name: string;
  description: string;
  architecture: {
    platform: string;
    technologies: string[];
    adapters: string[];
  };
  business_rules: Array<{
    rule_id: string;
    title: string;
    description: string;
    severity: string;
  }>;
  user_stories: Array<{
    story_id: string;
    title: string;
    description: string;
    acceptance_criteria: string[];
    status: string;
    linked_test_cases: string[];
  }>;
  conventions: {
    naming: string;
    tags: string[];
    severity_levels: string[];
    priority_levels: string[];
  };
  environments: Array<{
    env_id: string;
    name: string;
    url: string;
    type: string;
    credentials_required: boolean;
    active: boolean;
  }>;
  test_data: {
    restrictions: string[];
    allowed_sources: string[];
    fixtures_path: string;
  };
  documentation: {
    functional_docs: string[];
    technical_docs: string[];
    runbooks: string[];
  };
  integrations: Array<{
    integration_id: string;
    name: string;
    type: string;
    enabled: boolean;
    read_only: boolean;
    config: Record<string, unknown>;
  }>;
  m08_settings: {
    enabled: boolean;
    threshold: number;
    baselines_path: string;
    generate_diff: boolean;
  };
  m09_settings: {
    enabled: boolean;
    rules: string[];
    manual_review_required: string[];
  };
  knowledge: {
    accumulated_findings: Array<{
      finding_id: string;
      title: string;
      description: string;
      severity: string;
      discovered_at: string;
      related_test_cases: string[];
    }>;
    lessons_learned: string[];
    known_issues: Array<{
      issue_id: string;
      title: string;
      description: string;
      workaround: string;
      status: string;
    }>;
  };
  created_at: string;
  updated_at: string;
  created_by: string;
  active: boolean;
}

export interface ProjectContextSummary {
  project_id: string;
  name: string;
  status: string;
  context_path: string;
  last_accessed: string;
  context_version: string;
}

export interface ProjectSelection {
  project_id: string | null;
  context: ProjectContext | null;
  is_isolated: boolean;
}
