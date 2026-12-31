# Jawa Jombie 3D

_Gua Belanda Bojong Kenyot_ — by **uTomoGimbot**

Game FPS horor di browser (PC dan HP): cari kunci, temukan pintu keluar, dan bertahan dari zombie di gua peninggalan kolonial. Dibuat dengan Three.js, TypeScript, dan Vite. Model, tekstur, dan suara dibuat secara prosedural; font dibundel lewat paket `@fontsource`.

## Fitur

- Labirin acak bernuansa gua: dinding batu, stalaktit, lengkungan bata, rel, lentera, peti.
- Shotgun laras ganda (reload 2 peluru) dan pisau, dengan tangan pemain.
- 5 jenis zombie: Walker, Runner, Brute, Spitter, Crawler. Mereka melihat, mendengar lewat lorong, mencari posisi terakhir Anda, dan mengepung.
- Suara 3D, gema, musik ketegangan, dan opsi kurangi guncangan/kilatan (mode tenang).
- Layar pembuka, menu, HUD ala FPS, minimap (setelah menemukan Peta Tua).
- Kesulitan Mudah/Normal/Sulit, kualitas grafis, rekor waktu.
- Nama pemain, papan skor global (Firebase, fallback lokal di browser), dan graffiti nama pemain di dinding gua. Petunjuk setup ada di [FIREBASE.md](FIREBASE.md).

## Kontrol PC

| Tombol            | Aksi                          |
| ----------------- | ----------------------------- |
| `W A S D` / panah | Bergerak                      |
| Mouse, klik kiri  | Membidik, menembak/menebas    |
| `R`               | Reload (otomatis saat kosong) |
| `1` / `2`         | Shotgun / pisau               |
| `F`               | Tebasan cepat                 |
| `E`               | Membuka pintu (butuh kunci)   |
| `M`               | Memperbesar peta              |
| `Esc`             | Jeda                          |

## Kontrol HP (mode mendatar)

Joystick kiri untuk bergerak, geser sisi kanan untuk melihat. Tombol: Tembak (bisa sambil digeser), Reload, Pisau, Ganti, Buka, Peta (tampil/sembunyi), dan Jeda. Ada bantuan bidik ringan.

## Menjalankan

Butuh Node.js 18+ (disarankan 20 atau 22).

```bash
npm install
npm run dev              # http://127.0.0.1:5173/
npm run dev -- --host    # untuk tes di HP (Wi-Fi yang sama, buka alamat "Network")
npm run build            # typecheck + build ke dist/
npm run preview
```

`node_modules` bergantung pada platform: jalankan `npm install` dan `npm run dev` di lingkungan yang sama (sama-sama Windows atau WSL). Jika HP tidak bisa membuka, periksa Windows Firewall.

Untuk dimainkan orang lain, unggah isi `dist/` ke hosting statis (Netlify, Vercel, GitHub Pages; untuk subfolder, atur `base` di `vite.config.ts`).

## Struktur

```text
src/main.ts, settings.ts
src/game/  simulation, config, level, combat, zombies, world, maze, types, toast   (logika)
           renderer, cave, props, viewmodel, horror, surface-maps, textures, particles, audio, input
src/ui/    hud, menu, minimap, touch, theme.css
index.html (CSS dasar HUD dan minimap)
```
