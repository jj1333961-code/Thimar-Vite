import { ensureSessionToken } from "./sessionStore";
import type { Account } from "./auth";
import type { RecitationComparison } from "./recitation";

export type AiMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type AiAvailability = {
  mode: "proxy" | "off";
  model?: string;
};

export class AiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/* حذف أي مفتاح قديم كان محفوظًا في المتصفح من إصدارات سابقة. */
try {
  localStorage.removeItem("thimar.ai.config.v1");
} catch {
  // لا يوجد localStorage (بيئة بناء/خادم).
}

/**
 * لا يوجد مفتاح AI في الواجهة إطلاقًا: كل الطلبات تمر عبر /api/ai/chat
 * حيث المفتاح سرّ خادم لا يصل إلى المتصفح أو التطبيق.
 */
export async function checkAiAvailability(): Promise<AiAvailability> {
  try {
    const response = await fetch("/api/ai/health", {
      headers: { Accept: "application/json" },
    });
    if (response.ok) {
      const data = (await response.json()) as { configured?: boolean; model?: string };
      if (data.configured) return { mode: "proxy", model: data.model };
    }
  } catch {
    // الخادم غير متاح.
  }
  return { mode: "off" };
}

export type ChatTask = "companion" | "complaint" | "recitation" | "general";

type ChatOptions = {
  temperature?: number;
  maxTokens?: number;
  /** نوع المهمة: يختار الخادم تعليمات النظام المناسبة. */
  task?: ChatTask;
  /** دور المستخدم فقط (دون اسم أو بيانات شخصية) ليتكيّف الرد. */
  role?: Account["type"];
};

async function postChat(
  messages: AiMessage[],
  options: ChatOptions,
  stream: boolean,
  signal?: AbortSignal,
): Promise<Response> {
  /* رمز جلسة ثمار مطلوب: المسار يرفض أي طلب بلا هوية صالحة. */
  let token: string | null = null;
  try {
    token = await ensureSessionToken();
  } catch {
    token = null;
  }
  /* لا نرسل رسائل system من العميل: الخادم يفرض تعليمات النظام. */
  const safeMessages = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({ role: m.role, content: m.content }));
  const requestBody = JSON.stringify({
    messages: safeMessages,
    stream,
    task: options.task ?? "companion",
    role: options.role ?? "student",
    temperature: options.temperature ?? 0.75,
    max_tokens: options.maxTokens ?? 700,
  });
  const doFetch = async (withAuth: boolean) => {
    try {
      return await fetch("/api/ai/chat", {
        method: "POST",
        signal: signal ?? AbortSignal.timeout(stream ? 45000 : 20000),
        headers: {
          "Content-Type": "application/json",
          ...(withAuth && token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: requestBody,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new AiError("AI_TIMEOUT", "تأخر رد الذكاء الاصطناعي. حاول مرة أخرى.");
      }
      throw new AiError("AI_NETWORK", "تعذّر الاتصال بخدمة الذكاء الاصطناعي. تحقق من اتصالك.");
    }
  };
  let response = await doFetch(true);
  /* إذا رُفض الرمز (منتهٍ/غير صالح) نُعيد المحاولة كزائر بدل إظهار «انتهت الجلسة». */
  if (response.status === 401 && token) {
    response = await doFetch(false);
  }
  return response;
}

async function readError(response: Response): Promise<AiError> {
  const contentType = response.headers.get("content-type") ?? "";
  let code = "AI_PROXY_ERROR";
  if (contentType.includes("application/json")) {
    try {
      const data = (await response.json()) as { error?: string };
      if (data?.error) code = data.error;
    } catch {
      // تجاهل
    }
  }
  if (response.status === 404 || response.status === 501 || code === "AI_NOT_CONFIGURED") {
    return new AiError("AI_NOT_CONFIGURED", "الذكاء الاصطناعي غير مهيأ على الخادم الآن.");
  }
  if (response.status === 401) return new AiError("AUTH_REQUIRED", "انتهت الجلسة. أعد تسجيل الدخول للمتابعة.");
  if (response.status === 429) return new AiError("RATE_LIMITED", "طلبات كثيرة بسرعة. انتظر لحظة ثم حاول مرة أخرى.");
  return new AiError(code, "تعذّر الوصول إلى الذكاء الاصطناعي الآن. حاول مرة أخرى.");
}

async function callProxy(
  messages: AiMessage[],
  options: ChatOptions,
): Promise<string> {
  const response = await postChat(messages, options, false);
  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok) throw await readError(response);
  if (!contentType.includes("application/json")) {
    throw new AiError("AI_NOT_CONFIGURED", "الذكاء الاصطناعي غير مهيأ على الخادم الآن.");
  }
  const data = (await response.json()) as { content?: string; error?: string };
  if (data.error) throw new AiError(data.error, "تعذّر الوصول إلى الذكاء الاصطناعي الآن. حاول مرة أخرى.");
  if (!data.content) {
    throw new AiError("EMPTY_AI_RESPONSE", "لم يصل رد من خدمة الذكاء الاصطناعي. حاول مرة أخرى.");
  }
  return data.content;
}

export async function aiChat(
  messages: AiMessage[],
  options: ChatOptions = {},
): Promise<string> {
  return callProxy(messages, options);
}

/**
 * رد متدفّق: يبدأ النص في الظهور فور وصول أول جزء من Gemini بدل انتظار الرد كاملًا.
 * يعيد النص النهائي كاملًا، ويتصل بالمعالج عند كل جزء جديد.
 */
export async function aiChatStream(
  messages: AiMessage[],
  options: ChatOptions = {},
  onDelta?: (delta: string, full: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const response = await postChat(messages, options, true, signal);
  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok) throw await readError(response);
  if (!contentType.includes("text/event-stream") || !response.body) {
    /* الخادم لم يبدأ البث: نكمل بالرد العادي. */
    const data = contentType.includes("application/json")
      ? ((await response.json()) as { content?: string })
      : {};
    if (data.content) {
      onDelta?.(data.content, data.content);
      return data.content;
    }
    throw new AiError("EMPTY_AI_RESPONSE", "لم يصل رد من خدمة الذكاء الاصطناعي. حاول مرة أخرى.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";
  let serverError = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload) continue;
      try {
        const event = JSON.parse(payload) as { delta?: string; error?: string; done?: boolean };
        if (event.error) {
          serverError = event.error;
          continue;
        }
        if (typeof event.delta === "string" && event.delta.length > 0) {
          full += event.delta;
          onDelta?.(event.delta, full);
        }
      } catch {
        // تجاهل جزء غير صالح
      }
    }
  }
  if (!full) {
    if (serverError === "AI_NOT_CONFIGURED") {
      throw new AiError("AI_NOT_CONFIGURED", "الذكاء الاصطناعي غير مهيأ على الخادم الآن.");
    }
    throw new AiError(serverError || "EMPTY_AI_RESPONSE", "تعذّر الوصول إلى الذكاء الاصطناعي الآن. حاول مرة أخرى.");
  }
  return full;
}

