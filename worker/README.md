# Cloudflare Worker — IDX Trading Desk Edge AI Proxy

Worker `pf-idx-ai-proxy` meneruskan panggilan AI Trading Desk (Gemini, DeepSeek, NVIDIA NIM, dan Qwen) langsung dari Cloudflare Edge (`pf-desk-proxy.workers.dev`) tanpa redirect atau cold-start Google Apps Script.

- **Database, transaksi, portofolio, & Sheets auth** tetap di Google Apps Script.
- **Fail-closed:** bila secret `APP_PASSWORD` belum diisi, endpoint `/ai` mengembalikan `503 NOT_CONFIGURED` dan aplikasi web otomatis fallback ke Google Apps Script tanpa gangguan.

## Setup 1× (Encrypted Secrets)

Buka **Cloudflare Dashboard → Workers & Pages → `pf-idx-ai-proxy` → Settings → Variables and Secrets**, tambahkan sebagai **Secret** (Encrypted):

- `APP_PASSWORD` — sama dengan password login web app kamu
- `GEMINI_API_KEY` — Google AI Studio API Key
- `DEEPSEEK_API_KEY` — DeepSeek API Key
- `TD_NVIDIA_API_KEY` — NVIDIA NIM / OpenRouter API Key
- `TD_ZAI_API_KEY` — OpenRouter / Groq / Alibaba DashScope API Key untuk Qwen (Slot 4)

Jangan pernah menyimpan API key di repo ini.
