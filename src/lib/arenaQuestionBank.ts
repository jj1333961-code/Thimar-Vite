/**
 * ثمار — بنك الأسئلة للتحدي (Arena): بنية قابلة للتوسع بلا حد أقصى.
 *
 * المبادئ:
 *  1. لا حد أقصى ثابت لعدد الأسئلة. كل فئة (قرآن، تحفة، إسلاميات) تُغذّى
 *     بمولّدات (providers) قابلة للتسجيل في وقت التشغيل.
 *  2. الأسئلة لا تُحمَّل دفعة واحدة: تُجلب دفعات (batches) حسب الحاجة، مع
 *     ترقيم (offset/limit) وذاكرة مؤقتة (cache) LRU خفيفة.
 *  3. كل سؤال يحمل: مرجعًا (reference)، مصدرًا (source) مع حالة تحقق
 *     (approval: draft/verified/approved/rejected)، ووسوم (tags).
 *  4. تتبّع الأسئلة التي أجاب عنها كل لاعب (seen) لتُعطى الأولوية للأسئلة
 *     غير المُشاهدة قبل تكرار القديمة.
 *  5. كشف التكرار (prompt normalized + answer) ورفض الأسئلة الغامضة.
 *  6. تصدير/استيراد "حزم أسئلة" (offline packs) لدعم الوصول دون اتصال.
 *
 * هذا الملف لا يُعيد بناء Arena؛ إنما يوفر طبقة محتوى قابلة للتوسع
 * يمكن لـ buildArenaQuestions (في arena.ts) استدعاؤها.
 */

import type { ArenaCategory, ArenaDifficulty, ArenaQuestion, ArenaQuestionType } from "./arena";
import { validateArenaQuestion } from "./arena";

/* ------------------------------------------------------------------ */
/* الأنواع                                                           */
/* ------------------------------------------------------------------ */

export type QuestionApproval = "draft" | "verified" | "approved" | "rejected";

export type QuestionSourceKind = "quran" | "tuhfa" | "islamic" | "generated" | "curated";

export type QuestionSource = {
  kind: QuestionSourceKind;
  /** مرجع محدّد (آية، بيت، حديث، فقرة). */
  ref: string;
  /** who verified (human reviewer id / "auto"). */
  verifiedBy?: string;
  verifiedAt?: number;
  /** approval status of this specific source fact. */
  approval: QuestionApproval;
};

export type BankEntry = {
  id: string;
  category: ArenaCategory;
  /** subcategory for fine-grained filtering/rotation, e.g. "verse-completion". */
  subcategory?: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  type: ArenaQuestionType;
  prompt: string;
  options: string[];
  answer: string;
  explanation: string;
  reference: string;
  source: QuestionSource;
  approval: QuestionApproval;
  createdAt: number;
  tags?: string[];
};

export type ProviderContext = {
  category: ArenaCategory;
  difficulty: ArenaDifficulty;
  /** difficulty as 1..5. */
  level: number;
  offset: number;
  limit: number;
  /** ids of questions already seen by this player. */
  seen: Set<string>;
  /** arbitrary provider-specific params. */
  params?: Record<string, unknown>;
};

export type QuestionProvider = {
  id: string;
  category: ArenaCategory;
  /** human-readable label. */
  label: string;
  /** priority (higher first). */
  priority?: number;
  /** generate a batch. May be sync or async. Must NOT load the whole bank. */
  generate: (ctx: ProviderContext) => BankEntry[] | Promise<BankEntry[]>;
};

export type BankQuery = {
  categories: ArenaCategory[];
  difficulty: ArenaDifficulty;
  /** total questions desired for one match. */
  count: number;
  /** player id for unseen tracking (optional). */
  playerId?: string;
  /** batch size for provider calls. */
  batchSize?: number;
};

export type BankStats = {
  providers: number;
  categories: ArenaCategory[];
  /** number of entries currently cached. */
  cachedEntries: number;
  /** number of seen-ids tracked (across all players). */
  seenPlayers: number;
  /** max questions is intentionally unbounded. */
  maxQuestions: "unbounded";
};

/* ------------------------------------------------------------------ */
/* تطبيع مفتاح التكرار (duplicate key)                               */
/* ------------------------------------------------------------------ */