/* ---------------- رفيق ثمار ---------------- */

export function buildCompanionMessages(
  _account: Pick<Account, "fullName" | "type">,
  history: AiMessage[],
  message: string,
): AiMessage[] {
  const trimmedHistory = history
    .filter((item) => item.role !== "system")
    .slice(-10)
    .map((item) => ({ ...item, content: item.content.slice(0, 1200) }));
  return [
    ...trimmedHistory,
    { role: "user", content: message.slice(0, 2000) },
  ];
}

export function offlineCompanionReply(message: string, role: Account["type"]): string {
  const text = message.toLowerCase();
  const has = (...words: string[]) => words.some((word) => text.includes(word));

  if (has("كلمة المرور", "كلمة السر", "مفتاح", "api", "توكن", "token", "سر")) {
    return "لا أستطيع عرض كلمات المرور أو المفاتيح أو أي بيانات سرية، وهذا لحمايتك. إذا نسيت كلمة المرور تواصل مع مسؤول التطبيق عبر صفحة الشكاوى.";
  }
  if (has("خطة", "ورد", "برنامج حفظ")) {
    return "خطة مقترحة: (١) استمع للآية مرتين، (٢) اقرأها بصوت واضح ثلاث مرات، (٣) سمّعها من الذاكرة، (٤) راجع الماضي القريب، (٥) اختبر نفسك في «القراءة الذكية». خصّص ١٥–٢٠ دقيقة يوميًا، وثبّت يومًا للمراجعة الأسبوعية.";
  }
  if (has("تسميع", "أسمع", "أسمّع", "سمّع", "حفظ", "مراجعة", "واجب")) {
    return "للتسميع: افتح «الواجب والتسميع» لترى اللوح والماضي القريب والبعيد، أو استخدم «القراءة الذكية» لتقرأ الآية على الميكروفون وتحصل على مقارنة نصية وملاحظات. ابدأ بآية واحدة، كرّرها ثلاث مرات، ثم انتقل للتالية.";
  }
  if (has("مصحف", "سورة", "قارئ", "تكرار", "آية")) {
    return "في الرئيسية تجد المصحف: اختر السورة والقارئ، وحدّد عدد التكرارات، واضغط على أي آية لسماعها. زر «وضع التسميع» يخفي النص لتختبر حفظك.";
  }
  if (has("صلاة", "قبلة", "مواقيت", "أذان")) {
    return "بطاقة «مواقيت الصلاة والقبلة» تعرض الصلاة القادمة والوقت المتبقي واتجاه القبلة حسب موقعك. يمكنك اختيار مدينة من القائمة أو السماح بالوصول لموقعك، وتغيير طريقة الحساب من الإعدادات.";
  }
  if (has("حديث", "أذكار", "دعاء", "تحفة", "تجويد")) {
    return "في الرئيسية بطاقة «حديث اليوم» مع الشرح والدرجة، وبطاقة «أذكار وأدعية» بعدّاد لكل ذكر. ولمعلم التجويد وطلابه توجد «تحفة الأطفال» كاملة مع الصوت.";
  }
  if (has("رسالة", "رسائل", "مجموعة", "صوتية", "مكالمة", "فيديو")) {
    return "صفحة الرسائل تجمع محادثاتك الفردية والجماعية. يمكنك إرسال نص أو تسجيل صوتي أو ملف، وإضافة عضو بالاسم المستخدم، والمكالمات الصوتية/المرئية واجهة تجريبية في هذه النسخة.";
  }
  if (has("اختبار", "تحدي", "تحديات")) {
    return "صفحة «التحديات» فيها تحديات الجماعة وغرف التحدي المباشرة. اختر التحدي وابدأ اللعب.";
  }
  if (has("شكوى", "اقتراح", "مشكلة", "خطأ")) {
    return "يمكنك إرسال شكوى أو اقتراح من صفحة الدخول عبر «شكوى أو اقتراح». المسؤول يراها في الإشعارات والإعدادات، ويمكنه الرد عليها.";
  }
  if (has("حساب", "تسجيل", "دخول", "اشتراك")) {
    return role === "teacher"
      ? "حساب المعلم يحتاج اعتماد المسؤول. بعد تسجيل البيانات واختبار الإتقان يظهر طلبك للمسؤول، وبعد الاعتماد تستطيع استقبال التسميعات."
      : "يمكنك إنشاء حساب من صفحة الدخول، واختيار مسارك وأجزائك. الطالب يبدأ باختبار تمهيدي، وولي الأمر يربط أبناءه من الإعدادات.";
  }
  if (has("ثمار", "thimar")) {
    return "أيوه يا فندم، أنا ثمار معاك. هل هناك حاجة أقدر أساعدك فيها؟";
  }
  if (has("سلام", "مرحبا", "أهلًا", "هلا")) {
    return `وعليكم السلام ورحمة الله وبركاته 😊 أنا رفيق ثمار، جاهز معاك${role === "student" ? " في رحلة الحفظ" : ""} ⚡ أخبرني بما تحتاج.`;
  }
  if (has("من أنت", "اسمك", "روBot", "روبوت")) {
    return "أنا رفيق ثمار، مساعدك داخل التطبيق. أستطيع شرح الصفحات، مساعدتك في خطة حفظ ومراجعة، وتشجيعك. لا أطلب بياناتك السرية ولا أخرج عن نطاق التطبيق.";
  }
  return "أنا معك. اطرح سؤالك مباشرة وسأجيب بسرعة..";
}

