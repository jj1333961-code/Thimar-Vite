import { useEffect, useMemo, useRef, useState } from "react";
import { reciters } from "../../../data/reciters";
import { defaultState } from "../../../lib/hifz/engine";
import {
  HIFZ_BODY,
  HIFZ_TITLE,
  cancelHifzNotifications,
  hifzNotificationPermission,
  requestHifzNotificationPermission,
  syncHifzNotifications,
  type PermissionState,
} from "../../../lib/hifz/notify";
import { exportHifzState, importHifzState } from "../../../lib/hifz/storage";
import { showSystemNotification } from "../../../lib/notify";
import type { HifzSettings } from "../../../lib/hifz/types";
import {
  TASMEE_SPEED_PROFILES,
  readTasmeeSpeed,
  writeTasmeeSpeed,
  type TasmeeSpeed,
} from "../../../lib/tasmeeInsights";
import type { HifzCtl } from "./types";

const WEEKDAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function HifzSettingsPanel({ ctl }: { ctl: HifzCtl }) {
  const state = ctl.state;
  const [draft, setDraft] = useState<HifzSettings>(state.settings);
  const [permission, setPermission] = useState<PermissionState>("prompt");
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [importMessage, setImportMessage] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [syncInput, setSyncInput] = useState("");
  const [confirmDeleteRemote, setConfirmDeleteRemote] = useState(false);
  const [syncCopied, setSyncCopied] = useState(false);
  const [showSyncKey, setShowSyncKey] = useState(false);
  const [readingSpeed, setReadingSpeed] = useState<TasmeeSpeed>(() => readTasmeeSpeed());
  const fileRef = useRef<HTMLInputElement | null>(null);
  const sync = ctl.sync;
  const syncEnabled = Boolean(sync.config?.enabled && sync.config?.key);

  useEffect(() => {
    setDraft(state.settings);
  }, [state.settings]);

  useEffect(() => {
    void hifzNotificationPermission().then(setPermission);
  }, []);

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(state.settings), [draft, state.settings]);

  const patch = (value: Partial<HifzSettings>) => setDraft((prev) => ({ ...prev, ...value }));

  async function save() {
    if (dirty) {
      ctl.update((prev) => ({ ...prev, settings: { ...prev.settings, ...draft } }));
    }
    if (draft.notificationsEnabled) {
      let perm = await hifzNotificationPermission();
      if (perm !== "granted" && perm !== "unsupported") perm = await requestHifzNotificationPermission();
      setPermission(perm);
      if (perm === "denied") {
        ctl.toast("أذونات الإشعارات مرفوضة من المتصفح/الجهاز — فعّلها من إعدادات الجهاز.", "error");
        return;
      }
      const ok = await syncHifzNotifications(draft, ctl.account.id);
      ctl.toast(ok ? "حُفظت الإعدادات وجُدولت الإشعارات ✓" : "حُفظت الإعدادات، لكن جدولة إشعارات النظام غير متاحة في هذه البيئة.");
    } else {
      await cancelHifzNotifications().catch(() => undefined);
      ctl.toast("حُفظت الإعدادات وأُوقفت إشعارات الحفظ.");
    }
  }

  async function sendTestNotification() {
    let perm = await hifzNotificationPermission();
    if (perm !== "granted" && perm !== "unsupported" && perm !== "denied") perm = await requestHifzNotificationPermission();
    setPermission(perm);
    if (perm === "denied") {
      ctl.toast("الإشعارات مرفوضة من المتصفح/الجهاز.", "error");
      return;
    }
    if (perm === "unsupported") {
      ctl.toast("هذه البيئة لا تدعم إشعارات النظام (على أندرويد تُفعّل عبر تطبيق ثمار).", "error");
      return;
    }
    await showSystemNotification(HIFZ_TITLE, HIFZ_BODY, { tag: "thimar-hifz-test" });
    ctl.toast("أُرسل إشعار تجريبي — تحقق من مركز الإشعارات.");
  }

  function exportBackup() {
    downloadText(`thimar-hifz-backup-${new Date().toISOString().slice(0, 10)}.json`, exportHifzState(state));
    ctl.toast("نُزّل ملف النسخة الاحتياطية (JSON) ✓");
  }

  async function onImportFile(file: File) {
    setImportMessage("");
    try {
      const text = await file.text();
      const result = importHifzState(ctl.account.id, ctl.state, text, importMode);
      if (!result.ok) {
        setImportMessage(result.message);
        return;
      }
      ctl.update(() => result.state, result.message);
      setImportMessage(result.message);
    } catch {
      setImportMessage("تعذّرت قراءة الملف.");
    }
    if (fileRef.current) fileRef.current.value = "";
  }

  function resetAll() {
    const backup = exportHifzState(state);
    downloadText(`thimar-hifz-backup-before-reset-${new Date().toISOString().slice(0, 10)}.json`, backup);
    ctl.update(() => defaultState(), "أُعيد تعيين نظام الحفظ مع تنزيل نسخة احتياطية قبل الحذف");
    writeTasmeeSpeed("medium");
    setReadingSpeed("medium");
    setConfirmReset(false);
  }

  const migration = state.migration;

  return (
    <div className="hifz-panel">
      <div className="hifz-card hifz-hero-card">
        <h2 className="hifz-h2">إعدادات الحفظ</h2>
        <p className="hifz-muted">بياناتك محفوظة محليًا أولًا ليعمل النظام دون إنترنت. يمكنك تفعيل المزامنة السحابية الآمنة لمشاركة تقدمك بين أجهزتك، أو نقل البيانات يدويًا عبر التصدير والاستيراد بدمج آمن بلا تكرار.</p>
      </div>

      <div className="hifz-card">
        <h3>المزامنة السحابية بين الأجهزة</h3>
        <p className="hifz-muted hifz-small">
          مزامنة بلا حساب: يُنشأ مفتاح سري عشوائي (256 بت) على جهازك، والخادم يخزن تقدّمك تحت بصمة SHA-256 للمفتاح فقط. لا تُرسل رسائل رفيق الحفظ إلى الخادم، وتبقى بياناتك على جهازك وتُدمج النسخ تلقائيًا دون فقدان أو تكرار. تعمل دون إنترنت وتُزامن عند توفره.
        </p>
        {!syncEnabled ? (
          <>
            <div className="hifz-actions">
              <button type="button" className="hifz-btn hifz-btn-primary" disabled={sync.busy} onClick={() => void sync.enable()}>
                {sync.busy ? "جارٍ التفعيل..." : "🔗 تفعيل المزامنة على هذا الجهاز"}
              </button>
            </div>
            <div className="hifz-field">
              <span>أو اربط هذا الجهاز بمفتاح من جهاز آخر</span>
              <input
                type="text"
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                value={syncInput}
                placeholder="الصق مفتاح المزامنة (43 حرفًا)"
                onChange={(e) => setSyncInput(e.target.value)}
                aria-label="مفتاح المزامنة"
              />
            </div>
            <div className="hifz-actions">
              <button
                type="button"
                className="hifz-btn hifz-btn-ghost"
                disabled={sync.busy || !syncInput.trim()}
                onClick={async () => {
                  const ok = await sync.pair(syncInput.trim());
                  if (ok) setSyncInput("");
                }}
              >
                📥 ربط بمفتاح موجود
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="hifz-field">
              <span>مفتاح المزامنة (سرّي — احتفظ به لربط أجهزتك الأخرى)</span>
              <input
                type="text"
                dir="ltr"
                readOnly
                value={showSyncKey ? sync.config?.key ?? "" : `${(sync.config?.key ?? "").slice(0, 6)}•••••••••••••••••••••••••••••••••••••${(sync.config?.key ?? "").slice(-4)}`}
                aria-label="مفتاح المزامنة"
                onFocus={() => setShowSyncKey(true)}
              />
            </div>
            <div className="hifz-actions">
              <button
                type="button"
                className="hifz-btn hifz-btn-ghost"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(sync.config?.key ?? "");
                    setSyncCopied(true);
                    ctl.toast("نُسخ مفتاح المزامنة ✓");
                    window.setTimeout(() => setSyncCopied(false), 2000);
                  } catch {
                    setShowSyncKey(true);
                    ctl.toast("تعذّر النسخ التلقائي — انسخ المفتاح يدويًا من الحقل.", "error");
                  }
                }}
              >
                {syncCopied ? "✓ نُسخ" : "📋 نسخ المفتاح"}
              </button>
              <button type="button" className="hifz-btn hifz-btn-primary" disabled={sync.busy} onClick={() => void sync.syncNow(true)}>
                {sync.busy ? "جارٍ المزامنة..." : "🔄 مزامنة الآن"}
              </button>
            </div>
            <p className="hifz-muted hifz-small">
              آخر مزامنة: {sync.config?.lastSyncAt ? new Date(sync.config.lastSyncAt).toLocaleString("ar-EG") : "لم تتم بعد"}
              {sync.config?.lastError ? <span className="hifz-warn"> — آخر خطأ: {sync.config.lastError}</span> : null}
            </p>
            <div className="hifz-actions">
              <button type="button" className="hifz-btn hifz-btn-ghost" disabled={sync.busy} onClick={() => void sync.disable(false)}>
                ⏸️ إيقاف الربط على هذا الجهاز
              </button>
              <button type="button" className="hifz-btn hifz-btn-ghost hifz-danger" disabled={sync.busy} onClick={() => setConfirmDeleteRemote(true)}>
                🗑️ إيقاف الربط وحذف النسخة السحابية
              </button>
            </div>
          </>
        )}
        {sync.notice ? (
          <p className="hifz-note" role="status">
            {sync.notice}{" "}
            <button type="button" className="hifz-btn hifz-btn-ghost hifz-small" onClick={sync.dismissNotice}>إخفاء</button>
          </p>
        ) : null}
      </div>

      {confirmDeleteRemote ? (
        <div className="hifz-modal-backdrop" onClick={() => setConfirmDeleteRemote(false)}>
          <div className="hifz-modal" onClick={(event) => event.stopPropagation()}>
            <h3>حذف النسخة السحابية</h3>
            <p>سيُحذف تقدّمك المحفوظ على الخادم لهذا المفتاح نهائيًا، ولن تتمكن من مزامنة أجهزتك الأخرى عبره. بياناتك المحلية على هذا الجهاز لن تُحذف.</p>
            <div className="hifz-actions">
              <button
                type="button"
                className="hifz-btn hifz-btn-danger"
                onClick={() => {
                  setConfirmDeleteRemote(false);
                  void sync.disable(true);
                }}
              >
                نعم، احذف النسخة السحابية
              </button>
              <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setConfirmDeleteRemote(false)}>إلغاء</button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="hifz-card">
        <h3>القارئ والتلاوة</h3>
        <div className="hifz-form-grid">
          <label className="hifz-field">
            <span>القارئ الافتراضي</span>
            <select value={draft.reciter} onChange={(e) => patch({ reciter: e.target.value })}>
              {reciters.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label className="hifz-field">
            <span>سرعة الاستماع</span>
            <select value={draft.speed} onChange={(e) => patch({ speed: Number(e.target.value) })}>
              {[0.75, 1, 1.25, 1.5].map((v) => <option key={v} value={v}>{v}×</option>)}
            </select>
          </label>
          <label className="hifz-field">
            <span>مرات التكرار</span>
            <select value={draft.repeat} onChange={(e) => patch({ repeat: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6, 7].map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
        </div>
        <div className="hifz-field">
          <span>سرعة القراءة في التسميع</span>
          <div className="hifz-chips" role="group" aria-label="سرعة القراءة في التسميع">
            {(Object.keys(TASMEE_SPEED_PROFILES) as TasmeeSpeed[]).map((id) => {
              const profile = TASMEE_SPEED_PROFILES[id];
              return (
                <button
                  key={id}
                  type="button"
                  className={`hifz-chip${readingSpeed === id ? " is-active" : ""}`}
                  aria-pressed={readingSpeed === id}
                  onClick={() => {
                    writeTasmeeSpeed(id);
                    setReadingSpeed(id);
                    ctl.toast(`سرعة القراءة في التسميع: ${profile.labelAr} ✓`);
                  }}
                >
                  {profile.labelAr}
                </button>
              );
            })}
          </div>
          <p className="hifz-muted hifz-small">
            تضبط هذه السرعة زمن تثبيت الخطأ وحد الثقة لمحرك التسميع داخل المصحف. «متوسطة» هي الافتراضية، وتُطبَّق فورًا على جلسات التسميع التالية.
          </p>
        </div>
        <div className="hifz-checks">
          <label className="hifz-check"><input type="checkbox" checked={draft.continuousListen} onChange={(e) => patch({ continuousListen: e.target.checked })} /><span>الاستماع المتصل للآيات</span></label>
          <label className="hifz-check"><input type="checkbox" checked={draft.autoAdvance} onChange={(e) => patch({ autoAdvance: e.target.checked })} /><span>الانتقال التلقائي للآية التالية</span></label>
          <label className="hifz-check"><input type="checkbox" checked={draft.showText} onChange={(e) => patch({ showText: e.target.checked })} /><span>إظهار النص أثناء الاستماع</span></label>
        </div>
      </div>

      <div className="hifz-card">
        <h3>الإشعارات والجدول</h3>
        <div className="hifz-form-grid">
          <label className="hifz-field">
            <span>وقت التذكير اليومي</span>
            <input type="time" value={draft.dailyTime} onChange={(e) => patch({ dailyTime: e.target.value || "19:00" })} />
          </label>
          <label className="hifz-field">
            <span>مدة الجلسة المقترحة (دقيقة)</span>
            <select value={draft.sessionMinutes} onChange={(e) => patch({ sessionMinutes: Number(e.target.value) })}>
              {[10, 15, 20, 30, 45, 60, 90, 120].map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
        </div>
        <div className="hifz-field">
          <span>أيام الدراسة</span>
          <div className="hifz-chips">
            {WEEKDAYS.map((label, index) => {
              const on = draft.weekdays.includes(index);
              return (
                <button
                  key={index}
                  type="button"
                  className={`hifz-chip${on ? " is-active" : ""}`}
                  onClick={() => {
                    const next = on ? draft.weekdays.filter((d) => d !== index) : [...draft.weekdays, index].sort();
                    if (next.length) patch({ weekdays: next });
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="hifz-checks">
          <label className="hifz-check"><input type="checkbox" checked={draft.notificationsEnabled} onChange={(e) => patch({ notificationsEnabled: e.target.checked })} /><span>تفعيل التذكير اليومي: «{HIFZ_BODY}»</span></label>
          <label className="hifz-check"><input type="checkbox" checked={draft.absenceNudge} onChange={(e) => patch({ absenceNudge: e.target.checked })} /><span>إشعار تشجيعي لطيف عند الانقطاع عن الحفظ</span></label>
        </div>
        <p className="hifz-muted hifz-small">حالة إذن الإشعارات: {permission === "granted" ? "مسموح ✓" : permission === "denied" ? "مرفوض" : permission === "unsupported" ? "غير مدعوم في هذا المتصفح/الجهاز" : "سيُطلب عند التفعيل"}. على الويب يعمل التذكير والتشجيع أثناء فتح التطبيق (فحص كل دقيقة). على Android: إن توفر جسر الجدولة الأصلي في التطبيق تُجدول الإشعارات محليًا لتعمل بعد إغلاق التطبيق وبعد إعادة التشغيل، وإلا تعمل أثناء فتح التطبيق فقط عبر إشعارات النظام.</p>
        <div className="hifz-actions">
          <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => void sendTestNotification()}>🔔 إرسال إشعار تجريبي</button>
        </div>
      </div>

      <div className="hifz-card">
        <h3>رفيق الحفظ والصوت</h3>
        <div className="hifz-checks">
          <label className="hifz-check"><input type="checkbox" checked={draft.companionVoice} onChange={(e) => patch({ companionVoice: e.target.checked, companionMuted: e.target.checked ? draft.companionMuted : true })} /><span>تفعيل صوت رفيق الحفظ (نطق الردود)</span></label>
          <label className="hifz-check"><input type="checkbox" checked={draft.companionMuted} onChange={(e) => patch({ companionMuted: e.target.checked })} /><span>كتم صوت رفيق الحفظ</span></label>
        </div>
        <p className="hifz-muted hifz-small">إذا كان الصوت مكتومًا فلا يُشغَّل تلقائيًا عند فتح الصفحة. الصوت يفضّل أصوات عربية هادئة (ar-EG) الذكورية المتاحة على الجهاز، وإلا يعود لصوت إنجليزي أو يظهر الرد كتابة. Gemini يُستدعى عبر خادم ثمار فقط دون أي مفتاح في الواجهة.</p>
      </div>

      <div className="hifz-actions">
        <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => void save()} disabled={!dirty}>💾 حفظ الإعدادات</button>
        {dirty ? <span className="hifz-warn hifz-small">لديك تغييرات غير محفوظة</span> : null}
      </div>

      <div className="hifz-card">
        <h3>النسخ الاحتياطي والاستيراد</h3>
        <p className="hifz-muted hifz-small">التصدير ينشئ ملف JSON كاملًا لبيانات الحفظ. الاستيراد يحفظ نسخة احتياطية تلقائية من بياناتك الحالية قبل الدمج أو الاستبدال.</p>
        <div className="hifz-actions">
          <button type="button" className="hifz-btn hifz-btn-gold" onClick={exportBackup}>⬇️ تصدير نسخة احتياطية</button>
        </div>
        <div className="hifz-chips">
          <button type="button" className={`hifz-chip${importMode === "merge" ? " is-active" : ""}`} onClick={() => setImportMode("merge")}>دمج آمن مع الحالي</button>
          <button type="button" className={`hifz-chip${importMode === "replace" ? " is-active" : ""}`} onClick={() => setImportMode("replace")}>استبدال كامل</button>
        </div>
        <div className="hifz-actions">
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            aria-label="اختر ملف نسخة احتياطية"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void onImportFile(file);
            }}
          />
        </div>
        {importMessage ? <p className="hifz-note">{importMessage}</p> : null}
      </div>

      <div className="hifz-card">
        <h3>الترحيل والحساب</h3>
        <p className="hifz-muted hifz-small">
          الحساب الحالي: <strong>{ctl.account.id.startsWith("guest-") ? "زائر (بلا حساب)" : ctl.account.id}</strong>. يعمل نظام الحفظ بلا إنترنت وبلا حساب، وتُحفظ البيانات محليًا لكل حساب/زائر. عند الدخول لاحقًا بحساب يُدمج تقدّم الزائر تلقائيًا مع الحساب دون فقدان أو تكرار.
        </p>
        <p className="hifz-muted hifz-small">
          حالة ترحيل البيانات القديمة: {migration?.fromMemo || migration?.fromLegacy ? `تم الترحيل${migration.at ? ` في ${new Date(migration.at).toLocaleDateString("ar-EG")}` : ""} مع الإبقاء على المفاتيح القديمة ونسخة احتياطية${migration.backupKey ? ` (${migration.backupKey})` : ""}.` : "لا توجد بيانات قديمة تحتاج ترحيلًا (أو تم الترحيل مسبقًا)."}
        </p>
        <p className="hifz-muted hifz-small">لا يُحذف أي شيء من بيانات الحفظ القديمة تلقائيًا؛ الترحيل نسخي فقط.</p>
        <h4>إعادة تعيين نظام الحفظ</h4>
        <p className="hifz-muted hifz-small">تحذير: إعادة التعيين تحذف خططك وتقدمك ومحاولاتك وآياتك الصعبة وإنجازاتك وشهادتك من هذا الجهاز. لن تُحذف بيانات بقية التطبيق (الأذكار، الأذان، التحديات، الحساب…). قبل الحذف يُنزَّل ملف نسخة احتياطية تلقائيًا.</p>
        <div className="hifz-actions">
          <button type="button" className="hifz-btn hifz-btn-ghost hifz-danger" onClick={() => setConfirmReset(true)}>🗑️ إعادة تعيين نظام الحفظ</button>
        </div>
      </div>

      {confirmReset ? (
        <div className="hifz-modal-backdrop" onClick={() => setConfirmReset(false)}>
          <div className="hifz-modal" onClick={(event) => event.stopPropagation()}>
            <h3>تأكيد إعادة تعيين نظام الحفظ</h3>
            <p>سيتم حذف كل بيانات الحفظ الجديدة لهذا الحساب/الزائر على هذا الجهاز (الخطط، التقدم، المحاولات، الآيات الصعبة، الشارات، الشهادات، التقارير، إعدادات الحفظ).</p>
            <p className="hifz-note">لن تتأثر أي صفحة أو بيانات أخرى في تطبيق ثمار. وسيُنزَّل ملف نسخة احتياطية قبل الحذف لتتمكن من الاستعادة.</p>
            <div className="hifz-actions">
              <button type="button" className="hifz-btn hifz-btn-danger" onClick={resetAll}>نعم، أعد التعيين الآن</button>
              <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setConfirmReset(false)}>إلغاء</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
