/**
 * Aturan murni pembayaran servis & Rakit PC (tanpa DB) — dipakai laporan Keuangan,
 * service servis/rakitan & layar koreksi pembayaran. Tested di `tests/service-payment.test.mts`.
 *
 * Dua cara koreksi yang SENGAJA dibedakan:
 * - BATALKAN pembayaran (salah catat): baris ditandai `voidedAt`, tak dihitung lagi
 *   di tanggal ASLINYA — uangnya memang tak pernah ada.
 * - KEMBALIKAN dana (uang nyata keluar): baris baru bernilai NEGATIF bertanggal hari
 *   itu — laporan periode lama tidak berubah.
 */

export interface ServicePaymentRow {
  amount: number;
  ticketId: string;
  ticket: {
    total: number;
    discount: number;
    pointsDiscount: number;
    items: { productId: string | null; qty: number; subtotal: number; costPrice: number }[];
  };
}

export interface ServicePaymentSummary {
  revenue: number;
  /** Bagian dari sparepart (baris yang mengambil stok). */
  partsRevenue: number;
  /** Sisanya: ongkos jasa. Selalu `revenue - partsRevenue` agar kedua baris pas. */
  laborRevenue: number;
  cogs: number;
  /** Jumlah tiket yang membayar (pengembalian dana tidak dihitung). */
  count: number;
}

/** Ringkas pembayaran satu periode (basis kas), HPP & sparepart proporsional thd porsi dibayar. */
export function summarizeServicePayments(rows: ServicePaymentRow[]): ServicePaymentSummary {
  let revenue = 0;
  let partsRevenue = 0;
  let cogs = 0;
  const paidTickets = new Set<string>();
  for (const { amount, ticketId, ticket } of rows) {
    revenue += amount;
    if (amount > 0) paidTickets.add(ticketId);
    let parts = 0;
    let modal = 0;
    for (const i of ticket.items) {
      if (!i.productId) continue; // baris jasa/non-stok: tanpa modal
      parts += i.subtotal;
      modal += i.costPrice * i.qty;
    }
    // Modal thd TOTAL TERDISKON → 100% saat lunas. Bagian sparepart thd NILAI KOTOR →
    // tak pernah melebihi yang ditagih walau ada diskon (potongan poin = diskon).
    const gross = ticket.total + ticket.discount + ticket.pointsDiscount;
    if (ticket.total > 0) cogs += Math.round((modal * amount) / ticket.total);
    if (gross > 0) partsRevenue += Math.round((parts * amount) / gross);
  }
  return { revenue, partsRevenue, laborRevenue: revenue - partsRevenue, cogs, count: paidTickets.size };
}

export type PaymentIssueKind = "DUPLICATE" | "CANCELLED" | "OVERPAID";
export interface PaymentIssue {
  kind: PaymentIssueKind;
  /** Rupiah yang masih terhitung sebagai pendapatan padahal perlu diputuskan. */
  amount: number;
}

/** Uang di tiket yang perlu diputuskan pemilik/admin (null = beres). */
export function paymentIssue(t: {
  status: string;
  total: number;
  paid: number;
  /** Jumlah catatan pembayaran yang berlaku (tidak dibatalkan). */
  ledger: number;
  cancelKeepPaid: boolean;
}): PaymentIssue | null {
  if (t.ledger > t.paid) return { kind: "DUPLICATE", amount: t.ledger - t.paid };
  if (t.status === "CANCELLED") {
    return t.paid > 0 && !t.cancelKeepPaid ? { kind: "CANCELLED", amount: t.paid } : null;
  }
  return t.paid > t.total ? { kind: "OVERPAID", amount: t.paid - t.total } : null;
}

export const PAYMENT_ISSUE_LABEL: Record<PaymentIssueKind, string> = {
  DUPLICATE: "Pembayaran tercatat ganda",
  CANCELLED: "Batal, uang belum diputuskan",
  OVERPAID: "Lebih bayar",
};

export function paymentStatusOf(total: number, paid: number): "PAID" | "PARTIAL" | "UNPAID" {
  if (paid <= 0) return "UNPAID";
  return paid >= total && total > 0 ? "PAID" : "PARTIAL";
}

/** Pesan kesalahan pengembalian dana (null = boleh). `max` = nilai yang perlu dikembalikan. */
export function refundError(amount: number, max: number): string | null {
  if (!Number.isInteger(amount) || amount <= 0) return "Jumlah pengembalian harus lebih dari 0.";
  if (amount > max) return `Maksimal pengembalian Rp ${max.toLocaleString("id-ID")}.`;
  return null;
}

export const VOID_REASON_MAX = 120;

/**
 * Uang di dokumen setelah satu catatan dibatalkan. Memakai yang TERBESAR antara catatan
 * & uang di dokumen: catatan ganda (ledger > paid) dibereskan tanpa mengurangi uang asli,
 * dan uang lama yang belum punya catatan (paid > ledger) tidak ikut hilang.
 */
export function paidAfterVoid(p: { paid: number; ledger: number; amount: number }): number {
  return Math.max(p.paid, p.ledger) - p.amount;
}

/** Pesan kesalahan pembatalan pembayaran (null = boleh). `paidAfter` = hasil `paidAfterVoid`. */
export function voidError(p: { reason: string }, paidAfter: number): string | null {
  const reason = p.reason.trim();
  if (reason.length < 3) return "Isi alasan pembatalan (minimal 3 huruf).";
  if (reason.length > VOID_REASON_MAX) return `Alasan maksimal ${VOID_REASON_MAX} karakter.`;
  if (paidAfter < 0) return "Uang pembayaran ini sudah dikembalikan. Batalkan catatan pengembaliannya dulu.";
  return null;
}

/**
 * Poin yang ditarik saat uang di tiket berkurang: kelebihan atas target baru, dibatasi
 * poin yang didapat SEJAK program (re)mulai — poin sebelum reset sudah dihanguskan —
 * dan saldo pelanggan (tak pernah minus).
 */
export function clawbackPoints(p: { earned: number; target: number; earnedSinceStart: number; balance: number }): number {
  return Math.max(0, Math.min(p.earned - p.target, p.earnedSinceStart, p.balance));
}
