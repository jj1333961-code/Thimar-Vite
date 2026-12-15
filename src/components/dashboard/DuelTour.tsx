import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/* جولة شرح صفحة التحدي: تُحدد الخانة وتُظهر رسالة عائمة بجوارها. */
export type DuelTourStep = {
  /** محدد CSS للخانة التي تُحدد في كل خطوة. */
  target: string;
  title: string;
  body: string;
};

type Box = { top: number; left: number; width: number; height: number };

const MARGIN = 12;
const GAP = 14;

export default function DuelTour({
  steps,
  onClose,
}: {
  steps: DuelTourStep[];
  onClose: (completed: boolean) => void;
}) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Box | null>(null);
  const [tipPos, setTipPos] = useState<{ top: number; left: number } | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const step = steps[index];

  const finish = useCallback((completed: boolean) => onClose(completed), [onClose]);

  const advance = useCallback(() => {
    if (index >= steps.length - 1) finish(true);
    else setIndex((value) => value + 1);
  }, [index, steps.length, finish]);

  /* يتتبع موضع الخانة المحددة أثناء التمرير وتغيّر حجم الشاشة. */
  useEffect(() => {
    if (!step) return undefined;
    let frame = 0;
    const read = () => {
      const el = document.querySelector(step.target);
      if (el) {
        const box = el.getBoundingClientRect();
        setRect((prev) => {
          if (
            prev &&
            Math.abs(prev.top - box.top) < 0.5 &&
            Math.abs(prev.left - box.left) < 0.5 &&
            Math.abs(prev.width - box.width) < 0.5 &&
            Math.abs(prev.height - box.height) < 0.5
          ) {
            return prev;
          }
          return { top: box.top, left: box.left, width: box.width, height: box.height };
        });
      } else {
        setRect(null);
      }
      frame = window.requestAnimationFrame(read);
    };
    const el = document.querySelector(step.target);
    if (el) el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
    frame = window.requestAnimationFrame(read);
    return () => window.cancelAnimationFrame(frame);
  }, [step]);

  /* موضع الرسالة العائمة بجوار الخانة، وتبقى داخل الشاشة. */
  useLayoutEffect(() => {
    if (!rect) {
      setTipPos(null);
      return;
    }
    const tip = tipRef.current;
    if (!tip) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const tipW = tip.offsetWidth;
    const tipH = tip.offsetHeight;
    let top = rect.top + rect.height + GAP;
    if (top + tipH > vh - MARGIN) {
      const above = rect.top - GAP - tipH;
      top = above >= MARGIN ? above : Math.max(MARGIN, vh - tipH - MARGIN);
    }
    let left = rect.left + rect.width / 2 - tipW / 2;
    left = Math.max(MARGIN, Math.min(left, vw - tipW - MARGIN));
    setTipPos({ top, left });
  }, [rect, index]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [finish]);

  if (!step) return null;

  const centered = !rect || !tipPos;

  return (
    <div
      className="duel-tour"
      role="dialog"
      aria-modal="true"
      aria-label="شرح صفحة التحدي"
      dir="rtl"
      onClick={advance}
    >
      {rect ? (
        <div
          className="duel-tour-spot"
          style={{
            top: rect.top - 4,
            left: rect.left - 4,
            width: rect.width + 8,
            height: rect.height + 8,
          }}
          aria-hidden="true"
        />
      ) : null}
      <div
        ref={tipRef}
        className={`duel-tour-tip${centered ? " is-centered" : ""}`}
        style={centered ? undefined : { top: tipPos!.top, left: tipPos!.left }}
        onClick={(event) => {
          event.stopPropagation();
          advance();
        }}
      >
        <div className="duel-tour-head">
          <span className="duel-tour-count">
            {index + 1} / {steps.length}
          </span>
          <button
            type="button"
            className="duel-tour-skip"
            onClick={(event) => {
              event.stopPropagation();
              finish(false);
            }}
          >
            تخطَّ الشرح
          </button>
        </div>
        <h3 className="duel-tour-title">{step.title}</h3>
        <p className="duel-tour-body">{step.body}</p>
        <div className="duel-tour-actions">
          <button
            type="button"
            className="duel-gold-button duel-tour-next"
            onClick={(event) => {
              event.stopPropagation();
              advance();
            }}
          >
            {index === steps.length - 1 ? "تم" : "التالي"}
          </button>
        </div>
        <p className="duel-tour-hint">اضغط في أي مكان على الشاشة للانتقال إلى الشرح التالي.</p>
      </div>
    </div>
  );
}
