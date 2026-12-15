# M-12 to M-17 Development Plan

## Overview
Following M-11 completion, this plan covers modules M-12 through M-17, integrating strategic improvements from K0lmenIA research and maintaining architectural consistency.

## M-12 — Intelligent Memory and Operational Learning

### Capabilities Required
- [ ] Project execution history tracking
- [ ] QA decision registry with evidence
- [ ] Recurrent failure detection
- [ ] Unstable test (flakiness) identification
- [ ] Risk zone identification
- [ ] Historical-based test prioritization
- [ ] Session-to-session context recovery
- [ ] Agent quality evaluation (EVALS system)

### Architecture Notes
- Must integrate with existing `automation/.artifacts/` structure
- Should reuse `skill-base.ts` and `adapter-base.ts` patterns
- Evidence storage follows `qa/evidence/` conventions
- New data must not be invented (per AGENTS.md test-data skill)

### Dependencies
- Requires M-11 skills infrastructure
- Builds on project isolation (M-10)
- Integrates with existing test results format

## M-13 — Figma Integration

### Capabilities Required
- [ ] Design and component querying
- [ ] Visual specification extraction
- [ ] Design-to-app relationship mapping
- [ ] Design-implementation discrepancy detection
- [ ] Visual test proposal generation
- [ ] M-08 linkage

### Architecture Notes
- New adapter following `adapter-base.ts` pattern
- Separate from core QA logic (per adapter decoupling principle)
- Credential resolution from env vars per security policy
- Read-only operations initially (write requires explicit authorization)

### Dependencies
- Node.js environment with internet access (or mock for development)
- Figma API credentials (environment-based)
- TypeScript type definitions for Figma API

## M-14 — Database Validation

### Capabilities Required
- [ ] Connection adapters (following existing patterns)
- [ ] Secure credential management (env vars/secret manager)
- [ ] Read-only query operations (initial scope)
- [ ] Integrity and consistency validation
- [ ] Expected vs obtained results comparison
- [ ] Evidence and report generation
- [ ] Project-level connection isolation

### Architecture Notes
- Adapter pattern consistent with jira-xray, database, cloudwatch, gitlab
- No credential storage in repo (per security policy)
- Project context isolation from M-10
- Follow `MCPBase`/`AdapterBase` class structure

### Dependencies
- Existing `database.ts` adapter as reference pattern
- Credential resolution from `credential_source` env vars
- Connection testing infrastructure

## M-15 — Observability and Log Analysis

### Capabilities Required
- [ ] Functional CloudWatch integration
- [ ] Log querying and analysis
- [ ] Error and anomaly detection
- [ ] Temporal correlation with QA executions
- [ ] Recurrent pattern identification
- [ ] QA-related evidences and reports

### Architecture Notes
- Follow CloudWatch adapter pattern (similar to jira-xray, figma, etc.)
- Metrics integration with existing QA execution tracking
- Temporal alignment with test execution artifacts
- Evidence storage compatible with existing `qa/evidence/` structure

### Dependencies
- Existing `cloudwatch.ts` adapter as reference
- AWS CloudWatch access (environment-based)
- Log format compatibility with existing system

## M-16 — GitLab and CI/CD

### Capabilities Required
- [ ] Functional GitLab connection
- [ ] Project, branch, and pipeline querying
- [ ] Execution tracking
- [ ] CI result reading
- [ ] Code-change-to-risk QA relationship
- [ ] Integration with framework reports

### Architecture Notes
- Adapter following existing patterns (jira-xray, figma, database, cloudwatch, gitlab)
- Read-only operations initially
- Project isolation from M-10
- No credential storage in repo

### Dependencies
- Existing `gitlab.ts` adapter as reference pattern
- GitLab API access (environment-based)
- CI/CD result format compatibility

## M-17 — Jira and Xray

### Capabilities Required
- [ ] Project and issue querying
- [ ] User story and acceptance criteria reading
- [ ] Test set and Test Case management
- [ ] Execution results linkage
- [ ] Test Case / evidence / incident relationship
- [ ] QA result synchronization

### Critical Constraint
- [ ] Operations that create, modify, transition, or delete external information require explicit human approval

### Architecture Notes
- Evolution of existing Jira/Xray integration (M-11 already has `jira-xray.js` adapter)
- Must distinguish: read operations vs. write operations
- Write operations: require `human_approved: true` param + explicit authorization
- Read operations: no approval required
- Follow `JiraXraySkill` and `JiraXrayAdapter` existing patterns
- Credential resolution from environment variables

### Dependencies
- M-11 `jira-xray.js` adapter (already exists, needs evolution)
- M-11 `JiraXraySkill` (already exists, needs extension)
- Existing `automation/.dist/runner/skills/jira-xray.js` compiled version
- Environment: `JIRA_SERVER_URL`, `JIRA_API_TOKEN`

