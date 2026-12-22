"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Copy, Download, Loader2, Share2, Sparkles } from "lucide-react";
import {
  DAILY_KIND_META,
  builtinKey,
  builtinLibrary,
  contentSerial,
  dailyShareText,
  kindKicker,
  type BuiltinKind,
} from "@/lib/daily-content";
import { shareNodeAsImage } from "@/lib/share-image";
import { recordDailyContentAction } from "@/server/daily-content/actions";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { StoryCanvas, STORY_H, STORY_W, type StoryStore } from "../dashboard/story-canvas";

const KINDS: BuiltinKind[] = ["motivasi", "tips", "fakta", "gaming"];
const PREVIEW_W = 250;
const SCALE = PREVIEW_W / STORY_W;

/**
 * Pustaka Edisi 2027: jelajahi 120 konten baru bertema futuristik — pratinjau, unduh,
 * bagikan, atau salin teksnya kapan saja (mis. menyiapkan postingan lebih awal).
 */
export function Library2027({ store, dateLabel, active }: { store: StoryStore; dateLabel: string; active: boolean }) {
  const lib = builtinLibrary(2027);
  const [kind, setKind] = useState<BuiltinKind>("motivasi");
  const [idx, setIdx] = useState(0);
  const [busy, setBusy] = useState<"share" | "download" | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const list = lib[kind];
  const item = list[idx] ?? list[0];
  const key = builtinKey(kind, idx, 2027);
  const text = dailyShareText(kind, item, store.name, store.phone, 2027);

  const pickKind = (k: BuiltinKind) => {
    setKind(k);
    setIdx(0);
  };
  const go = (d: number) => setIdx((i) => (i + d + list.length) % list.length);
  const track = (action: "SHARE" | "DOWNLOAD" | "COPY") => void recordDailyContentAction(key, action).catch(() => {});

  const exportImage = async (downloadOnly: boolean) => {
    if (!ref.current) return;
    setBusy(downloadOnly ? "download" : "share");
    try {
      const { mode } = await shareNodeAsImage(ref.current, {
        fileName: `${store.name.replace(/[^a-z0-9]+/gi, "-")}-2027-${kind}-${String(idx + 1).padStart(2, "0")}.png`,
        title: kindKicker(kind, 2027),
        text,
        pixelRatio: 1,
        backgroundColor: "#05060c",
        downloadOnly,
      });
      if (mode === "downloaded") {
        toast.success("Gambar diunduh.");
        track("DOWNLOAD");
      } else if (mode === "shared") track("SHARE");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal membuat gambar.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="overflow-hidden rounded-2xl border bg-card elevate" aria-labelledby="lib27">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b p-5">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white">
            <Sparkles className="size-5" />
          </span>
          <div>
            <h2 id="lib27" className="text-[15px] font-bold tracking-tight">
              Pustaka Edisi 2027 <span className="font-mono text-muted-foreground">· 120 konten</span>
            </h2>
            <p className="text-xs text-muted-foreground">
              {active
                ? "Sedang aktif — konten & tema futuristik ini bergilir otomatis di Dashboard."
                : "Tampil otomatis di Dashboard mulai 1 Januari 2027. Bisa diunduh & dibagikan dari sini kapan saja."}
            </p>
          </div>
        </div>
        <div className="flex max-w-full gap-0.5 overflow-x-auto rounded-lg bg-muted p-0.5" role="group" aria-label="Jenis konten 2027">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => pickKind(k)}
              aria-pressed={k === kind}
              className={cn(
                "h-7 shrink-0 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold transition-colors",
                k === kind ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {DAILY_KIND_META[k].label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 p-5 md:grid-cols-[minmax(0,1fr)_auto]">
        <ol className="max-h-[470px] space-y-1 overflow-y-auto pr-1" aria-label={`Daftar konten ${DAILY_KIND_META[kind].label}`}>
          {list.map((it, i) => (
            <li key={i}>
              <button
                type="button"
                onClick={() => setIdx(i)}
                aria-current={i === idx}
                className={cn(
                  "flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors",
                  i === idx ? "bg-accent text-accent-foreground" : "hover:bg-muted",
                )}
              >
                <span className="mt-px font-mono text-xs font-semibold text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold leading-snug">{it.title}</span>
                  {i === idx && <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{it.body}</span>}
                </span>
                {(it.steps || it.compare) && (
                  <span className="mt-0.5 shrink-0 rounded bg-muted px-1.5 py-px text-[10px] font-semibold text-muted-foreground">
                    {it.steps ? "3 langkah" : "grafik"}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ol>

        <div className="flex flex-col items-center gap-3">
          <div
            className="overflow-hidden rounded-[18px] shadow-xl"
            style={{ width: PREVIEW_W, height: Math.round(STORY_H * SCALE) }}
            role="img"
            aria-label="Pratinjau gambar story edisi 2027"
          >
            <div style={{ transform: `scale(${SCALE})`, transformOrigin: "top left", width: STORY_W, height: STORY_H }}>
              <StoryCanvas ref={ref} kind={kind} item={item} store={store} dateLabel={dateLabel} edition={2027} serial={contentSerial(key)} />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" onClick={() => go(-1)} aria-label="Konten sebelumnya">
              <ChevronLeft />
            </Button>
            <span className="w-14 text-center font-mono text-xs text-muted-foreground">
              {String(idx + 1).padStart(2, "0")}/{list.length}
            </span>
            <Button variant="outline" size="icon" onClick={() => go(1)} aria-label="Konten berikutnya">
              <ChevronRight />
            </Button>
          </div>
          <div className="flex w-full max-w-[250px] flex-col gap-2">
            <Button variant="whatsapp" onClick={() => exportImage(false)} disabled={busy !== null}>
              {busy === "share" ? <Loader2 className="animate-spin" /> : <Share2 />} Bagikan ke Status / Story
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" size="sm" onClick={() => exportImage(true)} disabled={busy !== null}>
                {busy === "download" ? <Loader2 className="animate-spin" /> : <Download />} Unduh
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  navigator.clipboard.writeText(text).then(
                    () => {
                      toast.success("Teks disalin.");
                      track("COPY");
                    },
                    () => toast.error("Gagal menyalin."),
                  )
                }
              >
                <Copy /> Salin teks
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
