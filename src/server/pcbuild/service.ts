import "server-only";
import { moveStock } from "@/server/shared/stock";
import { assertFreshPaid } from "@/server/shared/payment";
import { nextDocNumber } from "@/server/shared/numbering";
import { db } from "@/lib/db";
import { assertPositiveInt, assertNonNegativeInt } from "@/lib/utils";
import type { Prisma } from "@/generated/prisma/client";
import type { BuildStatus, PaymentMethod } from "@/generated/prisma/enums";
import type { PcBuildInput } from "@/lib/validations/pcbuild";
import { earnedPointsTarget, saleEligibleRupiah } from "@/lib/loyalty";
import { paidAfterVoid, paymentIssue, paymentStatusOf, refundError, voidError } from "@/lib/service-payment";
import { awardPointsUpTo, loadLoyalty, redeemPointsOnJob, reducePointsTo, refundRedeemedOnJob } from "@/server/loyalty/service";
import { matchOrCreateCustomer } from "@/server/customers/service";
import { claimUnitForBuild, releaseUnitFromBuild, type UnitKind } from "@/server/pcbuild/units";
import { rewardReferralForDoc } from "@/server/referrals/service";

/** Service Rakit PC — ter-scope tenantId, mutasi stok transaksional. */

export function listProductsForBuild(tenantId: string) {
  return db.product.findMany({
    where: { tenantId, isActive: true },
    select: { id: true, name: true, sellPrice: true, stock: true },
    orderBy: { name: "asc" },
    take: 500,
  });
}

export function listBuilds(tenantId: string) {
  return db.pcBuild.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 200 });
}

export function getBuild(tenantId: string, id: string) {
  return db.pcBuild.findFirst({
    where: { id, tenantId },
    include: { items: { orderBy: { id: "asc" } }, payments: { orderBy: { createdAt: "asc" } } },
  });
}

/** No. HP pelanggan terdaftar rakitan (untuk pesan WhatsApp). Ter-scope tenant. */
export async function getBuildCustomerPhone(tenantId: string, customerId: string | null) {
  if (!customerId) return null;
  const c = await db.customer.findFirst({ where: { id: customerId, tenantId }, select: { phone: true } });
  return c?.phone ?? null;
}

/** Rakitan + no. HP pelanggan (untuk nota WhatsApp). Ter-scope tenant. */
export async function getBuildForNota(tenantId: string, id: string) {
  const build = await db.pcBuild.findFirst({
    where: { id, tenantId },
    include: { items: { orderBy: { id: "asc" } } },
  });
  if (!build) return null;
  let customerPhone: string | null = null;
  if (build.customerId) {
    const c = await db.customer.findFirst({
      where: { id: build.customerId, tenantId },
      select: { phone: true },
    });
    customerPhone = c?.phone ?? null;
  }
  return { build, customerPhone };
}

export async function createBuild(
  tenantId: string,
  user: { id: string; name: string },
  input: PcBuildInput,
) {
  let customerName = input.customerName || null;
  if (input.customerId) {
    const c = await db.customer.findFirst({ where: { id: input.customerId, tenantId }, select: { name: true } });
    if (c) customerName = c.name;
  }
  // Transaksi dibutuhkan agar advisory lock penomoran berlaku (lihat nextDocNumber).
  return db.$transaction(async (tx) => {
    const number = await nextDocNumber(tx, tenantId, "RKT", () =>
      tx.pcBuild.findFirst({
        where: { tenantId },
        orderBy: { number: "desc" },
        select: { number: true },
      }),
    );
    // Tanpa pelanggan dipilih → cocokkan No. WA ke member; daftarkan bila diminta.
    let customerId = input.customerId ?? null;
    if (!customerId && input.customerPhone) {
      const m = await matchOrCreateCustomer(
        tx,
        tenantId,
        { name: customerName ?? "", phone: input.customerPhone },
        input.registerMember,
      );
      if (m) {
        customerId = m.id;
        customerName = customerName || m.name;
      }
    }
    return tx.pcBuild.create({
      data: {
        tenantId,
        number,
        name: input.name,
        customerId,
        customerName,
        buildFee: input.buildFee,
        total: input.buildFee,
        note: input.note || null,
        createdById: user.id,
      },
    });
  });
}

