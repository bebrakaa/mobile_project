ALTER TABLE "StatusHistory" ADD COLUMN "readAt" TIMESTAMP(3);

CREATE TABLE "ReportRating" (
    "defectId" INTEGER NOT NULL,
    "score" INTEGER NOT NULL CHECK ("score" BETWEEN 1 AND 5),
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ReportRating_pkey" PRIMARY KEY ("defectId"),
    CONSTRAINT "ReportRating_defectId_fkey" FOREIGN KEY ("defectId") REFERENCES "Defect"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
