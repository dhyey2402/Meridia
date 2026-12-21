# Meridia Central Decision Engine

## Decision Flow

```mermaid
flowchart TD
    IN["RFQ Inputs + Rules + FX + Shop Floor Commitments"]
    P["1. Pricing, FX & Freight Engine"]
    S["2. Material, Production, QA & Packaging Scheduler"]
    CF["3. Payment Terms & Cash-Flow Simulator"]
    G["7 Independent Gate Assessments"]
    POL["Configurable Priority Policy\n1. NEED_INPUT\n2. CHANGE_DATE\n3. CHANGE_TERMS\n4. REPRICE\n5. ACCEPT"]
    SC["Alternative Scenario Engine\n(Price / Date / Terms / Combined)"]

    IN --> P
    IN --> S
    P --> CF
    S --> CF
    P --> G
    S --> G
    CF --> G
    G --> POL
    POL --> SC
```

## Primary Decisions & Secondary Findings

1. **`NEED_INPUT`**: Triggered when required data is missing (cost record/override, FX rate, material lead time, product routing, payment milestone date/reconciliation, or missing buyer offered price). Still computes preliminary minimum safe quote wherever cost & FX data exist.
2. **`CHANGE_DATE`**: Triggered when feasible cargo-ready date exceeds requested cargo-ready date or exceeds the planning horizon.
3. **`CHANGE_TERMS`**: Triggered when peak cash deficit exceeds uncommitted working capital (`fundingGap > 0`).
4. **`REPRICE`**: Triggered when buyer offered value yields margin below target margin.
5. **`ACCEPT`**: Triggered only when all 7 assessments pass.

**Transparency Rule**: Selecting one primary decision never suppresses other failed gates. All blocking and warning findings are emitted in `DecisionReason` records.

## Alternative Scenario Generation

For any non-`ACCEPT` evaluation, `generateAlternativeScenarios()` constructs and **re-runs the full pipeline** for:
- **Scenario A (Price Adjustment)**: Sets unit prices to minimum safe quotes.
- **Scenario B (Date Adjustment)**: Aligns requested cargo-ready date to earliest feasible date.
- **Scenario C (Payment Terms Adjustment)**: Performs deterministic integer search (current % up to 100%) for the minimum advance on order confirmation that eliminates the funding gap. Increasing an advance that arrives *after* an earlier deficit does not falsely mark that earlier deficit resolved.
- **Scenario D (Combined Adjustment)**: Applies price + date + advance adjustments together and re-runs the full pipeline to confirm feasibility.
