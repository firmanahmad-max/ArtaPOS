"use client";

import { useState } from "react";
import { AlertTriangle, Undo2 } from "lucide-react";
import {
  refundServicePaymentAction,
  setCancelKeepPaidAction,
  voidServicePaymentAction,
} from "@/server/service-jobs/actions";
import { paymentIssue, VOID_REASON_MAX } from "@/lib/service-payment";
import { formatRupiah } from "@/lib/utils";
import { formatLocalDateTime } from "@/lib/timezone";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export interface TicketPayment {
  id: string;
  amount: number;
  method: string | null;
  createdAt: string;
  voidedAt: string | null;
  voidReason: string | null;
}

const METHOD: Record<string, string> = { CASH: "Tunai", TRANSFER: "Transfer", QRIS: "QRIS", CREDIT: "Kredit/Tempo" };
const when = (iso: string) => formatLocalDateTime(iso, { dateStyle: "medium", timeStyle: "short" });

/**
 * Riwayat pembayaran tiket + koreksinya. "Batalkan" = salah catat (uang tak pernah ada,
 * hilang dari tanggal aslinya); "Kembalikan" = uang nyata keluar hari ini.
 */
export function PaymentCorrections({
  ticket,
  canCorrect,
  pending,
  run,
}: {
  ticket: {
    id: string;
    status: string;
    total: number;
    paid: number;
    cancelKeepPaid: boolean;
    payments: TicketPayment[];
  };
  canCorrect: boolean;
  pending: boolean;
  run: (fn: () => Promise<{ ok: boolean; message?: string }>) => void;
}) {
  const [voiding, setVoiding] = useState<TicketPayment | null>(null);
  const [reason, setReason] = useState("");
  const [refunding, setRefunding] = useState(false);
  const [refundInput, setRefundInput] = useState<number | null>(null);
  const [method, setMethod] = useState("CASH");

  const ledger = ticket.payments.reduce((s, p) => s + (p.voidedAt ? 0 : p.amount), 0);
  const issue = paymentIssue({ ...ticket, ledger });
  const amount = refundInput ?? issue?.amount ?? 0;

  if (ticket.payments.length === 0) return null;

  return (
    <div className="space-y-3 border-t pt-3">
      {issue && (
        <div className="space-y-3 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3">
          <p className="flex gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
            <span>
              {issue.kind === "CANCELLED" && (
                <>Tiket ini batal, tapi uang <b>{formatRupiah(issue.amount)}</b> sudah diterima dan masih terhitung sebagai pendapatan.</>
              )}
              {issue.kind === "OVERPAID" && (
                <>Uang diterima lebih <b>{formatRupiah(issue.amount)}</b> dari total tiket dan masih terhitung sebagai pendapatan.</>
              )}
              {issue.kind === "DUPLICATE" && (
                <>Catatan pembayaran lebih <b>{formatRupiah(issue.amount)}</b> dari uang yang tercatat di tiket. Batalkan catatan yang ganda di bawah.</>
              )}
            </span>
          </p>
          {!canCorrect ? (
            <p className="text-xs text-muted-foreground">Minta Pemilik atau Admin untuk memutuskannya.</p>
          ) : (
            issue.kind !== "DUPLICATE" && (
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
                <div className="flex flex-col gap-1">
                  <label htmlFor="refund-amount" className="text-xs text-muted-foreground">Dikembalikan ke pelanggan</label>
                  <Input
                    id="refund-amount"
                    type="number"
                    min="1"
                    max={issue.amount}
                    value={amount || ""}
                    onChange={(e) => setRefundInput(Math.max(0, Number(e.target.value)))}
                    className="h-9 sm:w-36"
                  />
                </div>
                <Select value={method} onChange={(e) => setMethod(e.target.value)} className="h-9 sm:w-32" aria-label="Metode pengembalian">
                  <option value="CASH">Tunai</option>
                  <option value="TRANSFER">Transfer</option>
                  <option value="QRIS">QRIS</option>
                </Select>
                <Button size="sm" className="h-9" disabled={pending || amount <= 0 || amount > issue.amount} onClick={() => setRefunding(true)}>
                  <Undo2 /> Catat pengembalian
                </Button>
                {issue.kind === "CANCELLED" && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9"
                    disabled={pending}
                    onClick={() => run(() => setCancelKeepPaidAction(ticket.id, true))}
                  >
                    Uang tetap diterima toko
                  </Button>
                )}
              </div>
            )
          )}
        </div>
      )}

      {ticket.status === "CANCELLED" && ticket.cancelKeepPaid && ticket.paid > 0 && (
        <p className="text-xs text-muted-foreground">
          Uang {formatRupiah(ticket.paid)} ditetapkan tetap diterima toko.{" "}
          {canCorrect && (
            <button
              type="button"
              className="underline underline-offset-2 hover:text-foreground"
              disabled={pending}
              onClick={() => run(() => setCancelKeepPaidAction(ticket.id, false))}
            >
              Ubah keputusan
            </button>
          )}
        </p>
      )}

      <div>
        <p className="mb-1 text-xs font-medium">Riwayat pembayaran</p>
        <ul className="divide-y">
          {ticket.payments.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-1.5">
              <div className={p.voidedAt ? "min-w-0 text-muted-foreground" : "min-w-0"}>
                <p className={p.voidedAt ? "line-through" : undefined}>
                  {p.amount < 0 ? "Pengembalian dana" : "Pembayaran"}
                  {p.method ? ` · ${METHOD[p.method] ?? p.method}` : ""}
                </p>
                <p className="break-words text-xs text-muted-foreground">
                  {when(p.createdAt)}
                  {p.voidedAt && ` · dibatalkan ${when(p.voidedAt)}: ${p.voidReason ?? "-"}`}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <span className={`font-mono tabular-nums ${p.voidedAt ? "text-muted-foreground line-through" : p.amount < 0 ? "text-destructive" : ""}`}>
                  {formatRupiah(p.amount)}
                </span>
                {canCorrect && !p.voidedAt && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 text-destructive"
                    disabled={pending}
                    onClick={() => {
                      setReason("");
                      setVoiding(p);
                    }}
                  >
                    Batalkan
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>

      <ConfirmDialog
        open={voiding !== null}
        onOpenChange={(o) => !o && setVoiding(null)}
        title={voiding && voiding.amount < 0 ? "Batalkan catatan pengembalian?" : "Batalkan catatan pembayaran?"}
        description={
          voiding
            ? `${formatRupiah(voiding.amount)} pada ${when(voiding.createdAt)} tidak dihitung lagi, dan laporan tanggal itu ikut terkoreksi. Pakai ini hanya untuk salah catat.`
            : undefined
        }
        confirmText="Ya, batalkan"
        cancelText="Tutup"
        destructive
        autoFocusConfirm={false}
        onConfirm={() => {
          const p = voiding;
          if (p) run(() => voidServicePaymentAction(ticket.id, p.id, reason));
        }}
      >
        <label htmlFor="void-reason" className="text-xs text-muted-foreground">Alasan (wajib)</label>
        <Input
          id="void-reason"
          value={reason}
          maxLength={VOID_REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
          placeholder="mis. salah nominal"
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={refunding}
        onOpenChange={setRefunding}
        title={`Catat pengembalian ${formatRupiah(amount)}?`}
        description="Pastikan uangnya sudah Anda serahkan ke pelanggan. Pengembalian mengurangi pendapatan hari ini; laporan sebelumnya tidak berubah."
        confirmText="Ya, catat"
        onConfirm={() => {
          run(() => refundServicePaymentAction(ticket.id, amount, method));
          setRefundInput(null);
        }}
      />
    </div>
  );
}
