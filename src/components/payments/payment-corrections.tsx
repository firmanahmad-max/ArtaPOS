"use client";

import { useState } from "react";
import { AlertTriangle, Undo2 } from "lucide-react";
import { paymentIssue, VOID_REASON_MAX } from "@/lib/service-payment";
import { formatRupiah } from "@/lib/utils";
import { formatLocalDateTime } from "@/lib/timezone";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export interface PaymentRow {
  id: string;
  amount: number;
  method: string | null;
  note: string | null;
  createdAt: string;
  voidedAt: string | null;
  voidReason: string | null;
}

const METHOD: Record<string, string> = { CASH: "Tunai", TRANSFER: "Transfer", QRIS: "QRIS", CREDIT: "Kredit/Tempo" };
const when = (iso: string) => formatLocalDateTime(iso, { dateStyle: "medium", timeStyle: "short" });

type Result = Promise<{ ok: boolean; message?: string }>;

/** Server action koreksi milik modul pemakai (servis / Rakit PC / piutang kasir). */
export interface PaymentCorrectionActions {
  void: (docId: string, paymentId: string, reason: string) => Result;
  refund: (docId: string, amount: number, method: string) => Result;
  keep: (docId: string, keep: boolean) => Result;
}

/**
 * Dampak ke laporan BERBEDA: servis diakui per pembayaran (basis kas); Rakit PC diakui
 * dari total saat selesai & penjualan kasir dari total saat transaksi — koreksi uangnya tak mengubah laporan Keuangan.
 */
const COPY = {
  service: {
    cancelled: "Tiket ini batal, tapi uangnya sudah diterima dan masih terhitung sebagai pendapatan:",
    overpaid: "Uang diterima melebihi total tiket dan masih terhitung sebagai pendapatan:",
    voidEffect: "tidak dihitung lagi, dan laporan tanggal itu ikut terkoreksi.",
    refundEffect: "Pengembalian mengurangi pendapatan hari ini; laporan sebelumnya tidak berubah.",
    keptEffect: "",
  },
  build: {
    cancelled: "Rakitan ini batal, tapi uangnya sudah diterima. Putuskan dikembalikan atau tetap diterima toko (mis. DP hangus):",
    overpaid: "Uang diterima melebihi total rakitan:",
    voidEffect: "tidak dihitung lagi sebagai uang masuk rakitan ini.",
    refundEffect: "Laporan Keuangan tidak berubah, karena rakitan dihitung dari totalnya saat selesai.",
    keptEffect: " Laporan Keuangan tidak menghitungnya sebagai pendapatan.",
  },
  sale: {
    cancelled: "Penjualan ini dibatalkan, tapi uangnya sudah diterima. Putuskan dikembalikan atau tetap diterima toko (mis. DP hangus):",
    overpaid: "Uang diterima melebihi total penjualan:",
    voidEffect: "tidak dihitung lagi sebagai pembayaran penjualan ini.",
    refundEffect: "Laporan Keuangan tidak berubah, karena penjualan yang dibatalkan memang tidak dihitung.",
    keptEffect: " Laporan Keuangan tidak menghitungnya sebagai pendapatan.",
  },
} as const;

/**
 * Riwayat pembayaran dokumen + koreksinya. "Batalkan" = salah catat (uang tak pernah
 * ada); "Kembalikan" = uang nyata keluar hari ini.
 */