async function recompute(tx: Prisma.TransactionClient, buildId: string) {
  const b = await tx.pcBuild.findUnique({ where: { id: buildId }, include: { items: true } });
  if (!b) return;
  const componentsCost = b.items.reduce((s, i) => s + i.subtotal, 0);
  // Total di-floor ke 0 (jangan negatif) TANPA menulis ulang discount. Discount
  // dibatasi saat DIISI (updateDiscount); menyimpan nilai ter-clamp di sini akan
  // menghilangkan diskon yang diniatkan bila komponen sempat dikurangi lalu
  // ditambah lagi.
  // Potongan dari TUKAR POIN juga mengurangi total (bukan pembayaran).
  const total = Math.max(0, b.buildFee + componentsCost - b.discount - b.pointsDiscount);
  const paymentStatus = paymentStatusOf(total, b.paid);
  await tx.pcBuild.update({ where: { id: buildId }, data: { componentsCost, total, paymentStatus } });
}

async function ensureBuild(tenantId: string, buildId: string) {
  const b = await db.pcBuild.findFirst({
    where: { id: buildId, tenantId },
    select: { id: true, completedAt: true },
  });
  if (!b) throw new Error("Rakitan tidak ditemukan.");
  return b;
}

export async function addComponent(
  tenantId: string,
  userId: string,
  buildId: string,
  productId: string,
  qty: number,
) {
  assertPositiveInt(qty, "Jumlah");
  await ensureBuild(tenantId, buildId);
  return db.$transaction(async (tx) => {
    const product = await tx.product.findFirst({
      where: { id: productId, tenantId },
      select: { id: true, name: true, sellPrice: true, costPrice: true, stock: true },
    });
    if (!product) throw new Error("Produk tidak ditemukan.");
    await moveStock(tx, {
      tenantId,
      productId: product.id,
      productName: product.name,
      delta: -qty,
      type: "BUILD_OUT",
      note: "Rakit PC",
      userId,
    });
    await tx.pcBuildItem.create({
      // costPrice = snapshot modal saat komponen dipakai (lihat ServiceItem).
      data: {
        buildId,
        productId: product.id,
        productName: product.name,
        qty,
        price: product.sellPrice,
        costPrice: product.costPrice,
        subtotal: product.sellPrice * qty,
      },
    });
    await recompute(tx, buildId);
  });
}

/** Tambah komponen dari Barang Bekas / Titip Jual (unit tunggal, qty 1). */
export async function addUnitComponent(tenantId: string, buildId: string, kind: UnitKind, unitId: string) {
  await ensureBuild(tenantId, buildId);
  return db.$transaction(async (tx) => {
    const unit = await claimUnitForBuild(tx, tenantId, { kind, id: unitId, buildId, strict: true });
    if (!unit) return;
    await tx.pcBuildItem.create({
      data: {
        buildId,
        productId: unit.productId,
        productName: unit.productName,
        qty: 1,
        price: unit.price,
        costPrice: unit.costPrice,
        subtotal: unit.price,
        stockApplied: false,
        usedItemId: unit.usedItemId,
        consignmentItemId: unit.consignmentItemId,
      },
    });
    await recompute(tx, buildId);
  });
}

export async function removeComponent(tenantId: string, userId: string, buildId: string, itemId: string) {
  await ensureBuild(tenantId, buildId);
  return db.$transaction(async (tx) => {
    const item = await tx.pcBuildItem.findFirst({ where: { id: itemId, buildId } });
    if (!item) throw new Error("Komponen tidak ditemukan.");
    // Barang bekas / titipan → kembali tersedia (tak ada stok produk yang disentuh).
    await releaseUnitFromBuild(tx, tenantId, item);
    // Hanya kembalikan stok bila komponen ini memang memotong stok (stockApplied).
    // Komponen bebas / hasil impor yang stoknya kurang tak pernah dipotong.
    const product =
      item.stockApplied && item.productId
        ? await tx.product.findFirst({ where: { id: item.productId, tenantId }, select: { id: true } })
        : null;
    if (product) {
      await moveStock(tx, {
        tenantId,
        productId: product.id,
        delta: item.qty,
        type: "RETURN_IN",
        note: "Batal komponen rakit",
        userId,
      });
    }
    await tx.pcBuildItem.delete({ where: { id: item.id } });
    await recompute(tx, buildId);
  });
}

