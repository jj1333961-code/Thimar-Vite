import { useEffect, useMemo, useRef, useState } from "react";
import { adhanLabel, adhanOptions, getAdhan } from "../../data/adhan";
import { fetchPrayerTimes, getCoordinates } from "../../lib/islamic";
import { resolveLanguage, type Settings } from "../../lib/appStore";
import { PRAYER_ART, prayerImageUrl } from "../../data/prayerImages";
import { hasNativeAdhan, testAdhanNow } from "../../lib/adhanBridge";
import AdhanPermissionsCard from "./AdhanPermissionsCard";
import OverlayPermissionCard from "./OverlayPermissionCard";
import { Icon } from "./ui";

const PRAYERS = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"] as const;
type PrayerKey = (typeof PRAYERS)[number];

const PRAYER_AR: Record<PrayerKey, string> = {
  Fajr: "الفجر",
  Dhuhr: "الظهر",
  Asr: "العصر",
  Maghrib: "المغرب",
  Isha: "العشاء",
};
const PRAYER_EN: Record<PrayerKey, string> = {
  Fajr: "Fajr",
  Dhuhr: "Dhuhr",
  Asr: "Asr",
  Maghrib: "Maghrib",
  Isha: "Isha",
};

/** أسماء النغمات الإنجليزية للقوائم المنسدلة (أسماء المؤذنين تبقى كما هي أعلامًا). */
const TONE_EN: Record<string, string> = {
  "أذان هادئ": "Calm adhan",
  "أذان واضح": "Clear adhan",
  "أذان كامل": "Full adhan",
  "أذان الفجر": "Fajr adhan",
  "مشاري العفاسي — أذان الفجر": "Mishary Alafasy — Fajr adhan",
  "أحمد العمادي": "Ahmed Al-Emadi",
  "ماجد الحمذاني": "Majid Al-Hamadhani",
  "علي بن أحمد ملا": "Ali bin Ahmad Mulla",
  "عبد الباسط عبد الصمد": "Abdulbasit Abdusamad",
  "مشاري العفاسي": "Mishary Alafasy",
  "محمد خليل رمل": "Mohamed Khalil Raml",
  "عبدالمجيد السريحي": "Abdulmajid Al-Suraihi",
  "أبو العينين شعيشع": "Abu Al-Ainain Shuaisha",
  "محمد رفعت": "Mohamed Rifaat",
  "أحمد نعينع": "Ahmed Naeen",
  "محمد صديق المنشاوي": "Mohamed Siddiq El-Minshawi",
  "ناصر القطامي": "Nasser Al-Qatami",
  "ياسر الدوسري": "Yasser Al-Dosari",
  "أنوار دومان": "Anwar Duman",
  "فارس عبد الغني": "Fares Abdulghani",
  "فاروق عبدالرحمن حضراوي": "Farouk Abdulrahman Hadrawi",
};

type Props = {
  settings: Settings;
  onSave: (next: Settings) => void;
  onOpenAdhanLog?: () => void;
};

/**
 * وحدة الأذان — تصميم جديد بالكامل بهوية ثمار الذهبية.
 * تتبع إضاءة الجهاز ولغته وحجم خطه تلقائيًا، وتشمل كل إعدادات الأذان
 * والأذونات والتنزيل دون إنترنت في مكان واحد.
 */
