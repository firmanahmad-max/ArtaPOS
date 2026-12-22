import { forwardRef, type CSSProperties } from "react";
import { Space_Grotesk } from "next/font/google";
import {
  discountPct,
  effectivePrice,
  kindKicker,
  splitEmphasis,
  stockLabel,
  type DailyItem,
  type DailyKind,
  type PromoProduct,
} from "@/lib/daily-content";
import type { StoryStore } from "./story-canvas";

const grotesk = Space_Grotesk({ subsets: ["latin"], weight: ["500", "700"], display: "swap" });

const W = 1080;
const H = 1920;
const MONO = "var(--font-jetbrains), 'JetBrains Mono', ui-monospace, monospace";

/** Palet "neon" per jenis: c1 → c2 = gradien aksen; base = latar paling gelap. */
const NEO: Record<DailyKind, { c1: string; c2: string; base: string; code: string }> = {
  motivasi: { c1: "#a78bfa", c2: "#f472b6", base: "#07050f", code: "MND" },
  tips: { c1: "#2dd4bf", c2: "#a3e635", base: "#030d0d", code: "TIP" },
  fakta: { c1: "#38bdf8", c2: "#818cf8", base: "#040814", code: "FCT" },
  gaming: { c1: "#22d3ee", c2: "#e879f9", base: "#04040c", code: "GMG" },
  promo: { c1: "#fbbf24", c2: "#fb7185", base: "#0d0704", code: "PRM" },
};

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

/** Teks bergradien (background-clip) — dipakai untuk aksen judul, angka, & harga. */
const gradText = (c1: string, c2: string): CSSProperties => ({
  backgroundImage: `linear-gradient(100deg, ${c1}, ${c2})`,
  WebkitBackgroundClip: "text",
  backgroundClip: "text",
  color: "transparent",
  WebkitTextFillColor: "transparent",
});

const glass: CSSProperties = {
  background: "rgba(255,255,255,.055)",
  border: "1px solid rgba(255,255,255,.14)",
  boxShadow: "inset 0 1px 0 rgba(255,255,255,.08)",
};

/**
 * Tema **Edisi 2027** — "neo-futuristik": latar hitam pekat, aurora neon per jenis,
 * lantai grid berperspektif, sudut HUD, label mono, panel kaca & CTA berbingkai gradien.
 * Struktur & inline style sama seperti tema klasik agar ekspor `html-to-image` identik.
 */
export const StoryCanvas2027 = forwardRef<
  HTMLDivElement,
  { kind: DailyKind; item: DailyItem; store: StoryStore; dateLabel: string; serial?: string }
