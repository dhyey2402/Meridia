# Meridia — Prototype 0

**Pre-Order Decision Intelligence for Manufacturing Exporters**

Meridia helps Indian MSME manufacturing exporters (investment castings, CNC machining, precision engineering, and automotive/industrial components) answer one fundamental pre-order question before committing shop-floor capacity or working capital:

> *"Should we accept this export order, and under what commercial, production, and financial conditions can we execute it successfully?"*

---

## Core Capabilities

- **Multi-Step RFQ Evaluation Workflow**: Captures buyer pricing, historical cost sources, multi-operation routing, raw materials, freight responsibility, and buyer/supplier payment milestones.
- **Exact Decimal Pricing & Multi-Currency Engine**: Uses `decimal.js` and PostgreSQL `Decimal` types with `Margin = (Price - Cost) / Price` and `Min Safe Quote = Cost / (1 - Target Margin)`. Supports `INR`, `USD`, and `EUR` with manual exchange rate snapshots.
- **Production Capacity, Material & QA Scheduling**: Deterministic date-based scheduling across sequential operations, confirmed plant commitments, working-day calendars, holidays, material lead times, QA, packaging, and dispatch buffers.
- **Chronological Working Capital Simulator**: Models dated inflows and outflows with conservative same-day ordering (outflows before inflows) to compute peak cash deficit, deficit dates, recovery date, and funding gaps.
- **Central Decision & Alternative Scenario Engine**: Produces `ACCEPT`, `REPRICE`, `CHANGE_DATE`, `CHANGE_TERMS`, or `NEED_INPUT`, preserves all secondary constraints, identifies the primary bottleneck with measurable evidence, and generates re-evaluated scenarios (Price, Date, Terms, Combined).
- **Immutable Evaluation Snapshots & PDF Reports**: Every evaluation version snapshots inputs, FX rates, cost records, rules, and calculations, and exports formatted PDF reports with `₹`, `$`, and `€` Unicode rendering.
- **CSV / XLSX Data Import**: Template downloads, column mapping, row-level validation, duplicate detection, and atomic database transactions.
- **Optional LLM Explanation Layer**: OpenAI-compatible server-side adapter with strict schema/consistency validation and full deterministic operation when `LLM_API_KEY` is blank.

---

## Technology Stack

- **Framework**: Next.js 15 (App Router), React 19, TypeScript (strict mode)
- **Database**: PostgreSQL 17, Prisma ORM 6 (`Decimal` precision)
- **Styling & UI**: Tailwind CSS, Radix UI primitives (shadcn/ui pattern), Lucide Icons, Recharts
- **Validation & Math**: Zod, `decimal.js`
- **Auth**: `bcryptjs` password hashing + `jose` signed cookies backed by PostgreSQL `Session` records
- **Files & PDF**: `papaparse`, `exceljs`, `pdfkit` + `dejavu-fonts-ttf`
- **AI**: Official `openai` SDK with deterministic fallback

---

## Local Development Setup

### Prerequisites
- Node.js 20+ (tested on Node 25.6.1)
- npm 10+
- PostgreSQL 15+ (or Docker Compose via `docker-compose.yml`)

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment
Copy `.env.example` to `.env` and set `DATABASE_URL` and `AUTH_SECRET`:
```bash
cp .env.example .env
```

If using Docker for PostgreSQL:
```bash
docker compose up -d
```

### 3. Run Migrations & Seed Demo Data
```bash
npx prisma generate
npx prisma migrate dev --name init
npm run db:seed
```

### 4. Start Development Server
```bash
npm run dev
```
Open `http://localhost:3000` in your browser.

---

## Demo Login Credentials (Fictional Sample Data)

- **Company**: Meridian Precision Components Pvt. Ltd. (Rajkot, Gujarat)
- **Email**: `rajesh.patel@meridianprecision.in`
- **Password**: `Meridian@2026`

*(Demo data is marked `isDemo: true` and includes 18 products, 68 historical cost records, 9 production resources, confirmed commitments, and 28 RFQs covering all 8 reference evaluation scenarios.)*

---

## Useful Commands

```bash
npm run typecheck        # TypeScript strict check
npm run lint             # ESLint check
npm run build            # Production Next.js build
npm run start            # Start production server
npm run verify:engines   # Verify reference pricing & cash-flow calculations
npm run db:seed          # Idempotent demo seed
```

---

## Enabling Optional LLM Explanations

Meridia runs completely offline without any API key. To enable optional AI-generated narrative briefs grounded in deterministic evaluation results, set these variables in `.env`:

```env
LLM_PROVIDER="openai"
LLM_API_KEY="sk-..."
LLM_MODEL="gpt-4o-mini"
LLM_BASE_URL=""   # Optional: set for Azure OpenAI, Groq, Together, Ollama, etc.
```

Restart the server. The LLM never computes numbers, alters decisions, or modifies database records; any inconsistent response automatically falls back to deterministic explanations.

---

## Architecture Documentation

Detailed system documentation is available in [`docs/`](./docs/):
- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)
- [`docs/BUSINESS_RULES.md`](./docs/BUSINESS_RULES.md)
- [`docs/DATABASE.md`](./docs/DATABASE.md)
- [`docs/DECISION_ENGINE.md`](./docs/DECISION_ENGINE.md)
- [`docs/API.md`](./docs/API.md)

---

## Known Limitations (Prototype 0)

- Single company administrator per workspace (no multi-user RBAC hierarchy).
- Manual exchange rate management (no live FX feeds).
- Finite-horizon deterministic scheduling (180-day default horizon) without shop-floor IoT or ERP live sync.
- Prototype 0 focuses strictly on pre-order decisions; post-order execution, customs filing, vessel tracking, and payment processing are out of scope.
