-- CreateEnum
CREATE TYPE "GeoKind" AS ENUM ('ROAD', 'ASSET', 'ZONE');

-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'GIS';

-- AlterTable
ALTER TABLE "Defect" ADD COLUMN     "assetId" TEXT,
ADD COLUMN     "geoRevision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "roadId" TEXT,
ADD COLUMN     "roadMeter" INTEGER,
ADD COLUMN     "zoneId" TEXT;

-- CreateTable
CREATE TABLE "GeoDataset" (
    "id" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "GeoDataset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GeoFeature" (
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "kind" "GeoKind" NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "geometry" JSONB NOT NULL,
    "south" DOUBLE PRECISION NOT NULL,
    "west" DOUBLE PRECISION NOT NULL,
    "north" DOUBLE PRECISION NOT NULL,
    "east" DOUBLE PRECISION NOT NULL,
    "startMeter" INTEGER,
    "contractorId" TEXT,
    "editorId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GeoFeature_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GeoFeature_kind_south_north_idx" ON "GeoFeature"("kind", "south", "north");

-- CreateIndex
CREATE INDEX "GeoFeature_kind_west_east_idx" ON "GeoFeature"("kind", "west", "east");

-- AddForeignKey
ALTER TABLE "Defect" ADD CONSTRAINT "Defect_roadId_fkey" FOREIGN KEY ("roadId") REFERENCES "GeoFeature"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Defect" ADD CONSTRAINT "Defect_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "GeoFeature"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Defect" ADD CONSTRAINT "Defect_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "GeoFeature"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeoFeature" ADD CONSTRAINT "GeoFeature_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeoFeature" ADD CONSTRAINT "GeoFeature_editorId_fkey" FOREIGN KEY ("editorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
