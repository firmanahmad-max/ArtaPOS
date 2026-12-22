import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DAILY_CONTENT,
  dailyItem,
  dailyKind,
  dailyShareText,
  splitEmphasis,
  wibDayNumber,
  pickDaily,
  activeCustom,
  dailyKinds,
  validateDailyItem,
} from "../src/lib/daily-content.ts";

const at = (iso: string) => new Date(`${iso}+07:00`).getTime();

test("pustaka konten: 30 per jenis, emphasis ada di judul, tips 3 langkah", () => {
  for (const [kind, list] of Object.entries(DAILY_CONTENT)) {
    assert.equal(list.length, 30, kind);
    for (const it of list) {
      if (it.emphasis) assert.ok(it.title.includes(it.emphasis), `${kind}: "${it.emphasis}" tak ada di "${it.title}"`);
      assert.ok(it.title.length <= 70, `${kind}: judul terlalu panjang: ${it.title}`);
      assert.ok(it.cta.length > 0);
    }
  }
  assert.ok(DAILY_CONTENT.tips.every((t) => t.steps?.length === 3));
  for (const f of DAILY_CONTENT.fakta.filter((x) => x.compare)) {
    assert.ok(f.compare!.b.pct <= 100 && f.compare!.a.pct >= 0);
  }
});

test("berganti tepat pukul 00:00 WIB & bergilir jenis", () => {
  const a = at("2026-10-18T23:59:00");
  const b = at("2026-10-19T00:00:00");
  assert.equal(wibDayNumber(b) - wibDayNumber(a), 1);
  assert.notEqual(dailyKind(a), dailyKind(b));
  assert.notEqual(dailyItem("motivasi", a).title, dailyItem("motivasi", b).title);
  // Dalam satu hari WIB konten tetap sama.
  assert.equal(dailyItem("tips", at("2026-10-18T00:01:00")).title, dailyItem("tips", a).title);
});

test("splitEmphasis & teks bagikan", () => {
  assert.deepEqual(splitEmphasis("Laptop cepat panas?", "panas?"), ["Laptop cepat ", "panas?", ""]);
  assert.deepEqual(splitEmphasis("Tanpa aksen"), ["Tanpa aksen", "", ""]);
  assert.deepEqual(splitEmphasis("Judul", "tidak ada"), ["Judul", "", ""]);
  const tip = DAILY_CONTENT.tips[0];
  const txt = dailyShareText("tips", tip, "Max Computer", "0812-0000-0000");
  assert.match(txt, /TIPS TEKNOLOGI/);
  assert.match(txt, /1\. Bersihkan kipas/);
  assert.match(txt, /Max Computer/);
  assert.match(txt, /Chat WA: 0812-0000-0000/);
});

test("konten kustom: periode, giliran genap/ganjil, promo", () => {
  const base = { body: "Isi konten toko yang cukup panjang.", cta: "Chat kami" };
  const custom = [
    { id: "m1", kind: "motivasi" as const, title: "Motivasi toko", ...base },
    { id: "p1", kind: "promo" as const, title: "Diskon SSD 10%", ...base, startsOn: "2026-10-18", endsOn: "2026-10-20" },
  ];
  const d18 = at("2026-10-18T10:00:00"); // hari ke-n (genap/ganjil diuji relatif)
  const even = wibDayNumber(d18) % 2 === 0 ? d18 : at("2026-10-19T10:00:00");
  const odd = even + 86_400_000;
  assert.equal(pickDaily("motivasi", even, custom)?.customId, "m1");
  assert.equal(pickDaily("motivasi", odd, custom)?.customId, null);
  // Jenis tanpa konten toko → selalu bawaan.
  assert.equal(pickDaily("tips", even, custom)?.customId, null);
  // Promo hanya dari toko & hanya dalam periode.
  assert.equal(pickDaily("promo", at("2026-10-19T10:00:00"), custom)?.customId, "p1");
  assert.equal(pickDaily("promo", at("2026-10-21T10:00:00"), custom), null);
  assert.equal(activeCustom(custom, at("2026-10-17T23:59:00")).length, 1);
  assert.equal(activeCustom(custom, at("2026-10-20T23:59:00")).length, 2); // akhir periode inklusif
  // Rotasi 5 jenis saat ada promo aktif (4 bawaan + promo).
  const seen = new Set(Array.from({ length: 5 }, (_, i) => dailyKind(d18 + i * 86_400_000, true)));
  assert.deepEqual([...seen].sort(), ["fakta", "gaming", "motivasi", "promo", "tips"]);
  const seen4 = new Set(Array.from({ length: 4 }, (_, i) => dailyKind(d18 + i * 86_400_000)));
  assert.deepEqual([...seen4].sort(), ["fakta", "gaming", "motivasi", "tips"]);
  assert.deepEqual(dailyKinds(true)[0], "promo");
  assert.equal(dailyKinds(false).includes("promo"), false);
});

