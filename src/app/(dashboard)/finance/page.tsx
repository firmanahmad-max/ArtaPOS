import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, Wallet, TrendingUp, LineChart, Receipt, ArrowUpRight, ArrowDownRight, Minus, Sparkles, PieChart, Percent } from "lucide-react";
import { getCurrentUser } from "@/lib/auth/dal";
import { can } from "@/lib/rbac";
import { getFinanceComparison, getExpenseBreakdown } from "@/server/finance/service";
import { listPaymentIssues } from "@/server/service-jobs/service";
import { PAYMENT_ISSUE_LABEL } from "@/lib/service-payment";
import { buildReportText } from "@/lib/whatsapp";
import { formatRupiah } from "@/lib/utils";
import type { ReportPeriod } from "@/lib/validations/finance";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatCard } from "@/components/ui/stat-card";
import { cn } from "@/lib/utils";
import { ReportActions } from "./report-actions";

export const metadata: Metadata = { title: "Keuangan" };

const PERIODS: { key: ReportPeriod; label: string }[] = [
  { key: "today", label: "Hari Ini" },
  { key: "month", label: "Bulan Ini" },
  { key: "last-month", label: "Bulan Lalu" },
  { key: "year", label: "Tahun Ini" },
];

/** Persentase perubahan; null bila tak ada pembanding (periode lalu nol). */
function deltaPct(cur: number, prev: number): number | null {
  if (prev === 0) return cur === 0 ? 0 : null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

function DeltaBadge({ cur, prev, higherIsBetter = true }: { cur: number; prev: number; higherIsBetter?: boolean }) {
  const pct = deltaPct(cur, prev);
  if (pct === null) return <span className="text-xs font-medium text-muted-foreground">baru</span>;
  if (Math.abs(pct) < 0.05) {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs font-medium text-muted-foreground">
        <Minus className="size-3" /> 0%
      </span>
    );
  }
  const up = pct > 0;
  const good = up === higherIsBetter;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 text-xs font-semibold",
        good ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400",
      )}
    >
      <Icon className="size-3" />
      {Math.abs(pct).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%
    </span>
  );
}

/** Delta ringkas untuk kartu KPI (StatCard). undefined bila tak ada pembanding. */
function kpiDelta(cur: number, prev: number): { value: string; positive?: boolean } | undefined {
  const pct = deltaPct(cur, prev);
  if (pct === null || Math.abs(pct) < 0.05) return undefined;
  return { value: `${Math.abs(pct).toLocaleString("id-ID", { maximumFractionDigits: 0 })}%`, positive: pct > 0 };
}

const INSIGHT_DOT: Record<string, string> = {
  positive: "bg-emerald-500",
  warning: "bg-amber-500",
  critical: "bg-rose-500",
  info: "bg-primary",
};

