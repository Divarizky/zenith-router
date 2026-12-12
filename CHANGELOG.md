## [Unreleased]

## [2.5.0] - 2026-12-13

Zenith Router v2.5.0 menghadirkan peningkatan keandalan routing proxy pool & Cloudflare WARP, dukungan plugin global terisolasi untuk Antigravity ACP, perbaikan responsivitas UI mobile/Safari, serta pembaruan mekanisme upgrade.

### Fitur

- **Full-Pool Sweep, WARP Wait & Lazy SSE Streaming (`opencode`)**: menyederhanakan routing proxy pool ke mode standar tunggal dengan sweep penuh, penantian kesiapan WARP, dan streaming status SSE secara lazy.
- **Symlink Plugin Global Antigravity ACP**: menyertakan plugin `.gemini/config/plugins` global ke dalam folder home ACP terisolasi secara per-entri dan menggabungkan `config.json` plugin.
- **Indikator `[PROXY]` di Log**: menampilkan penanda `[PROXY]` pada log ketika egress provider melewati proxy.
- **Tata Letak Responsif Mobile & Safari**: penyempurnaan layout dashboard untuk perangkat mobile dan browser Safari.

### Perbaikan

- **UI Proxy Pool & Modal**: mencegah overflow/overlap badge mode pada kartu proxy pool (`cardStyles.js`), memperbaiki kurung kurawal `.modal-backdrop`, serta merapikan UI proxy.
- **Proxy & WARP Cooldown**: menjaga status proxy agar tidak bocor ke model thinking, menyelesaikan status kesiapan WARP dari pool, menambahkan cooldown WARP 45 detik, serta membatasi `Retry-After` klien.
- **Stabilitas ACP, Kiro & Hermes**: membersihkan prefix role assistant yang bocor di respons ACP, menghapus placeholder `[tool call]` di stream Kiro, membawa `Retry-After` melewati combo/stream failure Hermes, dan mendeteksi worker `opencode-bridge` stale lewat fingerprint template prompt.
- **Sinkronisasi Kuota & Upgrade**: menyinkronkan semua provider tertaut secara massal, menekan kebocoran log terminal saat sinkronisasi kuota/menu CLI, serta mendukung macOS binary trust/`PATH` dan force-fetch target tag pada alur upgrade.

## [2.4.0] - 2026-12-07

Zenith Router v2.4.0 menambahkan CLI wrapper lokal `agy-zenith` untuk Antigravity ACP beserta shortcut pemilihan akun, sinkronisasi katalog model dinamis untuk provider keyless, serta perbaikan stabilitas jaringan dan corrective retry ACP.

### Fitur

- **CLI Wrapper `agy-zenith` (`zenith agy`)**:
  - Menjalankan binary `agy` lokal dengan isolasi folder akun Zenith (`HOME`, `GEMINI_HOME`, `AGY_ACP_FORCE_FILE_TOKEN_STORAGE=1`) tanpa melewati OpenAI HTTP bridge.
  - `--list-accounts` menampilkan daftar akun bernomor urut 1-based beserta status aktif, id, nama, email, dan status profil.
  - Mendukung shortcut pemilihan akun berbasis nomor urut (`--1`, `--2`, dst.) selain `--account` / `--zenith-account` (id, email, atau nama).
  - Menyuntikkan `--dangerously-skip-permissions` secara default sebelum argumen passthrough, kecuali `--dangerously-skip-permissions`, `--mode`, `--help`/`-h`, atau `--version`/`-v` sudah diberikan sebelum `--`.
- **Sinkronisasi Katalog Model Keyless Provider**:
  - Katalog provider tanpa login (`kilo-free`, `llm7`, `opencode`, `ovhcloud`) kini disinkronkan secara dinamis melalui `modelSync` / `modelImport` dan UI detail provider.

### Perbaikan

- **Antigravity ACP `/usage` Fallback & Quota Table Parser**: menambahkan fallback pembacaan `/usage` dan parser tabel kuota Antigravity ACP.
- **Corrective Retry ACP**: mempertahankan request terbaru pada corrective retry untuk parsing tool-call/prompt transcript Antigravity ACP.
- **Network Defaults**: mengutamakan resolusi DNS `ipv4first` dan menurunkan timeout Happy Eyeballs (`autoSelectFamilyAttemptTimeout`) ke `300ms`.

## [2.3.0] - 2026-11-30

Zenith Router v2.3.0 menghadirkan integrasi Antigravity ACP v1.5.18 Engine, provider Kiro AI (AWS Bedrock), 4-Tier Auto-Fallback Cascade cerdas, Token Saver (RTK & Caveman Mode), penyegaran UI Editorial Neobrutalism & 360° Radial Topology, serta manajemen Proxy Pools & Cloudflare WARP Lanes.

### Rangkuman Utama

- **Antigravity ACP v1.5.18 Engine**: migrasi ke binary `agy acp`, quota accounting via local SQLite windowing tanpa probe otomatis (5h & 7d di `/dashboard/usage`), multi-account rotation, dynamic thinking probe parity, dan tool calling bridge `<zenith_tool_call>`.
- **Antigravity ACP multimodal image support**: normalisasi pesan multimodal `image_url` dan `input_image` (data URI base64) ke ACP image content blocks, validasi kapabilitas image pada session/pool, serta guard aman penolakan audio/file dan non-data URL.
- **Resilient ACP tool-call parsing**: ekstraksi JSON seimbang mengabaikan trailing garbage, menormalisasi newline literal di string, dan memberi corrective nudge/error terstruktur untuk blok `<zenith_tool_call>` malformed atau belum tertutup.
- **Kiro AI (AWS Bedrock) Provider**: integrasi AWS Builder-ID & Social OAuth dengan profileArn discovery, sinkronisasi model live via `ListAvailableModels` (auto-hide retired models), flat EventStream response parser (`assistantResponseEvent`, `reasoningContentEvent`, `toolUseEvent`), dan tool specs normalization.
- **4-Tier Auto-Fallback Cascade**: cascade bertingkat cerdas (Tier 1 OAuth/ACP -> Tier 2 Coding Plans/PaaS -> Tier 3 Free Tiers/Proxy Pools -> Tier 4 BYOK) dengan failover sub-100ms saat 429/402/502.
- **Token Saver (RTK & Caveman Mode)**: pemadatan cerdas prompt input untuk menghemat token konteks tanpa merusak instruksi inti pada format chat completions, responses, maupun gemini contents.
- **UI Editorial Neobrutalism & 360° Radial Topology**: overhaul tema Dark Obsidian (`#0c0d10`) & Light Warm, visualisasi topologi radial 360° interaktif di `/dashboard/usage`, dan diagram alur arsitektur Style C (Specification Timeline Ledger) di `README.md`.
- **Proxy Pools & Warp Lanes**: manajemen proxy pool HTTP/HTTPS/SOCKS5, prioritas proxy sehat, dan sinyal rotasi 429 fire-and-forget.
- **Codex model sync & CLI v0.172.0**: detail provider OpenAI Codex kini menampilkan tombol **Sinkron Sekarang** beserta status sinkron katalog, dan ikut dalam jadwal refresh otomatis. Sinkron menarik daftar model live dari semua akun aktif (OAuth di-refresh bila perlu), menyembunyikan model bawaan yang sudah dihapus provider, dan mempertahankan katalog terakhir saat upstream gagal. Versi identitas Codex CLI diperbarui `0.159.0` → `0.172.0` karena endpoint `/backend-api/codex/models` mem-gate daftar model berdasarkan `client_version`; versi lama tidak pernah mengembalikan `gpt-6.2-sol`/`gpt-6.2-astra` sehingga tidak tampil di Zenith walau katalog Pi sudah memuatnya.
- **Antigravity ACP session reuse & usage tracking**: session ACP terisolasi dipakai ulang antar turn (termasuk transcript anonim, dengan invalidasi saat system instruction berubah) sehingga hanya pesan baru yang dikirim; instruksi sistem klien dipisah dari metadata; usage dicatat dari `usage_update` ACP termasuk cache token sebagai input; hasil `/usage` terakhir disimpan lintas restart dan hanya dikirim lewat tombol manual (guard command `usage`).

### Fitur & Integrasi Utama

- **Antigravity ACP unified catalog and sticky routing**: Dashboard now exposes per-account auth channels, manual active-account selection, opt-in ToS-acknowledged auto-switch, and per-bucket quota/model refresh. Model catalogs publish one base model with thinking tiers via `reasoning_effort`; deprecated thinking suffix aliases remain accepted but are no longer listed. Quota limits return per-bucket 429 metadata and ACP synchronization is on-demand only. See `docs/antigravity-acp.md`.

Sinkronisasi katalog kini juga mencakup provider yang tidak punya daftar model gratis. Model bawaan yang sudah tidak ada di katalog provider berhenti ditawarkan, dan model yang muncul kembali otomatis dirutekan lagi.

### Perubahan

- **Provider HTTP/OAuth `antigravity` dihapus**: Antigravity kini hanya lewat ACP (`antigravity-acp`) dengan banyak akun terisolasi (folder per akun, `GEMINI_HOME` sendiri, tanpa batas akun). Login dilakukan per akun via browser, dan akun yang kena "Usage Limit Reached" dilewati sampai reset. Model yang tersedia hanya `agy-acp/gemini-3.8-flash` (text-only).
- **Login Antigravity ACP satu tombol**: akun baru ditambah lewat satu tombol "Tambah akun via Agy" tanpa mengetik nama dulu. Akun baru hanya masuk daftar setelah login terverifikasi (`initialize` + `session/new`), dengan nama default `Akun N` yang bisa diganti. Login yang dibatalkan atau gagal membersihkan folder barunya, jadi tidak ada akun yatim.
- **Login ACP resmi**: login memakai `initialize` lalu `authenticate(oauth-personal)` ke `agy_acp_server`; URL Google diambil dari elicitation. Binary `.par` terdeteksi dan di Linux dijalankan dengan `--uid=` (sesuai registry Troupe).
- **Callback login ACP**: `redirect_uri` harus loopback ketat, kalau tidak login gagal tertutup. Browser lokal selesai otomatis; browser remote menempel URL redirect penuh yang dicocokkan (host, port, path, `state`) lalu diputar ulang sekali ke listener loopback agent. Shim pembuka browser mencegah agent membuka browser di host server. Di Windows login ACP gagal tertutup (`login_unavailable`) karena shim belum ada. Belum diverifikasi dengan login Google nyata; tes memakai agent palsu.
- **Peta worker eksplisit dihapus**: `~/.config/zenith-router/antigravity-acp-workers.json` tidak lagi dibaca. Sebelumnya file itu mematikan penurunan worker per akun sehingga login gagal dengan "Login Agy tidak tersedia". Worker kini selalu diturunkan dari akun.

### Fitur

