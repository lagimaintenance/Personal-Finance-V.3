export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCDV9XQBO9IzLtnqkRKfW3tMo3x5_nylbA",
  authDomain: "personalfinance-2980b.firebaseapp.com",
  projectId: "personalfinance-2980b",
  storageBucket: "personalfinance-2980b.firebasestorage.app",
  messagingSenderId: "866210733100",
  appId: "1:866210733100:web:c3e152caecbf9027054589"
};

export const AI_MODEL_NAME = "gemini-4-hydrogen";
export const AI_FALLBACK_MODEL_NAME = "gemini-3.8-flash";

export const EXTERNAL_AI_PRESETS = {
  openrouter: {
    label: "OpenRouter",
    apiUrl: "https://openrouter.ai/api/v1/chat/completions",
    model: "nvidia/nemotron-3-ultra-550b-a55b:free"
  },
  deepseek: {
    label: "DeepSeek",
    apiUrl: "https://api.deepseek.com/chat/completions",
    model: "deepseek-flash"
  },
  groq: {
    label: "Groq",
    apiUrl: "https://api.groq.com/openai/v1/chat/completions",
    model: "openai/gpt-oss-120b"
  }
};

export const DEFAULT_SHEETS_CONFIG = {
  API_URL: "",
  AUTO_PASSWORD: ""
};

export const STORAGE_KEYS = {
  API_URL: "pf_rifqi_api_url_v1",
  PASSWORD: "pf_rifqi_password_v1",
  THEME: "pf_rifqi_theme_v1",
  AI_PROVIDER: "pf_rifqi_ai_provider_v1"
};
