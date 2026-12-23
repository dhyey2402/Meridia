import Decimal from "decimal.js";
import type { CurrencyCode } from "@/lib/currency/decimal";
import type { WeekdayCode } from "@/lib/dates/calendar";

export type DecisionType =
  | "ACCEPT"
  | "REPRICE"
  | "CHANGE_DATE"
  | "CHANGE_TERMS"
  | "NEED_INPUT";

export type AssessmentStatus = "PASS" | "FAIL" | "MISSING";
export type ReasonSeverity = "BLOCKING" | "WARNING" | "INFO" | "PASS";

export type MarginOutcome =
  | "PASS_AT_TARGET"
  | "PASS_WITH_TOLERANCE"
  | "FAIL_HARD_FLOOR"
  | "FAIL_MARGIN_SHORTFALL"
  | "FAIL_CONCESSION_CAP"
  | "MISSING"
  | "INVALID_POLICY";

export type CostSelectionMethod =
  | "LATEST"
  | "SELECTED_RECORD"
  | "RECENT_AVG"
  | "WEIGHTED_AVG"
  | "MANUAL";

export type CostBasis = "PER_UNIT" | "PER_BATCH" | "FIXED_ORDER";

export type CostCategory =
  | "RAW_MATERIAL"
  | "DIRECT_LABOUR"
  | "MACHINE_OPERATION"
  | "ELECTRICITY"
  | "CONSUMABLES"
  | "SUBCONTRACTING"
  | "QUALITY_ASSURANCE"
  | "PACKAGING"
  | "OVERHEAD"
  | "SCRAP_ALLOWANCE"
  | "OTHER";

export type FreightResponsibility = "BUYER_PAID" | "EXPORTER_PAID" | "SPLIT";
export type ResponsibleParty = "EXPORTER" | "BUYER";

export type PaymentStructureType =
  | "FULL_ADVANCE"
  | "PARTIAL_ADVANCE"
  | "BEFORE_DISPATCH"
  | "ON_DOCUMENT"
  | "CREDIT_PERIOD"
  | "MILESTONES";

export type PaymentTriggerEvent =
  | "ORDER_CONFIRMATION"
  | "MATERIAL_ARRIVAL"
  | "CARGO_READY"
  | "SHIPMENT_DATE"
  | "BILL_OF_LADING"
  | "FIXED_DATE";

export type SupplierPaymentTerm =
  | "ADVANCE_ON_ORDER"
  | "ON_ARRIVAL"
  | "NET_30"
  | "SPLIT_50_50";

export interface ExchangeRateRecord {
  id: string;
  sourceCurrency: CurrencyCode;
  targetCurrency: CurrencyCode;
  rate: string;
  effectiveDate: string; // YYYY-MM-DD
  sourceNote?: string | null;
}

export interface AppliedRateSnapshot {
  rateId: string | null;
  pair: string;
  rate: string;
  effectiveDate: string;
  isInverse: boolean;
}

export interface CompanyRulesInput {
  baseCurrency: CurrencyCode;
  defaultTargetMargin: string; // decimal e.g. "0.2000"
  minAcceptableMargin: string; // floor decimal e.g. "0.1800"
  marginTolerance: string; // internal decimal e.g. "0.0010" for 0.10 percentage points
  maxOrderConcessionBase: string | null; // optional cap in company base currency; "0" disables exceptions; null = uncapped
  availableWorkingCapital: string;
  committedWorkingCapital: string;
  defaultEfficiencyPct: string;
  dailyWorkingHours: string;
  workingDays: WeekdayCode[];
  holidays: string[];
  defaultProductionBufferDays: number;
  defaultMaterialLeadDays: number;
  defaultQaDurationDays: number;
  defaultPackagingDurationDays: number;
  costStalenessDays: number;
  fxStalenessDays: number;
  decisionPriority: DecisionType[];
  planningHorizonDays: number;
}

export interface CostComponentInput {
  category: CostCategory;
  costBasis: CostBasis;
  amount: string;
  currency: CurrencyCode;
  isCashOutflow: boolean;
}

