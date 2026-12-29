-- AlterTable
ALTER TABLE "sales" ADD COLUMN     "cancelKeepPaid" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "sale_payments" ADD COLUMN     "method" "PaymentMethod",
ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedAt" TIMESTAMP(3),
ADD COLUMN     "voidedById" TEXT;
