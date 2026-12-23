-- AlterTable
ALTER TABLE "CompanySettings" ADD COLUMN     "marginTolerance" DECIMAL(7,4) NOT NULL DEFAULT 0.0000,
ADD COLUMN     "maxOrderConcessionBase" DECIMAL(16,2);

-- AlterTable
ALTER TABLE "Evaluation" ADD COLUMN     "idempotencyKey" TEXT;

-- AlterTable
ALTER TABLE "EvaluationSnapshot" ADD COLUMN     "companySnapshotJson" JSONB,
ADD COLUMN     "rfqMetadataSnapshotJson" JSONB,
ADD COLUMN     "scenariosSnapshotJson" JSONB;

-- AlterTable
ALTER TABLE "FreightDetails" ADD COLUMN     "confirmedZeroExporterFreight" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "MaterialRequirement" ADD COLUMN     "coversCostComponentCategory" "CostCategory";

-- CreateIndex
CREATE UNIQUE INDEX "Evaluation_rfqId_idempotencyKey_key" ON "Evaluation"("rfqId", "idempotencyKey");

