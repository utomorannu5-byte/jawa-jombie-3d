# Setup Firebase (papan skor global + graffiti nama)

Tanpa setup ini game tetap jalan; username, skor, dan graffiti hanya tersimpan lokal di browser.

1. Buat project di https://console.firebase.google.com lalu tambah **Web App**.
2. Salin nilai config ke `.env` (lihat `.env.example`).
3. Aktifkan **Authentication → Anonymous**.
4. Buat **Cloud Firestore** (mode production), lalu publish isi `firestore.rules`:
   - Firebase Console → Firestore Database → Rules → tempel isi `firestore.rules` → Publish.
5. Untuk GitHub Pages, isi repo **Settings → Secrets and variables → Actions → Variables**:
   `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
   `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`.
   Workflow deploy sudah meneruskannya saat build.

Data tersimpan di koleksi `players/{uid}`: `username`, `bestScore`, `bestTime`, `difficulty`, `won`, `runs`, `updatedAt`.
Lihat data di Firebase Console → Firestore Database → `players`.