---

## Strategic Improvements from K0lmenIA Research

### EVALS System (Agent Quality Evaluation)
- Multi-dimensional agent scoring
- Evidence-based quality metrics
- Behavioral pattern analysis
- Integration with existing test results

### Incremental Knowledge Base per Project
- Project-specific learning registry
- Decision history with evidence links
- Recurrent failure patterns catalog
- Risk zone mapping per application domain

### Automation Generation and Reuse
- Template-based test generation from capabilities
- Successful pattern repository
- Anti-pattern catalog to avoid
- Context-aware test suggestion

### Integral Evidence Traceability
- Evidence linkage across all module levels
- Traceability: Test Case → Execution → Evidence → Result
- Cross-module evidence references
- Export formats for external review

### Intelligent Test Selection Based on Changes
- Changed-impact analysis
- Risk-based test subset selection
- Flakiness history weighting
- Optimization: run minimal test set for maximum coverage

### History, Metrics, and Flakiness Detection
- Execution timeline per project
- Failure type classification (per AGENTS.md failure classification)
- Recurrent issue detection
- Metrics dashboard data preparation

### Intelligent Fault Diagnosis and Classification
- Automatic FAIL categorization (APP_BUG / TEST_DATA / TEST_INFRASTRUCTURE / BLOCKED / INSUFFICIENT_EVIDENCE)
- Root cause pattern matching
- Reproducibility assessment
- Priority and severity assessment per AGENTS.md

### Guided Incorporation and Fault Diagnosis
- Step-by-step integration wizards
- Dependency verification before integration
- Configuration validation
- Rollback planning for integration failures

---

## Multi-Agent Coordination Structure

### Team A (M-12): Memory & Learning
- Focus: EVALS system, knowledge base, flakiness detection
- Deliverables: Intelligent analysis engine, metrics pipeline

### Team B (M-13): Figma Integration
- Focus: Design querying, visual spec extraction, discrepancy detection
- Deliverables: Figma adapter, visual test generator

### Team C (M-14): Database Validation
- Focus: Adapters, secure credentials, read-only queries
- Deliverables: Database adapter, validation engine

### Team D (M-15): Observability & Logs
- Focus: CloudWatch integration, pattern detection
- Deliverables: CloudWatch adapter, log analysis engine

### Team E (M-16): GitLab & CI/CD
- Focus: GitLab connection, pipeline tracking, code-risk relationship
- Deliverables: GitLab adapter, CI integration module

### Team F (M-17): Jira & Xray
- Focus: Evolution of existing integration, read/write separation, human approval
- Deliverables: Enhanced Jira/Xray adapter, skill extensions

### Transversal Coordination
- Architecture & shared contracts
- Security & credential management
- CI/CD integration
- Test infrastructure
- Documentation

---

## Integration Strategy

### Shared Foundations (Already Validated)
- M-01 to M-11 consolidation ✅
- TypeScript compilation ✅
- Playwright test framework ✅
- Adapter pattern (5+ existing) ✅
- Abstract class enforcement ✅
- Failure classification per AGENTS.md ✅
- Contract validation (0 errors) ✅

### Integration Approach
1. Each new module (M-12 to M-17) follows existing adapter pattern
2. All modules reuse base classes (SkillBase, AdapterBase, MCPBase)
3. Typecheck must pass with 0 new errors (pre-existing errors OK)
4. No hardcoded secrets (env vars only)
5. Read-only by default; write operations require explicit authorization
6. Project isolation from M-10 where applicable
7. Evidence compatibility with `qa/evidence/` structure

### Parallel Development
Teams can work independently on M-12 to M-17 as long as:
- No conflicting file modifications
- Contract compatibility maintained
- Typecheck passes collectively
- Evidence format consistency

---

## Phase Gate Criteria

### Phase 1: Foundation Validation ✅
- [x] M-01 to M-11 validated
- [x] Typecheck: same status as before
- [x] 133+ tests passing
- [x] Adapter pattern proven

### Phase 2: Module Development (M-12 to M-17)
- [ ] Each module: adapter + basic functionality
- [ ] Each module: typecheck passes (individually)
- [ ] No new hardcoded secrets
- [ ] Read-only default behavior

### Phase 3: Integration & Validation
- [ ] All modules together: typecheck
- [ ] Full test suite: minimum regression
- [ ] CI remote execution
- [ ] Evidence traceability verification
- [ ] Security review (credentials, secrets)

### Phase 4: Finalization
- [ ] Documentation complete
- [ ] All module states documented (READY/BLOCKED/EXTERNAL_DEP)
- [ ] Final report with all 17 module states
- [ ] No unresolved new bugs