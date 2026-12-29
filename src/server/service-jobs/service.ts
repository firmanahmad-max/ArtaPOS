import "server-only";
import { moveStock } from "@/server/shared/stock";
import { nextDocNumber } from "@/server/shared/numbering";
import { db } from "@/lib/db";
import { assertPositiveInt, assertNonNegativeInt } from "@/lib/utils";
import type { Prisma } from "@/generated/prisma/client";
import type { ServiceStatus, PaymentMethod } from "@/generated/prisma/enums";
import type { ServiceTicketInput } from "@/lib/validations/service";
import { earnedPointsTarget, jobEligibleRupiah } from "@/lib/loyalty";
import { paymentIssue, paymentStatusOf, refundError, voidError, type PaymentIssue } from "@/lib/service-payment";
import { awardPointsUpTo, loadLoyalty, redeemPointsOnJob, reducePointsTo, refundRedeemedOnJob } from "@/server/loyalty/service";
import { rewardReferralForDoc } from "@/server/referrals/service";
import { matchOrCreateCustomer } from "@/server/customers/service";

/** Service Jasa Servis — ter-scope tenantId, mutasi stok transaksional. */

export function listProductsForService(tenantId: string) {
  return db.product.findMany({
    where: { tenantId, isActive: true },
    select: { id: true, name: true, sku: true, sellPrice: true, stock: true },
    orderBy: { name: "asc" },
    take: 500,
  });
}

export function listTickets(tenantId: string) {
  return db.serviceTicket.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
}

export function getTicket(tenantId: string, id: string) {
  return db.serviceTicket.findFirst({
    where: { id, tenantId },
    include: {
      items: { orderBy: { id: "asc" } },
      payments: { orderBy: { createdAt: "asc" } },
      photos: { orderBy: { createdAt: "asc" }, select: { id: true, dataUrl: true, caption: true, createdAt: true } },
    },
  });
}

const MAX_PHOTO_CHARS = 1_200_000; // ~900 KB

export async function addServicePhoto(
  tenantId: string,
  userId: string,
  ticketId: string,
  dataUrl: string,
  caption?: string,
) {
  await ensureTicket(tenantId, ticketId);
  // Hanya raster base64 (tolak SVG / data: non-base64 yang bisa memuat skrip).
  if (!/^data:image\/(png|jpe?g|webp|gif);base64,/.test(dataUrl)) {
    throw new Error("Format foto tidak valid (harus PNG/JPG/WEBP).");
  }
  if (dataUrl.length > MAX_PHOTO_CHARS) throw new Error("Foto terlalu besar. Coba foto lebih kecil.");
  return db.servicePhoto.create({
    data: { ticketId, dataUrl, caption: caption || null, createdById: userId },
  });
}

export async function removeServicePhoto(tenantId: string, ticketId: string, photoId: string) {
  await ensureTicket(tenantId, ticketId);
  return db.servicePhoto.deleteMany({ where: { id: photoId, ticketId } });
}