export default function AdhanSettingsPanel({ settings, onSave, onOpenAdhanLog }: Props) {
  const en = resolveLanguage(settings.language) === "en";
  const tr = (ar: string, english: string) => (en ? english : ar);
  const [times, setTimes] = useState<Record<string, string>>({});
  const [cityLabel, setCityLabel] = useState("");
  const [query, setQuery] = useState("");
  const [playingId, setPlayingId] = useState<string>("");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const native = hasNativeAdhan();

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const coords = await getCoordinates();
        const data = await fetchPrayerTimes(coords.lat, coords.lng, settings.prayerMethod, "");
        if (cancelled) return;
        const next: Record<string, string> = {};
        for (const key of PRAYERS) {
          const value = (data.timings as Record<string, string>)[key];
          if (value) next[key] = value;
        }
        setTimes(next);
        setCityLabel(data.city || "");
      } catch {
        /* المواقيت تظهر عند توفرها فقط */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [settings.prayerMethod]);

  useEffect(() => {
    return () => {
      try {
        audioRef.current?.pause();
      } catch {
        /* ignore */
      }
    };
  }, []);

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    onSave({ ...settings, [key]: value });
  };
  const updatePrayerEnabled = (prayer: PrayerKey, value: boolean) => {
    onSave({
      ...settings,
      adhanPrayerEnabled: { ...(settings.adhanPrayerEnabled || {}), [prayer]: value },
    });
  };
  const updatePrayerTone = (prayer: PrayerKey, toneId: string) => {
    onSave({
      ...settings,
      adhanByPrayer: { ...(settings.adhanByPrayer || {}), [prayer]: toneId },
    });
  };

  const preview = (id: string, url: string) => {
    if (playingId === id) {
      try {
        audioRef.current?.pause();
      } catch {
        /* ignore */
      }
      setPlayingId("");
      return;
    }
    if (!audioRef.current) audioRef.current = new Audio();
    const audio = audioRef.current;
    audio.src = url;
    audio.volume = Math.min(1, Math.max(0, settings.adhanVolume ?? 0.9));
    audio.onended = () => setPlayingId("");
    void audio.play().catch(() => setPlayingId(""));
    setPlayingId(id);
  };

  const filteredTones = useMemo(() => {
    const q = query.trim();
    if (!q) return adhanOptions;
    return adhanOptions.filter((option) =>
      `${option.name} ${option.muezzin || ""} ${option.description}`.includes(q),
    );
  }, [query]);

  const defaultAdhan = getAdhan(settings.adhanId);
  const volumePercent = Math.round((settings.adhanVolume ?? 0.9) * 100);
  const toneLabel = (option: (typeof adhanOptions)[number]) =>
    en ? TONE_EN[option.name] || option.name : adhanLabel(option);

  const nextPrayer = useMemo(() => {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    let best: { key: PrayerKey; time: string } | null = null;
    for (const key of PRAYERS) {
      const t = times[key];
      if (!t) continue;
      const [h, m] = t.split(":").map((part) => parseInt(part, 10));
      const minutes = (isNaN(h) ? 0 : h) * 60 + (isNaN(m) ? 0 : m);
      if (minutes >= nowMin) {
        best = { key, time: t };
        break;
      }
    }
    return best || (times.Fajr ? { key: "Fajr" as PrayerKey, time: times.Fajr } : null);
  }, [times]);

  return (
    <div className="adhan-panel">
      {/* رأس الوحدة */}
      <div className="adhan-panel-hero">
        <div className="adhan-panel-hero-glow" aria-hidden="true" />
        <div className="adhan-panel-hero-copy">
          <span className="adhan-panel-kicker">{tr("ثمار • وحدة الأذان", "Thimar • Adhan")}</span>
          <h3>{tr("الأذان والصلاة", "Adhan & prayer")}</h3>
          <p>
            {tr(
              "تشغيل تلقائي لصوت الأذان وشاشة الصلاة في وقت كل صلاة، مع إشعار وإيقاف فوري بأزرار الصوت.",
              "Automatic adhan sound and prayer screen at every prayer time, with a notification and instant stop by the volume keys.",
            )}
          </p>
        </div>
        <div className="adhan-panel-next">
          <span>{tr("الصلاة القادمة", "Next prayer")}</span>
          {nextPrayer ? (
            <>
              <strong>
                {en ? PRAYER_EN[nextPrayer.key] : PRAYER_AR[nextPrayer.key]}
                <small>{nextPrayer.time}</small>
              </strong>
              {cityLabel ? <em>{cityLabel}</em> : null}
            </>
          ) : (
            <strong className="adhan-panel-next-empty">{tr("يُحدَّد حسب موقعك", "Based on your location")}</strong>
          )}
        </div>
      </div>

      {/* المفاتيح الرئيسية */}
      <div className="adhan-panel-card">
        <h4>{tr("التشغيل والصوت", "Playback & sound")}</h4>
        <div className="adhan-switch-grid">
          <button
            type="button"
            role="switch"
            aria-checked={settings.adhanSound}
            className={`adhan-switch${settings.adhanSound ? " is-on" : ""}`}
            onClick={() => update("adhanSound", !settings.adhanSound)}
          >
            <span className="adhan-switch-text">
              <strong>{tr("صوت الأذان", "Adhan sound")}</strong>
              <small>{tr("يشغّل الأذان تلقائيًا عند دخول الوقت", "Plays the adhan automatically at prayer time")}</small>
            </span>
            <span className="adhan-switch-track" aria-hidden="true"><i /></span>
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={settings.adhanScreen !== false}
            className={`adhan-switch${settings.adhanScreen !== false ? " is-on" : ""}`}
            onClick={() => update("adhanScreen", settings.adhanScreen === false)}
          >
            <span className="adhan-switch-text">
              <strong>{tr("شاشة وقت الصلاة", "Prayer time screen")}</strong>
              <small>{tr("تظهر فوق التطبيقات وعلى شاشة القفل وفق الأذونات", "Shows over apps and on the lock screen when permitted")}</small>
            </span>
            <span className="adhan-switch-track" aria-hidden="true"><i /></span>
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={settings.adhanVolumeKeyMute !== false}
            className={`adhan-switch${settings.adhanVolumeKeyMute !== false ? " is-on" : ""}`}
            onClick={() => update("adhanVolumeKeyMute", settings.adhanVolumeKeyMute === false)}
          >
            <span className="adhan-switch-text">
              <strong>{tr("الإيقاف بأزرار الصوت", "Stop with volume keys")}</strong>
              <small>{tr("رفع أو خفض الصوت أثناء الأذان يوقفه فورًا", "Pressing volume up or down during the adhan stops it instantly")}</small>
            </span>
            <span className="adhan-switch-track" aria-hidden="true"><i /></span>
          </button>
        </div>

        <div className="adhan-volume">
          <div className="adhan-volume-head">
            <span>{tr("مستوى صوت الأذان", "Adhan volume")}</span>
            <strong>{volumePercent}%</strong>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={volumePercent}
            aria-label={tr("مستوى صوت الأذان", "Adhan volume")}
            onChange={(event) => update("adhanVolume", Number(event.target.value) / 100)}
          />
          <div className="adhan-volume-hint">
            <span>{tr("هادئ", "Quiet")}</span>
            <span>{tr("مرتفع", "Loud")}</span>
          </div>
        </div>
      </div>

      {/* الصلوات الخمس */}
      <div className="adhan-panel-card">
        <h4>{tr("صلوات اليوم", "Today's prayers")}</h4>
        <ul className="adhan-prayer-list">
          {PRAYERS.map((prayer) => {
            const enabled = settings.adhanPrayerEnabled?.[prayer] !== false;
            const toneId = settings.adhanByPrayer?.[prayer] || settings.adhanId;
            const art = PRAYER_ART[prayer];
            return (
              <li key={prayer} className={enabled ? "is-on" : "is-off"}>
                <div className="adhan-prayer-info">
                  <span className="adhan-prayer-badge" aria-hidden="true">
                    {prayer === "Fajr" ? "☾" : prayer === "Maghrib" ? "◐" : prayer === "Isha" ? "✦" : "☀"}
                  </span>
                  <div>
                    <strong>{en ? PRAYER_EN[prayer] : PRAYER_AR[prayer]}</strong>
                    <small>{art.phrase}</small>
                  </div>
                </div>
                <div className="adhan-prayer-side">
                  {times[prayer] ? <time className="adhan-prayer-time">{times[prayer]}</time> : null}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    className={`adhan-pill-switch${enabled ? " is-on" : ""}`}
                    onClick={() => updatePrayerEnabled(prayer, !enabled)}
                    aria-label={tr(`تفعيل أذان ${PRAYER_AR[prayer]}`, `Enable ${PRAYER_EN[prayer]} adhan`)}
                  >
                    {enabled ? tr("مفعّل", "On") : tr("معطّل", "Off")}
                  </button>
                  <select
                    className="adhan-prayer-select"
                    value={toneId}
                    aria-label={tr(`نغمة أذان ${PRAYER_AR[prayer]}`, `${PRAYER_EN[prayer]} adhan tone`)}
                    onChange={(event) => updatePrayerTone(prayer, event.target.value)}
                  >
                    {adhanOptions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {toneLabel(option)}
                      </option>
                    ))}
                  </select>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* النغمة الافتراضية والمؤذنون */}
      <div className="adhan-panel-card">
        <div className="adhan-panel-card-head">
          <h4>{tr("نغمات الأذان والمؤذنون", "Adhan tones & muezzins")}</h4>
          {onOpenAdhanLog ? (
            <button type="button" className="ghost-button adhan-log-btn" onClick={onOpenAdhanLog}>
              <Icon name="volume" size={15} /> {tr("سجل الأذان", "Adhan log")}
            </button>
          ) : null}
        </div>
        <label className="adhan-default-tone">
          <span>{tr("النغمة الافتراضية", "Default tone")}</span>
          <select value={settings.adhanId} onChange={(event) => update("adhanId", event.target.value)}>
            {adhanOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {toneLabel(option)}
              </option>
            ))}
          </select>
        </label>
        <div className="adhan-tone-current">
          <div>
            <strong>{defaultAdhan.name}</strong>
            <small>{defaultAdhan.description}</small>
          </div>
          <button
            type="button"
            className={`adhan-play-btn${playingId === defaultAdhan.id ? " is-playing" : ""}`}
            onClick={() => preview(defaultAdhan.id, defaultAdhan.url)}
          >
            <Icon name="volume" size={15} />{" "}
            {playingId === defaultAdhan.id ? tr("إيقاف", "Stop") : tr("تجربة الصوت", "Preview")}
          </button>
        </div>
        <input
          type="search"
          className="adhan-tone-search"
          placeholder={tr("ابحث باسم المؤذن…", "Search by muezzin…")}
          aria-label={tr("بحث في أصوات المؤذنين", "Search adhan voices")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ul className="adhan-tone-list">
          {filteredTones.map((option) => {
            const isPlaying = playingId === option.id;
            return (
              <li key={option.id} className={option.id === settings.adhanId ? "is-selected" : ""}>
                <div>
                  <strong>{option.name}</strong>
                  <small>{option.description}</small>
                </div>
                <button
                  type="button"
                  className={`adhan-play-btn${isPlaying ? " is-playing" : ""}`}
                  onClick={() => preview(option.id, option.url)}
                  aria-label={isPlaying ? tr("إيقاف", "Stop") : tr("تجربة الصوت", "Preview")}
                >
                  {isPlaying ? tr("إيقاف", "Stop") : tr("تجربة", "Preview")}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {/* التجربة والأذونات */}
      <div className="adhan-panel-card">
        <h4>{tr("التجربة والأذونات", "Test & permissions")}</h4>
        <p className="adhan-panel-note">
          {native
            ? tr(
                "جرّب الأذان الآن لترى المسار الكامل: منبه ← إشعار ← شاشة ← صوت.",
                "Test the adhan now to see the full path: alarm, notification, screen, then sound.",
              )
            : tr(
                "في المتصفح يعمل صوت الأذان وشاشة الصلاة وإشعار النظام وفق ما يسمح به الجهاز. أما التشغيل والتطبيق مغلق والعرض فوق التطبيقات وشاشة القفل فتعمل داخل تطبيق أندرويد.",
                "In the browser, adhan sound, the prayer screen, and system notifications work as the device allows. Background playback, display over apps, and the lock screen work in the Android app.",
              )}
        </p>
        <div className="adhan-panel-actions">
          <button
            type="button"
            className="primary-button"
            onClick={() => {
              if (native) {
                testAdhanNow("Fajr");
              } else {
                preview(defaultAdhan.id, defaultAdhan.url);
              }
            }}
          >
            <Icon name="volume" size={16} /> {tr("تجربة الأذان الآن", "Test adhan now")}
          </button>
        </div>
        <details className="adhan-panel-details" open={native}>
          <summary>{tr("أذونات وقت الصلاة والتنزيل دون إنترنت", "Prayer permissions & offline download")}</summary>
          <AdhanPermissionsCard
            imageUrls={Object.fromEntries(PRAYERS.map((key) => [key, prayerImageUrl(key)]))}
            audioUrls={Object.fromEntries(
              PRAYERS.map((key) => [key, getAdhan(settings.adhanByPrayer?.[key] || settings.adhanId).url]),
            )}
            defaultAudioUrl={defaultAdhan.url}
          />
          <OverlayPermissionCard />
        </details>
      </div>
    </div>
  );
}
