import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PAYMENT_ISSUE_LABEL, type PaymentIssue } from "@/lib/service-payment";
import { formatRupiah } from "@/lib/utils";

const MAX = 10;

/** Peringatan dokumen yang uangnya perlu diputuskan (batal / lebih bayar / tercatat ganda). */
export function PaymentIssuesCard({
  issues,
  noun,
  description,
  basePath,
}: {
  issues: (PaymentIssue & { id: string; number: string })[];
  /** Sebutan dokumen, mis. "tiket servis". */
  noun: string;
  description: string;
  basePath: string;
}) {
  if (issues.length === 0) return null;
  return (
    <Card className="border-amber-500/50 bg-amber-500/5">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <AlertTriangle className="size-4 text-amber-500" /> {issues.length} {noun} perlu dicek
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        {issues.slice(0, MAX).map((t) => (
          <Link
            key={t.id}
            href={`${basePath}/${t.id}`}
            className="flex justify-between gap-3 rounded-md px-2 py-1.5 hover:bg-muted"
          >
            <span>
              <span className="font-medium">{t.number}</span>
              <span className="text-muted-foreground"> · {PAYMENT_ISSUE_LABEL[t.kind]}</span>
            </span>
            <span className="font-mono tabular-nums">{formatRupiah(t.amount)}</span>
          </Link>
        ))}
        {issues.length > MAX && (
          <p className="px-2 text-xs text-muted-foreground">dan {issues.length - MAX} lainnya.</p>
        )}
      </CardContent>
    </Card>
  );
}