- **Pin Akun per Sesi (Session Account Affinity)**:
  - Satu percakapan (header `x-session-id` atau kunci sesi klien) dipin ke akun yang terakhir sukses melayani, agar cache prompt upstream tetap hangat antar turn. Pin hanya dibuat untuk akun nyata (koneksi dengan id).
  - Pin tidak dibuat untuk sumber kunci `apikey` (kunci API gateway), dan tidak dibaca maupun ditulis oleh probe `x-zenith-no-failover` (misalnya uji kesehatan model).
  - Pin disimpan di memori proses dengan masa berlaku 15 menit sejak pemakaian terakhir, batas 256 sesi, dan penggusuran least-recently-used. Masa berlaku bisa diubah lewat setting `session_pin_ttl_minutes` (1 sampai 1440 menit). Batas 256 sesi berupa konstanta kode. Restart proses menghapus seluruh pin.
  - Pin dilewati (sesi pindah ke akun saudara) bila akunnya sedang cooldown, atau terkunci untuk model tersebut, atau slot konkurensinya (`max_concurrent`) penuh. Pin ke akun yang sudah dihapus dibersihkan saat pertama kali dipakai. Sesi tidak ikut mengantre di akun yang penuh bila ada saudara yang masih punya slot.
- **Cooldown Akun dari Reset Upstream**:
  - Durasi cooldown diambil dengan urutan: header `Retry-After`, lalu `reset_at` (epoch dalam detik atau milidetik, atau string ISO-8601), lalu `retry_after` pada body JSON, lalu detail `RetryInfo` gaya Google. Waktu reset yang sudah lewat diabaikan.
  - Batas lock model: 1 jam untuk penyebab sementara (transient), dan 30 hari untuk jendela kuota (quota-window) yang ditandai otoritatif oleh upstream. Lock akun (`cooldown_until`) selalu dibatasi 30 hari, sehingga nilai epoch yang tidak masuk akal tidak memarkir akun selamanya.
  - Header `x-ratelimit-scope: free` pada 429 memarkir seluruh model gratis milik akun itu sampai waktu reset, sejauh model tersebut dikenal katalog.
  - Variabel baru `ZENITH_COOLDOWN_SHORTEN_ON_RESET` (default nonaktif; hanya nilai `1` yang mengaktifkan). Saat aktif, reset otoritatif boleh memperpendek lock **model**. Lock akun tidak pernah diperpendek.
- **Level thinking pada `/v1/models`**:
  - `capabilities.thinking_levels` terbit untuk model `cc/` (Claude OAuth), `cx/` (Codex ladder `gpt-6*`/`gpt-5.6*`), dan `ag/` (level dari varian akun yang ditemukan). Translator dan katalog Codex memakai satu sumber effort (`src/providers/codexTiers.js`). Dispatch meneruskan effort yang dikenal tanpa filter per model. Effort yang dikenal sudah dibuktikan sampai payload; penerimaan upstream belum diuji.
  - `thinking_levels` top-level tetap ada sebagai alias untuk Pi, identik dengan `capabilities.thinking_levels`.
  - Model Codex non-ladder (mis. `cx/gpt-5.5`) tidak mengiklankan tier. Dispatch tetap meneruskan `reasoning_effort` apa adanya.
  - Entri combo sengaja tanpa `thinking_levels`: anggota bisa beda provider dan irisan level belum dihitung. Rollup `capabilities` dan `context_length` tidak berubah. Dokumentasi di README bagian `GET /v1/models`.
- **Provider Nous Research / Hermes**:
  - Provider `nous` (apikey dan OAuth device code) memakai `freeModelSync: "merge"` tanpa model bawaan; model gratis diambil dari `/v1/models` publik dan ikut jadwal sinkron 6 jam. Gagal/kosong mempertahankan daftar terakhir yang berhasil.
  - Ikon resmi provider Hermes (`public/providers/nous.png`) pada UI dan dashboard.
  - Pacing serial turns (`concurrency: 1`, `serialTurns: true`, `softRateLimit: true`, `throttleMs: 2500`) untuk menjaga agar request concurrent tidak melampaui fair-share rate limit jendela model gratis Nous (seperti `qwen4-max`).
  - Parsing langsung field `retry_after` dari payload error respons HTTP 429 upstream (baik format numerik maupun string detik) ke durasi cooldown akun lokal dalam milidetik dan penetapan header `Retry-After`.
  - Konteks, output maksimum, vision, tools, dan reasoning dicatat bila upstream menyediakannya.
  - Uji koneksi memakai chat minimal ke model gratis (401/403, 402, 404, 429, 2xx dipetakan terpisah), bukan GET daftar model publik.
  - Belum ada dukungan tanpa key atau pembayaran x402; kebutuhan tag pada request chat belum terverifikasi, sehingga tidak ada transformasi khusus Nous.
- **Login OAuth Nous Research**:
  - Login device code (client `hermes-cli`, scope `inference:invoke`, bisa diganti lewat `ZENITH_NOUS_CLIENT_ID`). Polling mengikuti `slow_down` (+5 detik), timeout 10 detik, dan error jaringan atau 5xx dianggap sementara.
  - Kredensial refresh berputar tiap grant. Refresh ditolak (400) menandai akun `needs_login`: tidak di-refresh lagi, dilewati routing, dan pesan 503 menyebutnya. Login ulang membuat akun baru.
- **Cloudflare WARP Lanes & Rotasi 429 Fire-and-Forget**:
  - Skrip otomasi `scripts/setupWarpLanes.js` untuk menyiapkan 10 lane per-node (`warp-node-1` s.d. `warp-node-10` di port 3129–3138) dan optional load balancer `warp-gate` (port 3128) dari konfigurasi pool WARP lokal.
  - Sinyal rotasi 429 fire-and-forget (`signalProxy429` / `signalWarp429`) dengan payload asinkron `{ node, model, async: true }` ke endpoint `/signal/429` (default port 8405) untuk memicu rotasi node WARP tanpa memblokir request stream klien.
  - Deduplikasi sinyal rotasi dengan debounce 2 detik dan pemisahan kanal kegagalan: node WARP hanya mengirim sinyal 429 asinkron tanpa menembak webhook `rotate_url` ganda.
  - Pelestarian status cooldown gerbang lokal (*gate cooldown*) setelah menerima HTTP 200 async ack dari service rotasi WARP, mencegah request langsung membanjiri node sebelum rotasi fisik IP di node selesai.
- **Manajemen Akun Terikat & Visibilitas Proxy Pool**:
  - Pengelolaan bound accounts langsung dari modal edit proxy di dashboard: checklist koneksi akun untuk mengikat atau melepas banyak akun sekaligus ke pool tertentu.
  - Badge indikator status proxy pada provider noAuth di halaman Providers: `Proxy Pool` (rotasi bergiliran / acak), `Proxy` (terikat ke proxy tertentu), atau `Langsung (Tanpa Proxy)`.
  - Prioritisasi proxy sehat (*healthy proxies prioritization*) saat rotasi round-robin atau acak: mendahulukan proxy aktif yang tidak berstatus exhausted atau dalam masa gate cooldown.
- **Proxy Gateway Tunggal untuk Provider Publik**:
  - Entri proxy punya tipe `gateway` dengan `retry_budget` (1-5): satu alamat load balancer dicoba ulang beberapa kali dalam satu request, sehingga tiap percobaan bisa jatuh ke node egress berbeda.
  - Penolakan gerbang OpenCode (403 FreeTierError, 429 FreeUsageLimitError) pada proxy gateway baru mengunci rute setelah `retry_budget` penolakan beruntun.
  - Webhook rotasi opsional per proxy (`rotate_url` + token bearer) dipanggil tanpa memblokir request saat terjadi 403/429 atau error di tengah stream, dengan debounce 10 detik.
  - Dashboard Proxy Pools menampilkan tipe, retry budget, dan webhook; token disamarkan.
- **Peningkatan OpenAI Codex & Responses**:
  - Sinkronisasi katalog model Codex otomatis di latar belakang pasca login OAuth tanpa membatalkan status koneksi login atau menghapus model lama.
  - Pembuatan otomatis `prompt_cache_key` dan propagasi `prompt_cache_retention` untuk memaksimalkan efisiensi prompt cache upstream OpenAI Responses.
  - Pelaporan dan normalisasi `cached_tokens` pada Responses API melalui `normalizeUsage` serta pencatatan token usage estimated.
  - Dukungan penuh tangga level thinking dari `low` hingga `max` (termasuk `xhigh` dan `max`) untuk model Codex `gpt-6` dan `gpt-5.6`.
  - Pembatasan transmisi field Responses (`reasoning`, `prompt_cache_key`, `prompt_cache_retention`) hanya untuk provider Codex agar kompatibel dengan upstream Responses lainnya.
- **Tingkat Berpikir Antigravity & Diagnostik**:
  - Dukungan level thinking `xhigh` pada model Antigravity (varian `(XHigh)` dan suffix `xhigh`).
  - Routing multi-akun Antigravity mengutamakan akun dengan tier thinking persis sebelum fallback ke tier lain, termasuk untuk sesi yang dipin.
  - Tracer sidik jari prefix prompt opt-in (`ZENITH_CACHE_TRACE=1`) untuk memantau konsistensi cache konteks upstream.
- **Pencocokan Katalog Provider**:
  - Penanda `catalogRefresh` membuat sinkron menulis ulang tabel `retired_models` dari daftar live provider, tanpa mengubah daftar model gratis.
  - `builtinAliases` melindungi id yang bisa dipanggil tetapi tidak pernah dipublikasikan, seperti alias `default` dan `fast` milik LLM7.
  - Halaman provider menampilkan tombol "Sinkron Sekarang", jadwal, dan jumlah model bawaan yang disembunyikan untuk provider berkatalog.
- **Cakupan Sinkronisasi per Provider**:
  - LLM7 memakai `freeModelSync: "merge"`; Kilo Code Free Tier memakai `"replace"` karena daftar gratis gateway adalah katalognya.
  - OVHcloud hanya menjalankan pencocokan katalog, karena akses gratisnya berupa kredit akun dan bukan tier per model.
- **Combo Terkelola Ikut Diperbarui**:
  - Aksi "Sinkron Sekarang" dan "Import Models" langsung menyusun ulang combo zenith tanpa menunggu siklus scheduler, dan tanpa menembak model ke upstream.
- **Managed Smart Combos & Benchmark**:
  - Penambahan `sortFastTierModels()` pada `managedCombos` untuk merangking `zenith-fast` berdasarkan latensi terukur, tingkat kegagalan, arsitektur cepat (`flash`/`mini`/`nano`/`lite`), dan ukuran parameter kecil.
  - Pelestarian `strategy` dan status `enabled` milik pengguna pada `saveCombo()` serta penyaringan provider berakun tanpa koneksi aktif saat `syncManagedCombos()` otomatis.
  - Pengurutan kualitas koding dasar bagi sesama model yang diparkir pada `zenith-cooldown` dan pembungkus transaksi SQLite atomik saat sinkronisasi combo.

