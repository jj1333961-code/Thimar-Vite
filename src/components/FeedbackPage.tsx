import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Account } from "../lib/auth";
import { accountTypeLabel, isGuestAccount, sendComplaintToAdmin } from "../lib/auth";
import { aiChat, fallbackSupportReply } from "../lib/ai";
import { BackIcon, BrandMark, CheckIcon, UserIcon } from "./ui";

type Kind = "شكوى" | "اقتراح";
type Role = "assistant" | "user";
type ChatMessage = { id: string; role: Role; text: string };
type Step = "choose" | "chat" | "rating" | "done";

/** مهلة انتظار رد المستخدم قبل السؤال «هل ما زلت هنا؟»، ثم مهلة الإغلاق. */
const IDLE_PROMPT_MS = 25_000;
const IDLE_CLOSE_MS = 25_000;

const RATINGS: { value: string; emoji: string; hint: string }[] = [
  { value: "سيء", emoji: "😞", hint: "لم تكن التجربة جيدة" },
  { value: "مقبول", emoji: "😐", hint: "كانت عادية" },
  { value: "جيد", emoji: "😊", hint: "تجربة مريحة" },
  { value: "ممتاز", emoji: "🤩", hint: "خدمة رائعة" },
];

let seq = 0;
const nextId = () => `msg-${Date.now()}-${seq++}`;

function greeting(kind: Kind): string {
  if (kind === "شكوى") {
    return "أهلًا وسهلًا بك 🌿\nأنا موظف خدمة العملاء في «ثمار»، ومسؤول عن استقبال الشكاوى والاقتراحات والردّ عليها.\nيسعدني أن أسمعك بكل اهتمام. اكتب لي شكواك، وسأساعدك بكل رقيّ ولطف — وسنُسجّل رسالتك لدى المسؤول.";
  }
  return "أهلًا وسهلًا بك ✨\nأنا موظف خدمة العملاء في «ثمار»، ومسؤول عن استقبال الشكاوى والاقتراحات والردّ عليها.\nفكرتك تهمّنا وتصنع فرقًا. اكتب لي اقتراحك، وسأكون معك خطوة بخطوة — وسنُسجّل اقتراحك لدى المسؤول.";
}