export interface HistoricalCostRecordInput {
  id: string;
  effectiveDate: string;
  batchQuantity: number;
  currency: CurrencyCode;
  unitCost: string;
  totalBatchCost?: string | null;
  costSource: string;
  notes?: string | null;
  components: CostComponentInput[];
}

export interface ProductOperationInput {
  sequence: number;
  operationName: string;
  resourceId: string;
  resourceName: string;
  cycleTimeMinutes: string;
  setupTimeMinutes: string;
}

export interface ProductionResourceInput {
  id: string;
  code: string;
  name: string;
  resourceType: string;
  machineCount: number;
  workingHoursPerDay: string;
  shifts: number;
  workingDays: WeekdayCode[];
  efficiencyPct: string;
  plannedDowntimeHoursPerDay: string;
  maintenanceDates: string[];
  isActive: boolean;
}

export interface ProductionCommitmentInput {
  id: string;
  resourceId: string;
  title: string;
  startDate: string;
  endDate: string;
  committedHoursTotal: string;
  committedHoursPerDay: string;
  status: "CONFIRMED" | "COMPLETED" | "CANCELLED";
}

export interface RfqLineItemInput {
  id: string;
  lineNumber: number;
  productId: string;
  productSku: string;
  productName: string;
  typicalBatchSize: number;
  standardScrapPct: string;
  defaultQaDays: number;
  defaultPackagingDays: number;
  quantity: string;
  unit: string;
  buyerOfferedPrice?: string | null;
  costSelectionMethod: CostSelectionMethod;
  selectedCostHistoryId?: string | null;
  manualUnitCostOverride?: string | null;
  manualCostReason?: string | null;
  scrapPctOverride?: string | null;
  fixedOrderExpense: string;
  historicalRecords: HistoricalCostRecordInput[];
  defaultComponents: CostComponentInput[];
  operations: ProductOperationInput[];
}

export interface MaterialRequirementInput {
  id: string;
  rfqLineItemId?: string | null;
  coversCostComponentCategory?: CostCategory | null;
  materialName: string;
  requiredQuantity: string;
  availableQuantity: string;
  unit: string;
  procurementLeadDays: number;
  expectedArrivalDate?: string | null;
  totalCost?: string | null;
  currency: CurrencyCode;
  supplierPaymentTerm: SupplierPaymentTerm;
  supplierPaymentDate?: string | null;
}

export interface FreightExpenseInput {
  id: string;
  expenseType: string;
  costBasis: CostBasis;
  amount: string;
  currency: CurrencyCode;
  responsibleParty: ResponsibleParty;
  paymentDate?: string | null;
}

export interface FreightInput {
  responsibility: FreightResponsibility;
  incotermReference?: string | null;
  namedLocation?: string | null;
  insuranceResponsibility: ResponsibleParty;
  confirmedZeroExporterFreight?: boolean;
  expenses: FreightExpenseInput[];
}

export interface PaymentMilestoneInput {
  id: string;
  sequence: number;
  description: string;
  percentage?: string | null;
  fixedAmount?: string | null;
  expectedDate?: string | null;
  daysAfterTrigger?: number | null;
  triggerEvent: PaymentTriggerEvent;
  currency: CurrencyCode;
}

export interface PaymentTermsInput {
  structureType: PaymentStructureType;
  creditDays: number;
  triggerEvent: PaymentTriggerEvent;
  milestones: PaymentMilestoneInput[];
}

export interface EvaluationPipelineInput {
  rfqId: string;
  rfqNumber: string;
  buyerName: string;
  buyerCountry: string;
  rfqDate: string;
  orderCurrency: CurrencyCode;
  requestedCargoReadyDate: string;
  expectedOrderConfirmDate?: string | null;
  evaluationReferenceDate: string;
  targetMarginOverride?: string | null;
  productionBufferDaysOverride?: number | null;
  qaDurationDaysOverride?: number | null;
  packagingDurationDaysOverride?: number | null;
  availableWorkingCapitalOverride?: string | null;
  committedWorkingCapitalOverride?: string | null;
  rules: CompanyRulesInput;
  exchangeRates: ExchangeRateRecord[];
  resources: ProductionResourceInput[];
  commitments: ProductionCommitmentInput[];
  lineItems: RfqLineItemInput[];
  materials: MaterialRequirementInput[];
  freight: FreightInput;
  paymentTerms: PaymentTermsInput;
}

