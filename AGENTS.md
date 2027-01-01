# AGENTS.md

Panduan untuk AI agent / developer di repo **Jawa Jombie** (Gua Belanda Bojong Kenyot, by uTomoGimbot). Bahasa UI dan komunikasi: **Indonesia**. Pemilik proyek biasanya ingin saran dan diskusi dulu untuk perubahan besar.

## Prinsip

- Fitur khusus HP **tidak boleh mengubah pengalaman PC**. Gerbangnya `isTouchDevice()` (`src/ui/touch.ts`) dan kelas `html.touch`.
- Target pengembangan: laptop berspesifikasi lebih tinggi, serta HP. Default kualitas tetap `low` agar aman di HP.
- Tanpa file gambar/audio eksternal: geometri, `CanvasTexture`, WebAudio. Font dari `@fontsource`.
- Gaya karakter R15 yang membulat, kusam, dan menyeramkan.

## Arsitektur

- `simulation.ts`, `config.ts`, `level.ts`, `combat.ts`, `zombies.ts`, `world.ts`, `toast.ts` **wajib bebas DOM dan `three`**.
- State baru: tambahkan di `types.ts`, inisialisasi di `createInitialState`.
- `main.ts`: fixed timestep 60 Hz; aksi sekali tekan (tembak, pisau, interaksi, reload, ganti senjata) ditahan sampai dipakai satu sub-step. Lepas kendali lewat `input.release()`, bukan `document.exitPointerLock()` (tidak ada di iPhone). Di balik menu, render dibatasi.
- Suara: simulasi mengisi `state.soundEvents`; suara 3D dan ambience di `audio.updateWorld()`.
- Visual: `renderer.ts` (scene, entitas, post-processing), `cave.ts` (dinding digeser berdasarkan posisi dunia agar tanpa retak; collision tetap grid, tonjolan < radius pemain), `props.ts`, `viewmodel.ts` (shotgun, tangan, animasi reload), `horror.ts` (kotoran, wajah, rambut zombie).
- UI: `hud.ts` (data & overlay; hanya tombol `[data-role=cta]` yang memulai game), `menu.ts` + `theme.css` (splash, judul, menu, tata letak HUD), `minimap.ts`, `touch.ts`.
- Kualitas: Rendah (tanpa bloom/bayangan), Sedang (+ normal map, bloom, MSAA 2×), Tinggi (+ roughness map, MSAA 2×, bayangan senter 1024 + 1 obor 512). HP memakai preset khusus tanpa MSAA; Sedang HP: bayangan senter 512, Tinggi HP: + bloom + pixelRatio 1.5.
- TypeScript `strict`, `noUnusedLocals`; 2 spasi, kutip tunggal, titik koma.

## Konfigurasi gameplay (jangan ubah tanpa persetujuan)

- Pemain: HP 100, radius 0.4, kecepatan 4.6, i-frame 0.6 dtk.
- Shotgun: isi 2, reload 1.2 dtk, jeda tembak 0.55 dtk, 6 pelet (badan 5, kepala 9), cadangan maks 40.
- Pisau: damage 10, jangkauan 1.9 m, ±60°, cooldown 0.6 dtk.
- Amunisi awal (termasuk isi laras) / zombie / pengali damage: Mudah 16 / 3 / 0.6, Normal 10 / 8 / 1, Sulit 8 / 12 / 1.4. Sulit: 6 kotak amunisi, peluang drop 30%.
- Walker mati hanya oleh 2+ pelet di kepala atau tusukan dari belakang. Brute membengkak lalu meledak (asam); crawler merayap di atap lalu menerkam; spitter punya ancang-ancang 0.6 dtk; runner zigzag acak.
- AI: lihat ≤9 m (14 m saat sadar), dengar tembakan ≤15 m lewat jalur lorong, mencari ±8 dtk lalu menyerah.

## Belum dikerjakan / masalah diketahui

- Uji performa dan tata letak di HP asli; preset performa khusus HP; PWA.
- Obor, noda, dan percikan peluru bisa tenggelam atau melayang di dinding gua.
- Posisi wajah/rambut zombie dan tangan perlu dipoles lewat playtest.
- Lompat/jongkok dan depth of field: opsional, belum dibuat.
- `renderer.ts` masih sangat besar; layak dipecah.

## Perintah dan verifikasi

```bash
npm run typecheck
npm run build
./node_modules/.bin/esbuild src/game/simulation.ts --bundle --format=esm --outfile=/tmp/sim.mjs   # uji logika di Node
```

Tidak ada test suite permanen. Perubahan visual harus di-playtest di browser; jangan mengklaim teruji jika hanya lolos build. Jangan commit atau push tanpa diminta.

## Lingkungan & Catatan

- Proyek biasanya berada di drive Windows yang diakses dari WSL (`/mnt/c/...`). `vite.config.ts` memakai `server.watch.usePolling = true` (interval 300 ms). Jika HMR terasa basi, restart dev server dan hard refresh browser.
- **Platform `node_modules`:** Rollup/esbuild memasang binary platform-specific. Jika `node_modules/@rollup` berisi `rollup-win32-*` (hasil `npm install` di Windows), **jangan** menjalankan Vite dari WSL—akan gagal dengan `Cannot find module @rollup/rollup-linux-x64-gnu`. Jalankan dev server dari sisi Windows, misalnya lewat `cmd.exe /c "cd /d C:\Users\Utomo\Desktop\game-3d-three && npm run dev -- --host 127.0.0.1"`, lalu verifikasi dengan `curl.exe` Windows. Sebaliknya, jika `node_modules` berisi paket Linux, jalankan dari WSL. Hindari `npm install` dari platform yang berbeda karena akan mengganti binary platform.
- Dev server default: http://127.0.0.1:5173/.
- Pointer lock dan audio membutuhkan gestur klik pengguna; `audio.resume()` dipanggil dari tombol Mulai.
- Peringatan ukuran chunk >500 kB saat build adalah normal (Three.js).
- Build warning, pesan error TypeScript, dan hasil playtest sebaiknya dilaporkan apa adanya; jangan mengklaim fitur sudah teruji di browser jika hanya diuji di Node.

- Hantu figuran (pocong, kuntilanak): `ghosts.ts` (logika) dan `ghostfx.ts` (visual). Tanpa damage, jeda 45-90 dtk; kuntilanak melesat 0.5 dtk, pocong diam di pojok lalu kabur saat didekati, tidak muncul saat amunisi <=2, dikeroyok, atau mode tenang.

- Senjata temuan (`arsenal.ts`, `arsenalfx.ts`): revolver (selalu ada, sisa 2-5 peluru, 1 headshot membunuh walker) dan pistol suar (peluang 60%, 1-3 suar). Tanpa isi ulang. Tombol 3 dan 4.