export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  const user = await getCurrentUser();
  if (!can(user.role, "finance.view")) {
    return <Card className="p-8 text-center text-sm text-muted-foreground">Tidak punya izin melihat keuangan.</Card>;
  }
  const { period: rawPeriod } = await searchParams;
  const period: ReportPeriod =
    rawPeriod === "today" || rawPeriod === "year" || rawPeriod === "last-month" ? rawPeriod : "month";

  // Fail-safe: halaman ini berat (2 periode × 6 query). Bila gagal transien
  // (mis. tekanan koneksi DB di serverless), tampilkan kartu "coba lagi" yang
  // jujur — bukan crash ke error boundary, dan bukan pula angka nol yang
  // menyesatkan seolah toko tak punya pemasukan.
  let comparison: Awaited<ReturnType<typeof getFinanceComparison>> | null = null;
  let expenseBreakdown: { category: string; amount: number }[] = [];
  try {
    comparison = await getFinanceComparison(user.tenantId, period);
  } catch {
    comparison = null;
  }
  // Rincian biaya opsional: kegagalannya JANGAN menjatuhkan seluruh laporan
  // (laporan utama sudah berhasil). Degradasi ke daftar kosong.
  if (comparison) {
    try {
      expenseBreakdown = await getExpenseBreakdown(user.tenantId, period);
    } catch {
      expenseBreakdown = [];
    }
  }
  if (!comparison) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Keuangan</h1>
          <p className="text-muted-foreground">Ringkasan laba-rugi</p>
        </div>
        <Card className="p-8 text-center">
          <p className="text-sm text-muted-foreground">
            Gagal memuat laporan keuangan untuk sesaat. Silakan muat ulang halaman ini.
          </p>
          <Link href="/finance" className={cn(buttonVariants({ variant: "outline" }), "mt-4")}>
            Coba lagi
          </Link>
        </Card>
      </div>
    );
  }
  const { current: report, previous } = comparison;
  // Uang servis yang masih terhitung tapi perlu diputuskan (tiket batal, lebih bayar, ganda).
  const paymentIssues = await listPaymentIssues(user.tenantId).catch(() => []);
  const reportText = buildReportText(user.tenant.name, report);

  const rows = [
    { label: "Penjualan (omzet)", value: report.salesRevenue, hint: `${report.salesCount} transaksi` },
    { label: "HPP (modal terjual)", value: -report.salesCogs },
    { label: "Laba kotor penjualan", value: report.salesGrossProfit, strong: true },
    { label: "Jasa servis", value: report.serviceLaborRevenue, hint: `${report.serviceCount} tiket` },
    ...(report.servicePartsRevenue !== 0
      ? [{ label: "Penjualan sparepart servis", value: report.servicePartsRevenue }]
      : []),
    ...(report.serviceCogs > 0
      ? [{ label: "Modal sparepart servis", value: -report.serviceCogs }]
      : []),
    {
      label: "Pendapatan rakit PC",
      value: report.buildRevenue,
      hint:
        report.buildPartsRevenue > 0
          ? `${report.buildCount} rakitan · termasuk komponen ${formatRupiah(report.buildPartsRevenue)}`
          : `${report.buildCount} rakitan`,
    },
    ...(report.buildCogs > 0 ? [{ label: "Modal komponen rakitan", value: -report.buildCogs }] : []),
    { label: "Biaya operasional", value: -report.expenseTotal },
  ];

  // Ringkasan KPI (kartu atas) + turunan pembanding. Laba kotor servis/rakitan
  // dihitung setelah modal stok yang terpakai, bukan omzet mentahnya.
  const totalRevenue = report.salesRevenue + report.serviceRevenue + report.buildRevenue;
  const grossProfit =
    report.salesGrossProfit +
    (report.serviceRevenue - report.serviceCogs) +
    (report.buildRevenue - report.buildCogs);
  const grossMargin = totalRevenue > 0 ? Math.round((grossProfit / totalRevenue) * 100) : 0;
  const prevRevenue = previous.salesRevenue + previous.serviceRevenue + previous.buildRevenue;
  const prevGross =
    previous.salesGrossProfit +
    (previous.serviceRevenue - previous.serviceCogs) +
    (previous.buildRevenue - previous.buildCogs);

  const compareRows: { label: string; cur: number; prev: number; higherIsBetter?: boolean }[] = [
    { label: "Pendapatan", cur: totalRevenue, prev: prevRevenue },
    { label: "Laba kotor", cur: grossProfit, prev: prevGross },
    { label: "Laba bersih", cur: report.estimatedNet, prev: previous.estimatedNet },
    { label: "Biaya operasional", cur: report.expenseTotal, prev: previous.expenseTotal, higherIsBetter: false },
  ];

  // ── Komposisi pendapatan & margin per lini ──────────────────────────────
  const marginOf = (profit: number, rev: number) => (rev > 0 ? Math.round((profit / rev) * 100) : null);
  const sources = [
    { key: "Penjualan", rev: report.salesRevenue, profit: report.salesGrossProfit, bar: "bg-primary" },
    { key: "Servis + sparepart", rev: report.serviceRevenue, profit: report.serviceRevenue - report.serviceCogs, bar: "bg-amber-500" },
    { key: "Rakit PC", rev: report.buildRevenue, profit: report.buildRevenue - report.buildCogs, bar: "bg-sky-500" },
  ].map((s) => ({
    ...s,
    share: totalRevenue > 0 ? Math.round((s.rev / totalRevenue) * 100) : 0,
    margin: marginOf(s.profit, s.rev),
  }));
  const withRev = sources.filter((s) => s.rev > 0);
  const topSource = [...sources].sort((a, b) => b.rev - a.rev)[0];
  const bestMargin = withRev.length ? [...withRev].sort((a, b) => (b.margin ?? 0) - (a.margin ?? 0))[0] : null;

  // ── Rasio kunci ─────────────────────────────────────────────────────────
  const cogsTotal = report.salesCogs + report.serviceCogs + report.buildCogs;
  const cogsRatio = totalRevenue > 0 ? Math.round((cogsTotal / totalRevenue) * 100) : 0;
  const expenseRatio = totalRevenue > 0 ? Math.round((report.expenseTotal / totalRevenue) * 100) : 0;
  const netMargin = totalRevenue > 0 ? Math.round((report.estimatedNet / totalRevenue) * 100) : 0;
  const topExpense = expenseBreakdown[0] ?? null;
  const expenseMax = expenseBreakdown.reduce((m, e) => Math.max(m, e.amount), 0);
  const netPct = deltaPct(report.estimatedNet, previous.estimatedNet);

  // ── Insight otomatis (bahasa sederhana) ─────────────────────────────────
  const fmtPct = (p: number) => Math.abs(p).toLocaleString("id-ID", { maximumFractionDigits: 0 });
  const insights: { tone: "positive" | "warning" | "critical" | "info"; text: string }[] = [];
  if (report.estimatedNet < 0) {
    insights.push({ tone: "critical", text: `Periode ini rugi ${formatRupiah(report.estimatedNet)} — pendapatan belum menutup HPP + biaya operasional.` });
  } else if (netPct === null) {
    insights.push({ tone: "info", text: `Laba bersih ${formatRupiah(report.estimatedNet)} (margin ${netMargin}%). Belum ada pembanding periode lalu.` });
  } else if (netPct >= 0.05) {
    insights.push({ tone: "positive", text: `Laba bersih ${formatRupiah(report.estimatedNet)}, naik ${fmtPct(netPct)}% dari ${previous.periodLabel} (margin ${netMargin}%).` });
  } else if (netPct <= -0.05) {
    insights.push({ tone: "warning", text: `Laba bersih ${formatRupiah(report.estimatedNet)}, turun ${fmtPct(netPct)}% dari ${previous.periodLabel} (margin ${netMargin}%).` });
  } else {
    insights.push({ tone: "info", text: `Laba bersih ${formatRupiah(report.estimatedNet)} (margin ${netMargin}%), setara periode lalu.` });
  }
  if (totalRevenue > 0) {
    insights.push({ tone: "info", text: `Sumber pendapatan terbesar: ${topSource.key} — ${topSource.share}% dari omzet. HPP ${cogsRatio}% dari pendapatan.` });
  }
  if (bestMargin && bestMargin.margin != null && bestMargin.margin > 0) {
    insights.push({ tone: "positive", text: `Margin tertinggi dari ${bestMargin.key} (${bestMargin.margin}%). Lini ini paling efisien untuk didorong.` });
  }
  if (topExpense) {
    const share = report.expenseTotal > 0 ? Math.round((topExpense.amount / report.expenseTotal) * 100) : 0;
    insights.push({
      tone: expenseRatio >= 30 ? "warning" : "info",
      text: `Biaya operasional ${expenseRatio}% dari pendapatan. Terbesar: ${topExpense.category} — ${formatRupiah(topExpense.amount)} (${share}% dari total biaya).`,
    });
  } else if (totalRevenue > 0) {
    insights.push({ tone: "info", text: "Belum ada biaya operasional tercatat periode ini. Catat sewa/listrik/gaji agar laba bersih akurat." });
  }

  const revDelta = kpiDelta(totalRevenue, prevRevenue);
  const grossDelta = kpiDelta(grossProfit, prevGross);
  const netDelta = kpiDelta(report.estimatedNet, previous.estimatedNet);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Keuangan</h1>
          <p className="text-muted-foreground">Ringkasan laba-rugi · {report.periodLabel}</p>
        </div>
        <Link href="/finance/expenses" className={buttonVariants({ variant: "outline" })}>
          <Wallet /> Catat Biaya
        </Link>
      </div>

      <div className="flex flex-wrap gap-2">
        {PERIODS.map((p) => (
          <Link
            key={p.key}
            href={`/finance?period=${p.key}`}
            className={cn(buttonVariants({ variant: p.key === period ? "default" : "outline", size: "sm" }))}
          >
            {p.label}
          </Link>
        ))}
      </div>

      {paymentIssues.length > 0 && (
        <Card className="border-amber-500/50 bg-amber-500/5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="size-4 text-amber-500" /> {paymentIssues.length} tiket servis perlu dicek
            </CardTitle>
            <CardDescription>
              Uang ini masih terhitung sebagai pendapatan di tanggal pembayarannya. Buka tiketnya untuk membatalkan,
              mengembalikan, atau menetapkan uangnya tetap diterima toko.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {paymentIssues.slice(0, 10).map((t) => (
              <Link
                key={t.id}
                href={`/service/${t.id}`}
                className="flex justify-between gap-3 rounded-md px-2 py-1.5 hover:bg-muted"
              >
                <span>
                  <span className="font-medium">{t.number}</span>
                  <span className="text-muted-foreground"> · {PAYMENT_ISSUE_LABEL[t.kind]}</span>
                </span>
                <span className="font-mono tabular-nums">{formatRupiah(t.amount)}</span>
              </Link>
            ))}
            {paymentIssues.length > 10 && (
              <p className="px-2 text-xs text-muted-foreground">dan {paymentIssues.length - 10} tiket lainnya.</p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Ringkasan KPI — 2 kolom (2×2) agar nominal besar + chip delta tak terpotong.
          Kartu penuh 4-kolom hanya di layar sangat lebar (≥1536px). */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 2xl:grid-cols-4">
        <StatCard
          icon={Wallet}
          label="Pendapatan"
          value={formatRupiah(totalRevenue)}
          hint="Total omzet periode ini"
          tone="blue"
          delta={revDelta}
        />
        <StatCard
          icon={TrendingUp}
          label="Laba Kotor"
          value={formatRupiah(grossProfit)}
          hint={`Margin ${grossMargin}%`}
          tone="emerald"
          delta={grossDelta}
        />
        <StatCard
          icon={LineChart}
          label="Laba Bersih"
          value={formatRupiah(report.estimatedNet)}
          hint={report.estimatedNet >= 0 ? `Margin ${netMargin}%` : "Rugi periode ini"}
          tone={report.estimatedNet >= 0 ? "violet" : "rose"}
          delta={netDelta}
        />
        <StatCard
          icon={Receipt}
          label="Biaya"
          value={formatRupiah(report.expenseTotal)}
          hint="Operasional periode ini"
          tone="amber"
        />
      </div>

      {/* Insight otomatis */}
      {insights.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="size-5 text-primary" /> Insight Keuangan
            </CardTitle>
            <CardDescription>Bacaan cepat dari angka {report.periodLabel}.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2.5">
              {insights.map((it, i) => (
                <li key={i} className="flex items-start gap-3 text-sm">
                  <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", INSIGHT_DOT[it.tone])} />
                  <span>{it.text}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Sumber pendapatan & margin per lini */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <PieChart className="size-5 text-primary" /> Sumber Pendapatan &amp; Margin
            </CardTitle>
            <CardDescription>Dari mana omzet berasal dan seberapa untung tiap lini.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {totalRevenue > 0 ? (
              <>
                <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
                  {sources
                    .filter((s) => s.rev > 0)
                    .map((s) => (
                      <div
                        key={s.key}
                        className={cn("h-full", s.bar)}
                        style={{ width: `${(s.rev / totalRevenue) * 100}%` }}
                        title={`${s.key}: ${s.share}%`}
                      />
                    ))}
                </div>
                <div className="space-y-2.5">
                  {sources.map((s) => (
                    <div key={s.key} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-0.5 text-sm">
                      <span className="flex items-center gap-2">
                        <span className={cn("size-2.5 shrink-0 rounded-full", s.bar)} />
                        {s.key}
                        <span className="text-xs text-muted-foreground">{s.share}%</span>
                      </span>
                      <span className="text-right font-mono tabular-nums">{formatRupiah(s.rev)}</span>
                      <span className="col-start-2 flex items-center justify-end gap-1 text-xs font-medium text-muted-foreground">
                        {s.margin != null ? (
                          <>
                            <Percent className="size-3" />margin {s.margin}%
                          </>
                        ) : (
                          "—"
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">Belum ada pendapatan pada periode ini.</p>
            )}
          </CardContent>
        </Card>

        {/* Rincian biaya per kategori */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Receipt className="size-5 text-primary" /> Rincian Biaya Operasional
            </CardTitle>
            <CardDescription>
              {report.expenseTotal > 0
                ? `Total ${formatRupiah(report.expenseTotal)} · ${expenseRatio}% dari pendapatan`
                : "Belum ada biaya tercatat"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {expenseBreakdown.length > 0 ? (
              <div className="space-y-3">
                {expenseBreakdown.map((e) => {
                  const share = report.expenseTotal > 0 ? Math.round((e.amount / report.expenseTotal) * 100) : 0;
                  return (
                    <div key={e.category} className="space-y-1">
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span>{e.category}</span>
                        <span className="font-mono tabular-nums">
                          {formatRupiah(e.amount)} <span className="text-xs text-muted-foreground">({share}%)</span>
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-amber-500"
                          style={{ width: `${expenseMax > 0 ? (e.amount / expenseMax) * 100 : 0}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Belum ada biaya operasional.{" "}
                <Link href="/finance/expenses" className="font-medium text-primary hover:underline">
                  Catat biaya
                </Link>{" "}
                agar laba bersih akurat.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Perbandingan dengan periode sebelumnya */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Perbandingan dengan {previous.periodLabel}</CardTitle>
          <CardDescription>Perubahan {report.periodLabel} terhadap periode sebelumnya.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-0.5">
          <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-4 border-b pb-1.5 text-xs font-medium text-muted-foreground">
            <span>Metrik</span>
            <span className="text-right">{report.periodLabel}</span>
            <span className="text-right">vs {previous.periodLabel}</span>
          </div>
          {compareRows.map((r) => (
            <div key={r.label} className="grid grid-cols-[1fr_auto_auto] items-center gap-x-4 py-1.5 text-sm">
              <span className="text-muted-foreground">{r.label}</span>
              <span className="text-right font-mono font-medium tabular-nums">{formatRupiah(r.cur)}</span>
              <span className="text-right">
                <DeltaBadge cur={r.cur} prev={r.prev} higherIsBetter={r.higherIsBetter} />
              </span>
            </div>
          ))}
          <p className="pt-1.5 text-xs text-muted-foreground">
            {previous.periodLabel}: pendapatan {formatRupiah(prevRevenue)} · laba bersih {formatRupiah(previous.estimatedNet)}.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardDescription>Estimasi Laba Bersih · {report.periodLabel}</CardDescription>
          <CardTitle className={cn("font-mono text-3xl tabular-nums", report.estimatedNet >= 0 ? "text-success" : "text-destructive")}>
            {formatRupiah(report.estimatedNet)}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          {rows.map((r) => (
            <div key={r.label} className={cn("flex justify-between", r.strong && "border-t pt-1 font-semibold")}>
              <span className="text-muted-foreground">
                {r.label}
                {r.hint ? <span className="ml-1 text-xs">({r.hint})</span> : null}
              </span>
              <span className={cn("font-mono tabular-nums", r.value < 0 && "text-destructive")}>{formatRupiah(r.value)}</span>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Kirim Laporan</CardTitle>
          <CardDescription>Kirim ringkasan ini ke WhatsApp (pemilik/grup) atau salin teksnya.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <ReportActions reportText={reportText} />
          <pre className="overflow-x-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{reportText}</pre>
        </CardContent>
      </Card>
    </div>
  );
}