export async function createTicket(
  tenantId: string,
  user: { id: string; name: string },
  input: ServiceTicketInput,
): Promise<{ id: string; number: string; duplicate: boolean }> {
  // Idempotensi sinkron offline: bila tiket ini sudah tersimpan, kembalikan.
  if (input.clientOpId) {
    const existing = await db.serviceTicket.findFirst({
      where: { tenantId, clientOpId: input.clientOpId },
      select: { id: true, number: true },
    });
    if (existing) return { ...existing, duplicate: true };
  }
  let customerName = input.customerName;
  if (input.customerId) {
    const c = await db.customer.findFirst({
      where: { id: input.customerId, tenantId },
      select: { name: true },
    });
    if (c) customerName = c.name;
  }
  let technicianName: string | null = null;
  if (input.technicianId) {
    const t = await db.user.findFirst({
      where: { id: input.technicianId, tenantId },
      select: { name: true },
    });
    technicianName = t?.name ?? null;
  }

  // Transaksi dibutuhkan agar advisory lock penomoran berlaku (lihat nextDocNumber).
  try {
    return await db.$transaction(async (tx) => {
      const number = await nextDocNumber(tx, tenantId, "SV", () =>
        tx.serviceTicket.findFirst({
          where: { tenantId },
          orderBy: { number: "desc" },
          select: { number: true },
        }),
      );
      // Tanpa pelanggan dipilih → cocokkan No. HP ke member; daftarkan bila diminta.
      let customerId = input.customerId ?? null;
      if (!customerId && input.customerPhone) {
        const m = await matchOrCreateCustomer(tx, tenantId, { name: customerName, phone: input.customerPhone }, input.registerMember);
        customerId = m?.id ?? null;
      }
      const t = await tx.serviceTicket.create({
        data: {
          tenantId,
          number,
          customerId,
          customerName,
          customerPhone: input.customerPhone || null,
          deviceType: input.deviceType,
          deviceBrand: input.deviceBrand || null,
          deviceInfo: input.deviceInfo || null,
          accessories: input.accessories || null,
          complaint: input.complaint,
          technicianId: input.technicianId ?? null,
          technicianName,
          laborCost: input.laborCost,
          total: input.laborCost,
          note: input.note || null,
          createdById: user.id,
          clientOpId: input.clientOpId ?? null,
          ...(input.clientCreatedAt ? { createdAt: new Date(input.clientCreatedAt) } : {}),
        },
        select: { id: true, number: true },
      });
      return { ...t, duplicate: false };
    });
  } catch (e) {
    if (input.clientOpId && (e as { code?: string })?.code === "P2002") {
      const existing = await db.serviceTicket.findFirst({
        where: { tenantId, clientOpId: input.clientOpId },
        select: { id: true, number: true },
      });
      if (existing) return { ...existing, duplicate: true };
    }
    throw e;
  }
}

/** Hitung ulang partsCost/discount/total/paymentStatus dari item, laborCost & diskon. */
async function recompute(tx: Prisma.TransactionClient, ticketId: string) {
  const t = await tx.serviceTicket.findUnique({
    where: { id: ticketId },
    include: { items: true },
  });
  if (!t) return;
  const partsCost = t.items.reduce((s, i) => s + i.subtotal, 0);
  const gross = t.laborCost + partsCost;
  // Total di-floor ke 0 (jangan negatif) TANPA menulis ulang discount. Menyimpan
  // discount ter-clamp di sini akan MENGHILANGKAN diskon yang sudah diniatkan
  // bila item sempat dikurangi lalu ditambah lagi. Discount dibatasi saat DIISI
  // (updateDiscount) sehingga di sini cukup pakai nilai tersimpan.
  // Potongan dari TUKAR POIN juga mengurangi total (bukan pembayaran).
  const total = Math.max(0, gross - t.discount - t.pointsDiscount);
  const paymentStatus = paymentStatusOf(total, t.paid);
  await tx.serviceTicket.update({
    where: { id: ticketId },
    data: { partsCost, total, paymentStatus },
  });
}

/** Rincian jasa vs sparepart sebuah tiket (dasar poin: jasa × pengali, sparepart × 1). */
function laborAndParts(t: { laborCost: number; items: { subtotal: number; isPart: boolean }[] }) {
  const parts = t.items.reduce((s, i) => s + (i.isPart ? i.subtotal : 0), 0);
  const lines = t.items.reduce((s, i) => s + (i.isPart ? 0 : i.subtotal), 0); // baris jasa/lainnya
  return { labor: t.laborCost + lines, parts };
}

/** Tukar poin pelanggan tiket ini sebagai potongan (maks. sisa tagihan). */
export async function redeemTicketPoints(tenantId: string, ticketId: string, points: number) {
  assertPositiveInt(points, "Jumlah poin");
  return db.$transaction(async (tx) => {
    const t = await tx.serviceTicket.findFirst({
      where: { id: ticketId, tenantId },
      select: { id: true, number: true, customerId: true, total: true, paid: true },
    });
    if (!t) throw new Error("Tiket tidak ditemukan.");
    if (!t.customerId) throw new Error("Tukar poin hanya untuk tiket dengan pelanggan terdaftar.");
    const r = await redeemPointsOnJob(tx, {
      tenantId,
      customerId: t.customerId,
      requested: points,
      outstanding: t.total - t.paid,
      ref: { serviceTicketId: t.id },
      note: `Tukar di servis ${t.number}`,
    });
    await tx.serviceTicket.update({
      where: { id: t.id },
      data: { pointsRedeemed: { increment: r.points }, pointsDiscount: { increment: r.discount } },
    });
    await recompute(tx, t.id);
    return r;
  });
}