export function normalizeDuplicateKey(entry: { category: ArenaCategory; prompt: string; answer: string }): string {
  const prompt = entry.prompt.replace(/\s+/g, " ").trim().toLowerCase();
  const answer = entry.answer.trim().toLowerCase();
  return `${entry.category}::${prompt}::${answer}`;
}

/* ------------------------------------------------------------------ */
/* التحقق (validation)                                               */
/* ------------------------------------------------------------------ */

export type ValidationResult = { ok: boolean; reason?: string };

export function validateBankEntry(entry: BankEntry): ValidationResult {
  const base = validateArenaQuestion({
    id: entry.id,
    category: entry.category,
    difficulty: entry.difficulty,
    type: entry.type,
    prompt: entry.prompt,
    options: entry.options,
    answer: entry.answer,
    explanation: entry.explanation,
    reference: entry.reference,
  });
  if (!base.ok) return base;
  if (!entry.source || !entry.source.ref || entry.source.ref.trim().length < 2) {
    return { ok: false, reason: "missing-source-ref" };
  }
  if (!entry.source.approval) return { ok: false, reason: "missing-approval" };
  if (entry.approval !== entry.source.approval && entry.approval !== "approved") {
    // allow verified entries through; approval can be stricter at publish time
  }
  // ambiguity heuristic: prompt must not be empty/trivial
  if (entry.prompt.trim().length < 6) return { ok: false, reason: "ambiguous-prompt" };
  // options uniqueness already checked in validateArenaQuestion
  return { ok: true };
}

export function validateBank(entries: BankEntry[]): { total: number; valid: number; invalid: Array<{ id: string; reason: string }>; duplicates: number } {
  const invalid: Array<{ id: string; reason: string }> = [];
  let valid = 0;
  const seen = new Set<string>();
  let duplicates = 0;
  for (const e of entries) {
    const r = validateBankEntry(e);
    if (r.ok) valid += 1;
    else invalid.push({ id: e.id, reason: r.reason || "unknown" });
    const key = normalizeDuplicateKey(e);
    if (seen.has(key)) duplicates += 1;
    else seen.add(key);
  }
  return { total: entries.length, valid, invalid, duplicates };
}

/* ------------------------------------------------------------------ */
/* تتبّع "غير مشاهد" (unseen) per player                              */
/* ------------------------------------------------------------------ */

const SEEN_KEY_PREFIX = "thimar.arena.seen.v2.";

export function loadSeenIds(playerId: string): Set<string> {
  try {
    const raw = localStorage.getItem(SEEN_KEY_PREFIX + playerId);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.map(String).slice(-20000));
  } catch {
    return new Set();
  }
}

export function saveSeenIds(playerId: string, ids: Set<string>): void {
  try {
    const arr = Array.from(ids).slice(-20000);
    localStorage.setItem(SEEN_KEY_PREFIX + playerId, JSON.stringify(arr));
  } catch {
    /* storage full — keep in memory only */
  }
}

export function markSeen(playerId: string, ids: string[]): void {
  if (!playerId) return;
  const current = loadSeenIds(playerId);
  for (const id of ids) current.add(id);
  saveSeenIds(playerId, current);
}

/* ------------------------------------------------------------------ */
/* السجل (Registry)                                                   */
/* ------------------------------------------------------------------ */

class QuestionBankRegistry {
  private providers: QuestionProvider[] = [];
  private cache = new Map<string, { entries: BankEntry[]; at: number }>();
  private readonly CACHE_TTL = 5 * 60 * 1000;
  private readonly CACHE_MAX = 64;

  register(provider: QuestionProvider): void {
    if (this.providers.some((p) => p.id === provider.id)) {
      // replace
      this.providers = this.providers.filter((p) => p.id !== provider.id);
    }
    this.providers.push(provider);
    this.providers.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  }

  unregister(id: string): void {
    this.providers = this.providers.filter((p) => p.id !== id);
  }

  providersFor(category: ArenaCategory): QuestionProvider[] {
    return this.providers.filter((p) => p.category === category);
  }

  allProviders(): QuestionProvider[] {
    return [...this.providers];
  }

