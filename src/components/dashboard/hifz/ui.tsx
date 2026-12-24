import { useEffect, useState } from "react";
import { loadSettings, resolveLanguage } from "../../../lib/appStore";

export type HifzLang = "ar" | "en";

/** لغة واجهة نظام الحفظ: تتبع إعدادات التطبيق (تلقائي/عربي/إنجليزي) وتتحدث فورًا. */
export function useHifzLang(): HifzLang {
  const read = (): HifzLang => resolveLanguage(loadSettings().language);
  const [lang, setLang] = useState<HifzLang>(() => read());
  useEffect(() => {
    const update = () => setLang(read());
    window.addEventListener("thimar:settings", update);
    window.addEventListener("languagechange", update);
    return () => {
      window.removeEventListener("thimar:settings", update);
      window.removeEventListener("languagechange", update);
    };
  }, []);
  return lang;
}

export function tr(lang: HifzLang, ar: string, en: string): string {
  return lang === "en" ? en : ar;
}

const PATHS: Record<string, string> = {
  plus: "M12 5v14M5 12h14",
  book: "M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5zM4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5A2.5 2.5 0 0 1 4 20.5z",
  alert: "M12 3 2.8 19.5h18.4zM12 9v5M12 17h.01",
  review: "M4 12a8 8 0 0 1 13.7-5.7L20 8M20 4v4h-4M20 12a8 8 0 0 1-13.7 5.7L4 16M4 20v-4h4",
  trophy: "M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4",
  settings: "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6h.09A1.7 1.7 0 0 0 10 3.05V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09A1.7 1.7 0 0 0 21 10h.05a2 2 0 1 1 0 4H21a1.7 1.7 0 0 0-1.6 1z",
  play: "M8 5.5v13l10-6.5z",
  stop: "M7 7h10v10H7z",
  pause: "M8 5v14M16 5v14",
  mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M8.5 21h7",
  repeat: "M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4",
  volume: "M4 9.5v5h3.5L12 18V6L7.5 9.5zM15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11",
  edit: "M4 20h4l10-10-4-4L4 16zM13.5 6.5l4 4",
  trash: "M4 7h16M9 7V4h6v3M6.5 7l.8 13h9.4l.8-13M10 11v5M14 11v5",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  check: "M4.5 12.5 9.5 17.5 19.5 6.5",
  x: "M6 6l12 12M18 6 6 18",
  lock: "M6 10.5h12V20H6zM8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3",
  sparkles: "M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6zM18.5 14l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8zM5.5 15l.6 1.6L7.7 17l-1.6.6-.6 1.6-.6-1.6L3.3 17l1.6-.4z",
  headphones: "M4 14v-2a8 8 0 0 1 16 0v2M4 14h3.5v6H6a2 2 0 0 1-2-2zM20 14h-3.5v6H18a2 2 0 0 0 2-2z",
  pen: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM12 12h.01",
  calendar: "M4 6h16v15H4zM4 10h16M8 3v4M16 3v4",
  flame: "M12 21c3.5 0 6-2.4 6-5.6 0-2.8-1.8-4.6-3.3-6.4-.8 1-1.2 2-1.2 3.2C12 10 10.5 7.5 8.5 5 7 8 6 10 6 13.4 6 17.6 8.5 21 12 21z",
  star: "M12 3l2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.5l6.3-.8z",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeOff: "M3 3l18 18M10.6 6C11 5.7 11.5 5.5 12 5.5 18 5.5 21.5 12 21.5 12a17 17 0 0 1-3 3.8M6.4 7.5A17 17 0 0 0 2.5 12S6 18.5 12 18.5c1.7 0 3.2-.4 4.5-1M9.9 9.9a3 3 0 0 0 4.2 4.2",
  chevron: "M9 5l7 7-7 7",
  arrow: "M5 12h14M13 6l6 6-6 6",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
  download: "M12 4v11M7.5 10.5 12 15l4.5-4.5M4 20h16",
  cloud: "M7 18a4.5 4.5 0 0 1-.5-9A6 6 0 0 1 18 8.5 4.5 4.5 0 0 1 17.5 18z",
  shield: "M12 3l8 3v5.5c0 4.5-3.2 7.8-8 9.5-4.8-1.7-8-5-8-9.5V6z",
  bookOpen: "M12 6.5C10.3 5 8 4.5 4.5 4.5V18c3.5 0 5.8.5 7.5 2 1.7-1.5 4-2 7.5-2V4.5C16 4.5 13.7 5 12 6.5zM12 6.5V20",
  record: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  send: "M4 12l16-8-6 16-3-6z",
};

export function Icon({ name, size = 22, className, strokeWidth = 1.8 }: { name: keyof typeof PATHS | string; size?: number; className?: string; strokeWidth?: number }) {
  const d = PATHS[name] ?? PATHS.info;
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} />
    </svg>
  );
}

export const WEEKDAYS_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
export const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function weekdaysShort(lang: HifzLang): string[] {
  return lang === "en" ? WEEKDAYS_EN : ["أحد", "اثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة", "سبت"];
}