- **OpenCode Egress Policies & Hybrid WARP/Proton (opt-in)**:
  - Kebijakan OpenCode `legacy`, `direct`, `prefer`, dan `require` dapat membatasi pool yang dipakai; `require` gagal tertutup dengan `503 proxy_required` jika proxy wajib tidak tersedia.
  - Mode hybrid `off`, `shadow`, dan `enforce` memakai registry eksplisit `pool ID → adapter/lane`; runtime tidak menebak WARP atau Proton dari nama dan port.
  - `shadow` mengukur readiness Proton tanpa mengubah routing lama dan mengecualikan pool Proton dari planner legacy. `enforce` memprioritaskan WARP yang siap, memakai Proton sebagai cadangan availability, dan tidak berpindah ke Proton pada respons WARP non-transport seperti 429 atau penolakan autentikasi/model.
  - Probe egress menguji IP keluar melalui transport proxy pool yang sama. Probe readiness Proton bersifat pasif dan tidak mengirim kredensial OpenCode; konfigurasi enforce yang invalid gagal tertutup.
  - Panduan konfigurasi, readiness, rollout, kill-switch, dan rollback tersedia di [`docs/opencode-hybrid-egress.md`](docs/opencode-hybrid-egress.md).
- **Batas Dispatch OpenCode**:
  - Retry akun, transport, dan retry protokol yang berbagi konteks eksekusi OpenCode memakai dispatch budget bersama (maksimal 3 dispatch) dan deadline 5 menit; retry tidak memperoleh jatah dispatch baru.
- **Penyegaran Router Topology 360°**:
  - Tata letak visual Usage & Kuota disusun ulang menjadi diagram radial responsif dengan kartu telemetry dan kapasitas pool; perbaikan posisi docking menjaga kabel dan teks provider tetap terbaca pada viewport berbeda.

### Perbaikan

- **Pembacaan Error Body Upstream Terbatas**:
  - Body error upstream dibaca maksimal 64 KiB dan 5 detik total. Melebihi batas, pembacaan dihentikan dan body diberi penanda `[zenith: error body truncated]`. Klasifikasi error, fallback, dan mode `noFailover` tetap berfungsi dengan body terpotong.
  - Slot koneksi juga dilepas pada jalur error executor, dan combo flow tidak lagi memiliki dua batas baca yang bertumpuk.
  - Executor OpenCode (probe protokol 400 dan gerbang 429/403) dan zcodePlan (status non-2xx) memakai pembacaan yang sama. Respons sukses tidak dibatasi.
