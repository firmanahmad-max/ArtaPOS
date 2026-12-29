"use server";

import { revalidatePath } from "next/cache";
import { revalidateReports } from "@/lib/revalidate";
import { getCurrentUser } from "@/lib/auth/dal";
import { can } from "@/lib/rbac";
import { saleSchema, salePaymentSchema, type SaleInput } from "@/lib/validations/pos";
import { toFieldErrors, type FormState } from "@/lib/form";
import {
  createReturn,
  createSale,
  recordSalePayment,
  refundSalePayment,
  setSaleKeepPaid,
  voidSale,
  voidSalePayment,
} from "@/server/pos/service";
import { checkLicense } from "@/server/license/service";

export interface CheckoutResult {
  ok: boolean;
  message?: string;
  saleId?: string;
  number?: string;
  change?: number;
}

/** Checkout penjualan. Menerima payload keranjang dari klien POS. */
export async function createSaleAction(input: SaleInput): Promise<CheckoutResult> {
  const user = await getCurrentUser();
  if (!can(user.role, "pos.use")) {
    return { ok: false, message: "Anda tidak punya izin melakukan penjualan." };
  }

  const parsed = saleSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Data tidak valid." };
  }

  // Enforcement lisensi/demo.
  const lic = await checkLicense(user.tenantId);
  if (!lic.allowed) return { ok: false, message: lic.reason };

  try {
    const sale = await createSale(
      user.tenantId,
      { id: user.id, name: user.name },
      parsed.data,
    );
    revalidatePath("/inventory");
    revalidatePath("/pos");
    if (parsed.data.consignmentItems.length > 0) {
      revalidatePath("/consignments", "layout");
      revalidatePath("/gallery"); // barang titipan laku → hilang dari galeri
    }
    if (parsed.data.usedItems.length > 0) {
      revalidatePath("/used-items", "layout");
      revalidatePath("/gallery"); // barang bekas laku → hilang dari galeri
    }
    revalidateReports();
    return { ok: true, saleId: sale.id, number: sale.number, change: sale.change };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Checkout gagal." };
  }
}

/** Batalkan (void) transaksi — hanya Owner/Admin. */
export async function voidSaleAction(
  saleId: string,
): Promise<{ ok: boolean; message?: string }> {
  const user = await getCurrentUser();
  if (!can(user.role, "inventory.manage")) {
    return { ok: false, message: "Hanya Admin/Pemilik yang bisa membatalkan transaksi." };
  }
  try {
    const r = await voidSale(user.tenantId, user.id, saleId);
    revalidatePath("/sales");
    revalidatePath(`/sales/${saleId}`);
    revalidatePath("/inventory");
    revalidatePath("/consignments", "layout"); revalidatePath("/gallery"); // barang titipan bisa kembali "Dititipkan"
    revalidatePath("/used-items", "layout"); // barang bekas kembali "Tersedia"
    revalidateReports();
    return { ok: true, message: `Transaksi ${r.number} dibatalkan, stok dikembalikan.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal membatalkan." };
  }
}

/** Retur penjualan sebagian. */
export async function createReturnAction(
  saleId: string,
  lines: { saleItemId: string; qty: number }[],
): Promise<{ ok: boolean; message?: string; number?: string; refund?: number }> {
  const user = await getCurrentUser();
  if (!can(user.role, "inventory.manage")) {
    return { ok: false, message: "Hanya Admin/Pemilik yang bisa memproses retur." };
  }
  try {
    const r = await createReturn(user.tenantId, user.id, saleId, lines);
    revalidatePath(`/sales/${saleId}`);
    revalidatePath("/inventory");
    revalidatePath("/consignments", "layout"); revalidatePath("/gallery");
    revalidatePath("/used-items", "layout");
    revalidateReports();
    return { ok: true, number: r.number, refund: r.refund };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal memproses retur." };
  }
}

/** Halaman yang ikut berubah saat uang piutang berubah (sisa, poin, ringkasan). */
function revalidatePayment(saleId: string) {
  revalidatePath(`/sales/${saleId}`);
  revalidatePath("/receivables");
  revalidatePath("/customers", "layout");
  revalidateReports();
}

/** Koreksi uang khusus Pemilik/Admin (yang boleh melihat Keuangan) — sama dengan servis & Rakit PC. */
async function correctPayment(
  saleId: string,
  fn: (user: { id: string; tenantId: string }) => Promise<string>,
): Promise<{ ok: boolean; message?: string }> {
  const user = await getCurrentUser();
  if (!can(user.role, "pos.use") || !can(user.role, "finance.view")) {
    return { ok: false, message: "Koreksi pembayaran hanya bisa dilakukan Pemilik atau Admin." };
  }
  try {
    const message = await fn(user);
    revalidatePayment(saleId);
    return { ok: true, message };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function voidSalePaymentAction(saleId: string, paymentId: string, reason: string) {
  return correctPayment(saleId, async (u) => {
    await voidSalePayment(u.tenantId, u.id, saleId, paymentId, String(reason ?? ""));
    return "Catatan pembayaran dibatalkan.";
  });
}

export async function refundSalePaymentAction(saleId: string, amount: number, method: string) {
  const m = salePaymentSchema.shape.method.safeParse(method);
  if (!m.success) return { ok: false, message: "Metode pengembalian tidak valid." };
  return correctPayment(saleId, async (u) => {
    await refundSalePayment(u.tenantId, u.id, saleId, amount, m.data);
    return "Pengembalian dana dicatat hari ini.";
  });
}

export async function setSaleKeepPaidAction(saleId: string, keep: boolean) {
  return correctPayment(saleId, async (u) => {
    await setSaleKeepPaid(u.tenantId, saleId, keep === true);
    return keep ? "Dicatat: uang tetap diterima toko." : "Keputusan dicabut.";
  });
}

/** Catat pembayaran piutang penjualan kredit. */
export async function recordSalePaymentAction(
  saleId: string,
  expectedPaid: number,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await getCurrentUser();
  if (!can(user.role, "pos.use")) return { message: "Tidak punya izin." };

  const parsed = salePaymentSchema.safeParse({
    amount: formData.get("amount"),
    method: formData.get("method"),
    note: formData.get("note"),
  });
  if (!parsed.success) return { errors: toFieldErrors(parsed.error) };

  try {
    const r = await recordSalePayment(
      user.tenantId,
      user.id,
      saleId,
      parsed.data.amount,
      parsed.data.method,
      expectedPaid,
      parsed.data.note || undefined,
    );
    revalidatePayment(saleId);
    return {
      ok: true,
      message: r.outstanding > 0 ? `Pembayaran tercatat. Sisa piutang: Rp ${r.outstanding.toLocaleString("id-ID")}.` : "Piutang lunas.",
    };
  } catch (e) {
    return { message: e instanceof Error ? e.message : "Gagal mencatat pembayaran." };
  }
}
