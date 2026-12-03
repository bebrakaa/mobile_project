CREATE TYPE "MapComplaintReason" AS ENUM ('WRONG_LOCATION', 'PERSONAL_DATA', 'ABUSE', 'OTHER');
CREATE TYPE "MapComplaintStatus" AS ENUM ('PENDING', 'KEPT', 'HIDDEN');

CREATE TABLE "MapComplaint" (
    "id" SERIAL NOT NULL,
    "defectId" INTEGER NOT NULL,
    "reporterId" TEXT NOT NULL,
    "reason" "MapComplaintReason" NOT NULL,
    "note" TEXT,
    "status" "MapComplaintStatus" NOT NULL DEFAULT 'PENDING',
    "decision" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    CONSTRAINT "MapComplaint_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MapComplaint_defectId_reporterId_key" ON "MapComplaint"("defectId", "reporterId");
CREATE INDEX "MapComplaint_status_id_idx" ON "MapComplaint"("status", "id");
CREATE INDEX "MapComplaint_reporterId_idx" ON "MapComplaint"("reporterId");
ALTER TABLE "MapComplaint" ADD CONSTRAINT "MapComplaint_defectId_fkey" FOREIGN KEY ("defectId") REFERENCES "Defect"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MapComplaint" ADD CONSTRAINT "MapComplaint_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
