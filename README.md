# Jawa Jombie 3D

Game shooter escape dungeon 3D orang pertama (FPS) yang dibuat dengan **Three.js**, **TypeScript**, dan **Vite**. Semua aset—labirin, tekstur, model zombie, efek, dan suara—dibuat secara prosedural; tidak ada file gambar atau audio eksternal.

## Fitur

- **Labirin prosedural**: labirin 9×9 sel dengan seed acak tiap permainan, dinding blok/lantai baseplate/plafon panel bertekstur Roblox kusam (bevel dan stud aus, lumut/noda/retakan dalam satu `CanvasTexture` per permukaan), decal lumut/genangan/darah, obor berlapis dengan bara dan asap (pool 6 lampu terdekat), kabut rendah, debu di kerucut senter, bayangan senter dan obor terdekat.
- **Post-processing**: bloom HDR selektif (api obor, mata zombie, proyektil asam, kunci, muzzle flash, impact), color grading sinematik, vignette, grain film halus, dan denyut merah di tepi layar saat HP rendah.
- **Polish karakter**: zombie dengan struktur Roblox R15 (15 bagian tubuh) + estetika L4D2 (kulit pucat/hijau, kain sobek, noda darah, rahang & gigi terbuka, kantung lendir spitter) dengan animasi prosedural lunge, recoil saat kena tembak, dan roboh; viewmodel pistol (slide, sight, grip berpanel) dan pisau (bilah fuller, arc slash).
- **Kontrol FPS**: pointer lock, gerak `WASD`/panah, collision dengan dinding, dan senjata yang terlihat di layar.
- **Sistem tempur**:
  - Pistol hitscan: body shot 10 damage, headshot 20 damage, cooldown 0.22 detik.
  - Pisau (`F`): 10 damage, jangkauan 1.9 m, sudut ±60°, cooldown 0.6 detik, tanpa amunisi.
  - Efek tracer, muzzle flash dua lapis, impact darah/percikan/asam dengan droplet, hitmarker, recoil, slide blowback pistol, dan arc tebasan pisau.
- **5 jenis zombie** dengan AI dan perilaku berbeda (lihat tabel di bawah).
- **Kesulitan**: tiga tingkat (Mudah, Normal, Sulit) yang mengubah jumlah zombie, pengali damage, dan amunisi awal.
- **Pengaturan**: kualitas grafis (Tinggi/Sedang/Rendah), volume, bisukan suara (mute), sensitivitas mouse, opsi pengurangan guncangan/kilatan, serta rekor waktu tercepat per kesulitan; tersimpan di `localStorage` browser.
- **Survival**: HP pemain 100, i-frame 0.6 detik setelah kena serangan, knockback, layar bergetar, dan vignette merah.
- **Item**:
  - 9 kotak amunisi (masing-masing +5 peluru; amunisi awal 10, maksimal 40).
  - Kunci untuk membuka pintu keluar.
  - **Peta Tua** yang membuka minimap.
  - Drop amunisi dari zombie: peluang 60%, berisi 1–2 peluru.
- **Minimap**: tersembunyi sampai Peta Tua ditemukan. Tampil north-up, menandai jejak lorong yang sudah dikunjungi, posisi pemain, dan pintu keluar hanya setelah kunci dibawa. Tekan `M` untuk memperbesar (200 px → 380 px).
- **HUD & overlay**: bar HP, amunisi, kunci, jumlah zombie terbunuh, waktu, petunjuk interaksi, toast, overlay jeda dengan pengaturan, serta overlay menang/kalah dengan statistik dan rekor waktu. Restart dilakukan di dalam halaman tanpa memuat ulang.
- **Audio prosedural**: efek suara WebAudio untuk tembakan, pisau, kena pukul, zombie, erangan, ludah asam, item, pintu, kemenangan, dan kekalahan, ditambah langkah kaki saat pemain bergerak, detak jantung yang makin cepat saat HP menurun (< 60%), geraman zombie saat mulai menyerang, stinger disonan pada momen bahaya, serta kontrol volume/mute yang ikut meredam saat mode kurangi efek aktif.

## Teknologi

| Komponen | Teknologi |
| --- | --- |
| Render 3D | Three.js `^0.170` |
| Bahasa | TypeScript `^5.7` (strict) |
| Build tool | Vite `^6` |
| Audio | WebAudio API (disintesis langsung) |
| UI & minimap | HTML/CSS di `index.html` + Canvas 2D |
| Simulasi | TypeScript murni, bebas DOM |

## Menjalankan

Prasyarat: Node.js 18+ (disarankan 20 atau 22) dan browser desktop dengan dukungan WebGL serta pointer lock.

```bash
npm install
npm run dev
```

Buka **http://127.0.0.1:5173/**, lalu klik di mana saja pada layar untuk mulai bermain.

