"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ban, Loader2 } from "lucide-react";
import { voidSaleAction } from "@/server/pos/actions";
import { ConfirmButton } from "@/components/ui/confirm-dialog";
import { formatRupiah } from "@/lib/utils";

export function VoidSaleButton({
  saleId,
  number,
  received,
}: {
  saleId: string;
  number: string;
  /** Uang piutang/DP yang sudah diterima (0 = tidak ada). */
  received: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const onConfirm = () => {
    start(async () => {
      const r = await voidSaleAction(saleId);
      if (r.ok) {
        toast.success(`Transaksi ${number} dibatalkan`, { description: "Stok telah dikembalikan." });
        router.refresh();
      } else {
        toast.error("Gagal membatalkan", { description: r.message ?? undefined });
      }
    });
  };

  return (
    <ConfirmButton
      variant="destructive"
      disabled={pending}
      onConfirm={onConfirm}
      destructive
      title={`Batalkan transaksi ${number}?`}
      description={`Stok akan dikembalikan. Tindakan ini tidak bisa diurungkan.${
        received > 0
          ? ` Uang ${formatRupiah(received)} sudah diterima. Setelah batal, putuskan di halaman ini: dikembalikan atau tetap diterima toko.`
          : ""
      }`}
      confirmText="Ya, batalkan"
    >
      {pending ? <Loader2 className="animate-spin" /> : <Ban />} Batalkan Transaksi
    </ConfirmButton>
  );
}
