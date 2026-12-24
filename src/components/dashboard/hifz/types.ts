import type { Account } from "../../../lib/auth";
import type { AyahUnit, HifzState, ReviewKind } from "../../../lib/hifz/types";
import type { HifzSyncConfig } from "../../../lib/hifz/cloudSync";

export type HifzView =
  | "today"
  | "errors"
  | "home"
  | "plans"
  | "placement"
  | "session"
  | "tasmee"
  | "review"
  | "hard"
  | "companion"
  | "achievements"
  | "reports"
  | "settings";

export type TasmeeMode = "session" | "smart" | "review" | "hard" | "memorized-test" | "juz-test" | "final-test" | "mushaf";

export type TasmeeFinishedInfo = {
  passed: boolean;
  errorRate: number;
  attemptNumber: number;
  canAdvance: boolean;
  mastered: boolean;
  needsReview: boolean;
};

export type TasmeeLaunch = {
  units: AyahUnit[];
  mode: TasmeeMode;
  kind: string;
  title: string;
  planId?: string;
  dayId?: string;
  reviewKind?: ReviewKind;
  juz?: number;
  affectMastery?: boolean;
  /** للاختبارات: لا يُسمح بالتسميع الكتابي في الاختبار النهائي الشامل. */
  requireVoice?: boolean;
  onFinished?: (info: TasmeeFinishedInfo) => void;
};

export type HifzMushafState = { page: number; highlight: number; surah: number; ayah: number } | null;

export type HifzSyncUi = {
  config: HifzSyncConfig | null;
  busy: boolean;
  notice: string;
  enable: () => Promise<void>;
  pair: (key: string) => Promise<boolean>;
  syncNow: (manual?: boolean) => Promise<boolean>;
  disable: (deleteRemote: boolean) => Promise<void>;
  dismissNotice: () => void;
};

export type HifzCtl = {
  account: Account;
  state: HifzState;
  update: (updater: (prev: HifzState) => HifzState, toast?: string | { message: string; kind?: "success" | "error" | "info" }) => void;
  toast: (message: string, kind?: "success" | "error" | "info") => void;
  view: HifzView;
  go: (view: HifzView) => void;
  tasmee: TasmeeLaunch | null;
  runTasmee: (launch: TasmeeLaunch) => void;
  closeTasmee: () => void;
  mushaf: HifzMushafState;
  openMushaf: (surah: number, ayah: number, options?: { tasmeeFor?: { title?: string; kind?: string } }) => void;
  closeMushaf: () => void;
  selectedPlanId: string | null;
  setSelectedPlanId: (id: string | null) => void;
  sync: HifzSyncUi;
};
