-- CreateEnum
CREATE TYPE "Studio3DJobKind" AS ENUM ('GEN3D', 'RENDER3D');

-- CreateTable
CREATE TABLE "Studio3DJob" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "Studio3DJobKind" NOT NULL,
    "mode" TEXT,
    "status" "AssetStatus" NOT NULL DEFAULT 'PENDING',
    "outputKey" TEXT,
    "scriptKey" TEXT,
    "assetId" TEXT,
    "nodeId" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Studio3DJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Studio3DJob_projectId_createdAt_idx" ON "Studio3DJob"("projectId", "createdAt");

-- AddForeignKey
ALTER TABLE "Studio3DJob" ADD CONSTRAINT "Studio3DJob_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
