import { useEffect, useMemo, useRef, useState } from "react";
import {
  absenceInfo,
  applyPlanAdjustment,
  askCompanion,
  greetingText,
  isSpeechSupported,
  makeCompanionMessage,
  speakCompanion,
  startVoiceInput,
  stopSpeaking,
  suggestPlanAdjustment,
} from "../../../lib/hifz/companion";
import { addAudit, dueReviewItems, intensiveReviewItems, ERROR_THRESHOLD } from "../../../lib/hifz/engine";
import { dateKey } from "../../../lib/hifz/quranMeta";
import { transcribeLocally } from "../../../lib/hifz/tasmee";
import { useRecorder } from "../../../lib/recorder";
import type { HifzCtl } from "./types";

const QUICK_PROMPTS = ["كيف أحفظ الآية؟", "راجع لي اليوم", "ما أخطائي؟", "نظّم وقتي", "تقدمي", "تعبت وأريد جلسة أخف"];

export default function CompanionPanel({ ctl }: { ctl: HifzCtl }) {
  const state = ctl.state;
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [notice, setNotice] = useState("");
  const [showAdjust, setShowAdjust] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const voiceStopRef = useRef<{ stop: () => void } | null>(null);
  const recorder = useRecorder();
  const messages = state.assistant.messages;
  const muted = state.settings.companionMuted;
  const voiceEnabled = state.settings.companionVoice && !muted && isSpeechSupported();

  const absence = useMemo(() => absenceInfo(state), [state]);
  const adjustment = useMemo(() => suggestPlanAdjustment(state), [state]);
  const dueCount = useMemo(() => dueReviewItems(state).length, [state]);
  const intensiveCount = useMemo(() => intensiveReviewItems(state).length, [state]);
  const recentWeak = state.attempts.slice(-5).filter((a) => a.errorRate > ERROR_THRESHOLD).length >= 2;

  // تحية لطيفة مرة واحدة يوميًا دون تكرار مزعج (مع حماية من التكرار في وضع التطوير)
  const greetedRef = useRef(false);
  useEffect(() => {
    if (greetedRef.current) return;
    greetedRef.current = true;
    const today = dateKey();
    if (state.settings.lastGreetingDate === today) return;
    const text = greetingText(state);
    const msg = makeCompanionMessage("assistant", text, "system");
    let added = false;
    ctl.update((prev) => {
      if (prev.settings.lastGreetingDate === today || prev.assistant.messages.some((m) => m.id === msg.id)) return prev;
      added = true;
      return {
        ...prev,
        assistant: { messages: [...prev.assistant.messages, msg].slice(-80) },
        settings: { ...prev.settings, lastGreetingDate: today },
      };
    });
    if (voiceEnabled && added) {
      window.setTimeout(() => speakCompanion(text), 400);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, sending]);

  useEffect(() => {
    return () => {
      stopSpeaking();
      voiceStopRef.current?.stop();
      void recorder.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function send(text: string) {
    const question = text.trim();
    if (!question || sending) return;
    setInput("");
    setNotice("");
    const userMsg = makeCompanionMessage("user", question, "local");
    const history = messages.slice(-6).map((m) => ({ role: m.role, text: m.text }));
    const snapshot = { ...ctl.state, assistant: { messages: [...ctl.state.assistant.messages, userMsg] } };
    ctl.update((prev) => ({ ...prev, assistant: { messages: [...prev.assistant.messages, userMsg].slice(-80) } }));
    setSending(true);
    try {
      const reply = await askCompanion(snapshot, question, history);
      const replyMsg = makeCompanionMessage("assistant", reply.text, reply.source);
      ctl.update((prev) => ({ ...prev, assistant: { messages: [...prev.assistant.messages, replyMsg].slice(-80) } }));
      if (voiceEnabled) speakCompanion(reply.text);
    } finally {
      setSending(false);
    }
  }

  function toggleVoice() {
    if (muted) {
      ctl.update((prev) => ({ ...prev, settings: { ...prev.settings, companionMuted: false, companionVoice: true } }));
      setNotice(isSpeechSupported() ? "تشغيل الصوت مفعّل — سأقرأ الردود بصوت هادئ." : "المتصفح أو الجهاز لا يدعم النطق الصوتي، ستظهر الردود كتابة.");
    } else {
      stopSpeaking();
      ctl.update((prev) => ({ ...prev, settings: { ...prev.settings, companionMuted: true } }));
      setNotice("الصوت مكتوم — لن يُشغّل أي صوت تلقائيًا.");
    }
  }

  /**
   * إدخال صوتي: Web Speech API إن توفر (المتصفحات المدعومة)، وإلا تسجيل محلي + محرك
   * التعرف المحلي (يعمل داخل WebView في تطبيق أندرويد ودون إنترنت). لا يُفتح الميكروفون
   * إلا بضغطة المستخدم، ولا يُحفظ التسجيل بعد تفريغه إلى نص.
   */
  async function startMic() {
    if (listening) {
      voiceStopRef.current?.stop();
      setListening(false);
      return;
    }
    if (recorder.recording) {
      setTranscribing(true);
      setNotice("جارٍ تحويل صوتك إلى نص داخل جهازك…");
      const recorded = await recorder.stop();
      if (!recorded) {
        setTranscribing(false);
        setNotice("لم يُسجَّل صوت. أعد المحاولة أو اكتب رسالتك.");
        return;
      }
      const result = await transcribeLocally(recorded.dataUrl);
      setTranscribing(false);
      if (!result.ok) {
        setNotice("تعذّر تحويل الصوت إلى نص على هذا الجهاز. اكتب رسالتك وسأجيبك نصًا.");
        return;
      }
      const text = result.words.map((w) => w.text).join(" ").trim();
      if (!text) {
        setNotice("لم أتعرّف على كلام واضح. أعد المحاولة أو اكتب رسالتك.");
        return;
      }
      setNotice("");
      setInput(text);
      void send(text);
      return;
    }
    if (transcribing) return;
    setNotice("الميكروفون يعمل فقط الآن أثناء إدخال رسالتك، ثم يُغلق تلقائيًا.");
    const handle = startVoiceInput(
      (text) => {
        setInput(text);
        void send(text);
      },
      (error) => {
        setListening(false);
        voiceStopRef.current = null;
        if (error) setNotice("تعذّر التعرف الصوتي. يمكنك كتابة رسالتك وسأجيبك نصًا.");
      },
    );
    if (handle) {
      voiceStopRef.current = handle;
      setListening(true);
      return;
    }
    // بديل يعمل في WebView أندرويد حيث لا يتوفر Web Speech API
    const ok = await recorder.start();
    if (!ok) {
      setNotice(recorder.error || "تعذّر تشغيل الميكروفون. اسمح بالوصول من إعدادات الجهاز أو اكتب رسالتك.");
      return;
    }
    setNotice("جارٍ التسجيل محليًا… اضغط الزر مرة أخرى لإيقاف التسجيل وإرسال رسالتك. لا يُحفظ التسجيل.");
  }

  const showAbsence = absence.days >= 2;

  return (
    <div className="hifz-panel hifz-companion">
      <div className="hifz-card hifz-hero-card">
        <div className="hifz-card-head">
          <div>
            <h2 className="hifz-h2">رفيق الحفظ</h2>
            <p className="hifz-muted">رفيق ذكي يحفظ معك: يشرح الأخطاء ويقترح طرق الحفظ والمراجعة وينظم وقتك ويشجعك. يتكيف أسلوبه تلقائيًا مع كلامك وأدائك.</p>
          </div>
          <button type="button" className={`hifz-btn ${muted ? "hifz-btn-ghost" : "hifz-btn-gold"}`} onClick={toggleVoice}>
            {muted ? "🔇 الصوت مكتوم" : "🔊 الصوت مفعّل"}
          </button>
        </div>
        {notice ? <p className="hifz-note">{notice}</p> : null}
        <p className="hifz-muted hifz-small">
          يعمل بالكتابة دائمًا دون إنترنت (ردود محلية من بياناتك الحقيقية). عند توفر الإنترنت تُستخدم خدمة Gemini عبر خادم ثمار الآمن دون كشف أي مفتاح في التطبيق، ولا تُرسل إلا أرقام أداء مجمعة بلا اسم أو بيانات شخصية. تقييم صحة القرآن للتسميع يتم بمحرك مستقل لا بالمساعد.
        </p>
      </div>

      {showAbsence ? (
        <div className="hifz-card hifz-absence-card">
          <h3>🌿 اشتقنا إليك</h3>
          <p>
            مضى <strong>{absence.days} أيام</strong> منذ آخر جلسة ({absence.lastActive}). حفظك السابق ومستواك محفوظان ولم تفقد شيئًا. فاتك {absence.missedDays} مقررًا، ولديك {dueCount} مراجعة مستحقة{intensiveCount ? ` و${intensiveCount} آية تحتاج تدريبًا` : ""}.
          </p>
          <p className="hifz-note">اقتراحي: جلسة قصيرة اليوم (10–15 دقيقة) للمراجعة فقط، ثم نعود تدريجيًا للحفظ الجديد.</p>
          <div className="hifz-actions">
            <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => ctl.go("review")}>ابدأ جلسة قصيرة للمراجعة</button>
            {adjustment && (adjustment.newDaily < adjustment.plan.dailyAyahs) ? (
              <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setShowAdjust(true)}>اقتراح إعادة توزيع الخطة</button>
            ) : null}
          </div>
        </div>
      ) : adjustment && (recentWeak || dueCount >= 10) && adjustment.newDaily < adjustment.plan.dailyAyahs ? (
        <div className="hifz-card hifz-absence-card">
          <h3>اقتراح لطيف</h3>
          <p>{adjustment.reason}</p>
          <div className="hifz-actions">
            <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setShowAdjust(true)}>عرض الاقتراح</button>
            <span className="hifz-muted hifz-small">لن نغيّر خطتك إلا بموافقتك.</span>
          </div>
        </div>
      ) : null}

      <div className="hifz-card hifz-chat-card">
        <div className="hifz-chat-list" ref={listRef}>
          {!messages.length ? <p className="hifz-muted">اكتب سؤالك أو اختر اقتراحًا بالأسفل.</p> : null}
          {messages.map((msg) => (
            <div key={msg.id} className={`hifz-bubble is-${msg.role}`}>
              <p>{msg.text}</p>
              <small>
                {msg.role === "user" ? "أنت" : msg.source === "ai" ? "رفيق الحفظ (Gemini)" : msg.source === "system" ? "رفيق الحفظ" : "رد محلي دون إنترنت"}
              </small>
            </div>
          ))}
          {sending ? <div className="hifz-bubble is-assistant"><p>رفيق الحفظ يكتب…</p></div> : null}
        </div>

        <div className="hifz-chips hifz-chat-chips">
          {QUICK_PROMPTS.map((prompt) => (
            <button key={prompt} type="button" className="hifz-chip" onClick={() => void send(prompt)} disabled={sending}>{prompt}</button>
          ))}
        </div>

        <form
          className="hifz-chat-form"
          onSubmit={(event) => {
            event.preventDefault();
            void send(input);
          }}
        >
          <button
            type="button"
            className={`hifz-btn ${listening || recorder.recording ? "hifz-btn-danger" : "hifz-btn-ghost"}`}
            onClick={() => void startMic()}
            disabled={transcribing || sending}
            aria-label={listening || recorder.recording ? "إيقاف الإدخال الصوتي" : "إدخال صوتي"}
          >
            {transcribing ? "…" : listening || recorder.recording ? "⏹ إيقاف" : "🎙️"}
          </button>
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="اكتب رسالتك لرفيق الحفظ…"
            aria-label="رسالة رفيق الحفظ"
          />
          <button type="submit" className="hifz-btn hifz-btn-primary" disabled={sending || !input.trim()}>إرسال</button>
        </form>
        <p className="hifz-muted hifz-small">الصوت: نطق عربي هادئ عبر أصوات الجهاز المتاحة (يفضّل ar-EG). عند عدم توفر الصوت تظهر الردود كتابة. الميكروفون لا يُفتح إلا بضغطك على زر الإدخال الصوتي.</p>
      </div>

      {showAdjust && adjustment ? (
        <div className="hifz-modal-backdrop" onClick={() => setShowAdjust(false)}>
          <div className="hifz-modal" onClick={(event) => event.stopPropagation()}>
            <h3>إعادة توزيع الخطة — بموافقتك</h3>
            <p>
              الخطة «{adjustment.plan.name}»: المقدار الحالي <strong>{adjustment.plan.dailyAyahs} آية يوميًا</strong>، والمقترح <strong>{adjustment.newDaily} آية يوميًا</strong> مع زيادة المراجعة ({adjustment.extraReview} مراجعة أولًا).
            </p>
            <p className="hifz-note">{adjustment.reason}</p>
            <p className="hifz-muted hifz-small">لن يُحذف أي تقدم، ويمكنك تعديل الخطة يدويًا لاحقًا.</p>
            <div className="hifz-actions">
              <button
                type="button"
                className="hifz-btn hifz-btn-primary"
                onClick={() => {
                  ctl.update(
                    (prev) => addAudit(applyPlanAdjustment(prev, adjustment.plan.id, adjustment.newDaily), "companion.adjust.confirm", `قبل المستخدم اقتراح رفيق الحفظ: ${adjustment.newDaily} آية يوميًا`, Date.now()),
                    `تم تعديل الخطة إلى ${adjustment.newDaily} آية يوميًا مع زيادة المراجعة`,
                  );
                  setShowAdjust(false);
                }}
              >
                موافقة وتطبيق الاقتراح
              </button>
              <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setShowAdjust(false)}>لا، أبقِ خطتي كما هي</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
