-- AlterTable
ALTER TABLE "GeoFeature" ADD COLUMN     "wearFactors" JSONB;

-- CreateTable
CREATE TABLE "PublicVote" (
    "defectId" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublicVote_pkey" PRIMARY KEY ("defectId","userId")
);

-- CreateIndex
CREATE INDEX "PublicVote_userId_idx" ON "PublicVote"("userId");

-- CreateIndex
CREATE INDEX "Defect_isPublic_id_idx" ON "Defect"("isPublic", "id");

-- CreateIndex
CREATE INDEX "Defect_districtId_createdAt_idx" ON "Defect"("districtId", "createdAt");

-- AddForeignKey
ALTER TABLE "PublicVote" ADD CONSTRAINT "PublicVote_defectId_fkey" FOREIGN KEY ("defectId") REFERENCES "Defect"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublicVote" ADD CONSTRAINT "PublicVote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
