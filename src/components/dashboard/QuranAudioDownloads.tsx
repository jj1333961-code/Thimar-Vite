import { useEffect, useMemo, useState } from "react";
import { ayahAudioUrl, reciters, surahAudioUrl } from "../../data/reciters";
import { surahs } from "../../data/surahs";
import { surahAyahCounts } from "../../data/juzSurahs";
import {
  cancelDownload,
  downloadPercent,
  formatDownloadSize,
  formatDownloadTime,
  getActiveDownloads,
  loadDownloads,
  removeReciterAudio,
  startMultiSurahDownload,
  startSurahDownload,
  subscribeActiveDownloads,
  type ActiveDownload,
  type DownloadErrorCode,
} from "../../lib/quranAudioDownload";
import { requestNotificationPermission, showSystemNotification } from "../../lib/notify";
import { Icon } from "./ui";

type TimingReciter = { id: number; name: string; rewaya?: string; folder_url: string; soar_count?: number };
type Tab = "connected" | "disconnected";

type ReciterOption = {
  key: string;
  name: string;
  subtitle: string;
  mode: "ayah" | "surah";
  urlsFor: (surah: number) => string[];
};

function normalize(text: string) {
  return text
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .trim()
    .toLowerCase();
}

function surahName(number: number) {
  return surahs.find((item) => item.n === number)?.name ?? `سورة ${number}`;
}

/* بداية الرقم العام لكل سورة: الفاتحة 1، البقرة 8، ... */
function globalStartOf(surah: number): number {
  let total = 1;
  for (let index = 0; index < surah - 1; index += 1) total += surahAyahCounts[index] ?? 0;
  return total;
}

function ayahUrlsOfSurah(reciterId: string, surah: number): string[] {
  const start = globalStartOf(surah);
  const count = surahAyahCounts[surah - 1] ?? 0;
  return Array.from({ length: count }, (_, index) => ayahAudioUrl(reciterId, start + index));
}

function ensureNotificationPermission() {
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      void requestNotificationPermission();
    }
  } catch {
    /* ignore */
  }
}

type RetryState = {
  reciter: ReciterOption;
  surahs: number[];
  reason: DownloadErrorCode;
  done: number;
};

function retryMessage(state: RetryState): string {
  const reasonText = state.reason === "quota"
    ? "امتلأ التخزين المؤقت على الجهاز، فتوقف التحميل."
    : state.reason === "network"
      ? "انقطع الاتصال بالمصدر أثناء التحميل."
      : state.reason === "http"
        ? "رفض المصدر طلب التحميل."
        : "تعذّر إكمال التحميل.";
  const advice = state.reason === "quota"
    ? " احذف بعض التحميلات من قسم «متصل» أو أفرغ مساحة من الجهاز، ثم أعد المحاولة."
    : " تحقّق من الاتصال ثم أعد المحاولة.";
  return `${reasonText} تم تحميل ${state.done} سورة، وتعذّر ${state.surahs.length} سورة.${advice}`;
}

