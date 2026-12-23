/**
 * جهات التواصل بين المعلم وطلابه.
 *
 * الهوية هنا هي معرّف حساب التطبيق نفسه المستخدم في المحادثات، ويُحلّ من
 * الخادم (العلاقة المسجّلة بين الملف والطالب) فلا يعتمد على وجود الحساب
 * محليًا ولا على اسم المستخدم وحده. عند تعذّر الخادم يعمل المعلّم مع الطلاب
 * المضافين على هذا الجهاز فقط.
 */
import { loadAccounts, registerChatPeerAccount, supabase, type Account } from "./auth";
import { ensureDirectConversation } from "./appStore";

/* الحسابات السحابية أُزيلت مع بوابة الدخول: لا طلاب بعيدون. */
async function teacherStudentsAsAccounts(): Promise<Account[]> {
  return [];
}

export type ChatPeer = {
  profileId?: string;
  chatAccountId: string;
  fullName: string;
  role: "student" | "teacher";
  username?: string;
  hasLogin?: boolean;
};

export type ChatPeerList = { students: ChatPeer[]; teacher: ChatPeer | null };

async function sessionToken(): Promise<string> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? "";
  } catch {
    return "";
  }
}

function normalize(raw: any, role: "student" | "teacher"): ChatPeer | null {
  if (!raw || typeof raw.chatAccountId !== "string" || !raw.chatAccountId) return null;
  return {
    profileId: typeof raw.profileId === "string" ? raw.profileId : undefined,
    chatAccountId: raw.chatAccountId,
    fullName: String(raw.fullName ?? "") || (role === "teacher" ? "المعلم" : "طالب"),
    role,
    username: typeof raw.username === "string" ? raw.username : undefined,
    hasLogin: raw.hasLogin !== false,
  };
}

async function fromServer(): Promise<ChatPeerList | null> {
  const token = await sessionToken();
  if (!token) return null;
  try {
    const response = await fetch("/api/chat/peers", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: "{}",
    });
    if (!response.ok) return null;
    const body = await response.json().catch(() => null);
    if (!body) return null;
    const students = Array.isArray(body.students)
      ? (body.students.map((row: any) => normalize(row, "student")).filter(Boolean) as ChatPeer[])
      : [];
    const teacher = normalize(body.teacher, "teacher");
    return { students, teacher };
  } catch {
    return null;
  }
}

/** بديل محلي: الطلاب الذين لهم حساب على هذا الجهاز، أو معلم الطالب. */
async function fromDevice(account: Account): Promise<ChatPeerList> {
  const accounts = loadAccounts();
  const students: ChatPeer[] = accounts
    .filter((item) => item.type === "student" && item.student?.teacherAccountId === account.id)
    .map((item) => ({
      chatAccountId: item.id,
      fullName: item.fullName,
      role: "student" as const,
      username: item.username,
      hasLogin: true,
    }));
  try {
    const remote = await teacherStudentsAsAccounts();
    for (const student of remote) {
      if (students.some((peer) => peer.username === student.username)) continue;
      const local = accounts.find((item) => item.username === student.username && item.type === "student");
      if (!local) continue;
      students.push({
        chatAccountId: local.id,
        fullName: local.fullName,
        role: "student",
        username: local.username,
        hasLogin: true,
      });
    }
  } catch {
    /* الشبكة غير متاحة */
  }
  const teacherId = account.student?.teacherAccountId;
  const teacherAccount = teacherId ? accounts.find((item) => item.id === teacherId) : undefined;
  const teacher: ChatPeer | null = teacherAccount
    ? {
        chatAccountId: teacherAccount.id,
        fullName: teacherAccount.fullName,
        role: "teacher",
        username: teacherAccount.username,
        hasLogin: true,
      }
    : null;
  return { students, teacher };
}

export async function loadChatPeers(account: Account): Promise<ChatPeerList> {
  const remote = await fromServer();
  const local = await fromDevice(account);
  if (!remote) return local;
  const seen = new Set(remote.students.map((peer) => peer.chatAccountId));
  const merged = [...remote.students];
  for (const peer of local.students) {
    if (seen.has(peer.chatAccountId)) continue;
    seen.add(peer.chatAccountId);
    merged.push(peer);
  }
  return { students: merged, teacher: remote.teacher ?? local.teacher };
}

/** يفتح محادثة مباشرة مع جهة التواصل ويرجع معرّفها. */
export function openPeerChat(account: Account, peer: ChatPeer): string | null {
  if (!peer.chatAccountId || peer.chatAccountId === account.id) return null;
  const peerAccount = registerChatPeerAccount({
    id: peer.chatAccountId,
    type: peer.role,
    fullName: peer.fullName,
    username: peer.username,
  });
  const conversationId = ensureDirectConversation(account, peerAccount);
  if (!conversationId) return null;
  try {
    window.dispatchEvent(
      new CustomEvent("thimar:open-chat", { detail: { conversationId } }),
    );
  } catch {
    /* ignore */
  }
  return conversationId;
}

/** يحوّل جهات التواصل إلى حسابات طلاب جاهزة لقوائم المهمات والتقارير. */
export async function chatStudentsAsAccounts(account: Account): Promise<Account[]> {
  const peers = (await loadChatPeers(account)).students.filter((peer) => peer.chatAccountId);
  const accounts: Account[] = peers.map((peer) => ({
    id: peer.chatAccountId,
    type: "student",
    fullName: peer.fullName,
    username: peer.username ?? "",
    countryCode: "SA",
    phone: "",
    email: "",
    createdAt: Date.now(),
    status: "active",
    student: {
      track: "quran",
      tuhfaLastVerse: null,
      surahs: [],
      juz: [],
      level: "—",
      needsTeacher: false,
      teacherId: null,
      teacherAccountId: account.id,
      birthDate: null,
    },
  }));
  /* الطلاب الذين لم يفعّلوا الدخول بعد يبقون ظاهرين (بمعرّفهم السحابي). */
  try {
    const remote = await teacherStudentsAsAccounts();
    for (const student of remote) {
      if (accounts.some((item) => item.username === student.username)) continue;
      accounts.push(student);
    }
  } catch {
    /* الشبكة غير متاحة */
  }
  return accounts;
}
