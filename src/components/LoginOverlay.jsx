import React, { useState, useEffect } from "react";
import { ArrowRight } from "lucide-react";
import { LoginCastHeader, resolveOwnerVariant } from "./AdvisorCast";

export default function LoginOverlay({
  visible,
  initialUrl,
  initialPassword,
  errorMessage,
  onLogin,
  onEnterDemo
}) {
  const [apiUrl, setApiUrl] = useState(initialUrl || "");
  const [password, setPassword] = useState(initialPassword || "");
  const [submitting, setSubmitting] = useState(false);
  const [localErr, setLocalErr] = useState("");

  useEffect(() => {
    if (initialUrl) setApiUrl(initialUrl);
  }, [initialUrl]);

  useEffect(() => {
    setPassword(initialPassword || "");
  }, [initialPassword]);

  if (!visible) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    setLocalErr("");
    setSubmitting(true);
    try {
      await onLogin(apiUrl.trim(), password.trim());
    } catch (err) {
      setLocalErr(err.message || "Gagal masuk ke server.");
    } finally {
      setSubmitting(false);
    }
  }

  const displayError = localErr || errorMessage;

  return (
    <div className="login-overlay">
      <div className="login-card">
        <div className="login-brand-row"><img src="/favicon.svg" alt="" width="28" height="28" className="brand-logo-img" /><div className="login-kicker">PERSONAL FINANCE</div></div>
        <LoginCastHeader ownerVariant={resolveOwnerVariant(null, apiUrl)} />
        <h1>Masuk</h1>
        <p className="muted">
          Hubungkan sekali ke Google Sheets Web App. Sesi otomatis tersimpan di perangkat ini.
        </p>

        <form onSubmit={handleSubmit} className="stack-form">
          <div className="form-group">
            <label htmlFor="inputApiUrl">Web App URL</label>
            <input
              id="inputApiUrl"
              type="url"
              value={apiUrl}
              onChange={(e) => setApiUrl(e.target.value)}
              placeholder="https://script.google.com/macros/s/.../exec"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="inputPassword">Password</label>
            <input
              id="inputPassword"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
            />
          </div>

          {displayError && <div className="error-box">{displayError}</div>}

          <button
            type="submit"
            disabled={submitting}
            className="btn btn-primary btn-full"
          >
            <span>{submitting ? "Memverifikasi..." : "Lanjutkan"}</span>
            <ArrowRight size={16} />
          </button>

          {onEnterDemo && (
            <button
              type="button"
              className="btn btn-ghost btn-full"
              onClick={onEnterDemo}
              disabled={submitting}
            >
              <span>Coba Mode Demo</span>
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
