import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clawbackPoints,
  paidAfterVoid,
  paymentIssue,
  paymentStatusOf,
  refundError,
  summarizeServicePayments,
  voidError,
} from "../src/lib/service-payment.ts";

const part = (subtotal: number, costPrice: number) => ({ productId: "p", qty: 1, subtotal, costPrice });
const jasa = (subtotal: number) => ({ productId: null, qty: 1, subtotal, costPrice: 0 });
const ticket = (items: ReturnType<typeof part | typeof jasa>[], total: number, discount = 0) => ({
  total,
  discount,
  pointsDiscount: 0,
  items,
});

test("pendapatan servis dipecah jasa + sparepart dan jumlahnya selalu sama dengan total", () => {
  // SV-00136 Max Computer: SSD 750rb + baterai 550rb + 2 jasa 150rb = 1,6 jt
  const t = ticket([part(750_000, 573_000), part(550_000, 310_000), jasa(150_000), jasa(150_000)], 1_600_000);
  const r = summarizeServicePayments([{ amount: 1_600_000, ticketId: "a", ticket: t }]);
  assert.deepEqual(r, { revenue: 1_600_000, partsRevenue: 1_300_000, laborRevenue: 300_000, cogs: 883_000, count: 1 });
});

test("diskon tiket ditanggung jasa dan sparepart secara proporsional", () => {
  const t = ticket([part(800_000, 500_000), jasa(200_000)], 900_000, 100_000);
  const r = summarizeServicePayments([{ amount: 900_000, ticketId: "a", ticket: t }]);
  assert.equal(r.partsRevenue, 720_000);
  assert.equal(r.laborRevenue, 180_000);
  assert.equal(r.cogs, 500_000);
});

test("DP dan pelunasan satu tiket dihitung satu tiket", () => {
  const t = ticket([jasa(200_000)], 200_000);
  const r = summarizeServicePayments([
    { amount: 50_000, ticketId: "a", ticket: t },
    { amount: 150_000, ticketId: "a", ticket: t },
  ]);
  assert.equal(r.revenue, 200_000);
  assert.equal(r.count, 1);
});

test("pengembalian dana mengurangi pendapatan dan tidak dihitung sebagai tiket dibayar", () => {
  const t = ticket([part(400_000, 300_000), jasa(100_000)], 500_000);
  const r = summarizeServicePayments([{ amount: -500_000, ticketId: "a", ticket: t }]);
  assert.deepEqual(r, { revenue: -500_000, partsRevenue: -400_000, laborRevenue: -100_000, cogs: -300_000, count: 0 });
});

const base = { status: "DELIVERED", total: 500_000, paid: 500_000, ledger: 500_000, cancelKeepPaid: false };

test("tiket lunas normal tidak bermasalah", () => {
  assert.equal(paymentIssue(base), null);
});

test("tiket batal yang uangnya belum diputuskan ditandai sebesar uang diterima", () => {
  assert.deepEqual(paymentIssue({ ...base, status: "CANCELLED", paid: 200_000, ledger: 200_000 }), {
    kind: "CANCELLED",
    amount: 200_000,
  });
});

test("tiket batal yang uangnya diputuskan tetap diterima toko tidak ditandai lagi", () => {
  assert.equal(paymentIssue({ ...base, status: "CANCELLED", cancelKeepPaid: true }), null);
});

test("nilai tiket turun setelah dibayar ditandai lebih bayar", () => {
  assert.deepEqual(paymentIssue({ ...base, total: 350_000 }), { kind: "OVERPAID", amount: 150_000 });
});

test("catatan pembayaran melebihi uang di tiket ditandai ganda", () => {
  assert.deepEqual(paymentIssue({ ...base, ledger: 1_000_000 }), { kind: "DUPLICATE", amount: 500_000 });
});

test("status pembayaran mengikuti uang yang tersisa", () => {
  assert.equal(paymentStatusOf(500, 500), "PAID");
  assert.equal(paymentStatusOf(500, 200), "PARTIAL");
  assert.equal(paymentStatusOf(500, 0), "UNPAID");
  assert.equal(paymentStatusOf(0, 0), "UNPAID");
});

test("pengembalian dana harus rupiah bulat positif dan tak melebihi yang harus dikembalikan", () => {
  assert.equal(refundError(150_000, 150_000), null);
  assert.match(refundError(0, 150_000) ?? "", /lebih dari 0/);
  assert.match(refundError(1.5, 150_000) ?? "", /lebih dari 0/);
  assert.match(refundError(150_001, 150_000) ?? "", /Maksimal/);
});

test("pembatalan pembayaran butuh alasan", () => {
  assert.match(voidError({ reason: "  " }, 0) ?? "", /alasan/i);
  assert.equal(voidError({ reason: "salah nominal" }, 0), null);
});

test("pembayaran yang uangnya sudah dikembalikan tak bisa dibatalkan sebelum pengembaliannya dibatalkan", () => {
  assert.match(voidError({ reason: "salah catat" }, -500) ?? "", /pengembalian/i);
  assert.equal(voidError({ reason: "salah catat" }, 500), null);
});

test("membatalkan satu dari dua catatan ganda tidak mengurangi uang di dokumen", () => {
  assert.equal(paidAfterVoid({ paid: 500, ledger: 1000, amount: 500 }), 500);
});

test("membatalkan pembayaran biasa mengurangi uang di dokumen", () => {
  assert.equal(paidAfterVoid({ paid: 500, ledger: 500, amount: 200 }), 300);
});

test("uang yang belum punya catatan riwayat tidak ikut hilang saat catatan lain dibatalkan", () => {
  assert.equal(paidAfterVoid({ paid: 500, ledger: 300, amount: 300 }), 200);
});

test("poin ditarik sebesar kelebihan atas target baru", () => {
  assert.equal(clawbackPoints({ earned: 500, target: 200, earnedSinceStart: 500, balance: 900 }), 300);
  assert.equal(clawbackPoints({ earned: 200, target: 500, earnedSinceStart: 200, balance: 900 }), 0);
});

test("penarikan poin tak membuat saldo minus dan tak menyentuh poin sebelum reset program", () => {
  assert.equal(clawbackPoints({ earned: 500, target: 0, earnedSinceStart: 500, balance: 120 }), 120);
  assert.equal(clawbackPoints({ earned: 500, target: 0, earnedSinceStart: 0, balance: 900 }), 0);
});