/* ---------------- الرد على الشكاوى ---------------- */

export function fallbackComplaintReply(complaint: {
  name: string;
  subject: string;
  body: string;
}): string {
  return `السلام عليكم ${complaint.name}،\n\nشكرًا لتواصلك معنا بشأن «${complaint.subject}». اطّلعنا على التفاصيل ونسجّل ملاحظتك لمتابعتها. سنراجع المشكلة ونعمل على معالجتها في أقرب وقت، وسنوافيك بالتحديث عبر هذا الرد أو من خلال حسابك.\n\nإذا كان الأمر عاجلًا أو لديك معلومات إضافية، يمكنك الرد على هذه الشكوى وسنراها مباشرة.\n\nجزاك الله خيرًا،\nفريق ثمار`;
}

/* ---------------- موظف خدمة الشكاوى والاقتراحات ---------------- */

/** رد احتياطي ودود عند تعذّر الوصول إلى الذكاء الاصطناعي. */
export function fallbackSupportReply(kind: "شكوى" | "اقتراح", lastMessage = ""): string {
  const snippet = lastMessage.trim().slice(0, 80);
  if (kind === "اقتراح") {
    return `أهلًا بك، أنا موظف خدمة العملاء في «ثمار» 🌿\nشكرًا على اقتراحك القيّم${snippet ? `: «${snippet}»` : ""}.\nفكرتك تهمّنا فعلًا، وسجّلناها لدى المسؤول لينظر فيها بعناية.\nهل هناك تفصيل إضافي تحب أن تضيفه؟`;
  }
  return `أهلًا بك، أنا موظف خدمة العملاء في «ثمار» 🌿\nأعتذر بصدق عن أي إزعاج وصلك${snippet ? ` بخصوص: «${snippet}»` : ""}.\nشكرًا لصراحتك؛ سجّلنا شكواك لدى المسؤول وسنعمل على معالجتها.\nهل تحب أن توضّح لي تفاصيل أكثر؟`;
}

