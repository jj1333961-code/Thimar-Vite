import { useEffect, useRef, useState } from "react";
import type { FloatingTone } from "../lib/floatingToast";

/** رسالة عائمة أعلى الشاشة تختفي وحدها أو بلمسة. */
export default function FloatingToast() {
  const [toast, setToast] = useState<{ message: string; tone: FloatingTone } | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const onToast = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string; tone?: FloatingTone; ms?: number }>).detail;
      if (!detail?.message) return;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      setToast({ message: detail.message, tone: detail.tone ?? "success" });
      const ms = Number(detail.ms) > 0 ? Number(detail.ms) : 3000;
      timerRef.current = window.setTimeout(() => {
        setToast(null);
        timerRef.current = null;
      }, ms);
    };
    window.addEventListener("thimar:floating-toast", onToast);
    return () => {
      window.removeEventListener("thimar:floating-toast", onToast);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  if (!toast) return null;

  const background =
    toast.tone === "error"
      ? "rgba(180, 72, 60, 0.96)"
      : toast.tone === "info"
        ? "rgba(47, 92, 74, 0.94)"
        : "rgba(27, 122, 80, 0.96)";

  return (
    <div
      key={toast.message}
      role="status"
      aria-live="polite"
      onClick={() => setToast(null)}
      style={{
        position: "fixed",
        top: "calc(12px + env(safe-area-inset-top))",
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 12000,
        width: "max-content",
        maxWidth: "calc(100vw - 32px)",
        padding: "11px 20px",
        borderRadius: 14,
        background,
        color: "#fff",
        fontSize: 14,
        fontWeight: 700,
        lineHeight: 1.6,
        textAlign: "center",
        boxShadow: "0 8px 24px rgba(0,0,0,0.2)",
        direction: "rtl",
        cursor: "pointer",
      }}
    >
      {toast.message}
    </div>
  );
}
