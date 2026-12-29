import "server-only";

/**
 * Pola bayar anti klik ganda (servis, rakit PC, piutang, utang supplier):
 * 1. KUNCI baris dokumen dulu (update kecil) → pembayaran bersamaan antre;
 * 2. baca `paid` SETELAH terkunci, lalu bandingkan dengan `expectedPaid` dari layar.
 * Klik kedua / layar basi selalu membawa angka lama → ditolak.
 */
export function assertFreshPaid(paid: number, expectedPaid: number) {
  if (paid !== expectedPaid) {
    throw new Error("Tidak dicatat dua kali: pembayaran di sini baru saja berubah. Cek jumlah yang sudah dibayar (muat ulang bila perlu) sebelum mencatat lagi.");
  }
}
