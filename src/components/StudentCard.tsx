import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { BrandMark } from "./dashboard/ui";
type V2Student = {
  id: string;
  fullName: string;
  username: string;
  photoUrl?: string | null;
  level?: string | null;
  currentSurah?: number | null;
  currentJuz?: number | null;
  tuhfaEnabled?: boolean;
  tuhfaVerse?: number | null;
  memorizedAmount?: string | null;
};

/**
 * بطاقة طالب قابلة للطباعة.
 * QR يحمل رمزًا عشوائيًا فقط (tq_...) ولا يحمل كلمة مرور ولا بيانات شخصية.
 */
export default function StudentCard({
  student,
  token,
  teacherName,
  onClose,
}: {
  student: V2Student;
  token: string;
  teacherName?: string;
  onClose?: () => void;
}) {
  const [qr, setQr] = useState<string>("");
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void QRCode.toDataURL(token, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 320,
      color: { dark: "#0f2f25", light: "#ffffff" },
    }).then((url: string) => {
      if (!cancelled) setQr(url);
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const surahLabel = student.currentSurah ? `سورة ${student.currentSurah}` : "—";
  const juzLabel = student.currentJuz ? `الجزء ${student.currentJuz}` : "—";

  function printCard() {
    const win = window.open("", "_blank", "width=460,height=700");
    if (!win) return;
    const markup = cardRef.current?.innerHTML ?? "";
    const safeTitle = String(student.fullName ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] as string));
    win.document.write(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8" />
      <title>بطاقة ${safeTitle}</title>
      <style>
        body{margin:0;padding:24px;font-family:"Segoe UI",Tahoma,sans-serif;background:#fff}
        .student-card{width:340px;border:1px solid #d8e2dc;border-radius:18px;padding:18px;margin:auto;color:#0f2f25}
        .student-card img{display:block}
        .card-head{display:flex;align-items:center;gap:10px;margin-bottom:12px}
        .card-name{font-size:20px;font-weight:800;margin:6px 0}
        .card-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px 10px;font-size:12px}
        .card-qr{display:block;margin:12px auto 0;width:132px;height:132px}
        .card-foot{font-size:10px;color:#5b6f66;text-align:center;margin-top:8px}
      </style></head><body>${markup}</body></html>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 350);
  }

  async function shareCard() {
    if (!cardRef.current) return;
    try {
      const svg = cardRef.current.querySelector("svg");
      if (!svg) return;
      const xml = new XMLSerializer().serializeToString(svg);
      const blob = new Blob([xml], { type: "image/svg+xml" });
      const file = new File([blob], `thimar-student-${student.username}.svg`, { type: "image/svg+xml" });
      const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };
      if (nav.canShare?.({ files: [file] }) && navigator.share) {
        await navigator.share({ files: [file], title: student.fullName });
      }
    } catch {
      /* المشاركة غير مدعومة على هذا الجهاز */
    }
  }

  return (
    <div>
      <div
        ref={cardRef}
        className="student-card"
        style={{
          width: 340,
          maxWidth: "100%",
          margin: "0 auto",
          border: "1px solid var(--border)",
          borderRadius: 18,
          padding: 18,
          background: "var(--card)",
          color: "var(--text)",
        }}
      >
        <div className="card-head" style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <BrandMark size={38} />
          <div>
            <strong style={{ display: "block", fontSize: 16 }}>ثمار</strong>
            <span style={{ fontSize: 11, color: "var(--muted)" }}>بطاقة طالب</span>
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          {student.photoUrl ? (
            <img
              src={student.photoUrl}
              alt={student.fullName}
              width={56}
              height={56}
              style={{ borderRadius: 12, objectFit: "cover" }}
            />
          ) : null}
          <div>
            <div className="card-name" style={{ fontSize: 18, fontWeight: 800 }}>{student.fullName}</div>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>@{student.username}</div>
          </div>
        </div>

        <div className="card-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px 10px", marginTop: 12, fontSize: 12 }}>
          <span>المعلم: {teacherName || "—"}</span>
          <span>المستوى: {student.level || "—"}</span>
          <span>السورة: {surahLabel}</span>
          <span>الجزء: {juzLabel}</span>
          <span>المقدار: {student.memorizedAmount || "—"}</span>
          <span>تحفة الأطفال: {student.tuhfaEnabled ? `البيت ${student.tuhfaVerse ?? "—"}` : "—"}</span>
        </div>

        {qr ? (
          <img className="card-qr" src={qr} alt="رمز QR للطالب" width={132} height={132} style={{ display: "block", margin: "12px auto 0" }} />
        ) : null}
        <div className="card-foot" style={{ fontSize: 10, color: "var(--muted)", textAlign: "center", marginTop: 8 }}>
          رقم الطالب: {student.id.slice(0, 8)}
        </div>
      </div>

      <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap", justifyContent: "center" }}>
        <button type="button" className="primary-button" onClick={printCard}>طباعة البطاقة</button>
        <button type="button" className="ghost-button" onClick={() => void shareCard()}>مشاركة كصورة</button>
        {onClose ? (
          <button type="button" className="ghost-button" onClick={onClose}>إغلاق</button>
        ) : null}
      </div>
    </div>
  );
}
