"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { refundSalePaymentAction, setSaleKeepPaidAction, voidSalePaymentAction } from "@/server/pos/actions";
import { PaymentCorrections, type PaymentRow } from "@/components/payments/payment-corrections";

const CORRECTIONS = {
  void: voidSalePaymentAction,
  refund: refundSalePaymentAction,
  keep: setSaleKeepPaidAction,
};

/** Riwayat pembayaran penjualan kredit + koreksinya (Pemilik/Admin). */
export function SalePayments({
  sale,
  canCorrect,
}: {
  sale: {
    id: string;
    status: string;
    total: number;
    paid: number;
    cancelKeepPaid: boolean;
    payments: PaymentRow[];
  };
  canCorrect: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function run(fn: () => Promise<{ ok: boolean; message?: string }>) {
    setMsg(null);
    start(async () => {
      const r = await fn();
      if (r.ok) router.refresh();
      if (r.message) setMsg({ ok: r.ok, text: r.message });
    });
  }

  return (
    <div className="space-y-3 text-sm">
      <PaymentCorrections kind="sale" doc={sale} actions={CORRECTIONS} canCorrect={canCorrect} pending={pending} run={run} />
      {msg && <p className={msg.ok ? "text-success" : "text-destructive"}>{msg.text}</p>}
    </div>
  );
}
