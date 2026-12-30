# AGENTS.md

Panduan kerja untuk AI coding agent / kontributor di repo **Jawa Jombie 3D**.

## Ringkasan Proyek

Game FPS escape dungeon berbasis browser: pemain menjelajahi labirin prosedural, mencari kunci untuk membuka pintu keluar, sambil bertahan dari 3–7 zombie sesuai tingkat kesulitan. Dibangun dengan Three.js `^0.170`, TypeScript `^5.7` (strict), dan Vite `^6`. Tidak ada aset eksternal—seluruh tekstur, model, efek, dan suara dibuat secara prosedural. Bahasa UI dan komunikasi dengan pemilik proyek adalah **Indonesia**.

## Status Saat Ini

- **Stage 1** (labirin prosedural, FPS, collision, pencahayaan) — selesai.
- **Stage 2** (menembak, kotak amunisi, kunci, pintu keluar, HUD, SFX) — selesai.
- **Minimap "Peta Tua"** (tersembunyi sampai item diambil, `M` memperbesar) — selesai.
- **Stage 3** (5 tipe zombie + AI, HP/damage, pisau `F`, drop amunisi, HUD tempur, overlay kalah) — selesai.
- **Refactor & pengaturan**: logika simulasi dipecah ke beberapa modul; ditambah kesulitan Mudah/Normal/Sulit, panel pengaturan (kualitas grafis, volume, sensitivitas, kurangi efek), rekor waktu per kesulitan, dan restart in-page.
- **Upgrade visual Tahap 1–4**: tekstur prosedural ber-bump/roughness + decal, bayangan senter/obor terdekat, obor berlapis dengan bara/asap, debu di kerucut senter, kabut rendah, preset kualitas grafis Tinggi/Sedang/Rendah, post-processing (bloom HDR selektif, color grading, vignette, grain, denyut merah saat HP rendah), serta polish karakter/senjata/VFX (rahang & gigi zombie, lengan beruas dengan cakar, animasi lunge/recoil, slide blowback pistol, arc tebasan pisau, droplet impact).
- Restart permainan memakai `newGame()` di `main.ts` (membuang renderer lama lalu membuat state/renderer baru), bukan `window.location.reload()`.

## Perintah Penting

```bash
npm install
npm run dev -- --host 127.0.0.1   # http://127.0.0.1:5173/
npm run typecheck                 # tsc --noEmit
npm run build                     # typecheck + vite build -> dist/
```

- Tidak ada test suite permanen di repo. Tes logika ad-hoc dapat dibuat di `/tmp/opencode` (jangan menambah file tes sementara ke repo tanpa diminta).
- Untuk menguji simulasi di Node, bundel dulu dengan esbuild:

```bash
./node_modules/.bin/esbuild src/game/simulation.ts --bundle --format=esm --outfile=/tmp/opencode/sim.mjs
./node_modules/.bin/esbuild src/game/maze.ts --bundle --format=esm --outfile=/tmp/opencode/maze-test.mjs
```

  Jika tersedia di lingkungan kerja, jalankan `/tmp/opencode/test-stage2.mjs`, `test-stage3.mjs`, dan `test-map.mjs` setelah membundel ulang.

## Aturan Arsitektur

- **Logika simulasi (`simulation.ts`, `config.ts`, `level.ts`, `combat.ts`, `zombies.ts`, `world.ts`, `toast.ts`) wajib bebas DOM**—jangan mengimpor `three`, memakai `document`, `window`, atau API browser lain di dalamnya. Ini menjaga logika game bisa diuji di Node.
- **`src/game/types.ts`** adalah sumber tipe bersama. Field state baru harus ditambahkan di interface dan diinisialisasi di `createInitialState`, lalu dikonsumsi oleh renderer/HUD.
- **Alur frame (`src/main.ts`)**:
  - `input.read()` mengembalikan `InputState`.
  - Aksi sekali tekan (`shoot`, `interact`, `melee`) ditahan sebagai pending dan hanya dikonsumsi oleh **satu** sub-step fisika. `applyLook` dipanggil sekali per frame.
  - `stepSimulation(state, input, FIXED_DT)` berjalan dengan fixed timestep 60 Hz dan langsung kembali jika `!input.pointerLocked` atau `state.status !== 'playing'`.
  - `toggleMap` diproses sekali per frame oleh HUD (hanya saat playing dan pointer terkunci).
  - Saat status bukan `playing`, `main.ts` memanggil `document.exitPointerLock()`.
