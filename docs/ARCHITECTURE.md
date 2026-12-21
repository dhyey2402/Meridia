# Meridia Architecture Guide

## Why Modular Monolith?

Meridia Prototype 0 is built as a **Modular Monolith** with one Next.js application and one PostgreSQL database. For an early-stage B2B decision-support platform:
- All business modules share strong ACID transactions (essential for atomic evaluation snapshots, versioning, and multi-line RFQ edits).
- Calculation engines (`pricing`, `production`, `cashflow`, `decisions`, `scenarios`) run in pure TypeScript with `decimal.js`, completely decoupled from React and HTTP routes, making them independently testable and easy to extract later if scale requires it.
- Zero distributed systems overhead (no message brokers, service discovery, or cross-service eventual consistency bugs).

## System Architecture

```mermaid
flowchart TB
    UI["Presentation Layer\n(Next.js App Router + React + Recharts)"]
    API["HTTP / API Layer\n(Route Handlers + Zod Validation + Auth Guard)"]
    SVC["Application Services\n(evaluation-service, ai-service, pdf-service, import-service)"]
    ENG["Pure Calculation Engines\n(pricing, costs, freight, scheduling, payment, cashflow, decisions, scenarios)"]
    DAL["Data-Access Layer\n(Prisma ORM + PostgreSQL Transactions)"]
    DB[("PostgreSQL 17\n(Relational Data + Immutable JSON Snapshots)")]

    UI -->|HTTPS / JSON| API
    API -->|Session & Company Scope| SVC
    SVC -->|Pure Domain Input| ENG
    ENG -->|Structured Result| SVC
    SVC -->|Atomic Transaction| DAL
    DAL --> DB
```

## Module Ownership

| Module (`src/modules/`) | Responsibility |
|---|---|
| `historical-costs/` | Resolves unit manufacturing costs (`LATEST`, `SELECTED_RECORD`, `RECENT_AVG`, `WEIGHTED_AVG`, `MANUAL`), detects stale records, preserves cash vs non-cash component split. |
| `freight/` | Calculates exporter-borne vs buyer-paid logistics expenses (`FIXED_ORDER` vs `PER_UNIT`), ensuring exporter freight is counted once. |
| `pricing/` | Multi-currency FX conversion (`currency-engine.ts`) and exact decimal pricing (`pricing-engine.ts`) for single-line and multi-line RFQs. |
| `production/` | Date-based finite-horizon scheduling across sequential operations, existing commitments, material arrival, QA, packaging, and dispatch buffers. |
| `payment-terms/` | Validates 100% milestone reconciliation and resolves expected buyer receipt dates from operational triggers. |
| `cashflow/` | Chronological cash-flow simulation with conservative same-day outflow-before-inflow ordering, peak cash deficit, and funding gap. |
| `decisions/` | Central decision engine (`decision-engine.ts`) and DB orchestration (`evaluation-service.ts`). |
| `scenarios/` | Generates Price, Date, Payment Terms, and Combined alternatives by re-running the complete pipeline. |
| `reports/` | Generates PDF evaluation reports from immutable snapshots via PDFKit + DejaVu Sans TTF. |
| `imports/` | Parses `.csv` and `.xlsx`, prevents formula injection, validates rows, and executes transactional imports. |
| `ai/` | OpenAI-compatible optional explanation adapter with strict validation and deterministic fallback. |
| `audit/` | Persists audit trail events across RFQ edits, evaluations, scenarios, imports, and settings. |

## Lifecycle of One RFQ Evaluation

```mermaid
sequenceDiagram
    actor User
    participant Wizard as 6-Step RFQ Wizard
    participant API as POST /api/rfqs/:id/evaluate
    participant Svc as evaluation-service
    participant Engines as Pure Business Engines
    participant DB as PostgreSQL

    User->>Wizard: Enters buyer, pricing, materials, freight, terms
    Wizard->>API: Save RFQ & Trigger Evaluate
    API->>Svc: executeAndPersistEvaluation(companyId, rfqId)
    Svc->>DB: Load RFQ, Company Rules, FX, Resources, Commitments
    Svc->>Engines: evaluateRfqPipeline(input)
    Engines-->>Svc: Pricing + Schedule + CashFlow + Primary Decision + Reasons
    Svc->>Engines: generateAlternativeScenarios(input, baseline)
    Engines-->>Svc: Scenarios A/B/C/D (fully re-evaluated)
    Svc->>DB: Single Transaction: Evaluation + Snapshot + Reasons + CashEvents + Scenarios + AuditLog
    DB-->>API: Saved Evaluation vN
    API-->>Wizard: evaluationId
    Wizard-->>User: Redirect to /evaluations/:id
```

## Immutable Evaluation Snapshots

Whenever an RFQ is evaluated, `EvaluationSnapshot` captures:
1. `inputSnapshotJson` (exact RFQ lines, materials, freight, payment milestones, commitments at that moment)
2. `rulesSnapshotJson` (margin targets, working capital pool, QA/packaging/buffer durations)
3. `exchangeRatesSnapshotJson` (exact FX pairs and effective dates used)
4. `costRecordsSnapshotJson` (source historical cost records & component breakdowns)
5. `calculationsSnapshotJson`, `timelineSnapshotJson`, `cashFlowSnapshotJson`

Updating product costs, exchange rates, or shop-floor commitments later **never alters** historical evaluation versions or previously downloadable PDF reports.
