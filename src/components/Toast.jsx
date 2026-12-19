import React from "react";
import { Check, AlertCircle, Info } from "lucide-react";

export default function Toast({ toast }) {
  if (!toast) return null;

  const Icon =
    toast.type === "error"
      ? AlertCircle
      : toast.type === "info"
      ? Info
      : Check;

  return (
    <div className={`toast toast-${toast.type || "success"}`} role="status">
      <Icon size={16} />
      <span>{toast.message}</span>
    </div>
  );
}
