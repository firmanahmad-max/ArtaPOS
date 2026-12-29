"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { revalidateReports } from "@/lib/revalidate";
import { getCurrentUser } from "@/lib/auth/dal";
import { can } from "@/lib/rbac";
import { toFieldErrors, type FormState } from "@/lib/form";
import { serviceTicketSchema } from "@/lib/validations/service";
import type { ServiceStatus } from "@/generated/prisma/enums";
import * as svc from "@/server/service-jobs/service";
import { linkTicketCustomer } from "@/server/customers/service";

const NO_PERM = "Anda tidak punya izin mengelola servis.";
type Result = { ok: boolean; message?: string };

async function guard(): Promise<{ id: string; name: string } | null> {
  const user = await getCurrentUser();
  if (!can(user.role, "service.manage")) return null;
  return { id: user.id, name: user.name };
}

export async function createTicketAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const u = await guard();
  if (!u) return { message: NO_PERM };

  const parsed = serviceTicketSchema.safeParse({
    customerId: formData.get("customerId") || undefined,
    customerName: formData.get("customerName"),
    customerPhone: formData.get("customerPhone") || undefined,
    deviceType: formData.get("deviceType"),
    deviceBrand: formData.get("deviceBrand") || undefined,
    deviceInfo: formData.get("deviceInfo") || undefined,
    accessories: formData.get("accessories") || undefined,
    complaint: formData.get("complaint"),
    technicianId: formData.get("technicianId") || undefined,
    laborCost: formData.get("laborCost") ?? 0,
    note: formData.get("note") || undefined,
    registerMember: formData.get("registerMember") === "on",
  });
  if (!parsed.success) return { errors: toFieldErrors(parsed.error) };

  let id: string;
  const userCtx = await getCurrentUser();
  try {
    const t = await svc.createTicket(userCtx.tenantId, u, parsed.data);
    id = t.id;
  } catch (e) {
    return { message: e instanceof Error ? e.message : "Gagal membuat tiket." };
  }
  revalidatePath("/service");
  redirect(`/service/${id}`);
}