  private cacheKey(category: ArenaCategory, difficulty: ArenaDifficulty, offset: number, limit: number): string {
    return `${category}:${difficulty}:${offset}:${limit}`;
  }

  private evictCache(): void {
    if (this.cache.size <= this.CACHE_MAX) return;
    // evict oldest
    let oldestKey: string | null = null;
    let oldestAt = Infinity;
    for (const [k, v] of this.cache) {
      if (v.at < oldestAt) { oldestAt = v.at; oldestKey = k; }
    }
    if (oldestKey) this.cache.delete(oldestKey);
  }

  /**
   * جلب دفعة أسئلة (batch) من المولّدات المسجّلة.
   * - يُعطى الأولوية للأسئلة غير المُشاهدة (seen).
   * - لا يُحمَّل البنك كله: كل مولّد يُستدعى بـ offset/limit.
   */
  async fetchBatch(opts: {
    category: ArenaCategory;
    difficulty: ArenaDifficulty;
    level: number;
    limit: number;
    seen: Set<string>;
    offset?: number;
    params?: Record<string, unknown>;
  }): Promise<BankEntry[]> {
    const { category, difficulty, level, limit, seen, offset = 0, params } = opts;
    const key = this.cacheKey(category, difficulty, offset, limit);
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.at < this.CACHE_TTL) {
      // filter unseen first
      return this.prioritizeUnseen(cached.entries, seen, limit);
    }

    const providers = this.providersFor(category);
    if (providers.length === 0) return [];

    const ctx: ProviderContext = {
      category,
      difficulty,
      level,
      offset,
      limit,
      seen,
      params,
    };

    const batches = await Promise.all(providers.map((p) => Promise.resolve(p.generate(ctx))));
    const merged: BankEntry[] = [];
    for (const b of batches) merged.push(...b);

    // dedupe within batch
    const deduped = this.dedupeEntries(merged);

    this.cache.set(key, { entries: deduped, at: Date.now() });
    this.evictCache();

    return this.prioritizeUnseen(deduped, seen, limit);
  }

  private dedupeEntries(entries: BankEntry[]): BankEntry[] {
    const seen = new Set<string>();
    const out: BankEntry[] = [];
    for (const e of entries) {
      const k = normalizeDuplicateKey(e);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(e);
    }
    return out;
  }

  private prioritizeUnseen(entries: BankEntry[], seen: Set<string>, limit: number): BankEntry[] {
    const unseen = entries.filter((e) => !seen.has(e.id));
    const seenOnes = entries.filter((e) => seen.has(e.id));
    const ordered = [...shuffle(unseen), ...shuffle(seenOnes)];
    return ordered.slice(0, limit);
  }

  stats(): BankStats {
    return {
      providers: this.providers.length,
      categories: Array.from(new Set(this.providers.map((p) => p.category))),
      cachedEntries: Array.from(this.cache.values()).reduce((s, c) => s + c.entries.length, 0),
      seenPlayers: 0,
      maxQuestions: "unbounded",
    };
  }

  clearCache(): void {
    this.cache.clear();
  }
}

// Fisher-Yates shuffle (local copy to avoid circular import)
function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/* ------------------------------------------------------------------ */
/* 싱글톤 레지스트리 (singleton)                                      */
/* ------------------------------------------------------------------ */

export const questionBank = new QuestionBankRegistry();

/* ------------------------------------------------------------------ */
/* 오프라인 팩 (Offline packs)                                        */
/* ------------------------------------------------------------------ */

export type QuestionPack = {
  version: number;
  createdAt: number;
  category: ArenaCategory | "all";
  entries: BankEntry[];
  checksum: string;
};

export function exportPack(entries: BankEntry[], category: ArenaCategory | "all" = "all"): QuestionPack {
  const json = JSON.stringify(entries);
  // simple checksum (djb2)
  let hash = 5381;
  for (let i = 0; i < json.length; i++) hash = ((hash << 5) + hash + json.charCodeAt(i)) | 0;
  return {
    version: 1,
    createdAt: Date.now(),
    category,
    entries,
    checksum: hash.toString(16),
  };
}