export default function QuranAudioDownloads({
  timingReciters,
  onClose,
}: {
  timingReciters: TimingReciter[];
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>("disconnected");
  const [query, setQuery] = useState("");
  const [downloads, setDownloads] = useState(() => loadDownloads());
  const [active, setActive] = useState<ActiveDownload[]>(() => getActiveDownloads());
  const [notice, setNotice] = useState("");
  const [chooser, setChooser] = useState<ReciterOption | null>(null);
  const [surahPicker, setSurahPicker] = useState<ReciterOption | null>(null);
  const [pickerQuery, setPickerQuery] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<ReciterOption | null>(null);
  const [retryState, setRetryState] = useState<RetryState | null>(null);
  const [, setTick] = useState(0);

  const refresh = () => setDownloads(loadDownloads());

  useEffect(() => {
    const unsubscribe = subscribeActiveDownloads(() => {
      setActive(getActiveDownloads());
      setDownloads(loadDownloads());
    });
    setActive(getActiveDownloads());
    return unsubscribe;
  }, []);

  /* تحدّث الوقت المنقضي كل ثانية أثناء التحميل. */
  useEffect(() => {
    if (!active.length) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [active.length]);

  const options = useMemo<ReciterOption[]>(() => {
    const embedded: ReciterOption[] = reciters.map((reciter) => {
      if (reciter.mode === "surah") {
        return {
          key: reciter.id,
          name: reciter.name,
          subtitle: "ملف السورة كاملة",
          mode: "surah",
          urlsFor: (surah) => [surahAudioUrl(reciter.id, surah)],
        };
      }
      return {
        key: reciter.id,
        name: reciter.name,
        subtitle: "آية بآية",
        mode: "ayah",
        urlsFor: (surah) => ayahUrlsOfSurah(reciter.id, surah),
      };
    });
    const catalog: ReciterOption[] = timingReciters.map((reciter) => ({
      key: `timing-${reciter.id}`,
      name: reciter.name,
      subtitle: reciter.rewaya ? `رواية ${reciter.rewaya}` : "من كتالوج MP3Quran",
      mode: "surah",
      urlsFor: (surah) => [
        `${reciter.folder_url.replace(/^http:/, "https:")}${String(surah).padStart(3, "0")}.mp3`,
      ],
    }));
    return [...embedded, ...catalog];
  }, [timingReciters]);

  const filtered = useMemo(() => {
    const q = normalize(query);
    if (!q) return options;
    return options.filter((item) => normalize(`${item.name} ${item.subtitle}`).includes(q));
  }, [options, query]);

  const activeByKey = useMemo(() => new Map(active.map((item) => [item.key, item])), [active]);
  const downloadedOf = (key: string) => downloads[key]?.surahs ?? [];
  const connected = filtered.filter((item) => downloadedOf(item.key).length > 0 || activeByKey.has(item.key));
  const disconnected = filtered.filter((item) => downloadedOf(item.key).length === 0 && !activeByKey.has(item.key));

  const runSingleSurah = async (reciter: ReciterOption, surah: number) => {
    ensureNotificationPermission();
    setTab("connected");
    setRetryState(null);
    setNotice(`جارٍ تحميل ${surahName(surah)} بصوت ${reciter.name}…`);
    const outcome = await startSurahDownload(reciter.key, reciter.name, surah, reciter.urlsFor(surah));
    refresh();
    if (outcome.ok) {
      setNotice(`تم تحميل ${surahName(surah)} بصوت ${reciter.name} وحفظها على الجهاز.`);
    } else if (outcome.cancelled) {
      setNotice(`أُلغي تحميل ${surahName(surah)}.`);
    } else {
      const done = loadDownloads()[reciter.key]?.surahs.length ?? 0;
      if (outcome.failedSurahs.length) {
        setRetryState({ reciter, surahs: outcome.failedSurahs, reason: outcome.reason ?? "unknown", done });
      }
      setNotice(
        outcome.reason === "quota"
          ? "توقف التحميل: التخزين المؤقت ممتلئ."
          : `تعذّر تحميل ${surahName(surah)} بصوت ${reciter.name}. تحقّق من الاتصال.`,
      );
    }
  };

  const runAll = async (reciter: ReciterOption) => {
    ensureNotificationPermission();
    setTab("connected");
    setRetryState(null);
    const all = Array.from({ length: 114 }, (_, index) => index + 1);
    setNotice(`جارٍ تحميل القرآن كاملًا بصوت ${reciter.name}…`);
    const outcome = await startMultiSurahDownload(reciter.key, reciter.name, all, reciter.urlsFor, "all");
    refresh();
    if (outcome.cancelled) {
      setNotice(`أُلغي تحميل ${reciter.name}.`);
    } else if (outcome.failed === 0) {
      setNotice(`تم تحميل القرآن كاملًا بصوت ${reciter.name}.`);
    } else {
      const done = loadDownloads()[reciter.key]?.surahs.length ?? 0;
      if (outcome.failedSurahs.length) {
        setRetryState({ reciter, surahs: outcome.failedSurahs, reason: outcome.reason ?? "unknown", done });
      }
      setNotice(
        outcome.reason === "quota"
          ? "توقف التحميل: التخزين المؤقت ممتلئ."
          : `اكتمل تحميل ${reciter.name} جزئيًا: ${done} سورة.`,
      );
    }
  };

  const runMissing = async (reciter: ReciterOption, surahs: number[]) => {
    ensureNotificationPermission();
    setTab("connected");
    setRetryState(null);
    setNotice(`جارٍ إعادة محاولة تحميل ${surahs.length} سورة بصوت ${reciter.name}…`);
    const outcome = await startMultiSurahDownload(reciter.key, reciter.name, surahs, reciter.urlsFor, "all");
    refresh();
    if (outcome.cancelled) {
      setNotice(`أُلغي تحميل ${reciter.name}.`);
    } else if (outcome.failed === 0) {
      setNotice(`تم إكمال تحميل السور الناقصة بصوت ${reciter.name}.`);
    } else {
      const done = loadDownloads()[reciter.key]?.surahs.length ?? 0;
      if (outcome.failedSurahs.length) {
        setRetryState({ reciter, surahs: outcome.failedSurahs, reason: outcome.reason ?? "unknown", done });
      }
      setNotice(
        outcome.reason === "quota"
          ? "توقف التحميل: التخزين المؤقت ممتلئ."
          : `تعذّر تحميل ${outcome.failed} سورة.`,
      );
    }
  };

  const confirmRemove = async (reciter: ReciterOption) => {
    setConfirmDelete(null);
    if (retryState?.reciter.key === reciter.key) setRetryState(null);
    await removeReciterAudio(reciter.key);
    refresh();
    setNotice(`حُذف صوت ${reciter.name} من الجهاز.`);
    void showSystemNotification("حذف التحميل", `حُذف صوت ${reciter.name} من الجهاز.`, {
      tag: `dl-${reciter.key}`,
    });
  };

  const statsText = (reciter: ReciterOption, down: ActiveDownload | undefined) => {
    const list = downloadedOf(reciter.key);
    const info = downloads[reciter.key];
    if (down) {
      const percent = downloadPercent(down);
      const elapsed = formatDownloadTime(Date.now() - down.startedAt);
      const loaded = formatDownloadSize(down.loadedBytes);
      const total = down.totalBytes > 0 ? formatDownloadSize(down.totalBytes) : "…";
      const sizePart = down.loadedBytes > 0 ? `${loaded} من أصل ${total}` : `0 من أصل ${total}`;
      const filePart = down.filesTotal > 0 ? ` · ${down.filesDone}/${down.filesTotal} ملف` : "";
      return `${percent}% · ${sizePart} · الوقت ${elapsed}${filePart}`;
    }
    if (!list.length) return "غير محمّل بعد";
    const size = formatDownloadSize(info?.totalBytes ?? 0);
    const time = info?.lastMs ? ` · الوقت ${formatDownloadTime(info.lastMs)}` : "";
    return `100% · ${size} · ${list.length} ${list.length === 1 ? "سورة" : "سور"}${time}`;
  };

  const renderReciter = (reciter: ReciterOption, connectedTab: boolean) => {
    const list = downloadedOf(reciter.key);
    const down = activeByKey.get(reciter.key);
    const info = downloads[reciter.key];
    return (
      <div key={reciter.key} className={`audio-reciter-card${connectedTab ? " is-connected" : ""}`}>
        <div className="audio-reciter-summary">
          <span className="audio-reciter-avatar" aria-hidden="true">
            {reciter.name.trim().charAt(0) || "ق"}
          </span>
          <span className="audio-reciter-meta">
            <strong>{reciter.name}</strong>
            <small>{reciter.subtitle}</small>
            <small className={`audio-reciter-stats${down ? " is-active" : ""}`}>
              {statsText(reciter, down)}
            </small>
          </span>
          <span className="audio-reciter-actions">
            <button
              type="button"
              className="audio-reciter-icon-btn is-download"
              onClick={() => setChooser(reciter)}
              aria-label={`تحميل صوت ${reciter.name}`}
              title="تحميل"
            >
              <Icon name="download" size={16} />
            </button>
            {connectedTab && list.length > 0 && !down ? (
              <button
                type="button"
                className="audio-reciter-icon-btn is-delete"
                onClick={() => setConfirmDelete(reciter)}
                aria-label={`حذف صوت ${reciter.name}`}
                title="حذف التحميل"
              >
                ×
              </button>
            ) : null}
          </span>
        </div>
        {down ? (
          <div className="audio-download-progress">
            <div className="audio-download-bar">
              <i style={{ width: `${downloadPercent(down)}%` }} />
            </div>
            <div className="audio-download-progress-row">
              <span>
                {down.mode === "all"
                  ? `السورة ${down.currentSurah} (${down.doneSurahs}/${down.totalSurahs})`
                  : surahName(down.currentSurah)}
              </span>
              <button type="button" className="ghost-button mini" onClick={() => cancelDownload(reciter.key)}>
                إلغاء التحميل
              </button>
            </div>
          </div>
        ) : null}
        {connectedTab && list.length && !down ? (
          <p className="audio-reciter-note">
            السور المحمّلة: {list.slice(0, 14).map((s) => surahName(s)).join("، ")}
            {list.length > 14 ? ` و${list.length - 14} أخرى` : ""}
            {info?.totalBytes ? ` · الحجم ${formatDownloadSize(info.totalBytes)}` : ""}
          </p>
        ) : null}
      </div>
    );
  };

  const pickerSurahs = useMemo(() => {
    if (!surahPicker) return [];
    const downloaded = new Set(downloadedOf(surahPicker.key));
    const q = normalize(pickerQuery);
    return Array.from({ length: 114 }, (_, i) => i + 1).filter((n) => {
      if (downloaded.has(n)) return false;
      if (!q) return true;
      return normalize(`${n} ${surahName(n)}`).includes(q);
    });
  }, [surahPicker, downloads, pickerQuery]);

  const formatNumbers = (value: number) => String(value);

  return (
    <div className="audio-downloader" dir="rtl">
      <div className="audio-downloader-head">
        <button type="button" className="audio-downloader-back" onClick={onClose} aria-label="رجوع">
          ×
        </button>
        <strong>تحميل أصوات القراء</strong>
        <span className="audio-downloader-count">
          {connected.length} متصل · {disconnected.length} غير متصل
        </span>
      </div>

      <div className="audio-downloader-tabs" role="tablist" aria-label="حالة التحميل">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "connected"}
          className={tab === "connected" ? "is-active" : ""}
          onClick={() => setTab("connected")}
        >
          متصل
          <span>{formatNumbers(options.filter((item) => downloadedOf(item.key).length > 0 || activeByKey.has(item.key)).length)}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "disconnected"}
          className={tab === "disconnected" ? "is-active" : ""}
          onClick={() => setTab("disconnected")}
        >
          غير متصل
          <span>{formatNumbers(options.filter((item) => downloadedOf(item.key).length === 0 && !activeByKey.has(item.key)).length)}</span>
        </button>
      </div>

      <div className="audio-downloader-search">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="ابحث باسم القارئ…"
          aria-label="ابحث باسم القارئ"
        />
        {query ? (
          <button type="button" onClick={() => setQuery("")} aria-label="مسح">
            ×
          </button>
        ) : null}
      </div>

      {notice ? <p className="audio-downloader-notice">{notice}</p> : null}

      {retryState && !activeByKey.has(retryState.reciter.key) ? (
        <div className="audio-downloader-retry" role="alert">
          <p>{retryMessage(retryState)}</p>
          <button
            type="button"
            className="primary-button mini"
            onClick={() => void runMissing(retryState.reciter, retryState.surahs)}
          >
            إعادة محاولة السور الناقصة ({retryState.surahs.length})
          </button>
        </div>
      ) : null}

      <div className="audio-downloader-list">
        {tab === "connected" ? (
          connected.length ? (
            connected.map((reciter) => renderReciter(reciter, true))
          ) : (
            <p className="audio-downloader-empty">
              لا يوجد قارئ محمّل بعد. اختر «غير متصل» لتحميل صوت أي قارئ.
            </p>
          )
        ) : disconnected.length ? (
          disconnected.map((reciter) => renderReciter(reciter, false))
        ) : (
          <p className="audio-downloader-empty">
            {query ? "لا توجد نتائج." : "جميع القراء محمّلون أو قيد التحميل."}
          </p>
        )}
      </div>

      {chooser ? (
        <div className="audio-downloader-modal-backdrop" onClick={() => setChooser(null)}>
          <div className="audio-downloader-modal" role="dialog" aria-label={`تحميل صوت ${chooser.name}`} onClick={(e) => e.stopPropagation()}>
            <div className="audio-downloader-modal-head">
              <strong>تحميل صوت — {chooser.name}</strong>
              <button type="button" onClick={() => setChooser(null)} aria-label="إغلاق">
                ×
              </button>
            </div>
            <p className="audio-downloader-modal-note">اختر طريقة التحميل:</p>
            <div className="audio-downloader-choice-list">
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  const reciter = chooser;
                  setChooser(null);
                  setSurahPicker(reciter);
                  setPickerQuery("");
                }}
              >
                تحميل سورة واحدة
              </button>
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  const reciter = chooser;
                  setChooser(null);
                  void runAll(reciter);
                }}
              >
                تحميل القرآن كاملًا
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {surahPicker ? (
        <div className="audio-downloader-modal-backdrop" onClick={() => setSurahPicker(null)}>
          <div className="audio-downloader-modal is-picker" role="dialog" aria-label="اختر سورة" onClick={(e) => e.stopPropagation()}>
            <div className="audio-downloader-modal-head">
              <strong>اختر سورة — {surahPicker.name}</strong>
              <button type="button" onClick={() => setSurahPicker(null)} aria-label="إغلاق">
                ×
              </button>
            </div>
            <p className="audio-downloader-modal-note">تُعرض فقط السور غير المحمّلة. اضغط على السورة لتنزيلها مباشرة.</p>
            <div className="audio-downloader-search">
              <input
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="ابحث باسم السورة…"
                aria-label="ابحث باسم السورة"
              />
              {pickerQuery ? (
                <button type="button" onClick={() => setPickerQuery("")} aria-label="مسح">
                  ×
                </button>
              ) : null}
            </div>
            <div className="audio-downloader-surah-grid">
              {pickerSurahs.length === 0 ? (
                <p className="audio-downloader-empty" style={{ gridColumn: "1 / -1" }}>
                  جميع السور محمّلة أو لا توجد نتائج.
                </p>
              ) : (
                pickerSurahs.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className="ghost-button mini audio-downloader-surah-btn"
                    onClick={() => {
                      const reciter = surahPicker;
                      setSurahPicker(null);
                      void runSingleSurah(reciter, n);
                    }}
                  >
                    <span>{n}. {surahName(n)}</span>
                    <Icon name="download" size={15} />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}

      {confirmDelete ? (
        <div className="audio-downloader-modal-backdrop" onClick={() => setConfirmDelete(null)}>
          <div className="audio-downloader-modal" role="alertdialog" aria-label="تأكيد حذف الصوت" onClick={(e) => e.stopPropagation()}>
            <p className="audio-downloader-confirm-text">هل تريد حذف صوت هذا القاري فعلا ؟</p>
            <p className="audio-downloader-modal-note">
              {confirmDelete.name} — سيُحذف الصوت المحمّل من الجهاز، ويمكنك تحميله مرة أخرى لاحقًا.
            </p>
            <div className="audio-downloader-confirm-actions">
              <button type="button" className="ghost-button" onClick={() => setConfirmDelete(null)}>
                إلغاء
              </button>
              <button type="button" className="danger-button" onClick={() => void confirmRemove(confirmDelete)}>
                نعم، احذف
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
