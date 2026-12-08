/**
 * كشف قدرات الجهاز لطبقة 3D.
 *
 * الهدف: تجربة ثلاثية الأبعاد حقيقية على الأجهزة القوية، وبديل خفيف/ثابت
 * على الأجهزة المتوسطة أو عند تعطيل الحركة، دون أن تستهلك البطارية.
 */

export type QualityTier = "high" | "medium" | "low";

let cachedWebGL: boolean | null = null;

/** هل المتصفح/الـWebView يدعم WebGL فعلًا؟ تُحسب مرة واحدة فقط. */
export function hasWebGL(): boolean {
  if (cachedWebGL !== null) return cachedWebGL;
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl =
      (canvas.getContext("webgl2") as WebGL2RenderingContext | null) ||
      (canvas.getContext("webgl") as WebGLRenderingContext | null) ||
      (canvas.getContext("experimental-webgl") as WebGLRenderingContext | null);
    cachedWebGL = Boolean(gl);
    /* نحرّر السياق فورًا حتى لا نستهلك أحد سياقات المتصفح المحدودة. */
    try {
      (gl as WebGLRenderingContext | null)
        ?.getExtension("WEBGL_lose_context")
        ?.loseContext();
    } catch {
      /* ignore */
    }
  } catch {
    cachedWebGL = false;
  }
  return cachedWebGL;
}

/** تفضيل تقليل الحركة على مستوى النظام (أندرويد/المتصفح). */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

type NavigatorWithHints = Navigator & {
  deviceMemory?: number;
  connection?: { saveData?: boolean; effectiveType?: string };
};

/**
 * تقدير فئة الجهاز: أجهزة أندرويد المتوسطة تُعطى "medium" افتراضيًا،
 * والأجهزة الضعيفة/موفّرة البيانات "low".
 */
export function detectTier(): QualityTier {
  if (typeof navigator === "undefined") return "medium";
  const nav = navigator as NavigatorWithHints;
  const cores = nav.hardwareConcurrency || 4;
  const memory = nav.deviceMemory || 4;
  const saveData = Boolean(nav.connection?.saveData);
  const slowNetwork = (nav.connection?.effectiveType || "").indexOf("2g") === 0;
  const coarse = typeof window !== "undefined" && window.matchMedia
    ? window.matchMedia("(pointer: coarse)").matches
    : false;

  if (saveData || slowNetwork) return "low";
  if (memory <= 2 || cores <= 2) return "low";
  if (!coarse && memory >= 8 && cores >= 8) return "high";
  if (memory >= 6 && cores >= 6 && !coarse) return "high";
  return "medium";
}

export type SceneQuality = {
  dpr: [number, number];
  particles: number;
  antialias: boolean;
  environment: boolean;
  stars: number;
  shadows: boolean;
};

export function qualityFor(tier: QualityTier): SceneQuality {
  if (tier === "high") {
    return {
      dpr: [1, 1.9],
      particles: 170,
      antialias: true,
      environment: true,
      stars: 4,
      shadows: false,
    };
  }
  if (tier === "low") {
    return {
      dpr: [0.85, 1.15],
      particles: 46,
      antialias: false,
      environment: false,
      stars: 1,
      shadows: false,
    };
  }
  return {
    dpr: [1, 1.5],
    particles: 96,
    antialias: true,
    environment: false,
    stars: 3,
    shadows: false,
  };
}
