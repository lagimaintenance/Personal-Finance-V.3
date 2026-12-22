export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCDV9XQBO9IzLtnqkRKfW3tMo3x5_nylbA",
  authDomain: "personalfinance-2980b.firebaseapp.com",
  projectId: "personalfinance-2980b",
  storageBucket: "personalfinance-2980b.firebasestorage.app",
  messagingSenderId: "866210733100",
  appId: "1:866210733100:web:c3e152caecbf9027054589"
};

export const AI_MODEL_NAME = "gemini-helium";
export const AI_FALLBACK_MODEL_NAME = "gemini-4-hydrogen";

export const EXTERNAL_AI_PRESETS = {
  deepseek: {
    label: "DeepSeek",
    apiUrl: "https://api.deepseek.com/chat/completions",
    model: "deepseek-chat"
  },
  nvidia: {
    label: "NVIDIA NIM",
    apiUrl: "https://integrate.api.nvidia.com/v1/chat/completions",
    model: "nvidia/nemotron-3-ultra-550b-a55b"
  },
  zai: {
    label: "Z.ai (OpenRouter)",
    apiUrl: "https://openrouter.ai/api/v1/chat/completions",
    model: "z-ai/glm-5.3:free"
  },
  openrouter: {
    label: "OpenRouter",
    apiUrl: "https://openrouter.ai/api/v1/chat/completions",
    model: "nvidia/nemotron-3-ultra-550b-a55b:free"
  },
  groq: {
    label: "Groq Free (GPT-OSS)",
    apiUrl: "https://api.groq.com/openai/v1/chat/completions",
    model: "openai/gpt-oss-120b"
  },
  openai: {
    label: "OpenAI (ChatGPT)",
    apiUrl: "https://api.openai.com/v1/chat/completions",
    model: "gpt-4o-mini"
  },
  github: {
    label: "GitHub Models Free",
    apiUrl: "https://models.inference.ai.azure.com/chat/completions",
    model: "gpt-4o-mini"
  }
};

export const AI_CHAT_MODEL_OPTIONS = {
  deepseek: [
    { id: "deepseek-chat", label: "deepseek-chat (V3 Cepat)" },
    { id: "deepseek-reasoner", label: "deepseek-reasoner (R1)" }
  ],
  nvidia: [
    { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B (Groq Free)" },
    { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B (Groq Free)" },
    { id: "gpt-4o-mini", label: "gpt-4o-mini (GitHub Free / OpenAI)" },
    { id: "gpt-5.4-nano", label: "gpt-5.4-nano (OpenAI Hemat)" },
    { id: "nvidia/nemotron-3-ultra-550b-a55b", label: "Nemotron 3 Ultra (NIM)" },
    { id: "nvidia/nemotron-3-super-120b-a12b", label: "Nemotron 3 Super (NIM)" },
    { id: "nvidia/llama-3.3-nemotron-super-49b-v1.5", label: "Llama 3.3 Nemotron 49B" },
    { id: "nvidia/nemotron-3-ultra-550b-a55b:free", label: "Nemotron 3 Ultra (OpenRouter)" }
  ],
  gemini: [
    { id: "gemini-helium", label: "gemini-helium (Prioritas)" },
    { id: "gemini-4-hydrogen", label: "gemini-4-hydrogen (Cadangan)" },
    { id: "gemini-3.8-flash", label: "gemini-3.8-flash (Free Tier)" },
    { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (Cepat)" },
    { id: "gemini-4-neon", label: "gemini-4-neon (Reasoning)" }
  ],
  zai: [
    { id: "z-ai/glm-5.3:free", label: "z-ai/glm-5.3:free (Default)" },
    { id: "~z-ai/glm-latest:free", label: "~z-ai/glm-latest:free (Terbaru)" },
    { id: "google/gemma-4-31b-it:free", label: "Gemma 4 31B (Free)" },
    { id: "openrouter/free", label: "openrouter/free (Auto Fallback)" }
  ]
};

export const DEFAULT_SHEETS_CONFIG = {
  API_URL: "",
  AUTO_PASSWORD: ""
};

export const IDX_EDGE_WORKER_URL = "https://pf-idx-ai-proxy.pf-desk-proxy.workers.dev";

export const STORAGE_KEYS = {
  API_URL: "pf_rifqi_api_url_v1",
  PASSWORD: "pf_rifqi_password_v1",
  THEME: "pf_rifqi_theme_v1",
  AI_PROVIDER: "pf_rifqi_ai_provider_v1"
};
