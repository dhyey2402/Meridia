# Meridia Database Schema Overview

PostgreSQL 17 relational schema managed via Prisma ORM (`prisma/schema.prisma`).

## Entity Relationship Summary

```mermaid
erDiagram
    Company ||--o{ User : has
    Company ||--|| CompanySettings : configures
    Company ||--o{ ExchangeRate : maintains
    Company ||--o{ ProductionResource : owns
    Company ||--o{ ProductionCommitment : schedules
    Company ||--o{ Product : manufactures
    Company ||--o{ RFQ : evaluates
    Product ||--o{ ProductOperation : routed_through
    Product ||--o{ ProductCostHistory : records
    ProductCostHistory ||--o{ CostComponent : breaks_down
    RFQ ||--|{ RFQLineItem : contains
    RFQ ||--o{ MaterialRequirement : requires
    RFQ ||--|| FreightDetails : specifies
    FreightDetails ||--o{ FreightExpense : itemizes
    RFQ ||--|| PaymentTerms : defines
    PaymentTerms ||--o{ PaymentMilestone : schedules
    RFQ ||--o{ Evaluation : versioned_by
    Evaluation ||--|| EvaluationSnapshot : freezes
    Evaluation ||--o{ DecisionReason : explains
    Evaluation ||--o{ CashFlowEvent : simulates
    Evaluation ||--o{ Scenario : explores
```

## Key Design Decisions

- **Company Isolation**: Every business table carries `companyId` with foreign key cascade and indexed filters enforced on every server query.
- **Exact Financial Precision**: Monetary columns use `@db.Decimal(14,2)` / `@db.Decimal(16,2)`, unit costs use `@db.Decimal(14,4)`, rates use `@db.Decimal(16,6)`, and margins use `@db.Decimal(6,4)`.
- **Versioned Evaluations**: `@@unique([rfqId, versionNumber])` guarantees immutable sequential versions (`isLatest` tracks active version for dashboard aggregation without double-counting).