test("validateDailyItem", () => {
  const ok = { kind: "motivasi" as const, title: "Judul bagus", body: "Isi yang cukup panjang.", cta: "Chat kami" };
  assert.deepEqual(validateDailyItem(ok), {});
  assert.ok(validateDailyItem({ ...ok, emphasis: "tidak ada" }).emphasis);
  assert.ok(validateDailyItem({ ...ok, title: "x".repeat(71) }).title);
  assert.ok(validateDailyItem({ ...ok, kind: "tips", steps: ["a", "", "c"] }).steps);
  assert.deepEqual(validateDailyItem({ ...ok, kind: "tips", steps: ["a", "b", "c"] }), {});
  assert.ok(validateDailyItem({ ...ok, startsOn: "2026-10-20", endsOn: "2026-10-19" }).endsOn);
});

test("promo bertaut produk: harga, hemat, stok & berhenti otomatis", async () => {
  const { effectivePrice, discountPct, stockLabel } = await import("../src/lib/daily-content.ts");
  const p = { name: "SSD NVMe 1TB", price: 1_250_000, promoPrice: 1_100_000, stock: 3 };
  assert.equal(effectivePrice(p), 1_100_000);
  assert.equal(discountPct(p), 12);
  assert.equal(effectivePrice({ ...p, promoPrice: 1_300_000 }), 1_250_000); // promo > normal diabaikan
  assert.equal(discountPct({ ...p, promoPrice: null }), 0);
  assert.equal(stockLabel(0), "Stok habis");
  assert.equal(stockLabel(3), "Sisa 3 unit — stok terbatas");
  assert.equal(stockLabel(20), "Stok tersedia");
  const now = at("2026-10-18T10:00:00");
  const base = { kind: "promo" as const, title: "Promo", body: "Isi promo cukup panjang.", cta: "Pesan" };
  const items = [
    { id: "a", ...base, product: p },
    { id: "b", ...base, product: { ...p, stock: 0 } },
  ];
  assert.deepEqual(activeCustom(items, now).map((i) => i.id), ["a"]);
  const txt = dailyShareText("promo", { ...base, product: p }, "Max Computer");
  assert.match(txt, /SSD NVMe 1TB/);
  assert.match(txt, /~Rp 1\.250\.000~ \*Rp 1\.100\.000\* \(hemat 12%\)/);
  assert.match(txt, /Sisa 3 unit/);
  // Validasi tautan & harga promo.
  const ok = { kind: "promo" as const, title: "Judul promo", body: "Isi yang cukup panjang.", cta: "Pesan" };
  assert.deepEqual(validateDailyItem({ ...ok, productId: "p1", promoPrice: 900_000 }), {});
  assert.ok(validateDailyItem({ ...ok, promoPrice: 900_000 }).promoPrice);
  assert.ok(validateDailyItem({ ...ok, kind: "tips", steps: ["a", "b", "c"], productId: "p1" }).productId);
});