export default function FeedbackPage({
  account,
  onBack,
}: {
  account: Account | null;
  onBack: () => void;
}) {
  const [step, setStep] = useState<Step>("choose");
  const [kind, setKind] = useState<Kind | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState("");
  const [nudged, setNudged] = useState(false);
  const [rating, setRating] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const sentToAdminRef = useRef(false);

  function startConversation(nextKind: Kind) {
    sentToAdminRef.current = false;
    setKind(nextKind);
    setMessages([{ id: nextId(), role: "assistant", text: greeting(nextKind) }]);
    setInput("");
    setNotice("");
    setSubmitted(false);
    setNudged(false);
    setRating("");
    setSending(false);
    setStep("chat");
  }

  function resetToChoose() {
    sentToAdminRef.current = false;
    setKind(null);
    setMessages([]);
    setInput("");
    setNotice("");
    setSubmitted(false);
    setNudged(false);
    setRating("");
    setSending(false);
    setStep("choose");
  }

  /* تمرير تلقائي لآخر رسالة. */
  useEffect(() => {
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, sending]);

  /* مؤقّت السكون: سؤال «هل ما زلت هنا؟» ثم إغلاق المحادثة وعرض التقييم. */
  useEffect(() => {
    if (step !== "chat" || sending) return;
    const last = messages[messages.length - 1];
    if (!last || last.role !== "assistant") return;
    const timer = window.setTimeout(() => {
      if (!nudged) {
        setNudged(true);
        setMessages((prev) => [
          ...prev,
          {
            id: nextId(),
            role: "assistant",
            text: "هل ما زلت هنا؟ 🙂\nأنا ما زلت معك، ويسعدني سماع ردّك في أي وقت.",
          },
        ]);
      } else {
        setStep("rating");
      }
    }, nudged ? IDLE_CLOSE_MS : IDLE_PROMPT_MS);
    return () => window.clearTimeout(timer);
  }, [step, sending, messages, nudged, input]);

  async function sendMessage(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (sending || !kind) return;
    const text = input.trim();
    if (!text) return;
    if (text.length < 2) {
      setNotice("اكتب رسالة أوضح قليلًا حتى أتمكّن من مساعدتك.");
      return;
    }

    const userMessage: ChatMessage = { id: nextId(), role: "user", text };
    const history = [...messages, userMessage];
    setMessages(history);
    setInput("");
    setNudged(false);
    setNotice("");
    setSending(true);

    /* تسجيل الشكوى/الاقتراح في حساب المسؤول وإشعاره (مرة واحدة لكل محادثة). */
    if (!sentToAdminRef.current) {
      sentToAdminRef.current = true;
      const transcript = history
        .filter((item) => item.role === "user")
        .map((item) => item.text)
        .join("\n");
      void sendComplaintToAdmin({
        name: account?.fullName?.trim() || "زائر",
        contact: account?.email || account?.phone || "",
        role: account ? accountTypeLabel(account.type) : "زائر",
        subject: kind,
        body: transcript.slice(0, 4000),
        accountId: account && !isGuestAccount(account) ? account.id : null,
      }).then((result) => {
        if (result.ok) {
          setSubmitted(true);
        } else {
          sentToAdminRef.current = false;
          setNotice("تعذّر إيصال رسالتك إلى المسؤول الآن. أرسل رسالة قصيرة لمحاولة الإرسال مرة أخرى.");
        }
      });
    }

    try {
      const reply = await aiChat(
        history.map((item) => ({ role: item.role, content: item.text })),
        {
          task: "complaint",
          temperature: 0.65,
          maxTokens: 520,
          role: account?.type,
        },
      );
      setMessages((prev) => [...prev, { id: nextId(), role: "assistant", text: reply }]);
    } catch {
      setMessages((prev) => [
        ...prev,
        { id: nextId(), role: "assistant", text: fallbackSupportReply(kind, text) },
      ]);
    } finally {
      setSending(false);
    }
  }

  function chooseRating(value: string) {
    setRating(value);
    try {
      const key = "thimar_support_ratings";
      const prev = JSON.parse(localStorage.getItem(key) || "[]") as unknown[];
      const next = Array.isArray(prev) ? prev : [];
      next.push({ rating: value, kind, at: Date.now() });
      localStorage.setItem(key, JSON.stringify(next.slice(-100)));
    } catch {
      /* التخزين غير متاح — يكفي عرض الشكر. */
    }
    setStep("done");
  }

  return (
    <div className="th-feedback-page">
      <main className="th-feedback-card">
        <header className="th-feedback-top">
          <button type="button" className="th-back-btn" onClick={onBack} aria-label="رجوع">
            <BackIcon />
            <span>رجوع</span>
          </button>
          <div className="th-feedback-brand">
            <BrandMark size={32} />
            <span>ثمار</span>
          </div>
          <span className="th-feedback-title">الشكاوى والاقتراحات</span>
        </header>

        {step === "choose" ? (
          <div className="support-choose">
            <div className="support-choose-head">
              <span className="support-agent-avatar" aria-hidden="true">
                <BrandMark size={40} />
              </span>
              <div>
                <h2>كيف نساعدك اليوم؟</h2>
                <p>
                  اختر نوع رسالتك، وسيتولّاك موظف خدمة العملاء في «ثمار» بردٍّ راقٍ وودود.
                </p>
              </div>
            </div>

            <div className="support-kind-grid">
              <button
                type="button"
                className="support-kind-btn is-complaint"
                onClick={() => startConversation("شكوى")}
              >
                <span className="support-kind-emoji" aria-hidden="true">
                  🛠️
                </span>
                <strong>شكوى</strong>
                <small>أخبرنا بمشكلة واجهتك، وسنعتذر ونعالجها بجدّية.</small>
              </button>
              <button
                type="button"
                className="support-kind-btn is-suggestion"
                onClick={() => startConversation("اقتراح")}
              >
                <span className="support-kind-emoji" aria-hidden="true">
                  💡
                </span>
                <strong>اقتراح</strong>
                <small>شاركنا فكرة تجعل ثمار أفضل لك وللجميع.</small>
              </button>
            </div>

            <p className="support-choose-note">
              تُسجَّل رسالتك تلقائيًا في حساب المسؤول، وتُحفظ سريّتها.
            </p>
          </div>
        ) : null}

        {step === "chat" && kind ? (
          <div className="support-chat">
            <div className="support-chat-head">
              <span className="support-agent-avatar" aria-hidden="true">
                <BrandMark size={34} />
              </span>
              <div className="support-chat-agent">
                <strong>موظف خدمة العملاء</strong>
                <small>
                  {kind === "شكوى" ? "قسم الشكاوى · ردّ ذكي فوري" : "قسم الاقتراحات · ردّ ذكي فوري"}
                </small>
              </div>
              <span className={`support-kind-chip${kind === "شكوى" ? " is-complaint" : " is-suggestion"}`}>
                {kind}
              </span>
              <button type="button" className="support-end-btn" onClick={() => setStep("rating")}>
                إنهاء المحادثة
              </button>
            </div>

            <div className="support-messages" ref={listRef} aria-live="polite">
              {messages.map((message) => (
                <div key={message.id} className={`support-msg is-${message.role}`}>
                  {message.role === "assistant" ? (
                    <span className="support-msg-avatar" aria-hidden="true">
                      <BrandMark size={26} />
                    </span>
                  ) : null}
                  <div className="support-bubble">{message.text}</div>
                  {message.role === "user" ? (
                    <span className="support-msg-avatar is-user" aria-hidden="true">
                      <UserIcon />
                    </span>
                  ) : null}
                </div>
              ))}
              {sending ? (
                <div className="support-msg is-assistant">
                  <span className="support-msg-avatar" aria-hidden="true">
                    <BrandMark size={26} />
                  </span>
                  <div className="support-bubble support-typing" aria-label="جارٍ الكتابة">
                    <i />
                    <i />
                    <i />
                  </div>
                </div>
              ) : null}
            </div>

            {submitted ? (
              <div className="support-saved" role="status">
                <CheckIcon />
                <span>
                  {kind === "شكوى"
                    ? "تم إرسال الشكوى إلى حساب المسؤول."
                    : "تم إرسال الاقتراح إلى حساب المسؤول."}
                </span>
              </div>
            ) : null}
            {notice ? (
              <div className="th-alert is-error" role="alert">
                {notice}
              </div>
            ) : null}

            <form className="support-composer" onSubmit={(event) => void sendMessage(event)}>
              <textarea
                className="th-input support-textarea"
                rows={1}
                placeholder={kind === "شكوى" ? "اكتب شكواك هنا…" : "اكتب اقتراحك هنا…"}
                value={input}
                onChange={(event) => {
                  setInput(event.target.value);
                  if (nudged) setNudged(false);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void sendMessage();
                  }
                }}
                disabled={sending}
              />
              <button
                type="submit"
                className="th-primary-btn support-send"
                disabled={sending || !input.trim()}
              >
                إرسال
              </button>
            </form>
            <p className="support-composer-note">
              اضغط Enter للإرسال · Shift+Enter لسطر جديد. إن توقّفت عن الرد سنسألك «هل ما زلت هنا؟».
            </p>
          </div>
        ) : null}

        {step === "rating" ? (
          <div className="support-rating">
            <span className="support-rating-emoji" aria-hidden="true">
              🌿
            </span>
            <h2>انتهت المحادثة</h2>
            <p>
              لم نستلم ردًّا منك، لذلك أُغلقت المحادثة.
              <br />
              قيّم موظف خدمة العملاء لنطوّر تجربتك:
            </p>
            <div className="support-rating-grid">
              {RATINGS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className="support-rating-btn"
                  onClick={() => chooseRating(item.value)}
                >
                  <span className="support-rating-face" aria-hidden="true">
                    {item.emoji}
                  </span>
                  <strong>{item.value}</strong>
                  <small>{item.hint}</small>
                </button>
              ))}
            </div>
            <button type="button" className="support-link-btn" onClick={resetToChoose}>
              محادثة جديدة
            </button>
          </div>
        ) : null}

        {step === "done" ? (
          <div className="support-rating">
            <span className="support-rating-emoji" aria-hidden="true">
              💚
            </span>
            <h2>شكرًا لتقييمك</h2>
            <p className="support-rating-picked">{rating}</p>
            <p>وصل تقييمك إلينا، وسيساعد فريقنا على تقديم خدمة أرقى بإذن الله.</p>
            <div className="support-rating-actions">
              <button type="button" className="th-primary-btn" onClick={resetToChoose}>
                محادثة جديدة
              </button>
              <button type="button" className="th-wide-btn" onClick={onBack}>
                العودة
              </button>
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}