/** Batalkan tukar poin pada tiket: poin kembali ke pelanggan, potongan dihapus. */
export async function cancelTicketPoints(tenantId: string, ticketId: string) {
  return db.$transaction(async (tx) => {
    const t = await tx.serviceTicket.findFirst({
      where: { id: ticketId, tenantId },
      select: { id: true, number: true, customerId: true, pointsRedeemed: true },
    });
    if (!t) throw new Error("Tiket tidak ditemukan.");
    if (t.pointsRedeemed <= 0) throw new Error("Tidak ada poin yang ditukar di tiket ini.");
    await refundRedeemedOnJob(tx, {
      tenantId,
      customerId: t.customerId,
      ref: { serviceTicketId: t.id },
      note: `Batal tukar poin servis ${t.number}`,
    });
    await tx.serviceTicket.update({ where: { id: t.id }, data: { pointsRedeemed: 0, pointsDiscount: 0 } });
    await recompute(tx, t.id);
  });
}

async function ensureTicket(tenantId: string, ticketId: string) {
  const t = await db.serviceTicket.findFirst({
    where: { id: ticketId, tenantId },
    select: { id: true, completedAt: true, status: true },
  });
  if (!t) throw new Error("Tiket tidak ditemukan.");
  return t;
}

/** Tambah sparepart dari inventory (kurangi stok + movement). */
export async function addPart(
  tenantId: string,
  userId: string,
  ticketId: string,
  productId: string,
  qty: number,
) {
  assertPositiveInt(qty, "Jumlah");
  await ensureTicket(tenantId, ticketId);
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
      type: "SERVICE_OUT",
      note: `Servis (tiket)`,
      userId,
    });
    await tx.serviceItem.create({
      data: {
        ticketId,
        productId: product.id,
        name: product.name,
        qty,
        price: product.sellPrice,
        // Snapshot modal saat sparepart dipakai — laba tiket lama tidak ikut
        // berubah kalau harga modal produk diperbarui nanti.
        costPrice: product.costPrice,
        subtotal: product.sellPrice * qty,
        isPart: true,
      },
    });
    await recompute(tx, ticketId);
  });
}

/** Tambah baris jasa/non-stok. */
export async function addLine(
  tenantId: string,
  ticketId: string,
  name: string,
  price: number,
  qty: number,
  /** Jasa dari Katalog Jasa (opsional) — dasar pengingat servis berkala. */
  catalogItemId?: string | null,
) {
  if (!name?.trim()) throw new Error("Nama item wajib diisi.");
  assertPositiveInt(qty, "Jumlah");
  assertNonNegativeInt(price, "Harga");
  await ensureTicket(tenantId, ticketId);
  if (catalogItemId) {
    const c = await db.serviceCatalogItem.findFirst({ where: { id: catalogItemId, tenantId }, select: { id: true } });
    if (!c) throw new Error("Jasa katalog tidak ditemukan.");
  }
  return db.$transaction(async (tx) => {
    await tx.serviceItem.create({
      data: { ticketId, name: name.trim(), qty, price, subtotal: price * qty, isPart: false, catalogItemId: catalogItemId || null },
    });
    await recompute(tx, ticketId);
  });
}

/** Hapus item; bila sparepart, kembalikan stok. */
export async function removeItem(tenantId: string, userId: string, ticketId: string, itemId: string) {
  await ensureTicket(tenantId, ticketId);
  return db.$transaction(async (tx) => {
    const item = await tx.serviceItem.findFirst({ where: { id: itemId, ticketId } });
    if (!item) throw new Error("Item tidak ditemukan.");
    if (item.isPart && item.productId) {
      const product = await tx.product.findFirst({
        where: { id: item.productId, tenantId },
        select: { id: true },
      });
      if (product) {
        await moveStock(tx, {
          tenantId,
          productId: product.id,
          delta: item.qty,
          type: "RETURN_IN",
          note: `Batal sparepart servis`,
          userId,
        });
      }
    }
    await tx.serviceItem.delete({ where: { id: item.id } });
    await recompute(tx, ticketId);
  });
}