export interface LineCostResolution {
  lineItemId: string;
  lineNumber: number;
  productSku: string;
  productName: string;
  status: AssessmentStatus;
  methodUsed: CostSelectionMethod;
  sourceRecordIds: string[];
  unitManufacturingCostBase: string | null;
  unitCashManufacturingCostBase: string | null;
  perOrderFixedCostBase: string;
  allocatedSharedExpenseBase: string;
  exporterFreightAllocatedBase: string;
  totalExporterCostBase: string | null;
  unitExporterCostBase: string | null;
  isStale: boolean;
  stalenessNote?: string;
  missingReason?: string;
  componentBreakdownBase: Array<{
    category: string;
    amountBase: string;
    isCashOutflow: boolean;
  }>;
}

export interface LinePricingResult {
  lineItemId: string;
  lineNumber: number;
  productName: string;
  quantity: string;
  unit: string;
  unitExporterCostBase: string;
  totalExporterCostBase: string;
  minimumSafeUnitPriceBase: string;
  minimumSafeUnitPriceOrder: string;
  minimumSafeTotalOrder: string;
  buyerOfferedUnitPriceOrder: string | null;
  buyerOfferedTotalOrder: string | null;
  buyerOfferedTotalBase: string | null;
  estimatedProfitBase: string | null;
  actualMarginPct: string | null;
  requiredPriceIncreaseOrder: string | null;
  requiredPriceIncreasePct: string | null;
}

export interface PricingPolicySnapshot {
  effectiveTargetMargin: string;
  companyFloorMargin: string;
  marginTolerance: string;
  effectiveThresholdMargin: string;
  maxOrderConcessionBase: string | null;
  policyValid: boolean;
  policyError?: string;
}

export interface PricingEngineOutput {
  status: AssessmentStatus;
  marginOutcome: MarginOutcome;
  policySnapshot: PricingPolicySnapshot;
  targetMarginPct: string;
  effectiveThresholdPct: string;
  orderCurrency: CurrencyCode;
  baseCurrency: CurrencyCode;
  fxRateOrderToBase: string | null;
  totalManufacturingCostBase: string | null;
  totalFixedOrderExpensesBase: string;
  totalExporterFreightBase: string;
  totalBuyerPaidFreightBase: string;
  totalExporterCostBase: string | null;
  minimumSafeOrderValueBase: string | null;
  minimumSafeOrderValueOrder: string | null;
  offeredOrderValueBase: string | null;
  offeredOrderValueOrder: string | null;
  estimatedProfitBase: string | null;
  actualMarginPct: string | null;
  orderConcessionOrder: string | null;
  orderConcessionBase: string | null;
  increaseRequiredForApprovalOrder: string | null;
  increaseRequiredForApprovalBase: string | null;
  increaseToReachTargetOrder: string | null;
  increaseToReachTargetBase: string | null;
  requiredIncreaseBase: string | null;
  requiredIncreaseOrder: string | null;
  requiredIncreasePct: string | null;
  withinApprovedTolerance: boolean;
  lineResults: LinePricingResult[];
  costResolutions: LineCostResolution[];
  missingItems: string[];
  warnings: string[];
}

export interface ResourceScheduleBreakdown {
  resourceId: string;
  resourceName: string;
  resourceType: string;
  requiredHours: string;
  availableHoursInWindow: string;
  committedHoursInWindow: string;
  utilizationPct: string;
  startDate: string | null;
  completionDate: string | null;
  shortageHours: string;
  isBottleneck: boolean;
}