>(function StoryCanvas2027({ kind, item, store, dateLabel, serial }, ref) {
  const t = NEO[kind];
  const [pre, em, post] = splitEmphasis(item.title, item.emphasis);
  const len = item.title.length;
  const titleSize = len > 52 ? 78 : len > 38 ? 90 : 104;
  const code = `${t.code}-27${serial ? `·${serial}` : ""}`;

  return (
    <div
      ref={ref}
      style={{
        width: W,
        height: H,
        position: "relative",
        overflow: "hidden",
        boxSizing: "border-box",
        color: "#ffffff",
        background: t.base,
        fontFamily: "var(--font-archivo), Archivo, system-ui, sans-serif",
      }}
    >
      {/* ── Latar: aurora, grid halus, lantai grid berperspektif ── */}
      <div style={{ position: "absolute", left: -540, right: -540, bottom: -40, height: 760, transform: "perspective(620px) rotateX(64deg)", transformOrigin: "50% 100%" }}>
        <div
          style={{
            width: "100%",
            height: "100%",
            backgroundImage: `linear-gradient(${rgba(t.c1, 0.55)} 2px, transparent 2px), linear-gradient(90deg, ${rgba(t.c1, 0.55)} 2px, transparent 2px)`,
            backgroundSize: "110px 110px, 110px 110px",
          }}
        />
      </div>
      {/* Pudar dari atas agar lantai grid "menghilang" ke cakrawala. */}
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 1000, background: `linear-gradient(${t.base} 0%, ${t.base} 38%, ${rgba(t.base, 0.55)} 62%, ${rgba(t.base, 0.05)} 100%)` }} />
      {/* Cahaya cakrawala lembut di belakang CTA (tanpa garis tajam yang bisa memotong teks). */}
      <div style={{ position: "absolute", left: -100, right: -100, bottom: 330, height: 420, background: `radial-gradient(ellipse at 50% 100%, ${rgba(t.c1, 0.28)}, transparent 70%)` }} />
      <div style={{ position: "absolute", width: 1200, height: 1200, top: -520, right: -460, borderRadius: 9999, background: `radial-gradient(circle, ${rgba(t.c1, 0.5)} 0%, ${rgba(t.c1, 0.12)} 38%, transparent 66%)` }} />
      <div style={{ position: "absolute", width: 1100, height: 1100, bottom: -380, left: -520, borderRadius: 9999, background: `radial-gradient(circle, ${rgba(t.c2, 0.42)} 0%, ${rgba(t.c2, 0.1)} 40%, transparent 66%)` }} />
      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage: "linear-gradient(rgba(255,255,255,.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.035) 1px, transparent 1px)",
          backgroundSize: "60px 60px, 60px 60px",
        }}
      />

      {/* Sudut HUD */}
      {(
        [
          { top: 36, left: 36, borderTop: 1, borderLeft: 1 },
          { top: 36, right: 36, borderTop: 1, borderRight: 1 },
          { bottom: 36, left: 36, borderBottom: 1, borderLeft: 1 },
          { bottom: 36, right: 36, borderBottom: 1, borderRight: 1 },
        ] as const
      ).map((c, i) => {
        const line = `3px solid ${rgba(i % 2 ? t.c2 : t.c1, 0.75)}`;
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              width: 56,
              height: 56,
              top: "top" in c ? c.top : undefined,
              bottom: "bottom" in c ? c.bottom : undefined,
              left: "left" in c ? c.left : undefined,
              right: "right" in c ? c.right : undefined,
              borderTop: "borderTop" in c ? line : undefined,
              borderBottom: "borderBottom" in c ? line : undefined,
              borderLeft: "borderLeft" in c ? line : undefined,
              borderRight: "borderRight" in c ? line : undefined,
            }}
          />
        );
      })}

      {/* Teks vertikal di tepi kanan */}
      <div
        style={{
          position: "absolute",
          top: 960,
          right: 50,
          transform: "translate(50%, -50%) rotate(90deg)",
          whiteSpace: "nowrap",
          fontFamily: MONO,
          fontSize: 17,
          letterSpacing: ".42em",
          color: "rgba(255,255,255,.34)",
        }}
      >
        ARTAPOS · DAILY DROP · EDISI 2027 · {code}
      </div>

      {/* ── Konten ── */}
      <div style={{ position: "relative", height: "100%", boxSizing: "border-box", padding: "92px 96px 70px 86px", display: "flex", flexDirection: "column" }}>
        {/* Kepala */}
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          {store.logo ? (
            <div style={{ background: "#ffffff", borderRadius: 22, padding: "10px 16px", display: "flex", boxShadow: `0 0 0 1px ${rgba(t.c1, 0.5)}, 0 0 40px ${rgba(t.c1, 0.35)}` }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={store.logo} alt="" style={{ maxWidth: 200, maxHeight: 96, objectFit: "contain", display: "block" }} />
            </div>
          ) : null}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className={grotesk.className} style={{ fontSize: 36, fontWeight: 700, letterSpacing: ".02em", textTransform: "uppercase", lineHeight: 1.1 }}>
              {store.name}
            </div>
            <div style={{ fontFamily: MONO, fontSize: 21, color: "rgba(255,255,255,.62)", marginTop: 8, letterSpacing: ".04em" }}>
              <span style={{ color: t.c1 }}>●</span> KONTEN HARIAN // {dateLabel}
            </div>
          </div>
          <div style={{ flex: "none", padding: 2, borderRadius: 999, backgroundImage: `linear-gradient(100deg, ${t.c1}, ${t.c2})` }}>
            <div style={{ borderRadius: 999, background: t.base, padding: "10px 20px", fontFamily: MONO, fontSize: 20, fontWeight: 700, letterSpacing: ".18em" }}>
              <span style={gradText(t.c1, t.c2)}>2027</span>
            </div>
          </div>
        </div>
        <div style={{ marginTop: 34, height: 2, background: `linear-gradient(90deg, ${t.c1}, ${rgba(t.c2, 0.6)} 45%, transparent)` }} />

        {/* Inti (dipusatkan vertikal) */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", padding: "40px 0 48px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 20 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 14,
                padding: "12px 24px",
                borderRadius: 14,
                border: `1.5px solid ${rgba(t.c1, 0.65)}`,
                background: rgba(t.c1, 0.1),
                fontFamily: MONO,
                fontSize: 24,
                fontWeight: 700,
                letterSpacing: ".2em",
                color: t.c1,
              }}
            >
              <span style={{ width: 14, height: 14, borderRadius: 999, background: t.c1, boxShadow: `0 0 18px ${t.c1}` }} />
              {kindKicker(kind, 2027)}
            </span>
            <span style={{ fontFamily: MONO, fontSize: 20, color: "rgba(255,255,255,.4)", letterSpacing: ".12em" }}>{code}</span>
          </div>

          <div style={{ marginTop: 44, position: "relative", paddingLeft: kind === "motivasi" ? 40 : 0 }}>
            {kind === "motivasi" && (
              <div style={{ position: "absolute", left: 0, top: 10, bottom: 10, width: 8, borderRadius: 99, backgroundImage: `linear-gradient(${t.c1}, ${t.c2})`, boxShadow: `0 0 30px ${rgba(t.c1, 0.6)}` }} />
            )}
            <h1 className={grotesk.className} style={{ margin: 0, fontSize: titleSize, lineHeight: 1.02, fontWeight: 700, letterSpacing: "-.035em" }}>
              {pre}
              {em && <span style={gradText(t.c1, t.c2)}>{em}</span>}
              {post}
            </h1>
          </div>

          <p style={{ margin: "40px 0 0", fontSize: item.product ? 33 : 36, lineHeight: 1.45, color: "rgba(255,255,255,.8)", maxWidth: 860 }}>{item.body}</p>

          {item.steps ? (
            <div style={{ marginTop: 44, display: "flex", flexDirection: "column", gap: 18 }}>
              {item.steps.map((s, i) => (
                <div key={i} style={{ ...glass, display: "flex", alignItems: "center", gap: 30, padding: "24px 30px", borderRadius: 24 }}>
                  <span className={grotesk.className} style={{ flex: "none", width: 82, fontSize: 56, fontWeight: 700, lineHeight: 1, letterSpacing: "-.04em", ...gradText(t.c1, t.c2) }}>
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span style={{ width: 2, alignSelf: "stretch", background: rgba(t.c1, 0.35) }} />
                  <span style={{ fontSize: 37, fontWeight: 700 }}>{s}</span>
                </div>
              ))}
            </div>
          ) : item.compare ? (
            <div style={{ ...glass, marginTop: 48, padding: "34px 38px 40px", borderRadius: 28 }}>
              <div style={{ fontFamily: MONO, fontSize: 19, letterSpacing: ".3em", color: "rgba(255,255,255,.5)" }}>{"// BENCHMARK"}</div>
              {[item.compare.a, item.compare.b].map((c, i) => (
                <div key={i} style={{ marginTop: i ? 30 : 22 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", fontSize: 31, fontWeight: 600 }}>
                    <span style={{ color: i ? "#ffffff" : "rgba(255,255,255,.7)" }}>{c.label}</span>
                    <span style={{ fontFamily: MONO, fontWeight: 700, ...(i ? gradText(t.c1, t.c2) : { color: "rgba(255,255,255,.7)" }) }}>{c.value}</span>
                  </div>
                  <div style={{ marginTop: 14, height: 30, borderRadius: 8, background: "rgba(255,255,255,.07)", overflow: "hidden" }}>
                    <div
                      style={{
                        width: `${Math.max(4, c.pct)}%`,
                        height: "100%",
                        borderRadius: 8,
                        backgroundImage: i
                          ? `repeating-linear-gradient(90deg, transparent 0 16px, ${t.base} 16px 22px), linear-gradient(90deg, ${t.c1}, ${t.c2})`
                          : `repeating-linear-gradient(90deg, transparent 0 16px, ${t.base} 16px 22px), linear-gradient(90deg, rgba(255,255,255,.45), rgba(255,255,255,.45))`,
                        backgroundSize: "100% 100%, 100% 100%",
                        boxShadow: i ? `0 0 26px ${rgba(t.c1, 0.55)}` : "none",
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {item.product && <ProductBox2027 p={item.product} c1={t.c1} c2={t.c2} />}
        </div>

        {/* CTA berbingkai gradien */}
        <div style={{ padding: 3, borderRadius: 34, backgroundImage: `linear-gradient(100deg, ${t.c1}, ${t.c2})`, boxShadow: `0 0 60px ${rgba(t.c1, 0.35)}` }}>
          <div style={{ borderRadius: 31, background: "#0b0c16", padding: "28px 30px 28px 40px", display: "flex", alignItems: "center", gap: 26 }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontFamily: MONO, fontSize: 19, fontWeight: 700, letterSpacing: ".26em", color: t.c1 }}>LANGKAH SELANJUTNYA →</div>
              <div className={grotesk.className} style={{ marginTop: 10, fontSize: 40, fontWeight: 700, lineHeight: 1.12, letterSpacing: "-.01em" }}>
                {item.cta}
              </div>
              <div style={{ marginTop: 10, fontSize: 26, color: "rgba(255,255,255,.66)" }}>
                {store.phone ? `Chat WhatsApp ${store.phone} · respon cepat` : `Kunjungi ${store.name}`}
              </div>
            </div>
            <div
              style={{
                flex: "none",
                width: 108,
                height: 108,
                borderRadius: 999,
                backgroundImage: `linear-gradient(135deg, ${t.c1}, ${t.c2})`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                boxShadow: `0 0 40px ${rgba(t.c2, 0.55)}`,
              }}
            >
              <svg viewBox="0 0 24 24" width="50" height="50" fill="none" stroke="#0b0c16" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
              </svg>
            </div>
          </div>
        </div>

        {/* Kaki */}
        <div style={{ marginTop: 28, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 20, fontSize: 23, color: "rgba(255,255,255,.6)" }}>
          <span style={{ letterSpacing: ".04em", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{store.footer ?? store.name}</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 10, padding: "8px 18px", borderRadius: 999, ...glass, fontSize: 19, flex: "none", fontFamily: MONO, letterSpacing: ".06em" }}>
            <span style={{ width: 20, height: 20, borderRadius: 6, backgroundImage: "linear-gradient(135deg, #6d3ce0, #9b4df5)" }} />
            DIBUAT DENGAN <b style={{ color: "#ffffff" }}>ARTAPOS</b>
          </span>
        </div>
      </div>
    </div>
  );
});

const rp = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;

function ProductBox2027({ p, c1, c2 }: { p: PromoProduct; c1: string; c2: string }) {
  const pct = discountPct(p);
  const limited = p.stock > 0 && p.stock <= 5;
  return (
    <div style={{ ...glass, marginTop: 40, display: "flex", alignItems: "center", gap: 30, padding: 26, borderRadius: 28 }}>
      {p.photo ? (
        <div style={{ flex: "none", width: 210, height: 210, borderRadius: 20, background: "#ffffff", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", boxShadow: `0 0 34px ${rgba(c1, 0.35)}` }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.photo} alt="" style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", display: "block" }} />
        </div>
      ) : null}
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: 35, fontWeight: 700, lineHeight: 1.2, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{p.name}</div>
        {pct > 0 && (
          <div style={{ marginTop: 14, display: "flex", alignItems: "center", gap: 16 }}>
            <span style={{ fontSize: 29, color: "rgba(255,255,255,.55)", textDecoration: "line-through" }}>{rp(p.price)}</span>
            <span style={{ padding: "6px 16px", borderRadius: 10, backgroundImage: `linear-gradient(100deg, ${c1}, ${c2})`, color: "#0b0c16", fontFamily: MONO, fontSize: 22, fontWeight: 800, letterSpacing: ".06em" }}>
              HEMAT {pct}%
            </span>
          </div>
        )}
        <div className={grotesk.className} style={{ marginTop: pct > 0 ? 6 : 14, fontSize: 70, fontWeight: 700, letterSpacing: "-.03em", lineHeight: 1.05, ...gradText(c1, c2) }}>
          {rp(effectivePrice(p))}
        </div>
        <div style={{ marginTop: 10, fontFamily: MONO, fontSize: 23, fontWeight: limited ? 700 : 500, color: limited ? "#fde68a" : "rgba(255,255,255,.72)" }}>
          <span style={{ display: "inline-block", width: 13, height: 13, borderRadius: 999, marginRight: 12, background: limited ? "#fbbf24" : "#34d399", boxShadow: `0 0 12px ${limited ? "#fbbf24" : "#34d399"}` }} />
          {stockLabel(p.stock).toUpperCase()}
        </div>
      </div>
    </div>
  );
}