- **Suara**: simulasi hanya mendorong nama suara ke `state.soundEvents`. `main.ts` menguras queue dan memanggil `GameAudio.play`. Jangan panggil audio atau DOM dari simulasi. `GameAudio` (WebAudio prosedural) punya `setMuted`/`setVolume`, `update(dt, moving, hpRatio)` yang memicu langkah kaki saat bergerak dan detak jantung saat HP < 60% (diredam `reduceEffects`), stinger disonan untuk event bahaya (`hurt`/`zombieAttack`/`spit`/`lose`), dan `stopAll()` yang dipanggil `newGame()` agar node aktif serta timer tidak menumpuk; `dispose()` menutup `AudioContext` saat `beforeunload`.
- **Renderer (`src/game/renderer.ts`)**:
  - Satu instance aktif pada satu waktu; `newGame()` memanggil `dispose()` (termasuk `forceContextLoss()` dan menghapus canvas) lalu membuat `GameRenderer` baru. Scene, kamera, dan mesh statis dibuat di constructor.
  - Entitas dinamis (zombie, proyektil, drop) disinkronkan dari state ke `Map` berdasarkan `id` setiap frame. Saat entitas hilang dari state, panggil `destroyObject` untuk membersihkan geometry/material (jangan dispose `glowTexture` bersama).
  - Efek dampak memakai pool `MAX_IMPACTS = 16` dan warna sesuai `impact.kind` (`spark` / `blood` / `acid`), ditambah droplet `Points` (`MAX_IMPACT_BURST = 72`) yang jumlahnya mengikuti `profile.impactDroplets` (0 di kualitas Rendah).
  - Zombie dibangun dengan struktur Roblox R15 (15 bagian tubuh: kepala, torso atas/bawah, lengan/kaki atas/bawah/tangan/kaki) dengan estetika L4D2 (kulit pucat/hijau, kain sobek, noda darah, rahang & gigi terbuka). Animasi prosedural dari field state (`moving`, `bobPhase`, `attackAnim`, `hitFlash`, `deathTimer`); hitbox simulasi tidak berubah karena memakai angka di `ZOMBIE_CONFIGS`.
  - `reduceEffects` mematikan screen shake, bloom, dan dust; mengecilkan muzzle light; serta meredam vignette, hurt flash, dan grain. Properti ini berupa setter yang langsung menerapkan ulang toggle bloom & budget partikel saat diubah dari panel pengaturan.
  - `src/game/textures.ts` membuat tekstur prosedural gaya Roblox kusam (satu `CanvasTexture` per permukaan: blok dinding ber-bevel, lantai baseplate ber-stud, plafon panel, masing-masing dengan lumut/noda/retakan di map yang sama; plus decal dan mist); `src/game/particles.ts` mengelola `Points` untuk bara/asap obor dan debu senter. Obor memakai pool `MAX_TORCH_LIGHTS = 6` `PointLight` yang ditempatkan ke obor terdekat (slot 0 = paling dekat; hanya `torchShadowCount` terdekat yang cast shadow) agar shader tetap ringan di iGPU.
  - Post-processing memakai `EffectComposer` (HDR `HalfFloatType`): `RenderPass` dunia → `RenderPass` viewmodel terpisah (`viewScene`/`viewCamera`, `clear=false`) → `UnrealBloomPass` → `OutputPass` → `ShaderPass` grading (`GradeShader`). Bloom hanya mengambil material/emisi HDR di atas ambang (`hdrColor()`); viewmodel memakai pencahayaan scene terpisah agar tidak ikut bloom. Saat mengubah kualitas, composer dibangun ulang bila jumlah sample MSAA berubah (`ensureComposer`/`disposeComposer`).
  - Kualitas grafis (`quality`: `high`/`medium`/`low`, default `low` agar aman di iGPU ThinkPad X240) diatur lewat `GameRenderer.setQuality()`: pixel ratio yang di-clamp, MSAA, bloom (aktif di Tinggi/Sedang kecuali `reduceEffects`), grain, `shadowMap.enabled` + bayangan senter, jumlah obor yang cast shadow (0–2 terdekat), budget partikel, dan mist. Material/objek yang terlihat memakai `castShadow`/`receiveShadow`; jangan buat bayangan untuk sprite/partikel/viewmodel.
  - Jangan menambah aset biner; gunakan geometri primitif, `CanvasTexture`, dan WebAudio.
