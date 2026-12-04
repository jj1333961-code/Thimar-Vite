import { useCallback, useEffect, useState } from "react";
import { SectionCard, Badge, EmptyState } from "./dashboard/ui";
import PasswordInput from "./PasswordInput";
import AccountsPanel from "./AccountsPanel";
import type { Account } from "../lib/auth";
import {
  ROLE_LABELS,
  STATUS_LABELS,
  adminRoleRequests,
  bootstrap,
  notificationRead,
  notificationsList,
  provisionStudentLogin,
  saveStudent,
  studentActivity,
  upgradeRoleSelfService,
  type AdminRoleRequest,
  type Bootstrap,
  type StudentActivity,
  type V2Role,
  type V2Student,
} from "../lib/accountsV2";
import { loadChatPeers, openPeerChat, type ChatPeer } from "../lib/chatPeers";
import { showFloatingToast } from "../lib/floatingToast";

const emptyStudent = {
  fullName: "",
  username: "",
  password: "",
  confirm: "",
  birthDate: "",
};

export default function AccountCenter({ account }: { account: Account }) {
  const [data, setData] = useState<Bootstrap | null>(null);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [adminRequests, setAdminRequests] = useState<AdminRoleRequest[]>([]);
  const [openRequest, setOpenRequest] = useState<string | null>(null);
  const [notifs, setNotifs] = useState<Awaited<ReturnType<typeof notificationsList>>>([]);
  const [newStudent, setNewStudent] = useState(emptyStudent);
  const [activity, setActivity] = useState<Record<string, StudentActivity>>({});
  const [peers, setPeers] = useState<ChatPeer[]>([]);

  const refresh = useCallback(async () => {
    try {
      const boot = await bootstrap();
      setData(boot);
      if (boot) {
        setNotifs(await notificationsList().catch(() => []));
        if (boot.roles.some((role) => role.role === "admin" && role.status === "active")) {
          setAdminRequests(await adminRoleRequests("").catch(() => []));
        }
      }
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, account.id]);

  /* نشاط الطلاب حقيقي: يُقرأ من الخادم (دخول الطالب واستخدامه للتطبيق). */
  useEffect(() => {
    const list = data?.students ?? [];
    if (!list.length) {
      setActivity({});
      return;
    }
    let alive = true;
    void Promise.all(
      list.map(async (student) => {
        const state = await studentActivity(student.id).catch(() => null);
        return [student.id, state] as const;
      }),
    ).then((entries) => {
      if (!alive) return;
      const next: Record<string, StudentActivity> = {};
      entries.forEach(([id, state]) => {
        if (state) next[id] = state;
      });
      setActivity(next);
    });
    return () => {
      alive = false;
    };
  }, [data]);

  async function run(label: string, task: () => Promise<unknown>) {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await task();
      await refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy("");
    }
  }

  const roles = (data?.roles ?? []).filter((role) => role.status === "active").map((role) => role.role as V2Role);
  const students = data?.students ?? [];
  const isAdmin = roles.includes("admin");
  const isTeacher = roles.includes("teacher");

  /* جهات المحادثة: معرّفات حسابات طلاب هذا المعلم على الخادم. */
  useEffect(() => {
    if (!isTeacher) {
      setPeers([]);
      return;
    }
    let alive = true;
    void loadChatPeers(account).then((list) => {
      if (alive) setPeers(list.students);
    });
    return () => {
      alive = false;
    };
  }, [account, data, isTeacher]);

  /**
   * ترقية ذاتية إلى معلم: تُمنح الصفة فورًا ويصل المسؤول إشعار بالبيانات فقط.
   * تعمل حتى للحساب المسؤول، وإن نقصت المعلومات تظهر رسالة عائمة فوق الشاشة.
   */
  async function upgradeToTeacher() {
    const username = (data?.profile.username ?? "").trim();
    const fullName = (data?.profile.displayName ?? "").trim();
    const phone = (data?.profile.phone ?? "").trim();
    if (!username || fullName.length < 3) {
      showFloatingToast("معلومات ناقصة: اكتب الاسم الكامل واسم المستخدم في الحساب ثم أعد الترقية.", "error");
      return;
    }
    if (phone.replace(/\D/g, "").length < 7) {
      showFloatingToast("معلومات ناقصة: أضف رقم الهاتف في صفحة الحساب ثم أعد الترقية إلى معلم.", "error");
      return;
    }
    setBusy("upgrade");
    try {
      await upgradeRoleSelfService({
        role: "teacher",
        fullName,
        username,
        phone,
        birthDate: data?.profile.birthDate ?? undefined,
        note: "ترقية ذاتية إلى معلم",
      });
      showFloatingToast("تمت ترقية حسابك إلى معلم.", "success");
      await refresh();
    } catch (cause) {
      showFloatingToast(
        /phone|هاتف|birth|ميلاد/i.test(String(cause))
          ? "معلومات ناقصة: أكمل الهاتف وتاريخ الميلاد ثم أعد الترقية إلى معلم."
          : "تعذّرت الترقية. أعد المحاولة.",
        "error",
      );
    } finally {
      setBusy("");
    }
  }

  if (!data) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {error ? <div className="alert" role="alert">{error}</div> : null}
        <AccountsPanel account={account} onChanged={refresh} />
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {error ? <div className="alert" role="alert">{error}</div> : null}
      {notice ? <div className="alert" role="status">{notice}</div> : null}

      <SectionCard
        title="الحساب الحالي"
        subtitle={`${data.profile.displayName}${data.profile.email ? ` — ${data.profile.email}` : ""}`}
        action={<Badge tone={data.profile.status === "active" ? "success" : "warning"}>{STATUS_LABELS[data.profile.status]}</Badge>}
      >
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {roles.length ? roles.map((role) => <Badge key={role} tone="info">{ROLE_LABELS[role]}</Badge>) : <span className="muted">لا توجد صفات بعد</span>}
        </div>
      </SectionCard>

      {!isTeacher ? (
        <SectionCard
          title="الترقية إلى معلم"
          subtitle="تُمنح صفة المعلم فورًا — ويعمل ذلك أيضًا للحساب المسؤول"
        >
          <p className="muted" style={{ marginTop: 0 }}>
            رقّي حسابك إلى معلم ليظهر لك التسميع وطلابك، ويصل المسؤول إشعار بالبيانات فقط
            دون موافقة أو رفض.
          </p>
          <div className="form-actions">
            <button
              type="button"
              className="primary-button"
              disabled={Boolean(busy)}
              onClick={() => void upgradeToTeacher()}
            >
              ترقية حسابي إلى معلم
            </button>
          </div>
        </SectionCard>
      ) : null}

      {notifs.length > 0 ? (
        <SectionCard title="الإشعارات" subtitle="تنبيهات الحساب والترقيات">
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {notifs.slice(0, 8).map((item) => (
              <div
                key={item.id}
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  padding: 10,
                  background: item.read ? "transparent" : "var(--surface-2, rgba(0,0,0,0.03))",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <strong style={{ fontSize: 13 }}>{item.title}</strong>
                  <span className="muted" style={{ fontSize: 11 }}>{formatDate(item.createdAt)}</span>
                </div>
                {item.body ? <p style={{ margin: "4px 0", fontSize: 13 }}>{item.body}</p> : null}
                {!item.read ? (
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={Boolean(busy)}
                    onClick={() =>
                      void run("notif", async () => {
                        await notificationRead(item.id);
                      })
                    }
                  >
                    تعليم كمقروء
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </SectionCard>
      ) : null}

      {isAdmin ? (
        <SectionCard
          title="ترقيات المعلمين (مسؤول)"
          subtitle="إشعار فقط: لا موافقة ولا رفض — اعرض بيانات من رقّى حسابه"
        >
          {adminRequests.length === 0 ? (
            <EmptyState title="لا ترقيات بعد" body="يظهر هنا كل حساب رقّى نفسه إلى معلم." />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {adminRequests.map((request) => (
                <div key={request.id} style={{ border: "1px solid var(--border)", borderRadius: 12, padding: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                    <strong>{request.fullName}</strong>
                    <Badge tone="success">{ROLE_LABELS[request.role]}</Badge>
                  </div>
                  <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                    @{request.username} · {formatDate(request.decidedAt ?? request.createdAt)}
                  </div>
                  <button
                    type="button"
                    className="ghost-button"
                    style={{ marginTop: 8 }}
                    onClick={() => setOpenRequest(openRequest === request.id ? null : request.id)}
                  >
                    {openRequest === request.id ? "إخفاء البيانات" : "عرض البيانات"}
                  </button>
                  {openRequest === request.id ? (
                    <div style={{ marginTop: 8 }}>
                      {request.profile.avatarUrl ? (
                        <img
                          src={request.profile.avatarUrl}
                          alt={request.fullName}
                          style={{ width: 64, height: 64, borderRadius: "50%", objectFit: "cover", marginBottom: 8 }}
                        />
                      ) : null}
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 8 }}>
                        <Info label="الاسم" value={request.fullName} />
                        <Info label="الصفة" value={ROLE_LABELS[request.role]} />
                        <Info label="اسم المستخدم" value={`@${request.username}`} />
                        <Info label="البريد" value={request.profile.email || "—"} />
                        <Info label="الهاتف" value={request.phone || request.profile.phone || "—"} />
                        <Info label="تاريخ الميلاد" value={request.birthDate || request.profile.birthDate || "—"} />
                        <Info label="أنشئ في" value={formatDate(request.profile.createdAt)} />
                      </div>
                      {request.note ? <p className="muted" style={{ marginTop: 6 }}>ملاحظة: {request.note}</p> : null}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      ) : null}

      <AccountsPanel account={account} onChanged={refresh} />

      {isTeacher || isAdmin ? (
        <SectionCard title="الطلاب" subtitle="حالة كل طالب حقيقية وتلقائية من دخوله البرنامج">
          {students.length === 0 ? (
            <EmptyState title="لا طلاب بعد" body="أضف أول طالب من النموذج أدناه." />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {students.map((student) => {
                const peer = peers.find((item) => item.username === student.username);
                return (
                  <StudentRow
                    key={student.id}
                    student={student}
                    activity={activity[student.id]}
                    peer={peer}
                    onMessage={peer ? () => openPeerChat(account, peer) : undefined}
                  />
                );
              })}
            </div>
          )}

          <details className="account-disclosure" style={{ marginTop: 14 }}>
            <summary>
              <span>إضافة طالب</span>
              <span className="account-disclosure-arrow" aria-hidden="true">▾</span>
            </summary>
            <div className="settings-grid" style={{ marginTop: 10 }}>
              <label>
                <span>اسم الطالب</span>
                <input value={newStudent.fullName} onChange={(event) => setNewStudent({ ...newStudent, fullName: event.target.value })} />
              </label>
              <label>
                <span>اسم المستخدم (لاتيني)</span>
                <input dir="ltr" value={newStudent.username} onChange={(event) => setNewStudent({ ...newStudent, username: event.target.value.toLowerCase() })} />
              </label>
              <label>
                <span>كلمة مرور الطالب (للدخول)</span>
                <PasswordInput autoComplete="new-password" value={newStudent.password} onChange={(password) => setNewStudent({ ...newStudent, password })} />
              </label>
              <label>
                <span>تأكيد كلمة المرور</span>
                <PasswordInput autoComplete="new-password" value={newStudent.confirm} onChange={(confirm) => setNewStudent({ ...newStudent, confirm })} />
              </label>
              <label>
                <span>تاريخ الميلاد (اختياري)</span>
                <input type="date" value={newStudent.birthDate} onChange={(event) => setNewStudent({ ...newStudent, birthDate: event.target.value })} />
              </label>
            </div>
            <button
              type="button"
              className="primary-button"
              style={{ marginTop: 10 }}
              disabled={
                Boolean(busy) ||
                newStudent.fullName.trim().length < 3 ||
                !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(newStudent.username) ||
                (Boolean(newStudent.password) &&
                  (newStudent.password.length < 8 || newStudent.password !== newStudent.confirm))
              }
              onClick={() =>
                void run("add-student", async () => {
                  const created = await saveStudent({
                    fullName: newStudent.fullName.trim(),
                    username: newStudent.username,
                    birthDate: newStudent.birthDate || undefined,
                  });
                  if (newStudent.password) {
                    await provisionStudentLogin({
                      studentId: created.student.id,
                      username: created.student.username || newStudent.username,
                      password: newStudent.password,
                    });
                  }
                  setNewStudent(emptyStudent);
                  setNotice(
                    newStudent.password
                      ? "تم إضافة الطالب وربطه بحسابك، ويمكنه الدخول باسم المستخدم وكلمة المرور."
                      : "تم إضافة الطالب وربطه بحسابك.",
                  );
                })
              }
            >
              إضافة الطالب
            </button>
          </details>
        </SectionCard>
      ) : null}
    </div>
  );
}

function StudentRow({
  student,
  activity,
  peer,
  onMessage,
}: {
  student: V2Student;
  activity?: StudentActivity;
  peer?: ChatPeer;
  onMessage?: () => void;
}) {
  const entered = Boolean(activity?.hasLogin);
  const last = activity?.lastSeenAt ?? activity?.lastLoginAt ?? activity?.lastActiveAt ?? null;
  return (
    <div style={{ border: "1px solid var(--border)", borderRadius: 12, padding: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <div>
          <strong>{student.fullName}</strong>
          <div className="muted" style={{ fontSize: 12 }}>@{student.username}</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <Badge tone={entered ? "success" : "neutral"}>{entered ? "دخل البرنامج" : "لم يدخل بعد"}</Badge>
          <span className="muted" style={{ fontSize: 11 }}>
            {last ? `آخر ظهور: ${formatDate(last)}` : "لا نشاط بعد"}
          </span>
          <button
            type="button"
            className="ghost-button mini"
            disabled={!onMessage || !peer?.chatAccountId}
            title={onMessage ? "محادثة مباشرة مع الطالب" : "تظهر المراسلة بعد أول دخول للطالب"}
            onClick={onMessage}
          >
            مراسلة
          </button>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 6, marginTop: 8 }}>
        <Info label="اسم المستخدم" value={`@${student.username}`} />
        <Info label="تاريخ الميلاد" value={student.birthDate || "—"} />
        <Info label="المستوى" value={student.level || "—"} />
        <Info
          label="عدد مرات الدخول"
          value={activity?.loginCount ? String(activity.loginCount) : entered ? "—" : "0"}
        />
      </div>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ background: "var(--surface-2, rgba(0,0,0,0.03))", borderRadius: 10, padding: "8px 10px" }}>
      <div className="muted" style={{ fontSize: 11 }}>{label}</div>
      <strong style={{ fontSize: 13 }}>{value}</strong>
    </div>
  );
}


function formatDate(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("ar", { dateStyle: "medium", timeStyle: "short" });
}

function errorMessage(cause: unknown): string {
  const raw = cause instanceof Error ? cause.message : String(cause);
  const map: Record<string, string> = {
    UNAUTHENTICATED: "تحتاج تسجيل الدخول أولًا.",
    FORBIDDEN: "لا تملك صلاحية على هذا الطالب.",
    ROLE_REQUIRED: "فعّل الصفة المطلوبة أولًا.",
    USERNAME_TAKEN: "اسم المستخدم مستخدم بالفعل.",
    INVALID_USERNAME: "اسم المستخدم يجب أن يكون لاتينيًا 3–32 حرفًا.",
    INVALID_CREDENTIALS: "اسم المستخدم أو كلمة المرور غير صحيحة.",
    SESSION_MISSING: "جلسة هذا الحساب منتهية؛ أعد تسجيل الدخول.",
    PROVISION_FAILED: "تعذّر تفعيل دخول الطالب.",
    INVALID_ROLE: "الصفة المطلوبة غير صحيحة.",
    NAME_REQUIRED: "اكتب الاسم الكامل (3 أحرف على الأقل).",
    ROLE_ALREADY_ACTIVE: "هذه الصفة مفعّلة لديك بالفعل.",
    WEAK_PASSWORD: "كلمة المرور 8 أحرف على الأقل.",
    AUTH_UPDATE_FAILED: "تعذّر حفظ كلمة المرور. أعد المحاولة.",
    INVALID_PHONE: "اختر الدولة واضبط رقم الهاتف بعدد أرقامها.",
  };
  return map[raw] ?? raw;
}