test("PC Gaming: pustaka 30 konten, langkah opsional, kunci statistik", async () => {
  const { builtinByKey } = await import("../src/lib/daily-content.ts");
  const g = DAILY_CONTENT.gaming;
  assert.equal(g.length, 30);
  assert.ok(g.filter((x) => x.steps).length >= 10, "cukup banyak tips berlangkah");
  for (const x of g) {
    if (x.steps) assert.equal(x.steps.length, 3);
    for (const st of x.steps ?? []) assert.ok(st.length <= 40, st);
    if (x.compare) assert.ok(x.compare.a.pct >= 0 && x.compare.b.pct <= 100);
  }
  assert.equal(builtinByKey("builtin:gaming:0")?.kind, "gaming");
  assert.equal(pickDaily("gaming", at("2026-10-18T10:00:00"))?.key.startsWith("builtin:gaming:"), true);
  const ok = { kind: "gaming" as const, title: "Judul gaming", body: "Isi konten gaming yang cukup.", cta: "Rakit PC" };
  assert.deepEqual(validateDailyItem(ok), {}); // tanpa langkah boleh
  assert.deepEqual(validateDailyItem({ ...ok, steps: ["a", "b", "c"] }), {});
  assert.ok(validateDailyItem({ ...ok, steps: ["a", "", ""] }).steps); // sebagian → ditolak
});

test("edisi 2027: pustaka baru 30/jenis, aktif mulai 1 Jan 2027 WIB, kunci statistik terpisah", async () => {
  const { DAILY_CONTENT_2027 } = await import("../src/lib/daily-content-2027.ts");
  const { contentEdition, builtinByKey, kindKicker } = await import("../src/lib/daily-content.ts");
  const oldTitles = new Set(Object.values(DAILY_CONTENT).flat().map((i) => i.title));
  for (const [kind, list] of Object.entries(DAILY_CONTENT_2027)) {
    assert.equal(list.length, 30, kind);
    const seen = new Set<string>();
    for (const it of list) {
      if (it.emphasis) assert.ok(it.title.includes(it.emphasis), `${kind}: "${it.emphasis}" tak ada di "${it.title}"`);
      assert.ok(it.title.length <= 70, `${kind}: judul terlalu panjang: ${it.title}`);
      assert.ok(it.cta.length >= 3 && it.cta.length <= 60, `${kind}: cta: ${it.cta}`);
      assert.ok(it.body.length >= 10 && it.body.length <= 240, `${kind}: body ${it.body.length}`);
      assert.ok(!oldTitles.has(it.title), `judul sama dgn edisi lama: ${it.title}`);
      assert.ok(!seen.has(it.title), `judul ganda: ${it.title}`);
      seen.add(it.title);
      for (const s of it.steps ?? []) assert.ok(s.length <= 40, `langkah terlalu panjang: ${s}`);
      if (it.compare) assert.ok(it.compare.b.pct <= 100 && it.compare.a.pct >= 0 && it.compare.a.pct <= it.compare.b.pct);
    }
  }
  assert.ok(DAILY_CONTENT_2027.tips.every((t) => t.steps?.length === 3));

  const lastOld = at("2026-12-31T23:59:00");
  const firstNew = at("2027-01-01T00:00:00");
  assert.equal(contentEdition(lastOld), 2026);
  assert.equal(contentEdition(firstNew), 2027);
  const p = pickDaily("tips", firstNew)!;
  assert.match(p.key, /^builtin:2027:tips:\d+$/);
  assert.ok(DAILY_CONTENT_2027.tips.includes(p.item));
  assert.match(pickDaily("tips", lastOld)!.key, /^builtin:tips:\d+$/);
  // Edisi bisa dipaksa (pratinjau).
  assert.match(pickDaily("fakta", lastOld, [], 2027)!.key, /^builtin:2027:fakta:/);

  assert.equal(builtinByKey("builtin:2027:gaming:3")!.item, DAILY_CONTENT_2027.gaming[3]);
  assert.equal(builtinByKey("builtin:2027:gaming:3")!.edition, 2027);
  assert.equal(builtinByKey("builtin:gaming:3")!.item, DAILY_CONTENT.gaming[3]);
  assert.equal(builtinByKey("builtin:2028:gaming:3"), null);
  assert.equal(builtinByKey("builtin:2027:promo:0"), null);

  assert.equal(kindKicker("motivasi", 2027), "MINDSET 2027");
  const txt = dailyShareText("tips", DAILY_CONTENT_2027.tips[0], "Max Computer", "0812", 2027);
  assert.match(txt, /⚡ \*SMART TIPS\*/);
  assert.match(txt, /👉 .*Max Computer/);
  assert.doesNotMatch(dailyShareText("tips", DAILY_CONTENT.tips[0], "Max Computer"), /⚡|👉/);
});
