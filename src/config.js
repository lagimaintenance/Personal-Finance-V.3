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
    label: "Qwen (OpenRouter Free)",
    apiUrl: "https://openrouter.ai/api/v1/chat/completions",
    model: "openrouter/free"
  },
  qwen: {
    label: "Qwen (Alibaba Intl)",
    apiUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions",
    model: "qwen3.8-flash"
  },
  openrouter: {
    label: "OpenRouter",
    apiUrl: "https://openrouter.ai/api/v1/chat/completions",
    model: "nvidia/nemotron-3.5-super-vl:free"
  },
  groq: {
    label: "Groq Free (Qwen 3.8 27B)",
    apiUrl: "https://api.groq.com/openai/v1/chat/completions",
    model: "qwen/qwen3.8-27b"
  }
};

export const AI_CHAT_MODEL_OPTIONS = {
  deepseek: [
    { id: "deepseek-chat", label: "deepseek-chat (V3 Cepat)" },
    { id: "deepseek-reasoner", label: "deepseek-reasoner (R1)" }
  ],
  nvidia: [
    { id: "nvidia/nemotron-3-ultra-550b-a55b", label: "Nemotron 3 Ultra (NIM)" },
    { id: "nvidia/nemotron-3-super-120b-a12b", label: "Nemotron 3 Super (NIM)" },
    { id: "nvidia/nemotron-3.5-super-vl:free", label: "Nemotron 3.5 Super VL (OpenRouter Free)" },
    { id: "nvidia/nemotron-3.5-lightning:free", label: "Nemotron 3.5 Lightning (OpenRouter Free)" },
    { id: "nvidia/nemotron-3-ultra-550b-a55b:free", label: "Nemotron 3 Ultra (OpenRouter Free)" }
  ],
  gemini: [
    { id: "gemini-helium", label: "gemini-helium (Prioritas)" },
    { id: "gemini-4-hydrogen", label: "gemini-4-hydrogen (Cadangan)" },
    { id: "gemini-3.8-flash", label: "gemini-3.8-flash (Free Tier)" },
    { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (Cepat)" },
    { id: "gemini-4-neon", label: "gemini-4-neon (Reasoning)" }
  ],
  zai: [
    { id: "qwen/qwen3.8-27b", label: "Qwen 3.8 27B (Groq Free)" },
    { id: "qwen3.8-flash", label: "Qwen 3.8 Flash (Alibaba Intl)" },
    { id: "qwen3.7-plus", label: "Qwen 3.7 Plus (Alibaba Intl)" },
    { id: "openrouter/free", label: "openrouter/free (OpenRouter Free)" }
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
