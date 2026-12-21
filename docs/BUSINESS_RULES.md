# Meridia Business Rules & Calculation Formulas

## 1. Pricing & Margin Rules

- **Margin Definition**: Margin is always calculated on the **selling price**, not markup on cost:
  $$\text{Margin} = \frac{\text{Selling Price} - \text{Exporter-Borne Cost}}{\text{Selling Price}}$$
- **Minimum Safe Selling Price**:
  $$\text{Minimum Safe Quote} = \frac{\text{Total Exporter-Borne Cost}}{1 - \text{Target Margin}}$$
- **Precision & Rounding**: All monetary math uses `decimal.js` (28-digit precision). Minimum safe quotes are rounded upward to currency precision (`₹0.01`, `$0.01`, `€0.01`) **only** when fractional precision exceeds 2 decimal places (`112.501 -> 112.51`, while `112.50 -> 112.50`).
- **Multi-Line Aggregate Margin**: Computed from aggregate revenue and aggregate cost (`(Total Revenue - Total Cost) / Total Revenue`), never by averaging line-item percentages.

## 2. Freight Rules

- **Buyer-Paid Freight**: Excluded from exporter costs and exporter cash outflows.
- **Exporter-Paid / Split Freight**: Included in exporter-borne cost and cash outflows **exactly once**, respecting `FIXED_ORDER` vs `PER_UNIT` bases.
- **Incoterms**: Stored as commercial reference context; actual expense responsibility is driven strictly by explicit freight expense configuration.

## 3. Historical Cost Resolution

- Supports `LATEST`, `SELECTED_RECORD`, `RECENT_AVG` (up to 3 recent records), `WEIGHTED_AVG` (quantity-weighted), and `MANUAL` (requires reason).
- Missing historical cost data never defaults to zero; without a valid record or manual override, the engine marks cost as `MISSING` and returns `NEED_INPUT`.
- Records older than `costStalenessDays` (default 90 days) trigger an assumption warning.

## 4. Production Capacity & Scheduling

- **Daily Net Effective Hours**:
  $$\text{Daily Net Hours} = \left((\text{Machines} \times \text{Hours/Shift} \times \text{Shifts}) - (\text{Planned Downtime/Machine} \times \text{Machines})\right) \times \frac{\text{Efficiency\%}}{100}$$
- **Adjusted Production Quantity**: Accounts for standard/override scrap % via `Quantity / (1 - Scrap% / 100)`.
- **Sequential Operations**: Operation $k+1$ starts no earlier than Operation $k$ completion; Operation 1 starts no earlier than `max(Order Confirm Date, Material Ready Date)`.
- **Confirmed vs Hypothetical**: Existing `CONFIRMED` commitments deduct capacity first; hypothetical RFQs simulate on remaining capacity without mutating database commitments.
- **Cargo-Ready Date**: `Production Completion + QA Days + Packaging Days + Production Buffer` (in working days, skipping non-working weekdays, company holidays, and resource maintenance dates).

## 5. Working Capital & Cash-Flow Simulation

- **Cash vs Non-Cash Costs**: Non-cash allocated overhead (`isCashOutflow = false`) does not create cash-flow outflows.
- **Same-Day Conservative Ordering**: On any date $D$, all cash **outflows** are processed before same-day **inflows**.
- **Peak Cash Requirement**: Maximum cumulative deficit $\max(0, -\min_t \text{Balance}_t)$ starting from `0`.
- **Available Uncommitted Working Capital**: `max(0, Available WC - Committed WC)`.
- **Funding Gap**: `max(0, Peak Cash Requirement - Available Uncommitted WC)`.