export async function updateAccessories(tenantId: string, ticketId: string, accessories: string) {
  await ensureTicket(tenantId, ticketId);
  return db.serviceTicket.update({
    where: { id: ticketId },
    data: { accessories: accessories.trim() || null },
  });
}

export async function updateLabor(tenantId: string, ticketId: string, laborCost: number) {
  assertNonNegativeInt(laborCost, "Biaya jasa");
  await ensureTicket(tenantId, ticketId);
  return db.$transaction(async (tx) => {
    await tx.serviceTicket.update({ where: { id: ticketId }, data: { laborCost } });
    await recompute(tx, ticketId);
  });
}

/** Set potongan harga (rupiah). Dibatasi ≤ (jasa+sparepart) saat diisi. */
export async function updateDiscount(tenantId: string, ticketId: string, discount: number) {
  assertNonNegativeInt(discount, "Diskon");
  await ensureTicket(tenantId, ticketId);
  return db.$transaction(async (tx) => {
    const t = await tx.serviceTicket.findUnique({
      where: { id: ticketId },
      select: { laborCost: true, items: { select: { subtotal: true } } },
    });
    if (!t) throw new Error("Tiket tidak ditemukan.");
    const gross = t.laborCost + t.items.reduce((s, i) => s + i.subtotal, 0);
    await tx.serviceTicket.update({ where: { id: ticketId }, data: { discount: Math.min(discount, gross) } });
    await recompute(tx, ticketId);
  });
}

export async function updateStatus(tenantId: string, ticketId: string, status: ServiceStatus, diagnosis?: string) {
  const t = await ensureTicket(tenantId, ticketId);
  // `completedAt` = tanggal PENGAKUAN PENDAPATAN servis (dipakai laporan).
  // - DISERAHKAN: transaksi dengan pelanggan benar-benar tutup di sini (unit
  //   diambil & umumnya dibayar) → catat/perbarui ke saat penyerahan. Ini
  //   memastikan pendapatan muncul pada periode saat diserahkan, walau tiket
  //   ditandai "Selesai" jauh sebelumnya (mis. lintas bulan).
  // - SELESAI (DONE): isi bila belum pernah selesai; jangan geser bila sudah
  //   punya tanggal (mis. sudah pernah diserahkan lalu dikembalikan ke Selesai).
  // - Status lain (dibuka kembali): kosongkan.
  let completedAt: Date | null;
  if (status === "DELIVERED") completedAt = new Date();
  else if (status === "DONE") completedAt = t.completedAt ?? new Date();
  else completedAt = null;
  // Keterangan status melekat pada fase lama → kosongkan saat fase berganti agar
  // pelanggan tak melihat keterangan basi (mis. "menunggu sparepart" saat Selesai).
  const phaseChanged = t.status !== status;
  return db.serviceTicket.update({
    where: { id: ticketId },
    data: {
      status,
      // Keputusan uang tiket batal hanya berlaku selama tiketnya batal.
      ...(status !== "CANCELLED" ? { cancelKeepPaid: false } : {}),
      ...(diagnosis !== undefined ? { diagnosis: diagnosis || null } : {}),
      ...(phaseChanged ? { statusNote: null, statusNoteAt: null } : {}),
      completedAt,
    },
  });
}

export const STATUS_NOTE_MAX = 120;

/** Set/hapus keterangan status bebas (tampil ke pelanggan). Kosong = hapus. */
export async function updateStatusNote(tenantId: string, ticketId: string, note: string) {
  await ensureTicket(tenantId, ticketId);
  const clean = note.trim().replace(/\s+/g, " ");
  if (clean.length > STATUS_NOTE_MAX) {
    throw new Error(`Keterangan status maksimal ${STATUS_NOTE_MAX} karakter.`);
  }
  return db.serviceTicket.update({
    where: { id: ticketId },
    data: clean ? { statusNote: clean, statusNoteAt: new Date() } : { statusNote: null, statusNoteAt: null },
  });
}

