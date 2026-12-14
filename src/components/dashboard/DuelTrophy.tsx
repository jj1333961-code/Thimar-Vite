import { useEffect, useRef, useState } from "react";
import { playTrophySound } from "../../lib/duel";

type TrophyStats = {
  points?: number;
  correct?: number;
  total?: number;
  rank?: number;
  players?: number;
};

/** يضمن تشغيل صوت الفوز مرة واحدة فقط لكل نتيجة معروضة. */
let lastSoundKey = "";

/**
 * كأس الفوز ثلاثي الأبعاد: كأس ذهبي لامع يظهر من بعيد ثم يندفع ويهتز
 * ويستقر في المنتصف، حوله أضواء ذهبية وجزيئات وقصاصات celebratory.
 */
export default function DuelTrophy({
  name,
  phrase,
  stats,
  onClose,
}: {
  name: string;
  phrase: string;
  stats?: TrophyStats;
  onClose: () => void;
}) {
  const [showName, setShowName] = useState(false);
  const playedRef = useRef(false);

  useEffect(() => {
    const key = `${name}|${phrase}`;
    if (!playedRef.current && lastSoundKey !== key) {
      lastSoundKey = key;
      playTrophySound();
    }
    playedRef.current = true;
    const timer = window.setTimeout(() => setShowName(true), 1500);
    return () => window.clearTimeout(timer);
  }, [name, phrase]);

  const percent =
    typeof stats?.correct === "number" && stats?.total
      ? Math.round((stats.correct / stats.total) * 100)
      : null;

  return (
    <div className="duel-trophy" role="dialog" aria-modal="true" aria-label="مبروك الفوز">
      <div className="duel-trophy-rays" aria-hidden="true" />
      <div className="duel-trophy-spotlights" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>

      <div className="duel-trophy-confetti" aria-hidden="true">
        {Array.from({ length: 40 }, (_, index) => (
          <i key={index} style={{ ["--i" as string]: index }} />
        ))}
      </div>
      <div className="duel-trophy-sparkles" aria-hidden="true">
        {Array.from({ length: 22 }, (_, index) => (
          <b key={index} style={{ ["--i" as string]: index }} />
        ))}
      </div>

      <div className="duel-cup3d">
        <div className="duel-cup-float">
          <div className="duel-cup-halo" aria-hidden="true" />
          <svg className="duel-cup-svg" viewBox="0 0 220 280" aria-hidden="true">
            <defs>
              <linearGradient id="cupGold" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#fff3c4" />
                <stop offset="18%" stopColor="#f3d47a" />
                <stop offset="42%" stopColor="#c9973a" />
                <stop offset="60%" stopColor="#f7e08a" />
                <stop offset="80%" stopColor="#a4731f" />
                <stop offset="100%" stopColor="#f9e9a0" />
              </linearGradient>
              <linearGradient id="cupGoldDark" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#b9842c" />
                <stop offset="50%" stopColor="#8a5f18" />
                <stop offset="100%" stopColor="#5e3f0f" />
              </linearGradient>
              <radialGradient id="cupShine" cx="38%" cy="28%" r="70%">
                <stop offset="0%" stopColor="#fffbe6" stopOpacity="0.95" />
                <stop offset="45%" stopColor="#f3d47a" stopOpacity="0.35" />
                <stop offset="100%" stopColor="#7a5410" stopOpacity="0" />
              </radialGradient>
              <linearGradient id="cupSpecular" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
                <stop offset="50%" stopColor="#ffffff" stopOpacity="0.9" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="cupBase" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2a2117" />
                <stop offset="55%" stopColor="#0f0b06" />
                <stop offset="100%" stopColor="#000000" />
              </linearGradient>
            </defs>

            {/* جسم الكأس: أضيق وأكثر انحناء، بلا مقابض وبلا نجمة */}
            <path
              d="M76 26h68c0 52-5 84-16 100-5.5 8-11 13-18 15-7-2-12.5-7-18-15-11-16-16-48-16-100Z"
              fill="url(#cupGold)"
              stroke="#6d4a0c"
              strokeWidth="2.5"
            />
            <path
              d="M76 26h68c0 52-5 84-16 100-5.5 8-11 13-18 15-7-2-12.5-7-18-15-11-16-16-48-16-100Z"
              fill="url(#cupShine)"
            />

            {/* غصن خفيف على الجسم */}
            <path d="M110 56c-11 11-11 30 0 41 11-11 11-30 0-41Z" fill="#7a5410" opacity="0.3" />

            {/* فتحة الكأس */}
            <ellipse cx="110" cy="27" rx="34" ry="8" fill="#f7e08a" stroke="#6d4a0c" strokeWidth="2" />
            <ellipse cx="110" cy="27" rx="26" ry="5" fill="#8a5f18" opacity="0.55" />

            {/* الساق */}
            <path d="M102 138h16v32h-16Z" fill="url(#cupGold)" stroke="#6d4a0c" strokeWidth="2" />
            <ellipse cx="110" cy="150" rx="14" ry="4.4" fill="#f3d47a" opacity="0.8" />
            <path d="M90 170h40l-4 16H94Z" fill="url(#cupGold)" stroke="#6d4a0c" strokeWidth="2" />
            <ellipse cx="110" cy="186" rx="20" ry="5" fill="#f7e08a" opacity="0.8" />

            {/* القاعدة */}
            <path d="M80 190h60l-7 26H87Z" fill="url(#cupGoldDark)" stroke="#3c270a" strokeWidth="2" />
            <ellipse cx="110" cy="190" rx="30" ry="7" fill="url(#cupGold)" stroke="#6d4a0c" strokeWidth="2" />
            <rect x="78" y="214" width="64" height="14" rx="5" fill="url(#cupBase)" />
            <rect x="78" y="214" width="64" height="14" rx="5" fill="none" stroke="#c9973a" strokeWidth="2" opacity="0.85" />
            <ellipse cx="110" cy="232" rx="40" ry="8" fill="#000" opacity="0.5" />

            {/* انعكاس متحرك */}
            <path
              className="duel-cup-specular"
              d="M84 36h26v78c-12-8-17-24-17-46Z"
              fill="url(#cupSpecular)"
              opacity="0.7"
            />
          </svg>
        </div>
      </div>

      <h2 className="duel-trophy-title">مبروك الفوز!</h2>
      {/* الكأس للأول فقط، ويظهر تلقائيًا عند نهاية الأسئلة. */}

      {showName ? (
        <>
          <p className="duel-winner-name">{name}</p>
          <p className="duel-winner-line">الفائز في هذه المباراة</p>

          {(stats?.points != null || percent != null || stats?.rank != null) && (
            <div className="duel-trophy-stats">
              {stats?.points != null ? (
                <span className="duel-trophy-stat"><b>{stats.points}</b><small>النقاط</small></span>
              ) : null}
              {percent != null ? (
                <span className="duel-trophy-stat"><b>{percent}%</b><small>الإجابات الصحيحة</small></span>
              ) : null}
              {stats?.rank != null ? (
                <span className="duel-trophy-stat">
                  <b>{stats.rank}{stats.players ? `/${stats.players}` : ""}</b>
                  <small>الترتيب</small>
                </span>
              ) : null}
            </div>
          )}

          <div className="duel-trophy-phrase">
            <span aria-hidden="true">✦</span>
            <p>{phrase}</p>
          </div>
          <button type="button" className="duel-gold-button" onClick={onClose}>
            متابعة
          </button>
        </>
      ) : null}
    </div>
  );
}