### Script npm

| Perintah | Fungsi |
| --- | --- |
| `npm run dev` | Menjalankan server pengembangan Vite di port 5173 |
| `npm run build` | Typecheck (`tsc --noEmit`) lalu build produksi ke folder `dist/` |
| `npm run preview` | Menyajikan hasil build produksi |
| `npm run typecheck` | Memeriksa tipe TypeScript tanpa build |

> Proyek ini biasa dijalankan dari WSL dengan folder di drive Windows. `vite.config.ts` sudah mengaktifkan polling watcher agar perubahan file terdeteksi. Jika modul terasa tidak terbarui, restart dev server lalu hard refresh browser (`Ctrl+F5`).
>
> **Penting (WSL vs Windows):** Rollup dan esbuild memasang binary sesuai platform saat `npm install`. Jalankan `npm run dev` dari terminal yang sama platformnya dengan `node_modules`:
> - Jika `npm install` dijalankan di **Windows**, jalankan dev server dari **Windows** juga.
> - Jika `npm install` dijalankan di **WSL/Linux**, jalankan dev server dari **WSL**.
>
> Gejala salah platform: `Cannot find module @rollup/rollup-linux-x64-gnu` (saat menjalankan di WSL dengan `node_modules` hasil install Windows) atau `Cannot find module @rollup/rollup-win32-x64-msvc` (sebaliknya).

## Kontrol

| Tombol | Aksi |
| --- | --- |
| `W` `A` `S` `D` / panah | Bergerak |
| Mouse | Melihat sekeliling |
| Klik kiri | Menembak |
| `F` | Menebas dengan pisau |
| `E` | Membuka pintu keluar (butuh kunci) |
| `M` | Memperbesar / mengecilkan peta |
| `Esc` | Melepas pointer lock (jeda) |

Saat jeda (`Esc`) atau setelah menang/kalah, overlay menampilkan panel pengaturan: kesulitan, kualitas grafis (Tinggi/Sedang/Rendah), volume, bisukan suara, sensitivitas mouse, opsi kurangi guncangan/kilatan, dan tombol **Mulai baru**. Mengganti kesulitan langsung memulai permainan baru. Setelah menang atau kalah, klik overlay (atau tombol **Mulai baru**) untuk mengulang permainan tanpa memuat ulang halaman.

## Alur Permainan

1. Kamu mulai di salah satu sel labirin dengan HP 100 dan amunisi awal sesuai kesulitan (16 / 10 / 8 peluru).
2. Cari **kunci** di sel buntu yang jauh dari titik awal, sambil menghadapi 3–7 zombie yang tersebar di labirin.
3. **Peta Tua** berada di sel buntu acak yang cukup jauh dari titik awal; mengambilnya mengaktifkan minimap.
4. Buka **pintu keluar** di sel buntu terjauh dengan menekan `E` saat membawa kunci. Tidak semua zombie harus dibunuh untuk menang.
5. Jika HP mencapai 0, permainan berakhir dengan layar **Kamu Gugur**.

## Kesulitan & Pengaturan

| Kesulitan | Jumlah zombie | Pengali damage | Amunisi awal |
| --- | --- | --- | --- |
| **Mudah** | 3 | 0.6× | 16 |
| **Normal** (default) | 5 | 1× | 10 |
| **Sulit** | 7 | 1.4× | 8 |

- Pengali damage berlaku untuk serangan jarak dekat zombie dan proyektil Spitter.
- Pada kesulitan Sulit, 7 zombie dibentuk dengan mengulang tipe Walker dan Runner.
- Pengaturan dan rekor waktu tercepat per kesulitan disimpan di `localStorage` dengan kunci `jawa-jombie-settings`.
- Kualitas grafis: **Tinggi** (MSAA 4×, bloom penuh, bayangan senter 1024px + 2 obor, partikel/debu penuh, mist, grain), **Sedang** (MSAA 2×, bloom lebih ringan, bayangan senter + 1 obor, partikel dikurangi, mist), **Rendah** (tanpa MSAA/bloom/grain, tanpa bayangan, tanpa debu/mist/asap, pixel ratio 1). Bisa diganti langsung tanpa memulai ulang permainan.

## Jenis Zombie

| Zombie | HP | Kecepatan | Damage | Ciri |
| --- | --- | --- | --- | --- |
| **Walker** | 40 | 1.6 | 10 | Pengejar standar dengan serangan jarak dekat. |
| **Runner** | 25 | 3.2 | 8 | Cepat dan rapuh; berbahaya di lorong panjang. |
| **Brute** | 120 | 1.1 | 25 | Lambat, besar, dan tanki; pukulan sangat menyakitkan. |
| **Spitter** | 35 | 1.4 | 12 | Menyerang dari jarak jauh dengan proyektil asam (3–11 m, cooldown 2 detik) dan mundur bila pemain mendekat (<3 m). |
| **Crawler** | 20 | 2.2 | 6 | Bertubuh rendah, bergerak zigzag, dan sulit ditembak kepalanya. |