export function PaymentCorrections({
  kind,
  doc,
  actions,
  canCorrect,
  pending,
  run,
}: {
  kind: keyof typeof COPY;
  doc: {
    id: string;
    status: string;
    total: number;
    paid: number;
    cancelKeepPaid: boolean;
    payments: PaymentRow[];
  };
  actions: PaymentCorrectionActions;
  canCorrect: boolean;
  pending: boolean;
  run: (fn: () => Result) => void;
}) {
  const [voiding, setVoiding] = useState<PaymentRow | null>(null);
  const [reason, setReason] = useState("");
  const [refunding, setRefunding] = useState(false);
  const [refundInput, setRefundInput] = useState<number | null>(null);
  const [method, setMethod] = useState("CASH");

  const text = COPY[kind];
  const ledger = doc.payments.reduce((s, p) => s + (p.voidedAt ? 0 : p.amount), 0);
  const issue = paymentIssue({ ...doc, ledger });
  const amount = refundInput ?? issue?.amount ?? 0;

  if (doc.payments.length === 0 && !issue) return null;

  return (
    <div className="space-y-3 border-t pt-3">
      {issue && (
        <div className="space-y-3 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3">
          <p className="flex gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
            <span>
              {issue.kind === "CANCELLED" && (
                <>{text.cancelled} <b>{formatRupiah(issue.amount)}</b></>
              )}
              {issue.kind === "OVERPAID" && (
                <>{text.overpaid} lebih <b>{formatRupiah(issue.amount)}</b></>
              )}
              {issue.kind === "DUPLICATE" && (
                <>Catatan pembayaran lebih <b>{formatRupiah(issue.amount)}</b> dari angka Dibayar. Batalkan catatan yang ganda di bawah.</>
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
                    onClick={() => run(() => actions.keep(doc.id, true))}
                  >
                    Uang tetap diterima toko
                  </Button>
                )}
              </div>
            )
          )}
        </div>
      )}

      {doc.status === "CANCELLED" && doc.cancelKeepPaid && doc.paid > 0 && (
        <p className="text-xs text-muted-foreground">
          Uang {formatRupiah(doc.paid)} ditetapkan tetap diterima toko.{text.keptEffect}{" "}
          {canCorrect && (
            <button
              type="button"
              className="underline underline-offset-2 hover:text-foreground"
              disabled={pending}
              onClick={() => run(() => actions.keep(doc.id, false))}
            >
              Ubah keputusan
            </button>
          )}
        </p>
      )}

      <div>
        <p className="mb-1 text-xs font-medium">Riwayat pembayaran</p>
        <ul className="divide-y">
          {doc.payments.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-1.5">
              <div className={p.voidedAt ? "min-w-0 text-muted-foreground" : "min-w-0"}>
                <p className={p.voidedAt ? "line-through" : undefined}>
                  {p.amount < 0 ? "Pengembalian dana" : "Pembayaran"}
                  {p.method ? ` · ${METHOD[p.method] ?? p.method}` : ""}
                </p>
                <p className="break-words text-xs text-muted-foreground">
                  {when(p.createdAt)}
                  {p.note && p.amount > 0 && ` · ${p.note}`}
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
        {doc.paid > ledger && (
          <p className="text-xs text-muted-foreground">
            {formatRupiah(doc.paid - ledger)} diterima sebelum riwayat pembayaran tersedia.
          </p>
        )}
      </div>

      <ConfirmDialog
        open={voiding !== null}
        onOpenChange={(o) => !o && setVoiding(null)}
        title={voiding && voiding.amount < 0 ? "Batalkan catatan pengembalian?" : "Batalkan catatan pembayaran?"}
        description={
          voiding
            ? `${formatRupiah(voiding.amount)} pada ${when(voiding.createdAt)} ${text.voidEffect} Pakai ini hanya untuk salah catat.`
            : undefined
        }
        confirmText="Ya, batalkan"
        cancelText="Tutup"
        destructive
        autoFocusConfirm={false}
        onConfirm={() => {
          const p = voiding;
          if (p) run(() => actions.void(doc.id, p.id, reason));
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
        description={`Pastikan uangnya sudah Anda serahkan ke pelanggan. ${text.refundEffect}`}
        confirmText="Ya, catat"
        onConfirm={() => {
          run(() => actions.refund(doc.id, amount, method));
          setRefundInput(null);
        }}
      />
    </div>
  );
}