- **HUD (`src/ui/hud.ts` + `index.html`)**:
  - `createHud(root, callbacks, settings)` membangun ulang isi `#hud` lewat `innerHTML`, lalu `createMinimap(root)` menambahkan DOM minimap.
  - Semua CSS HUD, overlay, dan minimap berada di `index.html` (tidak ada file CSS terpisah).
  - Overlay tampil bila `!locked || state.status !== 'playing'`. Saat tersembunyi, overlay diberi `inert` / `aria-hidden` dan fokus di dalamnya di-blur agar kontrol pengaturan tidak bisa terpicu lewat keyboard saat bermain.
  - Klik overlay memanggil `onStart` (meminta pointer lock) saat playing, atau `onRestart` (newGame in-page) saat menang/kalah. Panel pengaturan memanggil `onSettings(patch)`; mengganti kesulitan memicu `newGame()`. Tombol "Mulai baru" memanggil `onRestart`.
  - `settings` dimuat/disimpan oleh `src/settings.ts` (`localStorage`, kunci `jawa-jombie-settings`) dan divalidasi sebelum dipakai.
  - Jangan hardcode jumlah zombie di HUD; gunakan `state.zombieCount` dan `state.zombiesKilled`. `ZOMBIE_COUNT` (5) hanya nilai lama untuk kesulitan normal; konstanta gameplay diimpor dari `config.ts` (di-re-export oleh `simulation.ts`).
- **Tipe & gaya**: `strict`, `noUnusedLocals`, dan `noUnusedParameters` aktif. Tidak ada path alias. Ikuti gaya kode di sekitarnya: titik koma, indentasi 2 spasi, dan kutip tunggal.

## Konfigurasi Gameplay (jangan diubah tanpa persetujuan)

- **Pemain**: HP 100, radius 0.4, kecepatan 4.6, tinggi mata 1.7, i-frame 0.6 dtk, knockback 0.3.
- **Pistol**: cooldown 0.22 dtk; amunisi maks 40; body 10, headshot 20; amunisi awal mengikuti kesulitan.
- **Pisau (`F`)**: damage 10, jangkauan 1.9 m, sudut ±60°, cooldown 0.6 dtk, tanpa amunisi.
- **Kotak amunisi**: 9 buah, +5 per kotak.
- **Kesulitan** (`DIFFICULTIES` di `config.ts`):

  | Kesulitan | Zombie | Pengali damage | Amunisi awal |
  | --- | --- | --- | --- |
  | Mudah | 3 | 0.6× | 16 |
  | Normal (default) | 5 | 1× | 10 |
  | Sulit | 7 | 1.4× | 8 |

  `damageMul` mengalikan damage jarak dekat zombie (`zombie.damage`) dan damage proyektil Spitter (`SPITTER_DAMAGE * state.damageMul`). Kesulitan Sulit mengulang tipe Walker dan Runner karena hanya ada 5 tipe.
