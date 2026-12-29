-- AlterTable
ALTER TABLE "pc_builds" ADD COLUMN     "cancelKeepPaid" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "pc_build_payments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "buildId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "method" "PaymentMethod",
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,

    CONSTRAINT "pc_build_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pc_build_payments_tenantId_idx" ON "pc_build_payments"("tenantId");

-- CreateIndex
CREATE INDEX "pc_build_payments_buildId_idx" ON "pc_build_payments"("buildId");

-- AddForeignKey
ALTER TABLE "pc_build_payments" ADD CONSTRAINT "pc_build_payments_buildId_fkey" FOREIGN KEY ("buildId") REFERENCES "pc_builds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: rakitan lama hanya menyimpan TOTAL dibayar → satu catatan gabungan per
-- rakitan. Tanggalnya perkiraan (saat selesai / dibuat), ditandai di `note`.
INSERT INTO "pc_build_payments" ("id", "tenantId", "buildId", "amount", "note", "createdById", "createdAt")
SELECT 'bf_' || b."id", b."tenantId", b."id", b."paid", 'Gabungan sebelum ada riwayat (tanggal perkiraan)', b."createdById", COALESCE(b."completedAt", b."createdAt")
FROM "pc_builds" b
WHERE b."paid" > 0;
