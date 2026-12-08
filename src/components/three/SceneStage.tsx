import {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  detectTier,
  hasWebGL,
  prefersReducedMotion,
  type QualityTier,
} from "../../lib/three/capability";

const SceneHost = lazy(() => import("./SceneHost"));

type SceneKind = "hero" | "ambient" | "trophy";

/** يتابع تفضيل تقليل الحركة لحظيًا دون إعادة تحميل. */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => prefersReducedMotion());
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduced(mq.matches);
    if (mq.addEventListener) mq.addEventListener("change", onChange);
    else mq.addListener(onChange);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener("change", onChange);
      else mq.removeListener(onChange);
    };
  }, []);
  return reduced;
}

/** يركّب المشهد عند دخوله الشاشة فقط، ويُبقيه بعد ذلك. */
function useInView(ref: React.RefObject<HTMLElement>): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || inView) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "220px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, inView]);
  return inView;
}

/**
 * مسرح 3D عام: يقرّر هل الرسم ممكن، ويؤجل تحميل three.js،
 * ويقدم بديلًا أنيقًا (CSS) عند غياب WebGL.
 */
export default function SceneStage({
  kind,
  outcome,
  className = "",
  fallback,
  tier: tierProp,
}: {
  kind: SceneKind;
  outcome?: "win" | "lose" | "draw";
  className?: string;
  fallback?: ReactNode;
  tier?: QualityTier;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const inView = useInView(hostRef);
  const reduced = useReducedMotion();
  const webgl = useMemo(() => hasWebGL(), []);
  const tier = useMemo<QualityTier>(() => tierProp ?? detectTier(), [tierProp]);

  if (!webgl) {
    return (
      <div className={`scene3d scene3d--${kind} ${className}`} aria-hidden="true" data-engine="fallback">
        {fallback ?? (
          <span className="scene3d-fallback">
            <span className="scene3d-fallback-arch" />
            <span className="scene3d-fallback-glow" />
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      ref={hostRef}
      className={`scene3d scene3d--${kind} ${className}`}
      aria-hidden="true"
      data-engine="webgl"
      data-tier={tier}
      data-motion={reduced ? "reduced" : "full"}
    >
      {inView ? (
        <Suspense fallback={<span className="scene3d-fallback" />}>
          <SceneHost kind={kind} outcome={outcome} tier={tier} reduced={reduced} />
        </Suspense>
      ) : null}
    </div>
  );
}