export async function updateBuildFee(tenantId: string, buildId: string, buildFee: number) {
  assertNonNegativeInt(buildFee, "Biaya rakit");
  await ensureBuild(tenantId, buildId);
  return db.$transaction(async (tx) => {
    await tx.pcBuild.update({ where: { id: buildId }, data: { buildFee } });
    await recompute(tx, buildId);
  });
}

/** Set potongan harga (rupiah). Dibatasi ≤ (komponen+jasa rakit) saat diisi. */
export async function updateDiscount(tenantId: string, buildId: string, discount: number) {
  assertNonNegativeInt(discount, "Diskon");
  await ensureBuild(tenantId, buildId);
  return db.$transaction(async (tx) => {
    const b = await tx.pcBuild.findUnique({
      where: { id: buildId },
      select: { buildFee: true, items: { select: { subtotal: true } } },
    });
    if (!b) throw new Error("Rakitan tidak ditemukan.");
    const gross = b.buildFee + b.items.reduce((s, i) => s + i.subtotal, 0);
    await tx.pcBuild.update({ where: { id: buildId }, data: { discount: Math.min(discount, gross) } });
    await recompute(tx, buildId);
  });
}

export async function updateStatus(tenantId: string, buildId: string, status: BuildStatus) {
  const b = await ensureBuild(tenantId, buildId);
  const done = status === "DONE" || status === "DELIVERED";
  return db.pcBuild.update({
    where: { id: buildId },
    // `completedAt` = tanggal pengakuan pendapatan: diisi sekali saat pertama
    // selesai, dikosongkan bila rakitan dibuka kembali.
    // Keputusan uang rakitan batal hanya berlaku selama rakitannya batal.
    data: { status, ...(status !== "CANCELLED" ? { cancelKeepPaid: false } : {}), ...(done ? (b.completedAt ? {} : { completedAt: new Date() }) : { completedAt: null }) },
  });
}

const BUILD_PAY_SELECT = {
  id: true,
  number: true,
  status: true,
  total: true,
  paid: true,
  cancelKeepPaid: true,
  customerId: true,
  items: { where: { consignmentItemId: { not: null } }, select: { subtotal: true } },
} as const;

type PayBuild = Prisma.PcBuildGetPayload<{ select: typeof BUILD_PAY_SELECT }>;

/** KUNCI baris rakitan lalu baca isinya: semua perubahan uang satu rakitan antre di sini. */
async function lockBuild(tx: Prisma.TransactionClient, tenantId: string, buildId: string): Promise<PayBuild> {
  await tx.pcBuild.updateMany({ where: { id: buildId, tenantId }, data: { updatedAt: new Date() } });
  const b = await tx.pcBuild.findFirst({ where: { id: buildId, tenantId }, select: BUILD_PAY_SELECT });
  if (!b) throw new Error("Rakitan tidak ditemukan.");
  return b;
}

function setPaid(tx: Prisma.TransactionClient, b: PayBuild, paid: number, extra: Prisma.PcBuildUpdateInput = {}) {
  return tx.pcBuild.update({
    where: { id: b.id },
    data: { paid, paymentStatus: paymentStatusOf(b.total, paid), ...extra },
  });
}

/** Total catatan pembayaran yang berlaku. */
async function ledgerOf(tx: Prisma.TransactionClient, tenantId: string, buildId: string) {
  const agg = await tx.pcBuildPayment.aggregate({ where: { tenantId, buildId, voidedAt: null }, _sum: { amount: true } });
  return agg._sum.amount ?? 0;
}

