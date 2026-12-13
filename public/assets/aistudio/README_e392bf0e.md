# Personal Finance v2.16 (Anchor-Based Live Cash & RDN Engine + Source Badges RK/CC)

## Pembaruan Utama v2.16
1. **Mesin Saldo Dinamis Berbasis Anchor (`src/utils/liveCashEngine.js` + `backend/Code.gs`):**
   - Kunci titik saldo awal (*Anchor*) terpisah untuk **BCA**, **Cash RDN Stockbit**, dan **Tagihan CC BCA** di sheet **`CASH_ANCHORS`**.
   - Saldo dihitung **100% live & reaktif**: input gaji/pemasukan manual, edit nominal, hapus baris dobel, atau email otomatis langsung memperbarui saldo seketika lengkap dengan breakdown (`Anchor + Δ Mutasi → Live`).
   - Tombol shortcut **`Akhir Bln Lalu`** dan **`Sekarang`** di panel edit Cash, plus tombol 1-klik **Kunci Anchor** langsung dari PDF RK BCA, Billing CC, dan SOA Stockbit sesuai tanggal akhir periode PDF.
2. **Sheet `CASH_TRANSFERS` untuk Pelunasan Kartu Kredit:**
   - Pelunasan CC (dari email myBCA, Import PDF RK BCA, atau tombol **`+ Catat Bayar CC`**) dicatat ke `CASH_TRANSFERS`, memotong Saldo BCA & Tagihan CC tanpa menggandakan pengeluaran bulanan.
3. **Badge Sumber Transaksi Ringkas (`RK`, `CC`, `RDN`, `Tunai`):**
   - Ditampilkan langsung di setiap baris transaksi (kolom **Sumber** di desktop & pill mini di samping tanggal pada mobile), lengkap dengan **filter Sumber** di bar pencarian dan dukungan edit sumber inline (ikut tersimpan saat **Simpan Semua**).

## Cara Deploy v2.16 (Database 100% Aman Tanpa Rewrite)
1. **Frontend:** Ekstrak `rifqi-finance-ai-v2.16.zip` menimpa folder proyek lokal lalu jalankan `npm run deploy`.
2. **Backend Apps Script:**
   - Timpa `Code.gs` dengan `Code_v2.16.txt` → **Deploy → Manage deployments → Edit (ikon pensil) → Version: New version → Deploy**.
   - Timpa `GmailBca_AutoSync.gs` dengan `GmailBca_AutoSync_v2.16.txt` → `Cmd + S`.
