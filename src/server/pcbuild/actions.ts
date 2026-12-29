"use server";

import { revalidatePath } from "next/cache";
import { revalidateReports } from "@/lib/revalidate";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/dal";
import { can } from "@/lib/rbac";
import { toFieldErrors, type FormState } from "@/lib/form";
import { pcBuildSchema } from "@/lib/validations/pcbuild";
import type { BuildStatus } from "@/generated/prisma/enums";
import * as svc from "@/server/pcbuild/service";

const NO_PERM = "Anda tidak punya izin mengelola rakit PC.";
type Result = { ok: boolean; message?: string };

async function ctx() {
  const user = await getCurrentUser();
  return { user, allowed: can(user.role, "pcbuild.manage") };
}

export async function createBuildAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { user, allowed } = await ctx();
  if (!allowed) return { message: NO_PERM };
  const parsed = pcBuildSchema.safeParse({
    name: formData.get("name"),
    customerId: formData.get("customerId") || undefined,
    customerName: formData.get("customerName") || undefined,
    buildFee: formData.get("buildFee") ?? 0,
    note: formData.get("note") || undefined,
    customerPhone: formData.get("customerPhone") || undefined,
    registerMember: formData.get("registerMember") === "on",
  });
  if (!parsed.success) return { errors: toFieldErrors(parsed.error) };
  let id: string;
  try {
    const b = await svc.createBuild(user.tenantId, { id: user.id, name: user.name }, parsed.data);
    id = b.id;
  } catch (e) {
    return { message: e instanceof Error ? e.message : "Gagal membuat rakitan." };
  }
  revalidatePath("/pc-build");
  redirect(`/pc-build/${id}`);
}