/**
 * Samakan poin dengan uang yang tersisa. Rakit PC semua ×1 (komponen bermargin tipis);
 * komponen TITIPAN tidak menghasilkan poin (milik pelanggan lain — sama dgn kasir).
 */
async function syncBuildPoints(tx: Prisma.TransactionClient, tenantId: string, b: PayBuild, paid: number) {
  if (!b.customerId) return;
  const cfg = await loadLoyalty(tx, tenantId);
  if (!cfg.started) return;
  const consigned = b.items.reduce((s, i) => s + i.subtotal, 0);
  const target = earnedPointsTarget(saleEligibleRupiah(b.total, consigned), b.total, paid);
  const base = { tenantId, customerId: b.customerId, target, ref: { pcBuildId: b.id } };
  if (paid > b.paid) await awardPointsUpTo(tx, { ...base, note: `Rakit PC ${b.number}` });
  else await reducePointsTo(tx, { ...base, startAt: cfg.startAt, note: `Koreksi pembayaran rakit PC ${b.number}` });
}

export async function recordPayment(
  tenantId: string,
  userId: string,
  buildId: string,
  amount: number,
  method: PaymentMethod,
  /** Uang yang sudah dibayar MENURUT LAYAR — beda dari DB = klik ganda / layar basi. */
  expectedPaid: number,
) {
  assertPositiveInt(amount, "Jumlah pembayaran");
  return db.$transaction(async (tx) => {
    const b = await lockBuild(tx, tenantId, buildId);
    assertFreshPaid(b.paid, expectedPaid);
    const outstanding = b.total - b.paid;
    if (outstanding <= 0) throw new Error("Sudah lunas.");
    if (amount > outstanding) throw new Error(`Maksimal ${outstanding}.`);
    const newPaid = b.paid + amount;
    // Uang yang sengaja diterima SETELAH batal = keputusan menyimpan.
    await setPaid(tx, b, newPaid, b.status === "CANCELLED" && b.paid === 0 ? { cancelKeepPaid: true } : {});
    await tx.pcBuildPayment.create({ data: { tenantId, buildId: b.id, amount, method, createdById: userId } });
    await syncBuildPoints(tx, tenantId, b, newPaid);
    return { paid: newPaid, outstanding: b.total - newPaid };
  }).then(async (r) => {
    if (r.outstanding <= 0) await rewardReferralForDoc(tenantId, { pcBuildId: buildId });
    return r;
  });
}

/**
 * Batalkan pembayaran yang SALAH CATAT (baris disimpan sebagai jejak). Laporan Keuangan
 * tidak terpengaruh: pendapatan rakitan diakui dari `total` saat selesai.
 */
export async function voidPayment(tenantId: string, userId: string, buildId: string, paymentId: string, reason: string) {
  return db.$transaction(async (tx) => {
    const b = await lockBuild(tx, tenantId, buildId);
    const p = await tx.pcBuildPayment.findFirst({ where: { id: paymentId, buildId: b.id, tenantId, voidedAt: null } });
    if (!p) throw new Error("Pembayaran tidak ditemukan atau sudah dibatalkan.");
    const paid = paidAfterVoid({ paid: b.paid, ledger: await ledgerOf(tx, tenantId, b.id), amount: p.amount });
    const err = voidError({ reason }, paid);
    if (err) throw new Error(err);
    await setPaid(tx, b, paid);
    await tx.pcBuildPayment.update({
      where: { id: p.id },
      data: { voidedAt: new Date(), voidedById: userId, voidReason: reason.trim() },
    });
    await syncBuildPoints(tx, tenantId, b, paid);
    return { paid };
  });
}