export async function addPartAction(ticketId: string, productId: string, qty: number): Promise<Result> {
  const u = await guard();
  if (!u) return { ok: false, message: NO_PERM };
  const user = await getCurrentUser();
  try {
    await svc.addPart(user.tenantId, u.id, ticketId, productId, qty);
    revalidatePath(`/service/${ticketId}`);
    revalidatePath("/inventory");
    revalidateReports();
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function addLineAction(
  ticketId: string,
  name: string,
  price: number,
  qty: number,
  catalogItemId?: string | null,
): Promise<Result> {
  const u = await guard();
  if (!u) return { ok: false, message: NO_PERM };
  const user = await getCurrentUser();
  try {
    await svc.addLine(user.tenantId, ticketId, name, price, qty, catalogItemId);
    revalidatePath(`/service/${ticketId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function removeItemAction(ticketId: string, itemId: string): Promise<Result> {
  const u = await guard();
  if (!u) return { ok: false, message: NO_PERM };
  const user = await getCurrentUser();
  try {
    await svc.removeItem(user.tenantId, u.id, ticketId, itemId);
    revalidatePath(`/service/${ticketId}`);
    revalidatePath("/inventory");
    revalidateReports();
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function updateAccessoriesAction(ticketId: string, accessories: string): Promise<Result> {
  const u = await guard();
  if (!u) return { ok: false, message: NO_PERM };
  if (accessories.length > 300) return { ok: false, message: "Kelengkapan maksimal 300 karakter." };
  const user = await getCurrentUser();
  try {
    await svc.updateAccessories(user.tenantId, ticketId, accessories);
    revalidatePath(`/service/${ticketId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function updateLaborAction(ticketId: string, laborCost: number): Promise<Result> {
  const u = await guard();
  if (!u) return { ok: false, message: NO_PERM };
  const user = await getCurrentUser();
  try {
    await svc.updateLabor(user.tenantId, ticketId, laborCost);
    revalidatePath(`/service/${ticketId}`);
    revalidateReports();
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function updateServiceDiscountAction(ticketId: string, discount: number): Promise<Result> {
  const u = await guard();
  if (!u) return { ok: false, message: NO_PERM };
  const user = await getCurrentUser();
  try {
    await svc.updateDiscount(user.tenantId, ticketId, discount);
    revalidatePath(`/service/${ticketId}`);
    revalidateReports();
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function updateStatusAction(
  ticketId: string,
  status: ServiceStatus,
  diagnosis?: string,
): Promise<Result> {
  const u = await guard();
  if (!u) return { ok: false, message: NO_PERM };
  const user = await getCurrentUser();
  try {
    await svc.updateStatus(user.tenantId, ticketId, status, diagnosis);
    revalidatePath(`/service/${ticketId}`);
    revalidatePath("/service");
    revalidateReports();
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function updateStatusNoteAction(ticketId: string, note: string): Promise<Result> {
  const u = await guard();
  if (!u) return { ok: false, message: NO_PERM };
  const user = await getCurrentUser();
  try {
    await svc.updateStatusNote(user.tenantId, ticketId, String(note ?? ""));
    revalidatePath(`/service/${ticketId}`);
    revalidatePath("/service");
    return { ok: true, message: note.trim() ? "Keterangan status disimpan." : "Keterangan status dihapus." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function addServicePhotoAction(ticketId: string, dataUrl: string, caption: string): Promise<Result> {
  const u = await guard();
  if (!u) return { ok: false, message: NO_PERM };
  const user = await getCurrentUser();
  try {
    await svc.addServicePhoto(user.tenantId, u.id, ticketId, dataUrl, caption || undefined);
    revalidatePath(`/service/${ticketId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function removeServicePhotoAction(ticketId: string, photoId: string): Promise<Result> {
  const u = await guard();
  if (!u) return { ok: false, message: NO_PERM };
  const user = await getCurrentUser();
  try {
    await svc.removeServicePhoto(user.tenantId, ticketId, photoId);
    revalidatePath(`/service/${ticketId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

const PAYMENT_METHODS = ["CASH", "TRANSFER", "QRIS", "CREDIT"] as const;
type PaymentMethodVal = (typeof PAYMENT_METHODS)[number];

export async function recordServicePaymentAction(
  ticketId: string,
  amount: number,
  method: string,
  expectedPaid: number,
): Promise<Result> {
  const u = await guard();
  if (!u) return { ok: false, message: NO_PERM };
  if (!PAYMENT_METHODS.includes(method as PaymentMethodVal)) {
    return { ok: false, message: "Metode pembayaran tidak valid." };
  }
  const user = await getCurrentUser();
  try {
    const r = await svc.recordPayment(user.tenantId, user.id, ticketId, amount, method as PaymentMethodVal, expectedPaid);
    revalidatePath(`/service/${ticketId}`);
    revalidateReports();
    return { ok: true, message: r.outstanding > 0 ? `Sisa: Rp ${r.outstanding.toLocaleString("id-ID")}` : "Lunas." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

/** Koreksi uang mengubah laporan → khusus yang boleh melihat Keuangan (Pemilik/Admin). */
async function correctPayment(
  ticketId: string,
  fn: (user: { id: string; tenantId: string }) => Promise<string>,
): Promise<Result> {
  const user = await getCurrentUser();
  if (!can(user.role, "service.manage") || !can(user.role, "finance.view")) {
    return { ok: false, message: "Koreksi pembayaran hanya bisa dilakukan Pemilik atau Admin." };
  }
  try {
    const message = await fn(user);
    revalidatePath(`/service/${ticketId}`);
    revalidatePath("/service");
    revalidatePath("/customers", "layout"); // poin bisa ikut berubah
    revalidateReports();
    return { ok: true, message };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function voidServicePaymentAction(ticketId: string, paymentId: string, reason: string): Promise<Result> {
  return correctPayment(ticketId, async (u) => {
    await svc.voidPayment(u.tenantId, u.id, ticketId, paymentId, String(reason ?? ""));
    return "Catatan pembayaran dibatalkan.";
  });
}

export async function refundServicePaymentAction(ticketId: string, amount: number, method: string): Promise<Result> {
  if (!PAYMENT_METHODS.includes(method as PaymentMethodVal) || method === "CREDIT") {
    return { ok: false, message: "Metode pengembalian tidak valid." };
  }
  return correctPayment(ticketId, async (u) => {
    await svc.refundPayment(u.tenantId, u.id, ticketId, amount, method as PaymentMethodVal);
    return "Pengembalian dana dicatat hari ini.";
  });
}

export async function setCancelKeepPaidAction(ticketId: string, keep: boolean): Promise<Result> {
  return correctPayment(ticketId, async (u) => {
    await svc.setCancelKeepPaid(u.tenantId, ticketId, keep === true);
    return keep ? "Dicatat: uang tetap diterima toko." : "Keputusan dicabut.";
  });
}

/** Tukar poin pelanggan tiket ini sebagai potongan. */
export async function redeemTicketPointsAction(ticketId: string, points: number): Promise<Result> {
  const u = await guard();
  if (!u) return { ok: false, message: NO_PERM };
  const user = await getCurrentUser();
  try {
    const r = await svc.redeemTicketPoints(user.tenantId, ticketId, points);
    revalidatePath(`/service/${ticketId}`);
    revalidatePath("/customers", "layout");
    revalidateReports();
    return { ok: true, message: `${r.points.toLocaleString("id-ID")} poin ditukar (potongan Rp ${r.discount.toLocaleString("id-ID")}).` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal menukar poin." };
  }
}

/** Batalkan tukar poin pada tiket (poin kembali ke pelanggan). */
export async function cancelTicketPointsAction(ticketId: string): Promise<Result> {
  const u = await guard();
  if (!u) return { ok: false, message: NO_PERM };
  const user = await getCurrentUser();
  try {
    await svc.cancelTicketPoints(user.tenantId, ticketId);
    revalidatePath(`/service/${ticketId}`);
    revalidatePath("/customers", "layout");
    revalidateReports();
    return { ok: true, message: "Tukar poin dibatalkan, poin dikembalikan ke pelanggan." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

/** Tautkan tiket ke pelanggan terdaftar (cocok No. HP) atau daftarkan sebagai member. */
export async function linkTicketCustomerAction(ticketId: string): Promise<Result> {
  const u = await guard();
  if (!u) return { ok: false, message: NO_PERM };
  const user = await getCurrentUser();
  try {
    const c = await linkTicketCustomer(user.tenantId, ticketId);
    revalidatePath(`/service/${ticketId}`);
    revalidatePath("/customers", "layout");
    revalidatePath("/service/reminders");
    return { ok: true, message: c.created ? `Member baru "${c.name}" didaftarkan & ditautkan.` : `Ditautkan ke ${c.name}.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal menautkan." };
  }
}
