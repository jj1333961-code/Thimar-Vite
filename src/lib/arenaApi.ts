import { ApiError, getApiSession, rpcArgs, rpcFunction } from "./api";
import type { ArenaRoomState } from "./arena";

export type ArenaStateResponse = ArenaRoomState;

export type ArenaProgress = { answered: string[]; serverNow: number };

export type ArenaReviewRow = {
  index: number;
  prompt: string;
  type: string;
  options: string[];
  answer: string;
  explanation: string;
  reference: string;
  myChoice: string | null;
  correct: boolean;
};

export type ArenaBankStats = {
  target: number;
  capacity: number;
  perSurahTarget: number;
  perCellTarget: number;
  surahs: number;
  types: number;
  levels: number;
  materialized: number;
  verified: number;
  unique: number;
  duplicates: number;
  pending: number;
  completion: number;
  byType: Array<{ type: string; count: number }>;
  byLevel: Array<{ level: number; count: number }>;
};

export type ArenaReview = {
  questions: ArenaReviewRow[];
  ranking: Array<{ id: string; name: string; avatar?: string; score: number; correct: number; wrong: number; unanswered: number }>;
};

/**
 * كل عمليات الغرفة تمرّ بدالة الخادم الواحدة.
 * `token` إما جلسة حساب أو رمز ضيف خادمي؛ الضيف لا يملك حسابًا.
 */
export function arenaApi<T = ArenaStateResponse>(
  op: string,
  data: Record<string, unknown> = {},
  token?: string | null,
): Promise<T> {
  return rpcFunction<T>("thimar_arena_api", op, data, token);
}

export function arenaProgress(code: string, token?: string | null): Promise<ArenaProgress> {
  const auth = token === undefined ? getApiSession()?.token ?? null : token;
  return rpcArgs<ArenaProgress>("thimar_arena_progress", { p_token: auth, p_code: code });
}

export function arenaBankStats(): Promise<ArenaBankStats> {
  return rpcArgs<ArenaBankStats>("thimar_quran_bank_stats", {});
}

export function arenaReview(code: string, token?: string | null): Promise<ArenaReview> {
  const auth = token === undefined ? getApiSession()?.token ?? null : token;
  return rpcArgs<ArenaReview>("thimar_arena_review", { p_token: auth, p_code: code });
}

export function arenaErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "UNAUTHENTICATED":
        return "انتهت جلسة الضيف أو الحساب. أنشئ هوية ضيف جديدة للمتابعة.";
      case "NAME_REQUIRED":
        return "أدخل اسمًا من حرفين إلى ٢٤ حرفًا.";
      case "ROOM_NOT_FINISHED":
        return "لم تنته المباراة بعد لمراجعة أسئلتها.";
      case "ROOM_NOT_FOUND":
        return "لا توجد غرفة بهذا الرمز، أو انتهت صلاحيتها.";
      case "ROOM_FULL":
        return "الغرفة ممتلئة (الحد ١٠ لاعبين).";
      case "ROOM_NOT_WAITING":
        return "بدأت المباراة بالفعل، لا يمكن الانضمام الآن.";
      case "KICKED":
        return "أزالك المضيف من الغرفة.";
      case "NOT_IN_ROOM":
        return "لم تعد مشاركًا في هذه الغرفة.";
      case "NEED_PLAYERS":
        return "تحتاج لاعبين اثنين على الأقل لبدء المباراة.";
      case "DUPLICATE_ANSWER":
        return "أجبت عن هذا السؤال بالفعل.";
      case "TIME_UP":
        return "انتهى وقت السؤال قبل وصول إجابتك.";
      case "STALE_QUESTION":
        return "انتقلت المباراة إلى سؤال جديد.";
      case "TOO_MANY_ATTEMPTS":
        return "محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.";
      case "NETWORK":
        return "تعذّر الاتصال. تحقق من الشبكة وأعد المحاولة.";
      default:
        return `تعذّر إتمام العملية (${error.code}).`;
    }
  }
  return error instanceof Error ? error.message : "حدث خطأ غير متوقع.";
}