/** Catat pengembalian dana (uang nyata keluar HARI INI) untuk rakitan batal / lebih bayar. */
export async function refundPayment(
  tenantId: string,
  userId: string,
  buildId: string,
  amount: number,
  method: PaymentMethod,
) {
  return db.$transaction(async (tx) => {
    const b = await lockBuild(tx, tenantId, buildId);
    const issue = paymentIssue({ ...b, ledger: await ledgerOf(tx, tenantId, b.id) });
    if (issue?.kind === "DUPLICATE") throw new Error("Batalkan dulu catatan pembayaran yang ganda.");
    if (!issue) throw new Error("Tidak ada uang yang perlu dikembalikan di rakitan ini.");
    const err = refundError(amount, issue.amount);
    if (err) throw new Error(err);
    const paid = b.paid - amount;
    await setPaid(tx, b, paid);
    await tx.pcBuildPayment.create({
      data: { tenantId, buildId: b.id, amount: -amount, method, note: "Pengembalian dana", createdById: userId },
    });
    await syncBuildPoints(tx, tenantId, b, paid);
    return { paid };
  });
}

/** Putuskan uang rakitan BATAL tetap diterima toko (mis. DP hangus), atau cabut keputusan itu. */
export async function setCancelKeepPaid(tenantId: string, buildId: string, keep: boolean) {
  const r = await db.pcBuild.updateMany({
    where: { id: buildId, tenantId, status: "CANCELLED", paid: { gt: 0 } },
    data: { cancelKeepPaid: keep },
  });
  if (r.count !== 1) throw new Error("Hanya untuk rakitan batal yang sudah menerima uang.");
}

/** Rakitan yang uangnya perlu diputuskan (batal / lebih bayar / tercatat ganda). */
export async function listPaymentIssues(tenantId: string) {
  const rows = await db.pcBuild.findMany({
    where: { tenantId, OR: [{ paid: { gt: 0 } }, { payments: { some: { voidedAt: null } } }] },
    select: {
      id: true,
      number: true,
      status: true,
      total: true,
      paid: true,
      cancelKeepPaid: true,
      payments: { where: { voidedAt: null }, select: { amount: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.flatMap((b) => {
    const issue = paymentIssue({ ...b, ledger: b.payments.reduce((s, p) => s + p.amount, 0) });
    return issue ? [{ id: b.id, number: b.number, ...issue }] : [];
  });
}

/** Tukar poin pelanggan rakitan ini sebagai potongan (maks. sisa tagihan). */
export async function redeemBuildPoints(tenantId: string, buildId: string, points: number) {
  assertPositiveInt(points, "Jumlah poin");
  return db.$transaction(async (tx) => {
    const b = await tx.pcBuild.findFirst({
      where: { id: buildId, tenantId },
      select: { id: true, number: true, customerId: true, total: true, paid: true },
    });
    if (!b) throw new Error("Rakitan tidak ditemukan.");
    if (!b.customerId) throw new Error("Tukar poin hanya untuk rakitan dengan pelanggan terdaftar.");
    const r = await redeemPointsOnJob(tx, {
      tenantId,
      customerId: b.customerId,
      requested: points,
      outstanding: b.total - b.paid,
      ref: { pcBuildId: b.id },
      note: `Tukar di rakit PC ${b.number}`,
    });
    await tx.pcBuild.update({
      where: { id: b.id },
      data: { pointsRedeemed: { increment: r.points }, pointsDiscount: { increment: r.discount } },
    });
    await recompute(tx, b.id);
    return r;
  });
}

/** Batalkan tukar poin pada rakitan: poin kembali ke pelanggan, potongan dihapus. */
export async function cancelBuildPoints(tenantId: string, buildId: string) {
  return db.$transaction(async (tx) => {
    const b = await tx.pcBuild.findFirst({
      where: { id: buildId, tenantId },
      select: { id: true, number: true, customerId: true, pointsRedeemed: true },
    });
    if (!b) throw new Error("Rakitan tidak ditemukan.");
    if (b.pointsRedeemed <= 0) throw new Error("Tidak ada poin yang ditukar di rakitan ini.");
    await refundRedeemedOnJob(tx, {
      tenantId,
      customerId: b.customerId,
      ref: { pcBuildId: b.id },
      note: `Batal tukar poin rakit PC ${b.number}`,
    });
    await tx.pcBuild.update({ where: { id: b.id }, data: { pointsRedeemed: 0, pointsDiscount: 0 } });
    await recompute(tx, b.id);
  });
}
