-- CreateEnum
CREATE TYPE "Currency" AS ENUM ('INR', 'USD', 'EUR');

-- CreateEnum
CREATE TYPE "ResourceType" AS ENUM ('CNC_MACHINE', 'CASTING_LINE', 'HEAT_TREATMENT', 'FINISHING_LINE', 'INSPECTION', 'OTHER');

-- CreateEnum
CREATE TYPE "CommitmentStatus" AS ENUM ('CONFIRMED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CostSource" AS ENUM ('ACTUAL_BATCH', 'SUPPLIER_QUOTE', 'COSTING_SHEET', 'IMPORTED', 'ESTIMATED');

-- CreateEnum
CREATE TYPE "CostCategory" AS ENUM ('RAW_MATERIAL', 'DIRECT_LABOUR', 'MACHINE_OPERATION', 'ELECTRICITY', 'CONSUMABLES', 'SUBCONTRACTING', 'QUALITY_ASSURANCE', 'PACKAGING', 'OVERHEAD', 'SCRAP_ALLOWANCE', 'OTHER');

-- CreateEnum
CREATE TYPE "CostBasis" AS ENUM ('PER_UNIT', 'PER_BATCH', 'FIXED_ORDER');

-- CreateEnum
CREATE TYPE "RfqStatus" AS ENUM ('DRAFT', 'READY_FOR_EVALUATION', 'EVALUATED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "DecisionType" AS ENUM ('ACCEPT', 'REPRICE', 'CHANGE_DATE', 'CHANGE_TERMS', 'NEED_INPUT');

-- CreateEnum
CREATE TYPE "CostSelectionMethod" AS ENUM ('LATEST', 'SELECTED_RECORD', 'RECENT_AVG', 'WEIGHTED_AVG', 'MANUAL');

-- CreateEnum
CREATE TYPE "FreightResponsibility" AS ENUM ('BUYER_PAID', 'EXPORTER_PAID', 'SPLIT');

-- CreateEnum
CREATE TYPE "FreightExpenseType" AS ENUM ('INLAND_TRANSPORT', 'MAIN_FREIGHT', 'INSURANCE', 'HANDLING', 'OTHER');

-- CreateEnum
CREATE TYPE "ResponsibleParty" AS ENUM ('EXPORTER', 'BUYER');

-- CreateEnum
CREATE TYPE "PaymentStructureType" AS ENUM ('FULL_ADVANCE', 'PARTIAL_ADVANCE', 'BEFORE_DISPATCH', 'ON_DOCUMENT', 'CREDIT_PERIOD', 'MILESTONES');

-- CreateEnum
CREATE TYPE "PaymentTriggerEvent" AS ENUM ('ORDER_CONFIRMATION', 'MATERIAL_ARRIVAL', 'CARGO_READY', 'SHIPMENT_DATE', 'BILL_OF_LADING', 'FIXED_DATE');

-- CreateEnum
CREATE TYPE "SupplierPaymentTerm" AS ENUM ('ADVANCE_ON_ORDER', 'ON_ARRIVAL', 'NET_30', 'SPLIT_50_50');

-- CreateEnum
CREATE TYPE "AssessmentStatus" AS ENUM ('PASS', 'FAIL', 'MISSING');

-- CreateEnum
CREATE TYPE "ReasonSeverity" AS ENUM ('BLOCKING', 'WARNING', 'INFO', 'PASS');

-- CreateEnum
CREATE TYPE "CashFlowDirection" AS ENUM ('INFLOW', 'OUTFLOW');

-- CreateEnum
CREATE TYPE "ScenarioType" AS ENUM ('PRICE_ADJUSTMENT', 'DATE_ADJUSTMENT', 'TERMS_ADJUSTMENT', 'COMBINED_ADJUSTMENT', 'CUSTOM');

-- CreateEnum
CREATE TYPE "ImportEntityType" AS ENUM ('PRODUCTS', 'HISTORICAL_COSTS', 'PRODUCTION_RESOURCES', 'PRODUCTION_COMMITMENTS');

-- CreateTable
CREATE TABLE "Company" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "registeredName" TEXT NOT NULL,
    "industry" TEXT NOT NULL DEFAULT 'Precision Engineering & Manufacturing',
    "address" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT 'Rajkot',
    "state" TEXT NOT NULL DEFAULT 'Gujarat',
    "country" TEXT NOT NULL DEFAULT 'India',
    "gstin" TEXT,
    "iec" TEXT,
    "contactPerson" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "baseCurrency" "Currency" NOT NULL DEFAULT 'INR',
    "logoUrl" TEXT,
    "timeZone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'ADMIN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanySettings" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "defaultTargetMargin" DECIMAL(6,4) NOT NULL DEFAULT 0.2000,
    "minAcceptableMargin" DECIMAL(6,4) NOT NULL DEFAULT 0.1200,
    "availableWorkingCapital" DECIMAL(16,2) NOT NULL DEFAULT 1500000.00,
    "committedWorkingCapital" DECIMAL(16,2) NOT NULL DEFAULT 0.00,
    "defaultEfficiencyPct" DECIMAL(5,2) NOT NULL DEFAULT 85.00,
    "dailyWorkingHours" DECIMAL(4,2) NOT NULL DEFAULT 8.00,
    "workingDays" JSONB NOT NULL DEFAULT '["MON","TUE","WED","THU","FRI","SAT"]',
    "holidays" JSONB NOT NULL DEFAULT '[]',
    "defaultProductionBufferDays" INTEGER NOT NULL DEFAULT 2,
    "defaultMaterialLeadDays" INTEGER NOT NULL DEFAULT 7,
    "defaultQaDurationDays" INTEGER NOT NULL DEFAULT 2,
    "defaultPackagingDurationDays" INTEGER NOT NULL DEFAULT 1,
    "costStalenessDays" INTEGER NOT NULL DEFAULT 90,
    "fxStalenessDays" INTEGER NOT NULL DEFAULT 30,
    "defaultPaymentTerms" JSONB NOT NULL DEFAULT '{"structureType":"PARTIAL_ADVANCE","advancePct":30,"creditDays":30,"triggerEvent":"SHIPMENT_DATE"}',
    "defaultFreightResponsibility" "FreightResponsibility" NOT NULL DEFAULT 'BUYER_PAID',
    "decisionPriority" JSONB NOT NULL DEFAULT '["NEED_INPUT","CHANGE_DATE","CHANGE_TERMS","REPRICE","ACCEPT"]',
    "planningHorizonDays" INTEGER NOT NULL DEFAULT 180,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanySettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExchangeRate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "sourceCurrency" "Currency" NOT NULL,
    "targetCurrency" "Currency" NOT NULL,
    "rate" DECIMAL(16,6) NOT NULL,
    "effectiveDate" TIMESTAMP(3) NOT NULL,
    "sourceNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExchangeRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionResource" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "resourceType" "ResourceType" NOT NULL DEFAULT 'CNC_MACHINE',
    "machineCount" INTEGER NOT NULL DEFAULT 1,
    "workingHoursPerDay" DECIMAL(4,2) NOT NULL DEFAULT 8.00,
    "shifts" INTEGER NOT NULL DEFAULT 1,
    "workingDays" JSONB NOT NULL DEFAULT '["MON","TUE","WED","THU","FRI","SAT"]',
    "efficiencyPct" DECIMAL(5,2) NOT NULL DEFAULT 85.00,
    "plannedDowntimeHoursPerDay" DECIMAL(4,2) NOT NULL DEFAULT 0.00,
    "maintenanceDates" JSONB NOT NULL DEFAULT '[]',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductionResource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionCommitment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "referenceCode" TEXT,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "committedHoursTotal" DECIMAL(10,2) NOT NULL,
    "committedHoursPerDay" DECIMAL(6,2) NOT NULL,
    "status" "CommitmentStatus" NOT NULL DEFAULT 'CONFIRMED',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductionCommitment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Precision Components',
    "description" TEXT,
    "materialType" TEXT NOT NULL DEFAULT 'Stainless Steel SS316',
    "unit" TEXT NOT NULL DEFAULT 'PCS',
    "typicalBatchSize" INTEGER NOT NULL DEFAULT 500,
    "standardScrapPct" DECIMAL(5,2) NOT NULL DEFAULT 2.00,
    "defaultResourceId" TEXT,
    "cycleTimeMinutes" DECIMAL(8,2) NOT NULL DEFAULT 12.00,
    "setupTimeMinutes" DECIMAL(8,2) NOT NULL DEFAULT 60.00,
    "defaultQaDays" INTEGER NOT NULL DEFAULT 2,
    "defaultPackagingDays" INTEGER NOT NULL DEFAULT 1,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductOperation" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "operationName" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "cycleTimeMinutes" DECIMAL(8,2) NOT NULL,
    "setupTimeMinutes" DECIMAL(8,2) NOT NULL,
    "notes" TEXT,

    CONSTRAINT "ProductOperation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductCostHistory" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "effectiveDate" TIMESTAMP(3) NOT NULL,
    "batchQuantity" INTEGER NOT NULL DEFAULT 100,
    "currency" "Currency" NOT NULL DEFAULT 'INR',
    "unitCost" DECIMAL(14,4) NOT NULL,
    "totalBatchCost" DECIMAL(14,2),
    "costSource" "CostSource" NOT NULL DEFAULT 'ACTUAL_BATCH',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductCostHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CostComponent" (
    "id" TEXT NOT NULL,
    "productId" TEXT,
    "costHistoryId" TEXT,
    "category" "CostCategory" NOT NULL,
    "costBasis" "CostBasis" NOT NULL DEFAULT 'PER_UNIT',
    "amount" DECIMAL(14,4) NOT NULL,
    "currency" "Currency" NOT NULL DEFAULT 'INR',
    "isCashOutflow" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,

    CONSTRAINT "CostComponent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RFQ" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "rfqNumber" TEXT NOT NULL,
    "buyerName" TEXT NOT NULL,
    "buyerCountry" TEXT NOT NULL,
    "buyerReference" TEXT,
    "rfqDate" TIMESTAMP(3) NOT NULL,
    "destinationPort" TEXT,
    "orderCurrency" "Currency" NOT NULL DEFAULT 'USD',
    "requestedCargoReadyDate" TIMESTAMP(3) NOT NULL,
    "expectedOrderConfirmDate" TIMESTAMP(3),
    "incoterm" TEXT,
    "namedPlace" TEXT,
    "targetMarginOverride" DECIMAL(6,4),
    "productionBufferDaysOverride" INTEGER,
    "qaDurationDaysOverride" INTEGER,
    "packagingDurationDaysOverride" INTEGER,
    "availableWorkingCapitalOverride" DECIMAL(16,2),
    "committedWorkingCapitalOverride" DECIMAL(16,2),
    "notes" TEXT,
    "status" "RfqStatus" NOT NULL DEFAULT 'DRAFT',
    "latestDecision" "DecisionType",
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "editRevision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RFQ_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RFQLineItem" (
    "id" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "lineNumber" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'PCS',
    "buyerOfferedPrice" DECIMAL(14,4),
    "costSelectionMethod" "CostSelectionMethod" NOT NULL DEFAULT 'LATEST',
    "selectedCostHistoryId" TEXT,
    "manualUnitCostOverride" DECIMAL(14,4),
    "manualCostReason" TEXT,
    "scrapPctOverride" DECIMAL(5,2),
    "fixedOrderExpense" DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    "notes" TEXT,

    CONSTRAINT "RFQLineItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialRequirement" (
    "id" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "rfqLineItemId" TEXT,
    "materialName" TEXT NOT NULL,
    "requiredQuantity" DECIMAL(14,3) NOT NULL,
    "availableQuantity" DECIMAL(14,3) NOT NULL DEFAULT 0.000,
    "unit" TEXT NOT NULL DEFAULT 'KG',
    "procurementLeadDays" INTEGER NOT NULL DEFAULT 0,
    "expectedArrivalDate" TIMESTAMP(3),
    "totalCost" DECIMAL(14,2),
    "currency" "Currency" NOT NULL DEFAULT 'INR',
    "supplierPaymentTerm" "SupplierPaymentTerm" NOT NULL DEFAULT 'ADVANCE_ON_ORDER',
    "supplierPaymentDate" TIMESTAMP(3),
    "notes" TEXT,

    CONSTRAINT "MaterialRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreightDetails" (
    "id" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "responsibility" "FreightResponsibility" NOT NULL DEFAULT 'BUYER_PAID',
    "incotermReference" TEXT,
    "namedLocation" TEXT,
    "insuranceResponsibility" "ResponsibleParty" NOT NULL DEFAULT 'BUYER',
    "notes" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FreightDetails_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreightExpense" (
    "id" TEXT NOT NULL,
    "freightDetailsId" TEXT NOT NULL,
    "expenseType" "FreightExpenseType" NOT NULL,
    "costBasis" "CostBasis" NOT NULL DEFAULT 'FIXED_ORDER',
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" "Currency" NOT NULL DEFAULT 'INR',
    "responsibleParty" "ResponsibleParty" NOT NULL DEFAULT 'EXPORTER',
    "paymentDate" TIMESTAMP(3),
    "notes" TEXT,

    CONSTRAINT "FreightExpense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentTerms" (
    "id" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "structureType" "PaymentStructureType" NOT NULL DEFAULT 'PARTIAL_ADVANCE',
    "creditDays" INTEGER NOT NULL DEFAULT 0,
    "triggerEvent" "PaymentTriggerEvent" NOT NULL DEFAULT 'SHIPMENT_DATE',
    "notes" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentTerms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentMilestone" (
    "id" TEXT NOT NULL,
    "paymentTermsId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "percentage" DECIMAL(6,3),
    "fixedAmount" DECIMAL(14,2),
    "expectedDate" TIMESTAMP(3),
    "daysAfterTrigger" INTEGER,
    "triggerEvent" "PaymentTriggerEvent" NOT NULL DEFAULT 'ORDER_CONFIRMATION',
    "currency" "Currency" NOT NULL DEFAULT 'USD',

    CONSTRAINT "PaymentMilestone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Evaluation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "isLatest" BOOLEAN NOT NULL DEFAULT true,
    "primaryDecision" "DecisionType" NOT NULL,
    "dataCompletenessStatus" "AssessmentStatus" NOT NULL,
    "commercialStatus" "AssessmentStatus" NOT NULL,
    "productionStatus" "AssessmentStatus" NOT NULL,
    "materialStatus" "AssessmentStatus" NOT NULL,
    "deadlineStatus" "AssessmentStatus" NOT NULL,
    "workingCapitalStatus" "AssessmentStatus" NOT NULL,
    "paymentTermsStatus" "AssessmentStatus" NOT NULL,
    "mainBottleneck" TEXT NOT NULL,
    "bottleneckCategory" TEXT NOT NULL,
    "offeredOrderValueBase" DECIMAL(16,2),
    "totalExporterCostBase" DECIMAL(16,2),
    "minimumSafeOrderValueBase" DECIMAL(16,2),
    "actualMarginPct" DECIMAL(8,4),
    "targetMarginPct" DECIMAL(8,4) NOT NULL,
    "feasibleCargoReadyDate" TIMESTAMP(3),
    "requestedCargoReadyDate" TIMESTAMP(3) NOT NULL,
    "delayDays" INTEGER,
    "peakCashRequirementBase" DECIMAL(16,2),
    "peakCashDate" TIMESTAMP(3),
    "fundingGapBase" DECIMAL(16,2),
    "availableUncommittedWcBase" DECIMAL(16,2) NOT NULL,
    "executiveRecommendation" TEXT NOT NULL,
    "aiExplanationJson" JSONB,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Evaluation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EvaluationSnapshot" (
    "id" TEXT NOT NULL,
    "evaluationId" TEXT NOT NULL,
    "inputSnapshotJson" JSONB NOT NULL,
    "rulesSnapshotJson" JSONB NOT NULL,
    "exchangeRatesSnapshotJson" JSONB NOT NULL,
    "costRecordsSnapshotJson" JSONB NOT NULL,
    "calculationsSnapshotJson" JSONB NOT NULL,
    "timelineSnapshotJson" JSONB NOT NULL,
    "cashFlowSnapshotJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EvaluationSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DecisionReason" (
    "id" TEXT NOT NULL,
    "evaluationId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "severity" "ReasonSeverity" NOT NULL,
    "reasonCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "explanation" TEXT NOT NULL,
    "actualValue" TEXT,
    "thresholdValue" TEXT,
    "correctiveAction" TEXT,

    CONSTRAINT "DecisionReason_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashFlowEvent" (
    "id" TEXT NOT NULL,
    "evaluationId" TEXT NOT NULL,
    "eventDate" TIMESTAMP(3) NOT NULL,
    "direction" "CashFlowDirection" NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amountOrderCurrency" DECIMAL(14,2) NOT NULL,
    "currency" "Currency" NOT NULL,
    "amountBaseCurrency" DECIMAL(14,2) NOT NULL,
    "runningBalanceBase" DECIMAL(16,2) NOT NULL,
    "isConfirmed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "CashFlowEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Scenario" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "evaluationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "scenarioType" "ScenarioType" NOT NULL,
    "isRecommended" BOOLEAN NOT NULL DEFAULT false,
    "isFeasible" BOOLEAN NOT NULL DEFAULT false,
    "parametersJson" JSONB NOT NULL,
    "primaryDecision" "DecisionType" NOT NULL,
    "totalOrderValueBase" DECIMAL(16,2),
    "totalProfitBase" DECIMAL(16,2),
    "actualMarginPct" DECIMAL(8,4),
    "feasibleCargoReadyDate" TIMESTAMP(3),
    "advancePct" DECIMAL(6,2),
    "peakCashRequirementBase" DECIMAL(16,2),
    "fundingGapBase" DECIMAL(16,2),
    "mainBottleneck" TEXT NOT NULL,
    "fullResultJson" JSONB NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Scenario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportBatch" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "entityType" "ImportEntityType" NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileSizeBytes" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "totalRows" INTEGER NOT NULL,
    "importedRows" INTEGER NOT NULL,
    "skippedRows" INTEGER NOT NULL,
    "errorCount" INTEGER NOT NULL,
    "errorsJson" JSONB,
    "columnMappingJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_companyId_idx" ON "User"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Session_companyId_idx" ON "Session"("companyId");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "CompanySettings_companyId_key" ON "CompanySettings"("companyId");

-- CreateIndex
CREATE INDEX "ExchangeRate_companyId_sourceCurrency_targetCurrency_effect_idx" ON "ExchangeRate"("companyId", "sourceCurrency", "targetCurrency", "effectiveDate");

-- CreateIndex
CREATE INDEX "ProductionResource_companyId_isActive_idx" ON "ProductionResource"("companyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ProductionResource_companyId_code_key" ON "ProductionResource"("companyId", "code");

-- CreateIndex
CREATE INDEX "ProductionCommitment_companyId_resourceId_startDate_endDate_idx" ON "ProductionCommitment"("companyId", "resourceId", "startDate", "endDate");

-- CreateIndex
CREATE INDEX "Product_companyId_isArchived_idx" ON "Product"("companyId", "isArchived");

-- CreateIndex
CREATE UNIQUE INDEX "Product_companyId_sku_key" ON "Product"("companyId", "sku");

-- CreateIndex
CREATE INDEX "ProductOperation_resourceId_idx" ON "ProductOperation"("resourceId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductOperation_productId_sequence_key" ON "ProductOperation"("productId", "sequence");

-- CreateIndex
CREATE INDEX "ProductCostHistory_companyId_productId_effectiveDate_idx" ON "ProductCostHistory"("companyId", "productId", "effectiveDate");

-- CreateIndex
CREATE INDEX "CostComponent_productId_idx" ON "CostComponent"("productId");

-- CreateIndex
CREATE INDEX "CostComponent_costHistoryId_idx" ON "CostComponent"("costHistoryId");

-- CreateIndex
CREATE INDEX "RFQ_companyId_status_idx" ON "RFQ"("companyId", "status");

-- CreateIndex
CREATE INDEX "RFQ_companyId_latestDecision_idx" ON "RFQ"("companyId", "latestDecision");

-- CreateIndex
CREATE INDEX "RFQ_companyId_rfqDate_idx" ON "RFQ"("companyId", "rfqDate");

-- CreateIndex
CREATE UNIQUE INDEX "RFQ_companyId_rfqNumber_key" ON "RFQ"("companyId", "rfqNumber");

-- CreateIndex
CREATE INDEX "RFQLineItem_productId_idx" ON "RFQLineItem"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "RFQLineItem_rfqId_lineNumber_key" ON "RFQLineItem"("rfqId", "lineNumber");

-- CreateIndex
CREATE INDEX "MaterialRequirement_rfqId_idx" ON "MaterialRequirement"("rfqId");

-- CreateIndex
CREATE UNIQUE INDEX "FreightDetails_rfqId_key" ON "FreightDetails"("rfqId");

-- CreateIndex
CREATE INDEX "FreightExpense_freightDetailsId_idx" ON "FreightExpense"("freightDetailsId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentTerms_rfqId_key" ON "PaymentTerms"("rfqId");

-- CreateIndex
CREATE INDEX "PaymentMilestone_paymentTermsId_idx" ON "PaymentMilestone"("paymentTermsId");

-- CreateIndex
CREATE INDEX "Evaluation_companyId_isLatest_primaryDecision_idx" ON "Evaluation"("companyId", "isLatest", "primaryDecision");

-- CreateIndex
CREATE INDEX "Evaluation_companyId_createdAt_idx" ON "Evaluation"("companyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Evaluation_rfqId_versionNumber_key" ON "Evaluation"("rfqId", "versionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "EvaluationSnapshot_evaluationId_key" ON "EvaluationSnapshot"("evaluationId");

-- CreateIndex
CREATE INDEX "DecisionReason_evaluationId_idx" ON "DecisionReason"("evaluationId");

-- CreateIndex
CREATE INDEX "CashFlowEvent_evaluationId_eventDate_idx" ON "CashFlowEvent"("evaluationId", "eventDate");

-- CreateIndex
CREATE INDEX "Scenario_companyId_rfqId_idx" ON "Scenario"("companyId", "rfqId");

-- CreateIndex
CREATE INDEX "Scenario_evaluationId_idx" ON "Scenario"("evaluationId");

-- CreateIndex
CREATE INDEX "ImportBatch_companyId_createdAt_idx" ON "ImportBatch"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_companyId_createdAt_idx" ON "AuditLog"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanySettings" ADD CONSTRAINT "CompanySettings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExchangeRate" ADD CONSTRAINT "ExchangeRate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionResource" ADD CONSTRAINT "ProductionResource_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionCommitment" ADD CONSTRAINT "ProductionCommitment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionCommitment" ADD CONSTRAINT "ProductionCommitment_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "ProductionResource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_defaultResourceId_fkey" FOREIGN KEY ("defaultResourceId") REFERENCES "ProductionResource"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductOperation" ADD CONSTRAINT "ProductOperation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductOperation" ADD CONSTRAINT "ProductOperation_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "ProductionResource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCostHistory" ADD CONSTRAINT "ProductCostHistory_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCostHistory" ADD CONSTRAINT "ProductCostHistory_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostComponent" ADD CONSTRAINT "CostComponent_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostComponent" ADD CONSTRAINT "CostComponent_costHistoryId_fkey" FOREIGN KEY ("costHistoryId") REFERENCES "ProductCostHistory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RFQ" ADD CONSTRAINT "RFQ_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RFQLineItem" ADD CONSTRAINT "RFQLineItem_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "RFQ"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RFQLineItem" ADD CONSTRAINT "RFQLineItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialRequirement" ADD CONSTRAINT "MaterialRequirement_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "RFQ"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialRequirement" ADD CONSTRAINT "MaterialRequirement_rfqLineItemId_fkey" FOREIGN KEY ("rfqLineItemId") REFERENCES "RFQLineItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FreightDetails" ADD CONSTRAINT "FreightDetails_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "RFQ"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FreightExpense" ADD CONSTRAINT "FreightExpense_freightDetailsId_fkey" FOREIGN KEY ("freightDetailsId") REFERENCES "FreightDetails"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentTerms" ADD CONSTRAINT "PaymentTerms_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "RFQ"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentMilestone" ADD CONSTRAINT "PaymentMilestone_paymentTermsId_fkey" FOREIGN KEY ("paymentTermsId") REFERENCES "PaymentTerms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evaluation" ADD CONSTRAINT "Evaluation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evaluation" ADD CONSTRAINT "Evaluation_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "RFQ"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evaluation" ADD CONSTRAINT "Evaluation_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvaluationSnapshot" ADD CONSTRAINT "EvaluationSnapshot_evaluationId_fkey" FOREIGN KEY ("evaluationId") REFERENCES "Evaluation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionReason" ADD CONSTRAINT "DecisionReason_evaluationId_fkey" FOREIGN KEY ("evaluationId") REFERENCES "Evaluation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashFlowEvent" ADD CONSTRAINT "CashFlowEvent_evaluationId_fkey" FOREIGN KEY ("evaluationId") REFERENCES "Evaluation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Scenario" ADD CONSTRAINT "Scenario_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Scenario" ADD CONSTRAINT "Scenario_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "RFQ"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Scenario" ADD CONSTRAINT "Scenario_evaluationId_fkey" FOREIGN KEY ("evaluationId") REFERENCES "Evaluation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Scenario" ADD CONSTRAINT "Scenario_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