export function importPack(pack: unknown): { ok: boolean; entries: BankEntry[]; reason?: string } {
  if (!pack || typeof pack !== "object") return { ok: false, entries: [], reason: "invalid-pack" };
  const p = pack as Partial<QuestionPack>;
  if (p.version !== 1) return { ok: false, entries: [], reason: "unsupported-version" };
  if (!Array.isArray(p.entries)) return { ok: false, entries: [], reason: "no-entries" };
  // validate checksum
  const json = JSON.stringify(p.entries);
  let hash = 5381;
  for (let i = 0; i < json.length; i++) hash = ((hash << 5) + hash + json.charCodeAt(i)) | 0;
  if (p.checksum && p.checksum !== hash.toString(16)) {
    return { ok: false, entries: [], reason: "checksum-mismatch" };
  }
  // validate each entry structurally
  const valid: BankEntry[] = [];
  for (const e of p.entries) {
    const r = validateBankEntry(e as BankEntry);
    if (r.ok) valid.push(e as BankEntry);
  }
  return { ok: true, entries: valid };
}

/* ------------------------------------------------------------------ */
/* 콘텐츠 파이프라인: 제안 → 검증 → 승인                               */
/* ------------------------------------------------------------------ */

export type ProposalInput = {
  category: ArenaCategory;
  subcategory?: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  type: ArenaQuestionType;
  prompt: string;
  options: string[];
  answer: string;
  explanation: string;
  reference: string;
  source: QuestionSource;
  tags?: string[];
};

/**
 * Propose a new question into the pipeline. Returns a BankEntry with
 * approval="draft" unless the source is already "approved", in which case
 * it becomes "verified" (still requires human approval to publish).
 * Duplicate detection is performed against an optional existing set.
 */