### Perilaku AI

- Zombie awalnya diam (idle) dan baru mengejar setelah **melihat pemain** (jarak ≤9 m dengan garis pandang) atau **mendengar tembakan** (jarak ≤15 m).
- Setelah alert, zombie mengikuti **flow field BFS** menuju posisi pemain yang diperbarui setiap 0.35 detik.
- Terdapat pemisahan sederhana antar-zombie agar tidak menumpuk, dan gerakan zombie selalu menghormati collision dinding.
- Zombie yang mati roboh selama 0.7 detik lalu dihapus dari permainan.

## Struktur Proyek

```text
.
├── index.html                  # Shell HTML + seluruh CSS HUD, overlay, dan minimap
├── package.json
├── vite.config.ts              # Port 5173 + polling watcher untuk WSL
├── tsconfig.json
├── AGENTS.md                   # Panduan singkat untuk kontributor/AI agent
└── src
    ├── main.ts                 # Bootstrap, game loop, pointer lock, restart in-page, audio
    ├── settings.ts             # Simpan/muat pengaturan & rekor waktu di localStorage
    ├── game
    │   ├── types.ts            # Semua tipe & interface state permainan
    │   ├── maze.ts             # Generator labirin, RNG, BFS jarak, line-of-sight, raycast
    │   ├── simulation.ts       # State awal, applyLook, dan satu langkah simulasi
    │   ├── config.ts           # Konstanta gameplay, DIFFICULTIES, data zombie
    │   ├── level.ts            # Penempatan item & spawn zombie
    │   ├── combat.ts           # Tembak, pisau, damage, knockback
    │   ├── zombies.ts          # AI dan gerak zombie
    │   ├── world.ts            # Proyektil, pickup, pintu, efek
    │   ├── toast.ts            # Pesan singkat
    │   ├── input.ts            # Keyboard, mouse, pointer lock
    │   ├── audio.ts            # Efek suara, langkah kaki, detak jantung WebAudio prosedural
    │   ├── textures.ts         # Tekstur prosedural (albedo/bump/roughness), decal, mist
    │   ├── particles.ts        # Partikel bara/asap obor dan debu di kerucut senter
    │   └── renderer.ts         # Scene Three.js, dungeon, zombie, item, efek, senjata, bayangan, post-processing
    └── ui
        ├── hud.ts              # HUD, overlay jeda/menang/kalah, pengaturan, toast, hitmarker
        └── minimap.ts          # Minimap "Peta Tua" berbasis Canvas 2D
```

## Arsitektur Singkat

- **Simulasi bebas DOM** — `src/game/` (`simulation.ts`, `config.ts`, `level.ts`, `combat.ts`, `zombies.ts`, `world.ts`, `toast.ts`) tidak mengimpor `three` maupun API browser, sehingga logika permainan bisa diuji langsung di Node.js. `src/settings.ts` terpisah karena memakai `localStorage`.
- **Fixed timestep 60 Hz** — `main.ts` mengakumulasi delta waktu dan memanggil `stepSimulation` dengan `FIXED_DT = 1/60`.
- **Restart in-page** — `newGame()` di `main.ts` membuang renderer lama, membuat state baru sesuai kesulitan, mereset input/HUD, lalu meminta pointer lock lagi.
- **Input sekali tekan** — tembakan, interaksi, dan tebasan pisau ditahan sampai diproses satu sub-step fisika; `M` diproses per frame oleh HUD.
- **Event suara** — simulasi hanya mendorong nama suara ke `state.soundEvents`; `main.ts` meneruskannya ke `GameAudio`.
- **Renderer membaca state** — zombie, proyektil, drop, dan efek disinkronkan setiap frame dari `SimState`; visual dinamis dibersihkan saat entitasnya hilang dari state.
- **Tanpa aset eksternal** — tekstur dan glow dibuat dengan `CanvasTexture`; model memakai geometri primitif Three.js.

## Catatan Pengembangan

- Folder `node_modules/` dan `dist/` tidak di-commit (lihat `.gitignore`).
- Stage 1 (labirin/FPS), Stage 2 (menembak, item, pintu, HUD, audio), minimap, dan Stage 3 (zombie, tempur, survival) sudah selesai.
- Logika simulasi dipecah menjadi modul-modul kecil di `src/game/`; `simulation.ts` mengekspor ulang konstanta dari `config.ts` untuk kompatibilitas.
- Restart, kesulitan, pengaturan, dan rekor waktu berjalan di dalam halaman tanpa reload.
- Build produksi dapat menampilkan peringatan ukuran chunk di atas 500 kB karena menyertakan Three.js; ini normal.