- **Zombie** (`ZOMBIE_CONFIGS`): walker, runner, brute, spitter, crawler. Normal memakai satu tiap tipe; jumlah total mengikuti kesulitan.
- **Spawn zombie**: sel berbeda sejumlah `zombieCount`; utamakan jarak BFS ≥5 dari start; tidak pernah di sel start, pintu keluar, kunci, Peta Tua, atau kotak amunisi.
- **AI**: flow field BFS diperbarui tiap 0.35 dtk; deteksi lewat LOS ≤9 m atau mendengar tembakan ≤15 m; alert permanen; pemisahan sederhana antar-zombie.
- **Spitter**: meludah tiap 2 dtk saat ada LOS dan jarak 3–11 m (proyektil 9.5 m/s, damage 12 × `damageMul`), mundur bila pemain <3 m.
- **Drop amunisi**: peluang 60%, jumlah 1–2 peluru; pickup dibatasi `maxAmmo`.
- **Kematian zombie**: animasi roboh 0.7 dtk lalu dihapus dari `state.zombies`; jumlah kematian disimpan di `zombiesKilled`.
- **Pengaturan** (`src/settings.ts`): `difficulty`, `quality` (`high`/`medium`/`low`, default `low`), `volume` (0–1), `muted` (boolean, default `false`), `sensitivity` (0.3–2.5), `reduceEffects`, dan `best` (waktu tercepat per kesulitan) disimpan di `localStorage`; nilai yang dimuat dinormalisasi/di-clamp. Rekor diperbarui di `main.ts` saat status `won`.
- **Level**: pintu keluar di sel buntu terjauh dari start, kunci di sel buntu dengan skor jarak terbaik dari start + pintu, Peta Tua di sel buntu acak berjarak BFS ≥4 (fallback ke yang terjauh), kotak amunisi mengisi sel buntu tersisa lalu sel lain.

## Alur Verifikasi

Setelah mengubah kode:

1. `npm run typecheck`
2. `npm run build`
3. Untuk perubahan logika: uji `simulation.ts`/`maze.ts` di Node (lihat perintah esbuild di atas). Cakup regresi raycast, spawn, map, combat, AI.
4. Untuk perubahan UI/renderer: pastikan dev server menyajikan modul terbaru (`curl -sS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5173/`), lalu minta pemilik proyek hard refresh (`Ctrl+F5`) dan playtest. Di lingkungan ini tidak ada Chromium Linux; Chrome/Edge Windows dapat dipanggil lewat `/mnt/c/Program Files/Google/Chrome/Application/chrome.exe --headless=new ...` untuk smoke test, tetapi proses headless bisa lama saat shutdown.
5. Jangan commit, push, atau mengubah riwayat Git tanpa diminta eksplisit.

## Lingkungan & Catatan

- Proyek biasanya berada di drive Windows yang diakses dari WSL (`/mnt/c/...`). `vite.config.ts` memakai `server.watch.usePolling = true` (interval 300 ms). Jika HMR terasa basi, restart dev server dan hard refresh browser.
- **Platform `node_modules`:** Rollup/esbuild memasang binary platform-specific. Jika `node_modules/@rollup` berisi `rollup-win32-*` (hasil `npm install` di Windows), **jangan** menjalankan Vite dari WSL—akan gagal dengan `Cannot find module @rollup/rollup-linux-x64-gnu`. Jalankan dev server dari sisi Windows, misalnya lewat `cmd.exe /c "cd /d C:\Users\Utomo\Desktop\game-3d-three && npm run dev -- --host 127.0.0.1"`, lalu verifikasi dengan `curl.exe` Windows. Sebaliknya, jika `node_modules` berisi paket Linux, jalankan dari WSL. Hindari `npm install` dari platform yang berbeda karena akan mengganti binary platform.
- Dev server default: http://127.0.0.1:5173/.
- Pointer lock dan audio membutuhkan gestur klik pengguna; `audio.resume()` dipanggil dari klik overlay.
- Peringatan ukuran chunk >500 kB saat build adalah normal (Three.js).
- Build warning, pesan error TypeScript, dan hasil playtest sebaiknya dilaporkan apa adanya; jangan mengklaim fitur sudah teruji di browser jika hanya diuji di Node.
