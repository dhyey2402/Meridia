# Meridia HTTP API Reference

All protected routes require an authenticated `meridia_session` HTTP-only cookie and enforce strict `companyId` isolation.

## Authentication & Company
- `POST /api/auth/register` — Register company, admin user, default settings, and initial FX references
- `POST /api/auth/login` — Verify credentials and issue signed DB-backed session cookie
- `POST /api/auth/logout` — Revoke active DB session and clear cookie
- `GET /api/auth/me` | `PATCH /api/auth/me` — Fetch profile or change name/password
- `GET /api/company` | `PATCH /api/company` — Read/update company profile & business rules
- `POST /api/company/exchange-rates` | `DELETE /api/company/exchange-rates?id=` — Manage manual FX rates

## Master Data
- `GET /api/products` | `POST /api/products` — List/search or create product with operations & cost components
- `GET /api/products/[id]` | `PATCH /api/products/[id]` — Product detail, update, or archive
- `GET /api/historical-costs` | `POST /api/historical-costs` — List or record historical batch costs
- `DELETE /api/historical-costs/[id]` — Remove historical cost record
- `GET /api/production/resources` | `POST /api/production/resources` — List or create shop-floor resources
- `PATCH /api/production/resources/[id]` | `DELETE /api/production/resources/[id]` — Update or deactivate resource
- `GET /api/production/commitments` | `POST /api/production/commitments` — List or book confirmed commitments
- `PATCH /api/production/commitments/[id]` | `DELETE /api/production/commitments/[id]` — Update or delete commitment

## RFQs, Evaluations, Scenarios & Reports
- `GET /api/rfqs` | `POST /api/rfqs` — Paginated RFQ list or create RFQ with lines, materials, freight, milestones
- `GET /api/rfqs/[id]` | `PATCH /api/rfqs/[id]` — Get RFQ detail, update with optimistic `editRevision`, or archive
- `POST /api/rfqs/[id]/duplicate` — Clone an RFQ into a new draft
- `POST /api/rfqs/[id]/evaluate` — Run authoritative engines + scenarios, persist immutable snapshot
- `GET /api/evaluations/[id]` — Load full evaluation, snapshot, reasons, cash-flow events, scenarios, version history
- `POST /api/evaluations/[id]/scenarios` — Simulate and save a custom counter-offer scenario
- `POST /api/evaluations/[id]/explain` — Generate AI (if configured) or deterministic explanation brief
- `GET /api/evaluations/[id]/pdf` — Stream downloadable PDF report built from immutable snapshot
- `GET /api/reports` — List all evaluation snapshots for PDF export and inspection

## Analytics, Search, Imports & Audit
- `GET /api/dashboard` — Aggregated portfolio KPIs, charts, bottlenecks, and deadlines
- `GET /api/search?q=` — Cross-entity search (RFQs, products, resources)
- `GET /api/imports/template?entityType=` — Download CSV import template
- `POST /api/imports/preview` — Parse `.csv`/`.xlsx` and return column mapping preview
- `POST /api/imports/commit` — Validate and atomically import rows inside a Prisma transaction
- `GET /api/imports/history` — List past import batches
- `GET /api/audit` — Query company audit log
- `GET /api/health` — Database connectivity check