const PAYMENT_STALE = "Pembayaran tiket ini baru saja berubah. Muat ulang halaman, lalu periksa sebelum mencatat lagi.";

const TICKET_PAY_SELECT = {
  id: true,
  number: true,
  status: true,
  total: true,
  paid: true,
  cancelKeepPaid: true,
  customerId: true,
  laborCost: true,
  items: { select: { subtotal: true, isPart: true } },
} as const;

type PayTicket = Prisma.ServiceTicketGetPayload<{ select: typeof TICKET_PAY_SELECT }>;

/** Samakan poin tiket dengan uang yang tersisa: beri kekurangannya / tarik kelebihannya. */
async function syncTicketPoints(tx: Prisma.TransactionClient, tenantId: string, t: PayTicket, paid: number) {
  if (!t.customerId) return;
  const cfg = await loadLoyalty(tx, tenantId);
  if (!cfg.started) return;
  const { labor, parts } = laborAndParts(t);
  const target = earnedPointsTarget(
    jobEligibleRupiah({ labor, parts, total: t.total, multiplier: cfg.serviceMultiplier ?? 2 }),
    t.total,
    paid,
  );
  const base = { tenantId, customerId: t.customerId, target, ref: { serviceTicketId: t.id } };
  if (paid > t.paid) await awardPointsUpTo(tx, { ...base, note: `Servis ${t.number}` });
  else await reducePointsTo(tx, { ...base, startAt: cfg.startAt, note: `Koreksi pembayaran servis ${t.number}` });
}

/** Total catatan pembayaran yang berlaku (sumber kebenaran uang di tiket). */
async function ledgerOf(tx: Prisma.TransactionClient, tenantId: string, ticketId: string) {
  const agg = await tx.servicePayment.aggregate({ where: { tenantId, ticketId, voidedAt: null }, _sum: { amount: true } });
  return agg._sum.amount ?? 0;
}

/**
 * KUNCI baris tiket lalu baca isinya. Semua perubahan uang satu tiket antre di sini
 * sampai transaksi sebelumnya selesai, jadi dua klik/dua layar yang bersamaan tak
 * pernah menghitung dari angka lama.
 */
async function lockTicket(tx: Prisma.TransactionClient, tenantId: string, ticketId: string): Promise<PayTicket> {
  const r = await tx.serviceTicket.updateMany({ where: { id: ticketId, tenantId }, data: { updatedAt: new Date() } });
  const t =
    r.count === 1
      ? await tx.serviceTicket.findFirst({ where: { id: ticketId, tenantId }, select: TICKET_PAY_SELECT })
      : null;
  if (!t) throw new Error("Tiket tidak ditemukan.");
  return t;
}

function setPaid(
  tx: Prisma.TransactionClient,
  t: PayTicket,
  paid: number,
  extra: Prisma.ServiceTicketUpdateInput = {},
) {
  return tx.serviceTicket.update({
    where: { id: t.id },
    data: { paid, paymentStatus: paymentStatusOf(t.total, paid), ...extra },
  });
}

/**
 * Batalkan pembayaran yang SALAH CATAT: tak dihitung lagi di tanggal aslinya. Uang di
 * tiket disamakan dengan catatan yang tersisa, jadi sekaligus membereskan catatan ganda.
 */
export async function voidPayment(tenantId: string, userId: string, ticketId: string, paymentId: string, reason: string) {
  return db.$transaction(async (tx) => {
    const t = await lockTicket(tx, tenantId, ticketId);
    const p = await tx.servicePayment.findFirst({ where: { id: paymentId, ticketId: t.id, tenantId, voidedAt: null } });
    if (!p) throw new Error("Pembayaran tidak ditemukan atau sudah dibatalkan.");
    const ledger = await ledgerOf(tx, tenantId, t.id);
    const err = voidError({ amount: p.amount, reason }, ledger);
    if (err) throw new Error(err);
    const paid = ledger - p.amount;
    await setPaid(tx, t, paid);
    await tx.servicePayment.update({
      where: { id: p.id },
      data: { voidedAt: new Date(), voidedById: userId, voidReason: reason.trim() },
    });
    await syncTicketPoints(tx, tenantId, t, paid);
    return { paid };
  });
}