export async function addComponentAction(buildId: string, productId: string, qty: number): Promise<Result> {
  const { user, allowed } = await ctx();
  if (!allowed) return { ok: false, message: NO_PERM };
  try {
    await svc.addComponent(user.tenantId, user.id, buildId, productId, qty);
    revalidatePath(`/pc-build/${buildId}`);
    revalidatePath("/inventory");
    revalidateReports();
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

/** Tambah komponen dari Barang Bekas / Titip Jual. */
export async function addUnitComponentAction(buildId: string, kind: string, unitId: string): Promise<Result> {
  const { user, allowed } = await ctx();
  if (!allowed) return { ok: false, message: NO_PERM };
  if (kind !== "used" && kind !== "consignment") return { ok: false, message: "Jenis barang tidak valid." };
  try {
    await svc.addUnitComponent(user.tenantId, buildId, kind, unitId);
    refreshUnits(buildId);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

/** Barang bekas/titipan ikut berubah status saat dipakai/dilepas dari rakitan. */
function refreshUnits(buildId: string) {
  revalidatePath(`/pc-build/${buildId}`);
  revalidatePath("/used-items", "layout");
  revalidatePath("/consignments", "layout");
  revalidatePath("/gallery");
  revalidatePath("/pos");
  revalidateReports();
}

export async function removeComponentAction(buildId: string, itemId: string): Promise<Result> {
  const { user, allowed } = await ctx();
  if (!allowed) return { ok: false, message: NO_PERM };
  try {
    await svc.removeComponent(user.tenantId, user.id, buildId, itemId);
    revalidatePath("/inventory");
    refreshUnits(buildId);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function updateBuildFeeAction(buildId: string, buildFee: number): Promise<Result> {
  const { user, allowed } = await ctx();
  if (!allowed) return { ok: false, message: NO_PERM };
  try {
    await svc.updateBuildFee(user.tenantId, buildId, buildFee);
    revalidatePath(`/pc-build/${buildId}`);
    revalidateReports();
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function updateBuildDiscountAction(buildId: string, discount: number): Promise<Result> {
  const { user, allowed } = await ctx();
  if (!allowed) return { ok: false, message: NO_PERM };
  try {
    await svc.updateDiscount(user.tenantId, buildId, discount);
    revalidatePath(`/pc-build/${buildId}`);
    revalidateReports();
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function updateBuildStatusAction(buildId: string, status: BuildStatus): Promise<Result> {
  const { user, allowed } = await ctx();
  if (!allowed) return { ok: false, message: NO_PERM };
  try {
    await svc.updateStatus(user.tenantId, buildId, status);
    revalidatePath(`/pc-build/${buildId}`);
    revalidatePath("/pc-build");
    revalidateReports();
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

const PAYMENT_METHODS = ["CASH", "TRANSFER", "QRIS"] as const;
type PaymentMethodVal = (typeof PAYMENT_METHODS)[number];
const isMethod = (m: string): m is PaymentMethodVal => PAYMENT_METHODS.includes(m as PaymentMethodVal);

export async function recordBuildPaymentAction(
  buildId: string,
  amount: number,
  expectedPaid: number,
  method: string,
): Promise<Result> {
  const { user, allowed } = await ctx();
  if (!allowed) return { ok: false, message: NO_PERM };
  if (!isMethod(method)) return { ok: false, message: "Metode pembayaran tidak valid." };
  try {
    const r = await svc.recordPayment(user.tenantId, user.id, buildId, amount, method, expectedPaid);
    revalidatePath(`/pc-build/${buildId}`);
    revalidateReports();
    return { ok: true, message: r.outstanding > 0 ? `Sisa: Rp ${r.outstanding.toLocaleString("id-ID")}` : "Lunas." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

/** Koreksi uang khusus Pemilik/Admin (yang boleh melihat Keuangan) — sama dengan servis. */
async function correctPayment(
  buildId: string,
  fn: (user: { id: string; tenantId: string }) => Promise<string>,
): Promise<Result> {
  const { user, allowed } = await ctx();
  if (!allowed || !can(user.role, "finance.view")) {
    return { ok: false, message: "Koreksi pembayaran hanya bisa dilakukan Pemilik atau Admin." };
  }
  try {
    const message = await fn(user);
    revalidatePath(`/pc-build/${buildId}`);
    revalidatePath("/pc-build");
    revalidatePath("/customers", "layout"); // poin bisa ikut berubah
    revalidateReports();
    return { ok: true, message };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function voidBuildPaymentAction(buildId: string, paymentId: string, reason: string): Promise<Result> {
  return correctPayment(buildId, async (u) => {
    await svc.voidPayment(u.tenantId, u.id, buildId, paymentId, String(reason ?? ""));
    return "Catatan pembayaran dibatalkan.";
  });
}

export async function refundBuildPaymentAction(buildId: string, amount: number, method: string): Promise<Result> {
  if (!isMethod(method)) return { ok: false, message: "Metode pengembalian tidak valid." };
  return correctPayment(buildId, async (u) => {
    await svc.refundPayment(u.tenantId, u.id, buildId, amount, method);
    return "Pengembalian dana dicatat hari ini.";
  });
}

export async function setBuildCancelKeepPaidAction(buildId: string, keep: boolean): Promise<Result> {
  return correctPayment(buildId, async (u) => {
    await svc.setCancelKeepPaid(u.tenantId, buildId, keep === true);
    return keep ? "Dicatat: uang tetap diterima toko." : "Keputusan dicabut.";
  });
}

/** Tukar poin pelanggan rakitan ini sebagai potongan. */
export async function redeemBuildPointsAction(buildId: string, points: number): Promise<Result> {
  const { user, allowed } = await ctx();
  if (!allowed) return { ok: false, message: NO_PERM };
  try {
    const r = await svc.redeemBuildPoints(user.tenantId, buildId, points);
    revalidatePath(`/pc-build/${buildId}`);
    revalidatePath("/customers", "layout");
    revalidateReports();
    return { ok: true, message: `${r.points.toLocaleString("id-ID")} poin ditukar (potongan Rp ${r.discount.toLocaleString("id-ID")}).` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal menukar poin." };
  }
}

/** Batalkan tukar poin pada rakitan (poin kembali ke pelanggan). */
export async function cancelBuildPointsAction(buildId: string): Promise<Result> {
  const { user, allowed } = await ctx();
  if (!allowed) return { ok: false, message: NO_PERM };
  try {
    await svc.cancelBuildPoints(user.tenantId, buildId);
    revalidatePath(`/pc-build/${buildId}`);
    revalidatePath("/customers", "layout");
    revalidateReports();
    return { ok: true, message: "Tukar poin dibatalkan, poin dikembalikan ke pelanggan." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}
