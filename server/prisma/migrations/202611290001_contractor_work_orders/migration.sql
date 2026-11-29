-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'CONTRACTOR';

-- AlterEnum
ALTER TYPE "Status" ADD VALUE 'ASSIGNED';

-- AlterTable
ALTER TABLE "DefectType" ADD COLUMN     "rateKopecks" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "contractorId" TEXT;

-- CreateTable
CREATE TABLE "WorkOrderRevision" (
    "id" SERIAL NOT NULL,
    "taskId" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "contractorId" TEXT NOT NULL,
    "issuerId" TEXT NOT NULL,
    "instruction" TEXT NOT NULL,
    "area" DOUBLE PRECISION NOT NULL,
    "rateKopecks" INTEGER NOT NULL,
    "costKopecks" BIGINT NOT NULL,
    "deadline" TIMESTAMP(3) NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMP(3),

    CONSTRAINT "WorkOrderRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkSubmission" (
    "id" SERIAL NOT NULL,
    "revisionId" INTEGER NOT NULL,
    "area" DOUBLE PRECISION NOT NULL,
    "note" TEXT NOT NULL,
    "photoId" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkOrderRevision_contractorId_taskId_idx" ON "WorkOrderRevision"("contractorId", "taskId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderRevision_taskId_number_key" ON "WorkOrderRevision"("taskId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "WorkSubmission_photoId_key" ON "WorkSubmission"("photoId");

-- CreateIndex
CREATE INDEX "WorkSubmission_revisionId_id_idx" ON "WorkSubmission"("revisionId", "id");

-- CreateIndex
CREATE INDEX "Task_contractorId_defectId_idx" ON "Task"("contractorId", "defectId");

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderRevision" ADD CONSTRAINT "WorkOrderRevision_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderRevision" ADD CONSTRAINT "WorkOrderRevision_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderRevision" ADD CONSTRAINT "WorkOrderRevision_issuerId_fkey" FOREIGN KEY ("issuerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkSubmission" ADD CONSTRAINT "WorkSubmission_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "WorkOrderRevision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkSubmission" ADD CONSTRAINT "WorkSubmission_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "DefectPhoto"("id") ON DELETE CASCADE ON UPDATE CASCADE;