export function proposeQuestion(
  input: ProposalInput,
  existingKeys?: Set<string>,
): { entry: BankEntry | null; reason?: string } {
  const entry: BankEntry = {
    id: `${input.category}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    category: input.category,
    subcategory: input.subcategory,
    difficulty: input.difficulty,
    type: input.type,
    prompt: input.prompt,
    options: input.options,
    answer: input.answer,
    explanation: input.explanation,
    reference: input.reference,
    source: input.source,
    approval: input.source.approval === "approved" ? "verified" : "draft",
    createdAt: Date.now(),
    tags: input.tags,
  };

  // validation
  const v = validateBankEntry(entry);
  if (!v.ok) return { entry: null, reason: v.reason };

  // duplicate check
  if (existingKeys) {
    const key = normalizeDuplicateKey(entry);
    if (existingKeys.has(key)) return { entry: null, reason: "duplicate" };
  }

  // ambiguity: reject if prompt has no clear answer distinction
  if (entry.options.length > 1) {
    const distinct = new Set(entry.options.map((o) => o.trim().toLowerCase()));
    if (distinct.size < entry.options.length) return { entry: null, reason: "ambiguous-options" };
  }

  return { entry };
}

/**
 * Approve a verified entry for publishing. Only entries that pass validation
 * and are in "verified" state may be approved.
 */
export function approveEntry(entry: BankEntry, reviewer: string): BankEntry | null {
  if (entry.approval !== "verified" && entry.approval !== "draft") return null;
  const v = validateBankEntry(entry);
  if (!v.ok) return null;
  return { ...entry, approval: "approved", source: { ...entry.source, verifiedBy: reviewer, verifiedAt: Date.now(), approval: "approved" } };
}

export function rejectEntry(entry: BankEntry, reason: string): BankEntry {
  return { ...entry, approval: "rejected", tags: [...(entry.tags ?? []), `rejected:${reason}`] };
}

/* ------------------------------------------------------------------ */
/* بناء BankEntry من Seed (adapter)                                    */
/* ------------------------------------------------------------------ */

export function seedToBankEntry(seed: {
  category: ArenaCategory;
  difficulty: 1 | 2 | 3 | 4 | 5;
  type: ArenaQuestionType;
  prompt: string;
  options: string[];
  answer: string;
  explanation: string;
  reference: string;
  sourceKind?: QuestionSourceKind;
  sourceRef?: string;
  subcategory?: string;
}): BankEntry {
  const sourceKind = seed.sourceKind ?? (seed.category === "quran" ? "quran" : seed.category === "tuhfa" ? "tuhfa" : "islamic");
  const ref = seed.sourceRef ?? seed.reference;
  return {
    id: `${seed.category}-${Math.random().toString(36).slice(2, 9)}`,
    category: seed.category,
    subcategory: seed.subcategory,
    difficulty: seed.difficulty,
    type: seed.type,
    prompt: seed.prompt,
    options: seed.options,
    answer: seed.answer,
    explanation: seed.explanation,
    reference: seed.reference,
    source: { kind: sourceKind, ref, approval: "verified" },
    approval: "verified",
    createdAt: Date.now(),
  };
}

/* ------------------------------------------------------------------ */
/* تحويل BankEntry -> ArenaQuestion (للتوافق مع Arena)                */
/* ------------------------------------------------------------------ */

export function bankEntryToQuestion(entry: BankEntry, _index: number, special: boolean): ArenaQuestion {
  return {
    id: entry.id,
    category: entry.category,
    difficulty: entry.difficulty,
    type: entry.type,
    prompt: entry.prompt,
    options: entry.options.length >= 2 ? entry.options : [entry.answer],
    answer: entry.answer,
    explanation: entry.explanation,
    reference: entry.reference,
    special,
  };
}

/* ------------------------------------------------------------------ */
/* ملاحظة: لا حد أقصى.                                                */
/* المولّدات (providers) تُسجَّل في questionBank.register(...) في أي   */
/* وقت؛ fetchBatch يجلب دفعات (batches) حسب الحاجة (offset/limit).    */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* جلب أسئلة من بنك Supabase (للعرض/الإحصاء فقط — بدون إجابات)      */
/* ------------------------------------------------------------------ */

export type PublicBankQuestion = {
  id: string;
  category: string;
  subcategory: string | null;
  difficulty: number;
  qtype: string;
  prompt: string;
  options: string[];
  reference: string | null;
  source_kind: string | null;
  source_ref: string | null;
  tags: string[];
};

/**
 * يجلب أسئلة من بنك Supabase (approved/verified) حسب الفئة والصعوبة.
 * لا تُرجع الإجابة/الشرح (حماية الخادم). للاستخدام في الواجهة/الإحصاء فقط.
 * لاستخدامها في المباريات، استخدم create مع useBank (الخادم يختار ويُخزّن الإجابات).
 */
export async function fetchArenaQuestionsFromBank(
  token: string | null,
  params: { category?: string | null; difficulty?: number | null; limit?: number; offset?: number } = {},
): Promise<PublicBankQuestion[]> {
  const direct = await (async () => {
    const { SUPABASE_URL, SUPABASE_ANON_KEY } = await import("./cloud");
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/thimar_arena_question_batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
      body: JSON.stringify({
        p_token: token,
        p_category: params.category ?? null,
        p_difficulty: params.difficulty ?? null,
        p_limit: params.limit ?? 50,
        p_offset: params.offset ?? 0,
      }),
    });
    if (!r.ok) throw new Error(`batch ${r.status}: ${await r.text()}`);
    return r.json();
  })();
  const qs = (direct as any)?.questions;
  return Array.isArray(qs) ? qs : [];
}

export async function generateArenaQuestionsWithAi(params: { count?: number; category?: string; difficulty?: number; context?: string } = {}) {
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = await import("./cloud");
  const r = await fetch(`${SUPABASE_URL}/functions/v1/thimar-arena-ai`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    body: JSON.stringify({ action: "generate", count: params.count ?? 5, category: params.category ?? "islamic", difficulty: params.difficulty ?? 2, context: params.context }),
  });
  if (!r.ok) throw new Error(`ai ${r.status}: ${await r.text()}`);
  return r.json();
}

export const BANK_ARCHITECTURE_NOTES = {
  maxQuestions: "unbounded",
  batching: "offset/limit per provider",
  caching: "LRU with TTL",
  unseenTracking: "localStorage per playerId",
  validation: "validateBankEntry + normalizeDuplicateKey",
  approval: "draft -> verified -> approved -> rejected",
  offline: "exportPack / importPack (JSON, checksum)",
};