export interface TimelineSegment {
  phase: "PROCUREMENT" | "PRODUCTION" | "QA" | "PACKAGING" | "BUFFER";
  label: string;
  startDate: string;
  endDate: string;
  durationDays: number;
}

export interface ProductionScheduleOutput {
  productionStatus: AssessmentStatus;
  materialStatus: AssessmentStatus;
  deadlineStatus: AssessmentStatus;
  materialCoverageMode: "EXPLICIT_CONFIRMED" | "UNREVIEWED_ASSUMED";
  orderConfirmDate: string;
  materialReadyDate: string | null;
  materialDelayDays: number;
  earliestProductionStartDate: string | null;
  productionCompletionDate: string | null;
  qaCompletionDate: string | null;
  packagingCompletionDate: string | null;
  feasibleCargoReadyDate: string | null;
  requestedCargoReadyDate: string;
  delayDays: number | null;
  totalRequiredHours: string;
  totalAvailableHoursInWindow: string;
  overallUtilizationPct: string;
  bottleneckResourceId: string | null;
  bottleneckResourceName: string | null;
  bindingMaterialName: string | null;
  capacityShortageHours: string;
  intrinsicCapacityShortageHours?: string;
  resourceBreakdown: ResourceScheduleBreakdown[];
  materialAssessments: Array<{
    materialName: string;
    requiredQty: string;
    availableQty: string;
    shortfallQty: string;
    readyDate: string | null;
    status: AssessmentStatus;
    note: string;
  }>;
  timeline: TimelineSegment[];
  missingItems: string[];
  warnings: string[];
}

export interface CashFlowEventOutput {
  eventDate: string;
  direction: "INFLOW" | "OUTFLOW";
  category: string;
  description: string;
  amountOrderCurrency: string;
  currency: CurrencyCode;
  amountBaseCurrency: string;
  runningBalanceBase: string;
  isConfirmed: boolean;
}

export interface CashFlowOutput {
  workingCapitalStatus: AssessmentStatus;
  paymentTermsStatus: AssessmentStatus;
  totalInflowsBase: string;
  totalOutflowsBase: string;
  netCashFlowBase: string;
  peakCashRequirementBase: string;
  peakCashDate: string | null;
  availableWorkingCapitalBase: string;
  committedWorkingCapitalBase: string;
  availableUncommittedWcBase: string;
  fundingGapBase: string;
  cashRecoveryDate: string | null;
  advancePct: string;
  advanceAmountBase: string;
  creditDays: number;
  deficitPeriods: Array<{
    startDate: string;
    endDate: string;
    maxDeficitBase: string;
  }>;
  events: CashFlowEventOutput[];
  sameDayOrderingAssumption: string;
  missingItems: string[];
  paymentFailureItems?: string[];
  warnings: string[];
}

export interface DecisionReasonOutput {
  domain:
    | "DATA"
    | "COMMERCIAL"
    | "PRODUCTION"
    | "MATERIAL"
    | "DEADLINE"
    | "WORKING_CAPITAL"
    | "PAYMENT_TERMS";
  severity: ReasonSeverity;
  reasonCode: string;
  title: string;
  explanation: string;
  actualValue?: string;
  thresholdValue?: string;
  correctiveAction?: string;
}

export interface FullEvaluationResult {
  primaryDecision: DecisionType;
  dataCompletenessStatus: AssessmentStatus;
  commercialStatus: AssessmentStatus;
  productionStatus: AssessmentStatus;
  materialStatus: AssessmentStatus;
  deadlineStatus: AssessmentStatus;
  workingCapitalStatus: AssessmentStatus;
  paymentTermsStatus: AssessmentStatus;
  mainBottleneck: string;
  bottleneckCategory: string;
  executiveRecommendation: string;
  keyAssumptions: string[];
  reasons: DecisionReasonOutput[];
  pricing: PricingEngineOutput;
  schedule: ProductionScheduleOutput;
  cashFlow: CashFlowOutput;
  appliedRatesSnapshot: AppliedRateSnapshot[];
  appliedRulesSnapshot: CompanyRulesInput;
}

export type DecimalValue = Decimal;