export async function draftComplaintReply(complaint: {
  name: string;
  subject: string;
  body: string;
  role: string;
}): Promise<string> {
  const messages: AiMessage[] = [
    {
      role: "system",
      content: `أنت مساعد دعم عملاء في تطبيق «ثمار» لحفظ القرآن. اكتب ردًا عربيًا فصيحًا ولطيفًا ومختصرًا (4–7 أسطر) على الشكوى.
- اشكر المستخدم واذكر موضوع الشكوى.
- اقترح خطوات عملية أو اعتذر بلطف دون وعود غير قابلة للتحقق.
- لا تطلب كلمة مرور أو مفتاح API أو بيانات دفع.
- لا تكشف معلومات داخلية أو أسماء أشخاص آخرين.
- اختم بعبارة تشجيعية وتوقيع «فريق ثمار».`,
    },
    {
      role: "user",
      content: `الاسم: ${complaint.name}\nالدور: ${complaint.role}\nالموضوع: ${complaint.subject}\nنص الشكوى: ${complaint.body}`,
    },
  ];
  try {
    return await aiChat(messages, { temperature: 0.5, maxTokens: 450, task: "complaint", role: complaint.role === "teacher" ? "teacher" : complaint.role === "guardian" ? "guardian" : complaint.role === "admin" ? "admin" : "student" });
  } catch (error) {
    if (error instanceof AiError && error.code === "AI_NOT_CONFIGURED") {
      throw error;
    }
    throw error;
  }
}

/* ---------------- تصحيح التسميع ---------------- */

export function fallbackRecitationFeedback(
  comparison: RecitationComparison,
): string {
  if (comparison.total === 0) {
    return "لم أسمع تلاوة واضحة. أعد التسجيل بالقرب من الميكروفون، واقرأ الآية كاملة.";
  }
  if (comparison.accuracy >= 95) {
    return `ما شاء الله، تلاوة متقنة (${comparison.accuracy}%). الكلمات مطابقة للنص. ثبّت هذا الموضع بربطه بالآية التالية، وكرّر التسميع غدًا للمراجعة.`;
  }
  if (comparison.accuracy >= 70) {
    return `تلاوة جيدة (${comparison.accuracy}%). راجع الكلمات غير المطابقة: ${comparison.missingWords.slice(0, 8).join("، ") || "لا توجد"}. اقرأ الآية مع الاستماع للقارئ مرتين، ثم أعد التسميع.`;
  }
  return `تحتاج مراجعة (${comparison.accuracy}%). ابدأ بالاستماع للآية مرتين، ثم اقرأها آيةً آية، وركّز على الكلمات الناقصة: ${comparison.missingWords.slice(0, 8).join("، ") || "أعد المحاولة"}. لا تستعجل، فالإتقان يأتي بالتكرار.`;
}

export async function getRecitationFeedback(
  comparison: RecitationComparison,
  ayahLabel: string,
): Promise<string> {
  const messages: AiMessage[] = [
    {
      role: "system",
      content: `أنت معلم قرآن وتجويد لطيف في تطبيق «ثمار». ستحصل على النص المتوقع وما سمعه النظام من الطالب ومقارنة نصية.
مهم: هذه مقارنة نصية وليست تحليلًا صوتيًا للتجويد أو المخارج، فلا تدّع تشخيصًا صوتيًا.
قدّم ملاحظات عربية مشجعة ومحددة (3–6 أسطر):
- اذكر نسبة المطابقة.
- اذكر الكلمات الناقصة أو الزائدة.
- اقترح خطوة عملية واحدة للتحسين.
- لا تطلب بيانات سرية ولا تخرج عن نطاق التسميع.`,
    },
    {
      role: "user",
      content: `الموضع: ${ayahLabel}\nالنص المتوقع: ${comparison.expectedText}\nما سمعه النظام: ${comparison.transcript || "لا شيء"}\nنسبة المطابقة: ${comparison.accuracy}%\nكلمات ناقصة: ${comparison.missingWords.join("، ") || "لا توجد"}\nكلمات زائدة: ${comparison.extraWords.join("، ") || "لا توجد"}`,
    },
  ];
  return aiChat(messages, { temperature: 0.3, maxTokens: 420, task: "recitation", role: "student" });
}