/** Catat pengembalian dana (uang nyata keluar HARI INI) untuk tiket batal / lebih bayar. */
export async function refundPayment(
  tenantId: string,
  userId: string,
  ticketId: string,
  amount: number,
  method: PaymentMethod,
) {
  return db.$transaction(async (tx) => {
    const t = await lockTicket(tx, tenantId, ticketId);
    const issue = paymentIssue({ ...t, ledger: await ledgerOf(tx, tenantId, t.id) });
    if (issue?.kind === "DUPLICATE") throw new Error("Batalkan dulu catatan pembayaran yang ganda.");
    if (!issue) throw new Error("Tidak ada uang yang perlu dikembalikan di tiket ini.");
    const err = refundError(amount, issue.amount);
    if (err) throw new Error(err);
    const paid = t.paid - amount;
    await setPaid(tx, t, paid);
    await tx.servicePayment.create({
      data: { tenantId, ticketId: t.id, amount: -amount, method, note: "Pengembalian dana", createdById: userId },
    });
    await syncTicketPoints(tx, tenantId, t, paid);
    return { paid };
  });
}

/** Putuskan uang tiket BATAL tetap diterima toko (mis. biaya cek), atau cabut keputusan itu. */
export async function setCancelKeepPaid(tenantId: string, ticketId: string, keep: boolean) {
  const r = await db.serviceTicket.updateMany({
    where: { id: ticketId, tenantId, status: "CANCELLED", paid: { gt: 0 } },
    data: { cancelKeepPaid: keep },
  });
  if (r.count !== 1) throw new Error("Hanya untuk tiket batal yang sudah menerima uang.");
}

export interface TicketPaymentIssue extends PaymentIssue {
  id: string;
  number: string;
}

/** Tiket yang uangnya perlu diputuskan (batal / lebih bayar / tercatat ganda). */
export async function listPaymentIssues(tenantId: string): Promise<TicketPaymentIssue[]> {
  const rows = await db.serviceTicket.findMany({
    where: { tenantId, payments: { some: { voidedAt: null } } },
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
  return rows.flatMap((t) => {
    const issue = paymentIssue({ ...t, ledger: t.payments.reduce((s, p) => s + p.amount, 0) });
    return issue ? [{ id: t.id, number: t.number, ...issue }] : [];
  });
}

export async function recordPayment(
  tenantId: string,
  userId: string,
  ticketId: string,
  amount: number,
  method: PaymentMethod,
  /** Uang yang sudah dibayar MENURUT LAYAR kasir — beda dari DB = klik ganda / layar basi. */
  expectedPaid: number,
) {
  assertPositiveInt(amount, "Jumlah pembayaran");
  return db.$transaction(async (tx) => {
    const t = await lockTicket(tx, tenantId, ticketId);
    if (t.paid !== expectedPaid) throw new Error(PAYMENT_STALE);
    const outstanding = t.total - t.paid;
    if (outstanding <= 0) throw new Error("Sudah lunas.");
    if (amount > outstanding) throw new Error(`Maksimal ${outstanding}.`);
    const newPaid = t.paid + amount;
    await setPaid(tx, t, newPaid, {
      paymentMethod: method,
      // Uang yang sengaja diterima SETELAH batal (mis. biaya cek) = keputusan menyimpan.
      ...(t.status === "CANCELLED" && t.paid === 0 ? { cancelKeepPaid: true } : {}),
    });
    // Catat pembayaran ber-tanggal → pendapatan servis diakui pada tanggal ini.
    await tx.servicePayment.create({
      data: { tenantId, ticketId: t.id, amount, method, createdById: userId },
    });
    // Poin servis per PEMBAYARAN (basis kas): jasa × pengali, sparepart × 1.
    await syncTicketPoints(tx, tenantId, t, newPaid);
    return { paid: newPaid, outstanding: t.total - newPaid };
  }).then(async (r) => {
    if (r.outstanding <= 0) await rewardReferralForDoc(tenantId, { serviceTicketId: ticketId });
    return r;
  });
}