- **Cooldown Akun Hanya Diperpanjang**:
  - Lock akun yang sudah aktif tidak lagi dipersingkat oleh cooldown baru yang lebih pendek (regresi issue #1, ditutup dengan tes).
  - Kegagalan 5xx tetap dianggap sementara: `Retry-After` yang panjang tidak memperpanjang lock di atas 1 jam, dan 5xx tidak pernah memakai batas jendela kuota.
- **OpenCode Bridge & Tunneling**:
  - Placeholder dinamis pada prompt bridge OpenCode kini diganti dengan nilai konteks yang tersedia, sehingga token placeholder tidak bocor sebagai teks mentah.
  - Penerusan proxy langsung ke opsi fetch bawaan Bun pada bridge worker alih-alih dispatcher undici untuk mencegah kebocoran IP host.
  - Penanganan event exit pada worker Bun dengan pembersihan state dan auto-respawn otomatis saat worker berhenti.
  - Penerusan konfigurasi proxy ke bridge lokal melalui header internal untuk mencegah pemicuan error HTTP 405.
  - Penanganan respons upstream tanpa body (status 204, 205, 304) agar tidak melempar pengecualian saat konstruksi `Response`.
  - Perbaikan timestamp debounce pada rotasi proxy tertunda dan pembatasan cabang cooldown midnight hanya untuk `FreeUsageLimitError` (429 biasa menggunakan eskalasi normal).
  - Konsistensi dispatch bridge pada retry gerbang OpenCode dan penambahan timeout header serta pembatalan request.
- **Model Sync & Gateway**:
  - Sinkron yang mengembalikan daftar kosong tidak lagi menyembunyikan seluruh model bawaan.
  - Cooldown virtual provider publik tidak lagi dipasang selama masih ada percobaan proxy tersisa dalam request yang sama.
  - Stream Gemini yang berakhir tanpa `finishReason` kini ditutup eksplisit (tool_calls bila tool call sudah terkirim, error frame bila tidak) dan punya trace diagnostik opsional `ZENITH_STREAM_TRACE=1`.
  - Pembersihan artefak bracket yatim (`!]`, `$]`, `*]`) pada output stream Gemini.
  - Pengambilan metrik token penggunaan akumulatif (`accumulated_token_usage`) dari event stream DeepSeek Web sebagai data diagnostik tanpa merusak unit estimasi lokal.
  - Sinkronisasi versi berkas `package-lock.json` dengan `package.json` v2.2.0.
- **Smart Combos, Benchmark & UI**:
  - Perbaikan urutan degradasi `probeSmartTier()` menjadi `[...healthy, ...rest, ...degraded]`, sinkronisasi degradasi ke `zenith-free`/`zenith-cooldown`, serta penanganan `transportError` lokal saat startup.
  - Penambahan `INTERNAL_PROBE_TOKEN` loopback dan header `x-zenith-no-failover: 1` pada `testModelHealth()`, serta pemindahan `serve()` sebelum scheduler background untuk mencegah race condition double-sync saat startup.
  - Penghapusan `max_tokens` dari prioritas awal context length pada `passesAgenticGate()`, penambahan guard varian ringan (`mini`/`nano`/`lite`/`flash`) & non-coding pada pencocokan benchmark, serta penyelarasan ambang `determineTier()`.
  - Optimasi performa: `toPercentiles()` single-pass linear $O(M)$, paralelisasi `refreshBenchmarkSnapshot()`, Schwartzian transform $O(N)$ pada `sortModelsByCodingQuality()`, caching per-koneksi SQLite berbasis `total_changes()` + `buildSyncedCapabilitiesLookup()` untuk menghapus N+1 query, serta eliminasi duplikasi DOM $O(N^2)$ via `remove_index` dan `data-copy-text` pada UI Combos.

## [2.2.0] - 11-11-2026

Zenith Router v2.2.0 menghadirkan lokalisasi penuh antarmuka dashboard (Inggris & Indonesia) dengan toggle bahasa dinamis di sidebar, tata letak fluid responsive untuk berbagai ukuran layar, penyempurnaan OpenCode Bun bridge (resolusi path via fileURLToPath, propagasi session ID, dan normalisasi prompt cache hit tokens), batas concurrency lock per model, serta peningkatan ketahanan pengujian CI.

### Fitur

- **Dashboard Multi-Bahasa & Localized Content**:
  - Dukungan dwibahasa (EN & ID) di seluruh panel dashboard, status router, notifikasi toast, dan panduan konfigurasi.
  - Sidebar language switcher interaktif yang mengubah bahasa teks antarmuka secara instan tanpa perlu memuat ulang halaman.
- **Fluid Responsive Layout**:
  - Penyesuaian layout dinamis yang beradaptasi secara mulus terhadap berbagai resolusi layar, dari layar lebar desktop hingga tampilan viewport sempit.
- **Penyempurnaan OpenCode Bridge**:
  - Resolusi path script bridge menggunakan `fileURLToPath` untuk kompatibilitas lintas environment dan runtime Node/Bun.
  - Normalisasi `prompt_cache_hit_tokens` dan propagasi session ID yang akurat.
- **Manajemen Kuota & Concurrency**:
  - Batas maksimal lock per model (*cap per-model locks*) dan pemulihan status routing otomatis untuk akun yang telah melewati masa kuota/cooldown.

### Perbaikan & Pengujian

- Pengujian deteksi Bun dibuat deterministik dan tahan terhadap kondisi CI luring (*offline CI*).

## [2.1.0] - 05-11-2026

Zenith Router v2.1.0 menghadirkan perancangan ulang visual Router Topology bertema Neobrutalism murni dengan arsitektur Stacked Horizon Monolith, integrasi OpenCode Bridge berbasis Bun worker, dukungan ZCode Start-Plan, DLP opt-in, smart super-combos berbasis benchmark kualitas, penguatan keamanan (upgrade verification, izin berkas DB), serta penanganan failover otomatis saat upstream menolak parameter reasoning atau kapabilitas tool calls.

### Fitur

- **Redesign Router Topology (Usage & Kuota)**:
  - Arsitektur visual Neobrutalism simetris: Zenith Router Core di tengah, diapit cluster Authenticated Providers (atas) dan Keyless & Local Bridges (bawah).
  - Dedicated Patch Trace: Setiap provider memiliki jalur kabel ortogonal 90° mandiri dengan pin konektor padat di router. Saat 2 atau lebih provider aktif bersamaan, animasi aliran data dan lampu indikator hijau (`var(--success)`) menyala secara independen tanpa saling tumpang tindih.
  - Kartu provider 3-baris anti-overlap: Nama provider menggunakan 100% lebar kartu terlindungi `<clipPath>`, metrik akun & request di baris kedua, dan footer terisolasi untuk volume token dan badge status (`LIVE`, `LAST`, `IDLE`).
- **Custom Providers**:
  - Provider HTTP generik (OpenAI-compatible atau Anthropic-compatible) dapat didaftarkan langsung dari dashboard maupun API, disimpan di tabel SQLite `custom_providers`.
  - Wire syntax dinamis: model dipanggil lewat prefix sendiri (mis. `lms/llama-3-8b`), ikut terdaftar di `getProvider`, `getAllProviders`, `resolveModel`, dan `getAvailableModels`.
  - Formulir dashboard untuk tambah dan hapus provider, plus impor daftar model otomatis dari endpoint `${baseUrl}/models` dan tombol uji koneksi.
- **OpenCode Bridge**:
  - Runtime worker berbasis Bun (`scripts/ensureBun.js`, `src/services/opencodeBridge/worker.ts`) untuk bypass batasan TLS Cloudflare pada model OpenCode keyless.
  - Penanganan request streaming dan non-streaming dengan penerusan status error upstream yang transparan.
- **ZCode Start-Plan (GLM)**:
  - Penambahan executor `zcodePlan` untuk pemanfaatan kuota harian model GLM ZCode menggunakan `plan_token`.
  - Pelacakan kuota ganda pada UI: kuota PaaS dan kuota harian Start-Plan per model.
- **Data Loss Prevention (DLP)**:
  - Filter opt-in di pengaturan untuk redaksi otomatis kredensial, token API, dan private key pada payload keluar.
- **Smart Super-Combos**:
  - Penyusunan otomatis super-combo cerdas berbasis benchmark empiris kualitas koding dan heuristik kapabilitas model.
  - Integrasi provider keyless baru: `kilo-free` dan `llm7`.
- **Integrasi Pi Agent Extension**:
  - Ekspor modul root pada `pi-setup` untuk integrasi mulus dengan harness agent Pi.

### Perbaikan & Keamanan

- **Penanganan Error Fitur Upstream pada Combos**:
  - Failover otomatis ke anggota combo berikutnya ketika upstream menolak fitur `reasoning_effort` (HTTP 400/422).
  - Failover otomatis ketika upstream menolak kapabilitas `tool calls` atau `tool_choice`.
- **Hardening Keamanan & Upgrade**:
  - Mekanisme upgrade tag git kini memverifikasi hash commit terhadap aset `release-manifest.json` di GitHub Release (fail-closed, bypass `ZENITH_UPGRADE_SKIP_PIN=1`).
  - Pengetatan izin akses berkas SQLite (`chmod 0o600`) pada database utama `zenith.db`, WAL, SHM, dan hasil backup VACUUM.
  - Akuntabilitas token pada request yang dibatalkan klien melalui hook `cancel()` di `TransformStream`.
  - Pembatasan parameter rentang hari riwayat usage (clamped ke 1–365 hari).
- **Stabilitas Gateway & Relay**:
  - Perbaikan kebocoran slot concurrency, perbaikan urutan ranking probe, dan perlindungan race condition pada throttle akun.
  - Cooldown model terisolasi per model pada koneksi anonim.
  - Perbaikan pairing `tool_use` pada riwayat pesan Claude dan pembersihan entri null pada riwayat sebelum dikirim ke upstream.
  - Penanganan thinking Claude melalui prefix `cc/` dengan konfigurasi level per model.

Zenith Router v2.0.0 menyatukan tema dashboard neo-brutalism (putih dan pastel), tema gelap dengan toggle, perapihan topologi Usage & Kuota, endpoint uji koneksi provider, prompt cache Claude, serta perbaikan router, relay gateway, dan streaming.

Rentang perubahan: sejak `v0.1.8` (23-10-2026) hingga `v2.0.0`. Tidak ada entri `1.8.0` di riwayat repo, jadi `v0.1.8` dipakai sebagai batas.

### Fitur

- Tema neo-brutalism putih untuk seluruh dashboard: token warna dibalik ke latar putih dan teks hitam, border 2px, radius 0, dan shadow keras di kartu, tombol, dan input. Sidebar diganti topbar horizontal dengan indikator nav aktif.
- Tema neo-brutalism pastel: aksen biru dan pink, tombol bahaya merah, segmented stepper prioritas akun, dan toggle switch hitam/putih.
- Tema gelap dengan toggle di header. Pilihan tersimpan di `localStorage` dan diterapkan sebelum halaman dilukis.
- Uji koneksi provider lewat `POST /dashboard/providers/test-connection` dan tombol "Uji Koneksi" di halaman detail provider.
- Prompt cache Claude untuk target Anthropic: `cache_control` ephemeral pada tools, system, dan pesan terakhir, maksimal 4 breakpoint. Cache write dicatat terpisah dari cache read.
- Kartu "New key" di halaman API Keys memakai outline hijau.
- Kuota runtime Antigravity dilipat per keluarga (Argon, Claude, GPT-OSS) menjadi satu baris.

### Perbaikan

- Router: modul `cooldownStrikes` diganti `accountCooldown`. Akun baru diparkir setelah dua request klien terpisah gagal. Kegagalan dalam satu request (failover akun, retry di akun yang sama, anggota combo) dihitung sekali. Error upstream tetap diteruskan ke klien.
- Rantai combo tidak lagi berhenti pada HTTP 400 yang disebabkan kredit akun habis (`insufficient credits`, `balance too low`, dan sejenisnya). 4xx lain tetap menghentikan rantai.
- Byte NUL disaring sekali di batas database sebelum menjadi parameter bind SQLite. Sebelumnya `length`, `substr`, dan `instr` memotong nilai pada byte NUL.
- Streaming: normalisasi `reasoning` Cline ke `reasoning_content`, deteksi event error pada chunk SSE, dan pancaran event error saat mid-stream error (OpenAI ke Claude, OpenAI ke Responses). Konversi `reasoning_effort` ke `thinkingConfig` untuk Gemini.
- Tema gelap: garis, border, bayangan, dan header tabel tidak lagi terbalik. Font dan ikon provider di Usage & Kuota terbaca.
- Topologi Usage & Kuota: lebar kartu mengikuti teks sehingga nama dan subteks tampil utuh, ikon logo muncul di setiap kartu, highlight node aktif dan provider terakhir berfungsi, dan animasi traffic memakai biru di kedua tema.
- Tata letak halaman Providers: toolbar model sejajar dengan aksi seleksi massal, dan status "Belum ada" memakai badge pill-muted.

### Lainnya

- Utilitas SSE dipusatkan di `utils/sse.js`, menggantikan parsing blok SSE yang sebelumnya berbeda di tiga tempat.
- `public/logo.png` diperbarui ke aset logo resmi.
- Hex di luar token tema dihapus, termasuk fallback di `providers.js`.

## [0.1.8] - 23-10-2026

Provider DeepSeek Web Chat lewat sesi browser, batas sesi paralel per akun, observability slot di dashboard, serta perbaikan tool call stream Claude dan normalisasi reasoning Cline.

### Provider `dsw` (DeepSeek Web Chat)

- Provider baru berkategori `session` yang memakai user token dan cookies dari `chat.deepseek.com`, bukan API resmi. Token disimpan di kredensial koneksi dan dikirim apa adanya; gateway tidak pernah meneruskan header auth klien ke upstream.
- Transport menangani PoW challenge (WASM di-vendor, MIT, tercatat di `NOTICE`), pembuatan chat session, `chat/completion` dengan header `x-ds-pow-response`, pembacaan history sebagai sumber teks otoritatif, dan fallback ke fragmen SSE bila history belum selesai. Proxy per akun tetap dihormati.
- Token mati tidak di-refresh: 401/403 diteruskan dengan penanda `X-Zenith-Auth-Expired: 1`. Klien yang memutus koneksi dijawab 499.
- Tool call dari model (tag `<tool_call>` maupun dialek DSML) diparse menjadi `tool_calls` native, sehingga `/v1/chat/completions`, `/v1/messages` (blok `tool_use`, termasuk streaming `input_json_delta`), dan `/v1/responses` (`function_call`) bekerja tanpa format baru. Markup tidak pernah bocor ke `content`, dan blok kode panjang yang menempel dipangkas.
- Karena upstream tidak melaporkan token, `usage` diisi estimasi dan ikut menghitung argumen tool.

### Batas sesi paralel dan pacing per akun

- Traffic Guard kini memakai cap per akun lewat urutan setting `provider_concurrency:<id>` → field `concurrency` registry → `max_account_concurrency`. `dsw` menetapkan default 2 tanpa mengubah provider lain; kartu **Batas Sesi Paralel** bisa menimpanya 1–10.
- Pacing akun: provider dengan `throttleMs` (misal 3 detik pada `dsw`) menahan request berikutnya ke akun yang sama bila jeda sejak turn sebelumnya kurang dari batas tersebut, mencegah rate limit 429 upstream "Messages too frequent".
- Antrean utama menunggu maksimal 30 detik lalu menjadi 429 `account_busy` dengan `Retry-After: 5` dan failover ke akun berikutnya. Antrean bantu menunggu maksimal hingga jendela throttle selesai dan tidak pernah menyalip percakapan.
- Sesi web per akun dibatasi rantai utama sesuai cap concurrency + 2 bantu, dengan single-flight per rantai, TTL 6 jam, dan eviction aux-first.

### DeepSeek Web: agent tidak lagi mengulang jawaban lama

- Turn yang ditolak upstream dulu dijawab dengan jawaban turn sebelumnya, karena DeepSeek membalas penolakan dengan HTTP 200 berisi JSON (`biz_code`) dan gateway langsung membaca pesan assistant terakhir di history. Agent lalu menjalankan tool call yang sama berulang-ulang (terlihat di `usage_history`: delapan respons berturut-turut dengan 186 token output identik). Sekarang body error dibaca sebagai error, jawaban dicocokkan dengan id dari `event: ready`, dan turn lanjutan yang ditolak diulang sekali di chat baru.
- Token mati (`{"code":40003}` dengan HTTP 200) kini ditandai kedaluwarsa, bukan error sementara.
- Parser stream mengikuti bentuk asli: path dan operasi patch terbawa ke frame berikutnya (`{"v":"..."}`), `APPEND` selalu menyambung, `BATCH` dan `event: ready` dibaca. Fixture tangkapan asli ada di `tests/fixtures/deepseekWeb/`.
- Percakapan dengan session key yang sama (subagent, klien tanpa header sesi) kini punya chat web masing-masing dan berjalan paralel.
- Hasil tool diberi nama tool dan id panggilannya, karena klien Claude, Codex, dan Responses tidak mengirim `name`. Batas hasil tool naik dari 4.000 ke 12.000 karakter dengan potongan awal dan akhir.
- Reasoning `deepseek-reasoner` di-stream sambil berjalan, dan `usage` melaporkan `reasoning_tokens`.
- Chat web yang tidak dipakai lagi dihapus dari sidebar (`ZENITH_DEEPSEEK_KEEP_SESSIONS=1` untuk menyimpan).
- Login browser: menutup jendela langsung menghentikan proses, dan login ulang atau token tempelan yang sama tidak menambah akun kembar.

### DeepSeek Web: tool call rusak tidak lagi tampil sebagai teks

- Perintah bash yang muncul mentah di akhir jawaban berasal dari tool call yang gagal diparse, lalu dikirim sebagai `content` dengan `finish_reason: stop`. Parser kini menerima JSON dengan kutip tidak di-escape, invoke tanpa prefix DSML (`<function_calls><invoke>`), parameter tanpa tag penutup, DSML tanpa `</invoke>`, dan satu parameter `arguments` yang membungkus seluruh argumen. Markup di dalam code fence jawaban tidak lagi dijalankan.
- Blok tool call yang tetap tidak terbaca dibuang, tidak ditampilkan, dan ditandai `malformed`. `turns.js` mengulang sekali di chat baru; kalau gagal lagi klien menerima 502 `malformed_tool_call`.

### DeepSeek Web: penyebab turn kosong ikut dilaporkan

- Turn yang selesai tanpa teks dulu selalu jadi 502 `history_incomplete` tanpa keterangan. Parser stream sekarang mencatat event non-`message` (`title`, `close`, `update_session`) beserta teks penjelasnya dan status akhir stream, lalu memasukkannya ke pesan error, mis. `status=CONTENT_FILTER; events=close; hint="..."; history=empty`.
- Penyebab yang dikenal dipetakan ke kode sendiri: status filter → 400 `content_filtered`; penolakan karena percakapan terlalu panjang → 413 `conversation_limit` (diulang sekali di chat baru); upstream sibuk → 429 `rate_limit_exceeded`; status `INCOMPLETE` → 502 `upstream_incomplete`. 413 dan 400 tidak memarkir akun karena bukan masalah kredensial.

### DeepSeek Web: mode thinking dan model `deepseek-reasoner`

- Model kedua `deepseek-reasoner` mengirim `thinking_enabled: true`; `deepseek-chat` tetap default dengan thinking mati.
- Reasoning kini benar-benar terbaca: upstream menamai fragmennya `THINK` (bukan `THINKING`), dan stream-nya berbentuk patch `{"p":"response/fragments/-1/content","v":"..."}`. Keduanya ditangani, sehingga `reasoning_content` terisi di respons non-stream maupun sebagai delta sebelum jawaban pada stream.
- Verifikasi nyata: satu turn `deepseek-reasoner` mengembalikan 258 karakter `reasoning_content` untuk jawaban 52 karakter, dan token reasoning ikut dihitung di `usage`.

### Dialog login DeepSeek mengikuti pola provider OAuth

- Tombol `Login di browser` kini jadi satu aksi utama di dialog, statusnya memakai blok `#oauth-status.oauth-status` yang sama dengan Antigravity/Claude/OpenAI, dan tempel token manual dilipat di `<details class="manual">`.
- Label akun dan proxy dibaca dari `acct-name`/`acct-proxy` seperti alur OAuth, dan dialog memakai `zrSessionLoginCancel()` untuk membatalkan flow.

### Login browser mengikuti default browser dan memakai sesi profil Anda

- Browser yang dibuka kini mengikuti default browser OS (Edge pada mesin ini), bukan selalu Chrome.
- Jendela login menyalin sesi dari profil browser Anda (`Local State`, cookie, `Local Storage/leveldb`), sehingga login DeepSeek yang sudah ada langsung terpakai tanpa menyentuh profil asli dan tanpa menutup browser yang sedang berjalan.
- Profil dipilih berdasarkan yang mengenal `deepseek.com` (`Default`/`Profile 1`/...), bukan hardcoded `Default`.
- `ZENITH_LOGIN_PROFILE=isolated` mengembalikan perilaku profil kosong.

### Login browser: verifikasi sesi dan pemakaian browser yang sudah terbuka

- Login sekali klik tidak lagi menyimpan akun dari halaman yang belum selesai login. Token wajib berasal dari halaman di luar `/sign_in`, panjangnya wajar, dan lolos verifikasi ke endpoint PoW (`verifySessionToken`); placeholder SPA seperti `undefined`/`null` kini dinormalkan menjadi kosong sehingga jendela tidak tertutup sebelum Anda sempat login.
- Kalau Chrome/Edge sudah berjalan dengan port debugging (default `http://127.0.0.1:9222`, bisa diubah lewat `ZENITH_CDP_ENDPOINT`), login membuka tab di browser itu dan memakai sesi yang sudah ada. Kalau tidak, gateway tetap membuka jendela profil sementara seperti sebelumnya.
- Dialog menampilkan fase nyata dari server (`Membuka browser...`, `Membuka tab di browser yang sudah berjalan...`, `Memeriksa sesi login...`, `Menunggu login...`) lewat field `phase` pada poll.

### Cooldown dua percobaan

- Kegagalan upstream tidak lagi langsung memarkir akun. 429/5xx serta 401/403 tanpa refresh baru menulis cooldown setelah **dua request klien terpisah** gagal pada akun yang sama; retry internal dalam satu request (failover akun, same-account retry, anggota combo, fallback default) dihitung satu percobaan lewat `requestId` yang dibagi `routeRequest`.
- Request pertama kini mengembalikan error upstream asli (mis. 500, 502, 429, atau 401) bukan pesan `All accounts are cooling down`, dan pesan itu baru muncul setelah akun benar-benar diparkir. Keberhasilan di antaranya mereset hitungan, dan `initDb` mengosongkan streak agar tes tidak saling mewarisi.

### Dashboard kuota

- Kartu Antigravity di halaman Kuota kini selalu menampilkan batas **Gemini 4 Argon mingguan** di depan, di luar collapse "Tampilkan N baris lagi". Baris ini menentukan apakah model Argon masih bisa dipanggil, jadi tidak boleh tersembunyi saat kartu memuat banyak pool. Urutan pool lain tidak berubah; hanya baris Argon mingguan yang dipin ke atas.

### Prefix dan ikon provider

- Prefix model provider web chat menjadi `dsw` (`dsw/deepseek-chat`). Alias lama `dweb` dan `chatbrain` tetap diterima sehingga klien yang sudah dikonfigurasi tidak putus.
- Ikon provider diganti mark DeepSeek resmi (128×128 RGBA, path logo resmi tanpa dependensi baru; atribusi ditambahkan di `NOTICE`).

### Login sekali klik (CDP)

- Dialog **Tambah Akun** untuk provider sesi mendapat tombol **Login di browser** (kolom token manual tetap ada di bawahnya): server membuka Chrome/Edge yang sudah terpasang dengan profil sementara ke halaman login DeepSeek, pengguna login manual, lalu token dan cookies disimpan otomatis sebagai akun baru. Tidak ada dependensi npm baru; browser digerakkan lewat Chrome DevTools Protocol.
- Flow berjalan di background dengan id acak dan TTL 5 menit, dipoll dashboard lewat `/dashboard/providers/accounts/login/{start,poll,cancel}`. Token tidak pernah dikirim ke halaman maupun log, profil sementara dihapus setelah selesai, dan proses browser dimatikan beserta anak-anaknya di Windows.
- Token hasil tangkapan dinormalkan dari bentuk `localStorage.userToken` (`{"value":"...","__version":"0"}`), `Bearer ...`, atau nilai berkutip, sama seperti input manual.
- Override `ZENITH_BROWSER_PATH` untuk menunjuk browser tertentu dan `ZENITH_LOGIN_TIMEOUT_MS` untuk mengubah batas tunggu. Alasan memilih CDP dibanding Selenium dicatat di ADR-6.

### Health check sesi

- Detail provider memeriksa token lewat `create_pow_challenge` (tanpa memulai percakapan), menampilkan badge `Sesi OK`, `Sesi kedaluwarsa`, atau `Gagal dicek`, dengan cache 5 menit (error 60 detik) dan dedupe probe bersamaan.
- Aksi **Periksa sesi** memaksa probe baru; **Perbarui sesi** mengganti token dan cookies tanpa menyentuh proxy serta membuang verdict lama. Kartu provider di halaman daftar ikut memperingatkan sesi kedaluwarsa.

### Observability

- `getProviderTraffic()` melaporkan `inFlight`, `queue`, `cap`, `perAccountCap`, dan rincian per akun. Dashboard menampilkan `${inFlight}/${cap} dipakai` plus jumlah antrean di kartu batas, dan kolom **Slot** per akun dengan penanda `+n` untuk waiter.

### Dokumentasi dan UI

- README menambah bagian Provider DeepSeek Web: cara mengambil token, contoh `curl` non-stream/stream/tool, arti batas per akun, cara memperbarui sesi, dan peringatan ToS.
- UI menampilkan peringatan risiko pemblokiran akun pada section Session Providers, modal tambah akun, dan detail provider. Provider tetap nonaktif sampai pengguna menambahkan akun sendiri.
- ADR-5 mencatat keputusan D1–D10 implementasi provider ini.

### Claude OAuth: header billing yang diminta upstream

- Token `sk-ant-oat` hanya diterima upstream bila request membawa header billing Claude Code di `system[0]`. Tanpa header itu upstream membalas 429 `rate_limit_error` generik yang terbaca seperti kuota habis, padahal kuota masih ada. Zenith kini menyusun header tersebut untuk klien yang bukan CLI resmi, dan meneruskan body apa adanya bila header sudah ada.
- Isi header diturunkan dari pesan user pertama dengan salt dan posisi karakter yang sama seperti CLI, sehingga `cc_version`, `cc_entrypoint`, dan `cch` tetap konsisten dengan request resmi.

### Stream Claude: blok `tool_use` tidak lagi hilang

- Terjemahan stream Claude → OpenAI hanya meneruskan `text_delta` dan `thinking_delta`. Blok `tool_use` beserta potongan `input_json_delta` dibuang, tetapi `finish_reason: tool_calls` tetap dikirim. Klien menerima sinyal "ada tool" tanpa tool apa pun sehingga agent berhenti di turn pertama, dan hanya teks yang tersisa di riwayat.
- Setiap `content_block_start` bertipe `tool_use` kini memetakan index blok Claude ke posisi `tool_calls` OpenAI dan mengirim `id`, `type`, serta `name`; `input_json_delta` menyusul sebagai `function.arguments`. Input yang sudah terisi penuh di awal blok ikut terkirim. Jalur `/v1/responses` memakai transform yang sama sehingga ikut membaik.

### Cline: reasoning-replay dan daftar model gratis

- Riwayat multi-turn ke model reasoning-replay lewat Cline ditolak 400 bila assistant message tidak membawa `reasoning_content`, atau membawa `reasoning_details`/token kontrol Harmony (`<|...|>`) dari turn sebelumnya, atau mengutip header Harmony sebagai teks. Executor kini mengambil teks reasoning dari `reasoning_content`/`reasoning`/`reasoning_details`, membuang token kontrol, menghapus `reasoning_details`, memakai placeholder satu spasi bila tidak ada teks reasoning, dan menetralkan `<|...|>` di content dengan zero-width space.
- Blok thinking Claude tidak lagi dibuang di jalur request; isinya dipindahkan ke `reasoning_content` pada assistant turn, dan reasoning item pada `/v1/responses` ikut menempel ke message assistant berikutnya.
- Tiga model `cline-free/` bawaan dihapus dari registry supaya model gratis hanya berasal dari sync feed publik. Display name dari feed dinormalisasi (prefix `cline-free/` dibuang, title-case, `VL` uppercase) sementara ID model tetap utuh untuk routing.

### Capability Claude 4.6

- Opus 4.6 dan Sonnet 4.6 tercatat memakai context window 1M untuk kedua ejaan id (titik dan strip). Model lama tanpa angka pasti tidak diberi tebakan.

## [0.1.7] - 22-10-2026

Ketahanan OpenCode free tier, kuota Antigravity per pool, integrasi kuota OpenRouter dan Ollama Cloud, login Claude lewat redirect resmi, dan penanganan 404 transien upstream.

### Endpoint & Katalog OpenCode

- Base URL OpenCode kini dibaca dari `models.opencode.ai/api.json` (TTL 6 jam), sama dengan yang dipanggil CLI resmi: `https://opencode.ai/inference/openai/v1`. Gateway lama `/inference/v1` menyaring trafik lebih ketat dan menolak keluarga nemotron dan space-bunny.
- Daftar model gratis disinkronkan dari katalog yang sama; keputusan gratis mengikuti `cost.input`, bukan akhiran nama, dan model `status: deprecated` berhenti dirutekan serta ditolak lokal dengan HTTP 410 sebelum dikirim ke upstream.
- `ZENITH_OPENCODE_BASE_URL` mengarahkan request ke proses bridge eksternal (misal `opencode-free-bridge` di WSL) tanpa mengubah kode. Bridge hanya melayani chat completions, jadi semua model dipaksa ke lane chat dan pindah lane otomatis dimatikan selama override aktif.

### Gate 403 Free Tier

- Pada 403 `FreeTierError`, executor melakukan satu retry dengan session ID baru. Bila tetap ditolak, request berikutnya dijawab lokal selama 30 detik (naik dua kali lipat per penolakan beruntun, maksimal 10 menit; pesan blokir jaringan/IP langsung memulai cooldown tanpa retry; 426 diberi label `version-rejected`) dengan `Retry-After` dan `X-OpenCode-Gate: ip-throttled|shape-rejected` alih-alih diteruskan, sehingga blokir per-IP tidak diperpanjang oleh retry klien. Session ID baru dari retry disimpan menggantikan yang ditolak, dan `Retry-After` serta label `X-OpenCode-*` ikut diteruskan ke klien.
- Audit bentuk request memeriksa anchor yang diukur upstream (tool `read`, User-Agent `opencode/*`, header sesi, stream) untuk membedakan egress yang diblokir dari request yang dibentuk salah.
- Status lokal selama cooldown adalah 429, yang tetap memicu Default Fallback Model sehingga request pindah ke model cadangan, bukan berhenti di dead end. Override: `ZENITH_OPENCODE_GATE_COOLDOWN_MS` (default 30000, 0 menonaktifkan) dan `ZENITH_OPENCODE_GATE_STATUS`.

### Ketahanan Transport Upstream

- Reset socket yang ditutup upstream saat idle (`ECONNRESET`, `EPIPE`, `UND_ERR_SOCKET`, `UND_ERR_CLOSED`) diulang sekali di koneksi baru, hanya untuk body string. Kegagalan DNS dan connect tidak diulang.
- Kegagalan transport tidak lagi mengunci akun. Hanya cooldown per model yang dilewati, dan failover tetap berjalan ke koneksi lain.
- Pesan 502 menyebut langkah yang gagal dan host tujuan (contoh: `[ENOTFOUND getaddrinfo] host=...`), dan string abort tidak lagi tampil sebagai `undefined`.
- Klien yang memutus koneksi dijawab 499 `client_closed`, tidak dicatat sebagai `[FAILOVER]`, dan tidak mengunci akun.

### Failover Kuota & Auth

- Waktu reset kuota dibaca dari body error 429 Google (`RetryInfo.retryDelay` dan `ErrorInfo.metadata.quotaResetTimeStamp`/`quotaResetDelay`) selain header `Retry-After`, sehingga akun yang kuotanya habis dikunci sampai reset — bukan 60 detik yang membuat request terus mencoba akun yang sama.
- Percobaan refresh token yang tetap menjawab 401/402/403 mengunci akun 10 menit dan melanjutkan request ke koneksi berikutnya, alih-alih langsung mengembalikan error ke klien.

### Prioritas Akun

- Setiap akun punya nomor prioritas per provider (#1, #2, dst.). Gateway selalu memakai akun #1 selama tersedia; akun berikutnya hanya dipakai saat akun di atasnya limit, cooldown, kuota habis, nonaktif, atau tidak melayani model yang diminta, lalu kembali ke #1 begitu pulih.
- Urutan diatur dengan tombol naik/turun di tabel akun halaman detail provider. Akun baru masuk di nomor terakhir, dan nomor dirapatkan saat akun dihapus.
- Database lama otomatis diberi nomor sesuai urutan akun dibuat.
- Pilihan Strategi Rotasi Akun (`lru`/`sticky`) dihapus dari Settings. Beban tidak lagi dibagi bergantian antar akun: kuota akun #1 terpakai lebih dulu.

### Refresh Token OAuth

- Refresh token tidak lagi berhenti diam-diam. Sebelumnya, permintaan refresh yang ternyata tidak perlu (token sudah diperbarui proses lain) meninggalkan hasil lama di cache refresh. Sejak itu setiap refresh untuk akun tersebut, termasuk refresh paksa setelah 401, mengembalikan token lama tanpa memanggil penyedia token. Satu jam kemudian akun terus menjawab 401 sampai server di-restart. Cache kini selalu dibersihkan setelah refresh selesai.
- Request ke endpoint token dibatasi 30 detik, sehingga endpoint yang tidak menjawab tidak lagi menahan penjadwal, quota sync, dan request akun yang sama.
- Refresh yang berhasil dicatat di Console Log beserta jam berlakunya token baru.

### Atribusi Akun

- Respons ketiga endpoint (`/v1/chat/completions`, `/v1/messages`, `/v1/responses`) menyertakan header `X-Zenith-Account` pada mode streaming maupun non-streaming; log `[USAGE]` menyertakan `account="<nama>"`.
- Panel Recent Requests kini bergabung dengan `connections` (kolom `connection_name`), dan halaman Usage menambah kartu Token Consumption by Account.

### Login Dashboard Wajib

- Dashboard kini mewajibkan login sebelum terbuka lewat halaman `/dashboard/login`.
- Password awal adalah `ZENITH_INITIAL_PASSWORD` dari env atau default `123456`. Hash disimpan di database settings (`dashboard_password_hash`) memakai algoritma `scrypt` bawaan `node:crypto` tanpa dependensi tambahan.
- Sesi login disimpan dalam cookie `zenith_session` (HMAC-SHA256, HttpOnly, SameSite=Lax, 24 jam) dengan secret sesi acak di `data/session-secret` (atau env `ZENITH_SESSION_SECRET`).
- Limiter login berbasis memori: 5x kegagalan berturut-turut mengunci login bertahap (30 detik, 2m, 10m, 30m).
- Banner peringatan kuning tampil di dashboard selama password masih default `123456` untuk mengingatkan pengguna menggantinya di Settings.
- Halaman Settings menambah form ganti password (validasi password lama) dan toggle "Wajibkan Login Dashboard" (`require_login`).
- Menu CLI terminal (`bin/zenith.js`) menyediakan opsi "Reset Password Dashboard ke Default (123456)" untuk pemulihan darurat jika pengguna lupa password.
- Endpoint inferensi `/v1/*` dan status `/health` tetap memakai mekanisme Gateway API Key (`zr_...`) dan tidak terpengaruh oleh login dashboard.

### Proteksi Control Plane

- Env `ZENITH_ADMIN_TOKEN` mengaktifkan token admin untuk `/`, `/dashboard/*`, `/api/*`, dan `/callback`. Request dari container/jaringan yang menerobos loopback kini ditolak 403 tanpa token yang benar, sehingga kredensial provider tidak bisa dibaca dari endpoint dashboard atau API admin.
- Token diterima lewat header `x-zenith-admin-token`, `Authorization: Bearer`, atau cookie sesi dashboard. Perbandingan token memakai hash SHA-256 + `timingSafeEqual`.
- Navigasi browser tanpa token mendapat form login (status 403); `POST /dashboard/login` memvalidasi token lalu memasang cookie `zenith_admin_token` (HttpOnly, SameSite=Lax, 7 hari) dan kembali ke URL asal yang disaring ke path lokal. `POST /dashboard/logout` mencabut cookie.
- Key gateway `zr_...` tidak membuka control plane; hanya `ZENITH_ADMIN_TOKEN` yang berlaku di sana. Endpoint data plane `/v1/*` tetap memakai `gatewayAuth` dan tidak terpengaruh. Tanpa `ZENITH_ADMIN_TOKEN`, perilaku lama (loopback-only) tidak berubah.

### Dashboard Tanpa Reload

- Seluruh aksi dashboard (sinkron kuota, sinkron model gratis, tambah/hapus/pindah akun, combo, proxy, API key, Settings, Token Saver, import model) kini berjalan tanpa reload halaman. Submit dikirim lewat fetch, hasil redirect diikuti, lalu isi halaman diganti di tempat dengan status sementara di tombol (spinner). Scroll dan posisi halaman dipertahankan untuk aksi di halaman yang sama.
- Engine `public/zr-live.js` memakai delegation di `document` dan mengeksekusi ulang script halaman setelah swap; EventSource Live Console, polling Recent Requests/topologi, dan timer login OAuth didaftarkan ke registry cleanup sehingga ditutup sebelum elemen lama dibuang.
- Form tetap berfungsi tanpa JavaScript (handler tetap redirect). Form yang butuh navigasi asli bisa diberi atribut `data-native`. Bila sesi admin berakhir di tengah aksi, browser dialihkan otomatis ke halaman login.

### Default Fallback Model

- Model yang gagal pada seluruh akunnya dialihkan ke `default_fallback_model`, baik model tunggal maupun combo aktif.
- Percobaan per request mencegah target yang sama dipanggil dua kali, dan guard abort klien menghentikan peralihan saat klien sudah disconnect.
- Kolom `usage_history.fallback_from` mencatat model atau combo yang diminta klien, sehingga Recent Requests menampilkan asal peralihan sebagai "asal → model-penjawab".
- Dropdown di Settings menawarkan Nonaktif, combo aktif, dan model per provider berkoneksi aktif; nilai tersimpan yang sudah tidak tersedia tetap ditampilkan.

### Kuota Pool Antigravity

- Kuota 5 jam dan mingguan per kelompok model dibaca dari `retrieveUserQuotaSummary` saat sinkronisasi kuota.
- Setiap kelompok model berbagi satu limit 5 jam dan satu limit mingguan; bucket yang dinonaktifkan dilewati dan window yang tidak dikenal dibuang, bukan dipaksa ke window yang dikenal.
- Routing ke model Antigravity dihentikan selama pool kelompoknya habis, sampai waktu reset terjadwal.

### Kuota OpenRouter

- Endpoint resmi `/api/v1/key` dan `/api/v1/credits` dipakai untuk mengambil limit key, saldo akun, dan pemakaian harian serta bulanan.
- Kegagalan salah satu endpoint tidak menggagalkan yang lain, sehingga kuota tetap tampil sebagian.
- Free tier tanpa limit key tidak ditandai habis meski saldo nol; bila limit key sudah ada, status habis mengikuti limit tersebut.

### Kuota Ollama Cloud

- Saldo diambil dari `https://ollama.com/api/balance`, dengan override `ZENITH_OLLAMA_BALANCE_URL`.
- Allowance bulanan, window sesi, window mingguan, dan kredit yang dibeli ditampilkan sebagai baris terpisah, sehingga seluruh jenis kuota terlihat sekaligus.
- Kredit yang dibeli mencegah akun ditandai habis saat allowance bulanan sudah nol.

### Reasoning Content DeepSeek

- Model DeepSeek dalam thinking mode menolak request multi-turn bila pesan assistant sebelumnya tidak membawa `reasoning_content` (HTTP 400).
- Setiap giliran assistant historis kini pastikan field tersebut ada, baik pada jalur utama maupun retry pergantian protokol, sehingga klien yang membuang blok thinking tidak memicu error.

### Kuota Free Tier xKiro

- Respons 429 dengan header `x-ratelimit-scope: free` mengunci seluruh model free tier milik akun tersebut, bukan hanya model yang sedang dipanggil, sesuai durasi `Retry-After`. Berlaku untuk semua provider yang mengirim header tersebut.
- Kuota akun disinkronkan segera setelah 429, sehingga batas harian yang terpakai tercatat tanpa menunggu jadwal sinkron berikutnya.

### Login Claude OAuth

- Login memakai redirect URI resmi `https://platform.claude.com/oauth/code/callback` (dapat dioverride lewat `CLAUDE_CODE_REDIRECT_URI`), sama persis pada authorization dan token exchange.
- Scope ditambahkan `user:sessions:claude_code` dan `user:mcp_servers`, dan parameter `prompt=login` memaksa browser tidak memakai sesi Claude lama.
- Callback diarahkan ke halaman Claude, jadi login diselesaikan manual dengan menempel callback URL atau `code#state`. Parser menangani URL penuh, `code#state`, code polos, error provider, dan input tidak valid; state yang tidak cocok ditolak.
- Pengambilan profil best-effort: kegagalan tidak membatalkan login. Bila berhasil, UUID akun, email, UUID dan nama organisasi, serta tier rate limit disimpan di kredensial; yang ditampilkan di baris akun adalah email, nama organisasi, dan tier rate limit.
- Identitas klien Claude Code kini konsisten di login, bootstrap, dan runtime: User-Agent `claude-cli/... (external, cli)`, `X-App: cli`, dan `Anthropic-Dangerous-Direct-Browser-Access`.
- `x-claude-code-session-id` diteruskan dari `metadata.user_id`, yang hanya boleh sampai ke Claude. Untuk provider lain, `metadata.user_id` dibuang tanpa merusak metadata lainnya.
- Dialog login Claude di UI disesuaikan untuk alur salin dan tempel kode (bukan URL callback), dengan placeholder petunjuk kode dan pesan error yang spesifik.

### 404 Transien Upstream

- 404 upstream dengan pola Google "model not found for API version / not supported for generateContent", yang menyebut model yang tidak benar-benar dikirim, tidak lagi diteruskan apa adanya ke klien. Berlaku pada provider Cloud Code (Antigravity), satu-satunya provider yang bicara dengan layanan itu.
- Request dipindahkan ke akun lain bila tersedia; bila tidak ada, akun yang sama dicoba satu kali tanpa cooldown atau lock model.
- 404 biasa dan 404 yang menyebut model yang benar-benar diminta tetap langsung dikembalikan.

### Ketahanan Stream

- Reset koneksi di tengah stream upstream berakhir dengan frame error sesuai protokol klien (chat, Claude, Responses), bukan stack yang membanjiri terminal.
- Hang-up klien dibedakan dari reset upstream, sehingga disconnect normal tidak dicatat sebagai kegagalan.
- Error handler yang tidak tertangani dilempar ke konsol dashboard dan dibalas JSON 500 tanpa stack, sementara `HTTPException` diteruskan apa adanya.

### Pengujian

- Seluruh test lulus (805 test), mencakup parsing katalog, resolusi URL per lane, retry identitas, cooldown lokal, penolakan model pensiun, ketahanan transport, failover kuota/auth, refresh token OAuth, prioritas akun, proteksi token admin control plane, dashboard tanpa reload, autentikasi login dashboard, pool kuota Antigravity, kuota OpenRouter, kuota Ollama Cloud, reasoning content DeepSeek, login Claude dan dialog kode, 404 transien, dan ketahanan stream.

## [0.1.6] - 17-10-2026

Model Antigravity dikelompokkan per keluarga, effort mengikuti permintaan klien, dan kuota ditampilkan per langganan akun.

### Model & Effort Antigravity

- Model Antigravity disusun per keluarga, misalnya Gemini 4 Argon, Gemini 3.8 Flash, dan Claude Opus 5.5, sehingga daftar model tidak lagi dipecah per tingkat.
- Tingkat effort dibaca dari `reasoning_effort` (OpenAI), `reasoning.effort` (Responses), atau `thinking.budget_tokens` (Claude). Tanpa penanda apa pun, tingkat default adalah medium.
- Bila akun tidak memiliki varian untuk tingkat yang diminta, tingkat diturunkan ke varian yang tersedia pada akun tersebut.
- Id model lama yang berada di luar katalog tetap diteruskan apa adanya, sehingga klien yang sudah mengunci id lama tidak langsung rusak.

### Kuota & Routing Akun

- Model yang tersedia untuk tiap akun ikut disinkronkan saat kuota diperbarui, dan `/v1/models` menggabungkan katalog dengan model milik akun aktif.
- Akun dilewati bila tidak memiliki model yang diminta, atau bila kuotanya habis dan waktu reset belum tiba.
- Menghapus koneksi juga menghapus data model dan lock model milik koneksi tersebut.
- Dashboard menampilkan satu baris kuota per keluarga model dengan penanda kuota habis.

### Identitas Klien

- Identitas klien Antigravity diperbarui sehingga model terbaru ikut tersedia pada akun berlangganan.

### Pengujian

- Seluruh test lulus (630 test), mencakup pengelompokan model, pemetaan effort, routing kuota, kartu kuota, dan pembersihan data saat koneksi dihapus.

## [0.1.5] - 16-10-2026

Adaptasi OpenCode v2, fidelitas konteks lintas provider, dan stabilisasi pengujian.

### OpenCode & Upstream Protocol

- Upgrade ke protokol v2 inference, rute `/inference/v1/*` dan header sesi kanonikal, dengan generator ID sesi 48-bit.
- Dua tool fingerprint kanonikal (`read` dan `shell`) dengan aliasing otomatis tool klien yang bertabrakan.
- Kalkulasi budget token dengan pembatasan per lane (chat 131072, responses 65536) dan preservasi saat retry.
- Pemulihan otomatis 400 `ModelProtocolUnsupported` dengan pergantian payload lintas lane dan cache lane TTL 1 jam.
- Impor model OpenCode dari endpoint v2 dengan filter free-model yang diperbarui.

### Fidelitas Konteks & Translator

- Penerusan langsung (passthrough) saat format sumber dan target sama, termasuk Body Responses mentah.
- Preservasi `reasoning`, `include`, dan tool kustom pada `/v1/responses`.
- Pemetaan tool call, gambar, `stop` dan `max_tokens` antar format (Claude, OpenAI, Responses, Gemini, Kiro, CommandCode).
- Pulihkan nama tool di respons dan pertahankan thought signature Gemini lintas giliran percakapan.
- Executor Codex men strip field tak didukung (`max_output_tokens`, `temperature`, `top_p`, `top_k`) dengan default `store=false`.
- RTK mempertahankan baris kosong tanpa collapsing; executor CommandCode menyelesaikan nama tool result dari lookup, netral workingDir, dan mime data-URL.

### Pengujian

- Matriks fidelitas end-to-end (sumber -> target) melalui `tests/contextFidelity.test.js`.
- Suite khusus Opencode (alias, retry-budget, protocol-fallback) dan budget token.
- Total 570 test lulus (100 %) tanpa regresi dari perilaku retry/p passing cache.

## [0.1.4] - 14-10-2026

Pemeriksaan kuota live Command Code, failover combo pada error stream SSE, dukungan proxy SOCKS5 native, fingerprinting Freebuff, dan penyegaran UI update banner.

### Kuota & Penggunaan

- Fetcher kuota live Command Code (`src/services/quota/commandcode.js`) membaca endpoint `/alpha/billing/credits` dan `/alpha/billing/subscriptions` Command Code API dengan bearer auth.
- Visualisasi di kartu Usage: menampilkan batas jendela 5 jam ("5-hour") dan mingguan ("Weekly") lengkap dengan persentase pemakaian dan hitung mundur reset, saldo kredit ("Credits"), serta pill nama paket langganan (seperti "Go", "Pro", "Ultra").
- Akun ditandai habis (`is_exhausted`) otomatis hanya jika flag `exceeded` aktif pada jendela; saldo kredit kosong tidak mengunci model gratis.

### Routing & Failover Combo

- Probe error stream SSE (`src/services/streamProbe.js`): mendeteksi error upstream yang dikirim dengan status HTTP 200 di dalam stream SSE (seperti rate-limit atau quota error dari Cline).
- Respons stream yang sehat di-replay utuh tanpa latensi tambahan bagi klien; jika event pertama berisi error, payload diubah menjadi status HTTP error (429/401/502).
- Failover combo dan mekanisme cooldown akun terpicu saat anggota stream pertama gagal, alih-alih menampilkan error mentah ke pengguna.
- Normalisasi envelope error Cline (`src/executors/cline.js`) berstatus HTTP 200 `{"success":false,"error":{...}}` menjadi respons error HTTP formal.

### Jaringan & Transport Proxy

- Dukungan proxy SOCKS5 native (`src/executors/proxy.js`) mengikuti RFC 1928 dan RFC 1929 menggunakan `node:net` bawaan tanpa dependensi eksternal.
- Resolusi alamat target melalui proxy (ATYP `0x03` DOMAINNAME) untuk mencegah kebocoran DNS lokal.
- Mendukung autentikasi username/password (metode `0x02`) maupun koneksi tanpa autentikasi (`0x00`), serta pembatalan melalui `AbortSignal`.

### Penyedia & Eksekutor

- Pengerasan Freebuff (`src/executors/freebuff.js`): cache sesi stabil in-memory (TTL 30 menit, kapasitas 1000 entri LRU) per pasangan model dan kunci sesi, rotasi User-Agent CLI resmi acak, header penolakan pengumpulan data (`provider: { data_collection: "deny" }`), dan sentinel stop `cb_easp` untuk mencegah error 403 `free_mode_cli_required`.
- Pembaruan impor model Command Code (`src/services/modelImport.js`): pengambilan daftar model via `rawTransport` (HTTP langsung) dan penyaringan model `/messages` Claude yang belum didukung endpoint generate.

### Tampilan & Pengujian

- Desain ulang update banner sidebar (`src/ui/layout.js`) dengan badge indikator, kontras yang lebih tajam, dan tombol aksi pembaruan langsung.
- Total 496 test (32 test baru) 100% lulus.

## [0.1.3] - 14-10-2026

Manajemen Proxy Pool mandiri, rotasi proxy provider tanpa akun, pembaruan protokol OpenCode 1.19.0, dan normalisasi tool Claude Code.

### Proxy Pool & Rotasi

- Halaman mandiri **Proxy Pools** di sidebar (`/dashboard/proxies`) dengan antarmuka divide-y: tombol header Batch Import dan Add Proxy Pool dialog modal, status ringkasan (Total dan Active), daftar baris dengan badge dot status tes (`ok`/`error`/`unknown`), status aktif, dan jumlah akun terikat (`X bound`), serta aksi cepat (toggle aktif/nonaktif, tes kesehatan 8 detik, modal ubah aman, dan hapus terlindungi).
- Pengikatan proxy akun provider: akun dapat dihubungkan ke proxy dari daftar pool, alamat manual, atau koneksi langsung; seluruh lalu lintas akun (chat, kuota, token refresh, import model) mengikuti binding tersebut dan gagal tertutup (fail-closed) tanpa membocorkan request ke koneksi langsung saat proxy bermasalah.
- Impor massal daftar proxy menerima format URL lengkap `http://...`, `host:port`, dan `host:port:user:pass`.
- Rotasi proxy untuk provider tanpa akun (noAuth): pilihan strategi tidak aktif, bergiliran (round-robin), atau acak, dengan retry otomatis hingga 3 percobaan per request.
- Transport proxy kustom `proxyFetch` dengan dukungan `Proxy-Authorization` untuk tunnel CONNECT HTTPS dan forward HTTP, pembatalan request terikat waktu, dan penyaringan password dari pesan error.

### Protokol OpenCode & Kompatibilitas Tool

- Mengatasi penolakan 403 FreeTierError dari OpenCode Zen dengan menerapkan pembentukan ID sesi (`ses_`) ber-prefix 48-bit inversi bitwise timestamp dan ID request (`msg_`) dengan timestamp menaik, serta User-Agent resmi `opencode/1.19.0`.
- Cache sesi stabil berbasis percakapan klien di memori proses (TTL 30 menit, kapasitas 1000 entri LRU) agar giliran percakapan multi-turn tidak memicu sesi baru atau kebocoran kuota.
- Pemaksaan streaming upstream (`forceStream: true`) untuk seluruh model gratis OpenCode dengan agregasi transparan bagi klien non-streaming.
- Pengerasan endpoint Responses API: sanitasi nama tool `[a-zA-Z0-9_-]` dengan pemulihan nama asli di respons, pemasangan otomatis output sintetis `{}` untuk function call yatim (dan pembuangan output yatim), pembatasan `max_output_tokens` di rentang 16–65536, serta pembersihan field tersebut pada backend Codex.
- Normalisasi halusinasi parameter tool bawaan Claude Code (Bash, Read, Edit, Write, MultiEdit, Glob, Grep) dari model non-Anthropic saat melayani klien `/v1/messages`, mempertahankan filter `glob` pada Grep.

### Proyek & Keamanan

- Total 464 test (45 test baru) 100% hijau, mutasi terverifikasi.
- Pencegahan stored XSS pada tombol Edit dashboard Proxy Pools dengan encoding JSON + atribut HTML ganda.
- Kredit konsep antarmuka Proxy Pools kepada proyek referensi upstream (lihat [NOTICE](NOTICE)).

## [0.1.2] - 12-10-2026

Fitur combo dari routing sampai dashboard, digabung dengan halaman Providers.

### Rantai model (combo)

- Combo memanggil beberapa model lintas provider lewat satu nama. Strategi `fallback` menurut urutan anggota, atau `round-robin` yang bergiliran per request; jumlah model per giliran diatur lewat setting `combo_round_robin_count`.
- Rate limit pada satu model hanya mengunci pasangan (koneksi, model) itu, bukan seluruh akun. Kunci akun dan kunci model disimpan terpisah dan tidak pernah dipendekkan.
- Request berisi gambar otomatis memprioritaskan anggota yang mendukung vision, dan error combo mengikuti format endpoint yang dipanggil (OpenAI atau Anthropic).
- Entri combo di `GET /v1/models` membawa rollup kapabilitas seluruh anggota dan context window terkecil di rantainya.

### Dashboard combo

- Halaman combo: membuat, mengubah urutan anggota, mengganti strategi, mengaktifkan/menonaktifkan, menghapus, dan mengganti nama. Tiap combo dirender sebagai kartu dengan satu bagian Edit.
- Dialog "Pilih model" menampilkan model dari provider yang terhubung, dikelompokkan per provider lengkap dengan ikon, badge vision/reasoning, dan context window; pencarian langsung dan multi-select tanpa menutup dialog. Tanpa JavaScript, textarea biasa tetap berfungsi penuh.
- Riwayat pemakaian mencatat nama combo (`combo_name`) pada ketiga gateway untuk jalur stream dan non-stream; panel Recent Requests menampilkan "combo → model".

### Penyatuan halaman

- Menu Combos digabung ke halaman Providers lewat tab Providers/Combos; label sidebar menjadi "Providers & Combos". URL `/dashboard/combos` lama tetap hidup sebagai redirect dengan query diteruskan.

### Upgrade otomatis

- Sidebar memeriksa rilis terbaru di GitHub lalu menawarkan Upgrade sekali klik: backup database via `VACUUM INTO`, checkout tag, `npm install`, dan restart otomatis dengan health check. Instalasi yang bukan clone git hanya menerima tautan unduhan, dan semua kejadian tercatat di `data/updater.log`.

### Proyek

- Suite 370 test dengan enam file test baru; perubahan krusial diverifikasi mutation testing.
- Konsep rantai combo dan dialog pemilih model mengacu pada proyek referensi upstream (lihat [NOTICE](NOTICE)).

## [0.1.1] - 12-10-2026

Perbaikan untuk kompatibilitas provider, observabilitas, dan dashboard.

### Kemampuan model

- Data `vision` dan `reasoning` kini disimpan per model saat sinkronisasi, dan dikirim di `GET /v1/models` bersama `context_length` dan `max_completion_tokens`. Client yang menghormati `capabilities.reasoning` berhenti mengirim `reasoning_effort` ke model yang tidak mendukungnya.
- Tabel kapabilitas model di `src/providers/capabilities.js`, berurutan dari data API provider lalu pola nama model, lalu `null` bila tidak diketahui. Model yang tidak dikenal tidak mendapat field apa pun, bukan asumsi.
- Ikon otak dan mata di baris model pada halaman provider menandai kemampuan thinking dan vision.

### Perbaikan provider Mistral

- Role `developer` dinormalisasi menjadi `system` untuk sumber berformat OpenAI; sebelumnya ditolak 422 `union_tag_invalid`.
- Adaptasi payload per provider: `max_completion_tokens` dan `seed` diubah namanya, sedangkan `store`, `user`, `logit_bias`, `verbosity`, dan `web_search_options` dibuang. Field tersebut sebelumnya memicu 422 `extra_forbidden`.
- ID tool call dipetakan ke 9 karakter alfanumerik secara stabil antar request; bentuk lain ditolak 400 dengan kode 3280.
- `reasoning_effort` dibuang lalu request diulang sekali untuk model yang menolaknya (400 kode 3051), dan pasangan model/provider diingat supaya request berikutnya langsung mengirim tanpa field itu.
- Penolakan tingkat tier dibedakan dari rate limit biasa: 429 dengan batas 0 request per menit menjadi 403 `model_not_available`, dan 429 pada kuota token per menit yang belum tersentuh menjadi 413 `request_too_large`. Keduanya tidak lagi mendinginkan akun. 503 kini menyertakan `Retry-After` dan menyebut lama tunggu.
- Model yang ditolak semua akun karena tier dinonaktifkan otomatis dan bisa diaktifkan lagi dari halaman provider.
- Sinkronisasi model memverifikasi akses tiap model dengan request `messages` kosong yang tidak memakai token, sehingga provider gratis tidak lagi menampilkan model yang tidak bisa dipanggil.

### Observabilitas

- Refresh token proaktif dan sinkronisasi kuota latar belakang melapor hanya ke Console Log dashboard, tidak lagi ke terminal.
- Panel Recent Requests memperbarui diri tiap 2 detik lewat `GET /api/usage/recent`, dengan animasi baris baru dan jeda saat tab tidak aktif.

### Dashboard

- Tabel model memakai mode pemilihan: kolom checkbox tersembunyi sampai tombol `Pilih` ditekan, dan berubah menjadi `Batalkan Pilih` selama mode aktif. Klik baris mencentang model, link dan tombol di dalam baris tetap mengikuti perilaku normal.
- Ikon router di topologi dibuat persegi agar tidak gepeng dan diganti ke monokrom; aksen node aktif dan node terakhir dipakai tetap dipertahankan.

### Proyek

- Workflow GitHub Actions menjalankan suite test pada Node 22.13.0 dan Node 24 untuk setiap pull request dan push ke `master`.
- Branch `master` dilindungi: wajib pull request dengan minimal satu approval, tidak bisa dihapus, tidak bisa di-force-push, dan wajib lolos kedua status check test.
- README ditulis ulang untuk pengguna akhir: bagian status fitur dihapus, ditambah tabel provider, referensi kemampuan model, keamanan, dan batasan yang diketahui.

## [0.1.0] - 11-10-2026

Rilis pertama.

### Gateway dan routing

- Endpoint `POST /v1/chat/completions`, `POST /v1/messages`, `POST /v1/responses`, dan `GET /v1/models`, lengkap dengan streaming SSE dan non-streaming.
- Translasi dua arah OpenAI ↔ Claude termasuk tool calling, OpenAI Responses untuk backend Codex, Google Cloud Code/Gemini `v1internal`, dan AWS EventStream binary untuk Kiro.
- Prefix model mengarah ke provider (`glm/…`, `cc/…`, `cx/…`, atau id provider apa pun).
- Failover ke akun berikutnya saat 429/5xx, cooldown 60 detik untuk akun bermasalah, refresh token otomatis (proaktif sebelum request dan pindaian latar belakang tiap 5 menit), dan satu kali coba ulang setelah 401/403.
- Traffic Guard: batas konkurensi in-flight per akun, antrean FIFO, jitter proaktif dan reaktif, plus strategi rotasi `lru` dan `sticky`.
- API key gateway `zr_…` disimpan sebagai hash SHA-256 dan hanya tampil sekali saat dibuat; bisa diwajibkan untuk semua request `/v1`.

### Akun dan provider

- Registry 21 provider: OAuth, API key, dan free tier.
- Login OAuth lewat browser dengan callback lokal (Claude, Codex, Antigravity, Cline) dan login device code (GitHub Copilot, Kilo Code, Kiro, GLM).
- Import login dari instalasi CLI lokal (Kiro, Freebuff, Command Code) serta tempel token manual.
- Proxy HTTP/HTTPS per akun, sinkronisasi model gratis saat startup dan tiap 6 jam, serta import daftar model live dari upstream.
- Manajemen akun dan model per provider di dashboard, termasuk custom model dan enable/disable massal.

### Kuota dan observabilitas

- Live quota fetcher untuk 8 provider: Codex, Claude, Kiro, xKiro, Antigravity, GitHub Copilot, GLM, dan OpenRouter.
- Kartu kuota di halaman Usage: bar per jendela atau model, hitung mundur reset, tombol Sync per akun, dan tombol Re-sync semua akun.
- Auto-refresh kuota berkala tiap 15 menit, berjalan di background tanpa pengaturan on/off.
- Topologi SVG provider aktif di sekitar router dan panel Recent Requests.
- Akun tanpa sumber data kuota disembunyikan dari halaman Kuota & Balance.
- Timestamp log memakai jam lokal, bukan UTC.

### Prompt dan token

- Token Saver dengan RTK untuk pemadatan prompt otomatis.
- Caveman untuk pemadatan agresif prompt panjang (Opt-in, default mati).
- Usage tracking untuk streaming dan non-streaming, plus audit pemakaian per API key.

### Dashboard

- Halaman Overview, Providers, Usage & Quota, Token Saver, API Keys, dan Settings, dirender server tanpa build step frontend.
- Settings terbagi menjadi `General` dan `Accounts & Connections` dalam satu form.
- Bahasa tubuh dashboard Bahasa Indonesia, sidebar dan judul halaman Inggris.
- Dashboard dan endpoint kontrol hanya menerima koneksi dari localhost.

### Perbaikan

- Bentuk tool fingerprint kini mengikuti path tujuan (`/responses`, `/messages`, `/chat/completions`) sehingga request dengan banyak tool tidak lagi ditolak 400.
- Item `function_call` pada request Responses menyertakan `call_id`, sehingga pasangan `function_call_output` valid.
- Argumen tool tidak lagi bocor ke `content` pesan saat streaming.
- Header identitas klien diterapkan pada akun Cline.
- Varian tier Antigravity memakai `thinkingLevel` di `generationConfig` alih-alih akhiran `(high)`/`(medium)`/`(low)` pada nama model, yang menyebabkan 404.
- Parser Codex membaca `rate_limit.primary_window`/`secondary_window` dan melabeli bar dari panjang jendela, bukan "Primary window" tetap.

[0.1.1]: https://github.com/Divarizky/zenith-router/releases/tag/v0.1.1
[0.1.0]: https://github.com/Divarizky/zenith-router/releases/tag/v0.1.0
