---
name: find-skills
description: "Discover, inspect, audit, and safely install new Hermes skills from Skills Hub (skills.sh, ClawHub, GitHub) using native Python hermes skills CLI — zero npx required."
version: 1.0.0
author: Hermes 3D Avatar
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [skills, discovery, hub, learning, core]
    core: true
    mandatory: true
prerequisites:
  commands: [hermes]
---

# Find Skills — Penemuan & Pembelajaran Skill Otomatis (Hermes Native Hub)

Skill inti ini membantu Hermes mempelajari kemampuan baru saat menghadapi tugas yang belum dikuasai, menggunakan ekosistem native Python `hermes skills` (mendukung **skills.sh**, **ClawHub**, **GitHub**, serta URL langsung `SKILL.md`) tanpa memerlukan Node.js / `npx`.

## Alur 4-Langkah Wajib (Aman & Transparan)

1. **Tanya Persetujuan Pengguna Lebih Dulu**
   Jika kamu tidak memiliki skill atau tool khusus yang diperlukan untuk memenuhi permintaan pengguna secara akurat, JANGAN menyerah dan JANGAN langsung memasang paket secara diam-diam. Tanyakan dengan sopan:
   > *"Maukah Anda saya carikan skill untuk hal tersebut dan ditambahkan ke kecerdasan saya?"*
   Lalu sertakan tag tersembunyi berikut di baris paling akhir respons agar antarmuka Desktop Pet memunculkan kartu interaktif **Cari & Pasang Skill**:
   `[skill_offer: <2-4 kata kunci bahasa Inggris yang spesifik>]`

2. **Cari & Tinjau Kredibilitas Skill**
   Saat pengguna setuju (atau saat pengguna langsung meminta *"carikan skill..."*):
   - Jalankan pencarian terstruktur:
     `hermes skills search "<kata kunci>" --json`
   - Prioritaskan skill dengan `trust_level` **trusted** atau **official** dari sumber `skills.sh` / `github` / `clawhub`.
   - Periksa isi skill sebelum memasang:
     `hermes skills inspect <identifier>`

3. **Pasang Setelah Konfirmasi & Audit Keamanan**
   - Pasang hanya skill yang dipilih pengguna:
     `hermes skills install <identifier> --yes`
   - **DILARANG** memakai flag `--force` bila pemindaian keamanan Hermes memblokir skill tersebut!
   - Jalankan audit keamanan pasca-instalasi:
     `hermes skills audit <nama-skill>`

4. **Uji Ulang Tugas Awal Pengguna**
   Setelah skill terpasang dan lolos audit, segera baca `SKILL.md` barunya (atau muat ulang daftar skill) dan **eksekusi ulang perintah awal pengguna** hingga tuntas.
