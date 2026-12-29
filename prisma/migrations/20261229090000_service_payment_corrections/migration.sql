-- AlterTable
ALTER TABLE "service_payments" ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedAt" TIMESTAMP(3),
ADD COLUMN     "voidedById" TEXT;

-- AlterTable
ALTER TABLE "service_tickets" ADD COLUMN     "cancelKeepPaid" BOOLEAN NOT NULL DEFAULT false;
