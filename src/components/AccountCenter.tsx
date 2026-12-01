import { useCallback, useEffect, useState } from "react";
import { SectionCard, Badge, Icon, EmptyState } from "./dashboard/ui";
import StudentCard from "./StudentCard";
import AccountsPanel from "./AccountsPanel";
import { login, type Account } from "../lib/auth";
import {
  ROLE_LABELS,
  STATUS_LABELS,
  acceptInvite,
  acceptRelationship,
  activitySummary,
  adminRoleRequests,
  bootstrap,
  completeOAuthCallback,
  createInvite,
  decideRoleRequest,
  issueQr,
  linkByUsername,
  migrationReport,
  myRoleRequests,
  notificationRead,
  notificationsList,
  pendingRelationships,
  provisionProfileLogin,
  provisionStudentLogin,
  registerDevice,
  requestPasswordReset,
  requestRoleUpgrade,
  revokeDevice,
  revokeQr,
  revokeRelationship,
  saveStudent,
  setRelationshipPermissions,
  studentActivity,
  studentRelationships,
  transferStudent,
  updatePassword,
  type ActivitySummary,
  type AdminRoleRequest,
  type Bootstrap,
  type MigrationReport,
  type PendingInvite,
  type Relationship,
  type RoleRequest,
  type StudentActivity,
  type V2Notification,
  type V2Role,
  type V2Student,
} from "../lib/accountsV2";

const emptyStudent = {
  fullName: "",
  username: "",
  password: "",
  confirm: "",
  level: "",
  birthDate: "",
  contact: "",
  currentSurah: "",
  currentJuz: "",
  memorizedAmount: "",
  paragraph: "",
  photoUrl: "",
};

const emptyUpgrade = {
  role: "teacher" as "teacher" | "guardian",
  fullName: "",
  username: "",
  password: "",
  confirm: "",
  phone: "",
  birthDate: "",
  note: "",
};

export default function AccountCenter({ account }: { account: Account }) {
  const [data, setData] = useState<Bootstrap | null>(null);
  const [activity, setActivity] = useState<ActivitySummary | null>(null);
  const [report, setReport] = useState<MigrationReport | null>(null);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [newStudent, setNewStudent] = useState(emptyStudent);
  const [card, setCard] = useState<{ student: V2Student; token: string } | null>(null);
  const [loginTarget, setLoginTarget] = useState<V2Student | null>(null);
  const [studentPassword, setStudentPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [acceptCode, setAcceptCode] = useState("");
  const [legacy, setLegacy] = useState({ username: "", password: "" });
  const [newPassword, setNewPassword] = useState("");
  const [resetEmail, setResetEmail] = useState("");
  const [qrTarget, setQrTarget] = useState<V2Student | null>(null);
  const [qrFields, setQrFields] = useState({ name: true, photo: true, level: true, surah: true, juz: true });
  const [relTarget, setRelTarget] = useState<V2Student | null>(null);
  const [relationships, setRelationships] = useState<Relationship[]>([]);
  const [linkTarget, setLinkTarget] = useState<V2Student | null>(null);
  const [linkForm, setLinkForm] = useState({ account: "", role: "teacher" as "teacher" | "guardian" });
  const [transferTarget, setTransferTarget] = useState<V2Student | null>(null);
  const [transferEmail, setTransferEmail] = useState("");
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  /* طلبات الترقية والاعتماد والإشعارات */
  const [upgrade, setUpgrade] = useState(emptyUpgrade);
  const [myRequests, setMyRequests] = useState<RoleRequest[]>([]);
  const [adminRequests, setAdminRequests] = useState<AdminRoleRequest[]>([]);
  const [adminFilter, setAdminFilter] = useState<"pending" | "approved" | "rejected">("pending");
  const [decideNote, setDecideNote] = useState<Record<string, string>>({});
  const [notifs, setNotifs] = useState<V2Notification[]>([]);
  const [accountLogin, setAccountLogin] = useState({ username: "", password: "" });
  const [studentView, setStudentView] = useState<{ student: V2Student; activity: StudentActivity } | null>(null);
  const [studentInvite, setStudentInvite] = useState<{ student: V2Student; code: string } | null>(null);
  const [cvTarget, setCvTarget] = useState<V2Student | null>(null);

  const refresh = useCallback(async () => {
    try {
      const session = await completeOAuthCallback();
      const boot = session ?? (await bootstrap());
      setData(boot);
      if (boot) {
        setInvites(await pendingRelationships().catch(() => []));
        setActivity(await activitySummary().catch(() => null));
        setReport(await migrationReport().catch(() => null));
        setMyRequests(await myRoleRequests().catch(() => []));
        setNotifs(await notificationsList().catch(() => []));
        setAccountLogin((prev) => ({
          ...prev,
          username: prev.username || boot.profile.username || "",
        }));
        if (boot.roles.some((role) => role.role === "admin" && role.status === "active")) {
          setAdminRequests(await adminRoleRequests("pending").catch(() => []));
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذّر تحميل الحساب.");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, account.id]);

  async function run(label: string, task: () => Promise<unknown>) {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await task();
      const boot = await bootstrap().catch(() => null);
      setData(boot);
      setInvites(await pendingRelationships().catch(() => []));
      setActivity(await activitySummary().catch(() => null));
      setMyRequests(await myRoleRequests().catch(() => []));
      setNotifs(await notificationsList().catch(() => []));
      if (boot?.roles.some((role) => role.role === "admin" && role.status === "active")) {
        setAdminRequests(await adminRoleRequests(adminFilter).catch(() => []));
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy("");
    }
  }

  async function loadAdminRequests(status: "pending" | "approved" | "rejected") {
    setAdminFilter(status);
    setAdminRequests(await adminRoleRequests(status).catch(() => []));
  }

  async function showStudentActivity(student: V2Student) {
    try {
      setStudentView({ student, activity: await studentActivity(student.id) });
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function openRelationships(student: V2Student) {
    setRelTarget(student);
    setRelationships([]);
    setError("");
    try {
      setRelationships(await studentRelationships(student.id));
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function refreshRelationships(studentId: string) {
    setRelationships(await studentRelationships(studentId).catch(() => []));
  }

  const roles = (data?.roles ?? []).filter((role) => role.status === "active").map((role) => role.role as V2Role);
  const students = data?.students ?? [];
  const isAdmin = roles.includes("admin");
  const pendingRequest = myRequests.find((item) => item.status === "pending");

  if (!data) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <SectionCard title="الحساب" subtitle="التطبيق يعمل بدون تسجيل دخول">
        <p className="muted">
          أنت تستخدم ثمار الآن كزائر: كل الصفحات متاحة، وعند الحفظ أو الألغاز أو التحديات نطلب
          منك تسجيل الدخول لربط تغييراتك ونتائجك بحسابك. التسجيل بكتابة بياناتك كاملة
          (الاسم، تاريخ الميلاد، الهاتف، اسم المستخدم وكلمة المرور)، ويمكنك إضافة أكثر من
          حساب على هذا الجهاز والتبديل بينها.
        </p>
        {error ? <div className="alert" role="alert">{error}</div> : null}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          <button
            type="button"
            className="primary-button"
            onClick={() => {
              if (typeof window !== "undefined") {
                window.dispatchEvent(
                  new CustomEvent("thimar:require-auth", {
                    detail: { reason: "سجّل الدخول لحفظ تغييراتك وتقدّمك في حسابك." },
                  }),
                );
              }
            }}
          >
            تسجيل الدخول / إنشاء حساب
          </button>
        </div>
      </SectionCard>

      <AccountsPanel account={account} onChanged={refresh} />

      <SectionCard title="ربط الحساب القديم" subtitle="للعودة إلى حسابك السابق على هذا الجهاز">
        <h4>ربط الحساب القديم</h4>
        <p className="muted">
          الربط يتطلب اسم المستخدم وكلمة المرور القديمة. لا يتم الدمج لمجرد تطابق البريد.
        </p>
        <div className="settings-grid">
          <label>
            <span>اسم المستخدم القديم</span>
            <input value={legacy.username} onChange={(event) => setLegacy({ ...legacy, username: event.target.value })} />
          </label>
          <label>
            <span>كلمة المرور القديمة</span>
            <input
              type="password"
              value={legacy.password}
              onChange={(event) => setLegacy({ ...legacy, password: event.target.value })}
            />
          </label>
        </div>
        <button
          type="button"
          className="primary-button"
          disabled={Boolean(busy)}
          onClick={() =>
            void run("legacy", async () => {
              const result = await login(legacy.username, legacy.password, true);
              if (!result.account) throw new Error(result.message || "LOGIN_FAILED");
              window.dispatchEvent(
                new CustomEvent("thimar:switch-account", { detail: result.account }),
              );
              setLegacy({ username: "", password: "" });
              setNotice("تم الدخول بحسابك القديم مع الاحتفاظ بكل بياناتك.");
            })
          }
        >
          ربط الحساب
        </button>
      </SectionCard>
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
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
          {roles.length ? roles.map((role) => <Badge key={role} tone="info">{ROLE_LABELS[role]}</Badge>) : <span className="muted">لا توجد صفات بعد</span>}
        </div>
        <p className="muted" style={{ margin: 0 }}>
          الدخول باسم المستخدم وكلمة المرور. تُرقّى إلى معلم أو ولي أمر من البطاقة التالية
          بعد موافقة المسؤول، وتحتفظ بكل ملفاتك وبياناتك دون حذف.
        </p>
      </SectionCard>

      {!isAdmin && !roles.includes("teacher") && !roles.includes("guardian") ? (
        <SectionCard
          title="الترقية إلى معلم أو ولي أمر"
          subtitle="يرسل طلبك إلى المسؤول ويصلك الرد في الإشعارات"
        >
          {pendingRequest ? (
            <div className="alert" role="status">
              طلبك للترقية إلى {ROLE_LABELS[pendingRequest.role]} بانتظار موافقة المسؤول
              {pendingRequest.username ? ` — اسم المستخدم المقترح: @${pendingRequest.username}` : ""}.
            </div>
          ) : (
            <>
              <div className="settings-grid">
                <label>
                  <span>الصفة المطلوبة</span>
                  <select
                    value={upgrade.role}
                    onChange={(event) =>
                      setUpgrade({ ...upgrade, role: event.target.value as "teacher" | "guardian" })
                    }
                  >
                    <option value="teacher">معلم — متابعة الطلاب والتسميع</option>
                    <option value="guardian">ولي أمر — متابعة الأبناء</option>
                  </select>
                </label>
                <label>
                  <span>الاسم الكامل</span>
                  <input
                    value={upgrade.fullName}
                    onChange={(event) => setUpgrade({ ...upgrade, fullName: event.target.value })}
                  />
                </label>
                <label>
                  <span>اسم المستخدم (لاتيني)</span>
                  <input
                    dir="ltr"
                    value={upgrade.username}
                    onChange={(event) =>
                      setUpgrade({ ...upgrade, username: event.target.value.toLowerCase() })
                    }
                    placeholder="teacher_name"
                  />
                </label>
                <label>
                  <span>رقم الهاتف</span>
                  <input
                    value={upgrade.phone}
                    onChange={(event) => setUpgrade({ ...upgrade, phone: event.target.value })}
                    inputMode="tel"
                  />
                </label>
                <label>
                  <span>تاريخ الميلاد</span>
                  <input
                    type="date"
                    value={upgrade.birthDate}
                    onChange={(event) => setUpgrade({ ...upgrade, birthDate: event.target.value })}
                  />
                </label>
                <label>
                  <span>البريد الإلكتروني (من الحساب)</span>
                  <input dir="ltr" value={data.profile.email ?? ""} readOnly />
                </label>
                <label>
                  <span>كلمة المرور للدخول باسم المستخدم</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={upgrade.password}
                    onChange={(event) => setUpgrade({ ...upgrade, password: event.target.value })}
                  />
                </label>
                <label>
                  <span>تأكيد كلمة المرور</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={upgrade.confirm}
                    onChange={(event) => setUpgrade({ ...upgrade, confirm: event.target.value })}
                  />
                </label>
                <label>
                  <span>ملاحظة للمسؤول (اختياري)</span>
                  <input
                    value={upgrade.note}
                    onChange={(event) => setUpgrade({ ...upgrade, note: event.target.value })}
                  />
                </label>
              </div>
              <p className="muted" style={{ fontSize: 12 }}>
                تُرسل بياناتك كاملة إلى المسؤول: الاسم، البريد، الصورة، الهاتف، تاريخ الميلاد،
                واسم المستخدم. تُحفظ كلمة المرور في الدخول فقط (لا تُخزَّن في جداول التطبيق)،
                فتستطيع بعد الترقية الدخول باسم المستخدم وكلمة المرور أو بطريقة تسجيلك الأصلية.
                لا تُحذف أي بيانات أثناء الترقية.
              </p>
              <button
                type="button"
                className="primary-button"
                disabled={
                  Boolean(busy) ||
                  upgrade.fullName.trim().length < 3 ||
                  !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(upgrade.username) ||
                  upgrade.password.length < 8 ||
                  upgrade.password !== upgrade.confirm
                }
                onClick={() =>
                  void run("upgrade", async () => {
                    await provisionProfileLogin({
                      username: upgrade.username,
                      password: upgrade.password,
                    });
                    await requestRoleUpgrade({
                      role: upgrade.role,
                      fullName: upgrade.fullName.trim(),
                      username: upgrade.username,
                      phone: upgrade.phone || undefined,
                      birthDate: upgrade.birthDate || undefined,
                      note: upgrade.note || undefined,
                    });
                    setUpgrade(emptyUpgrade);
                    setNotice(
                      "أُرسل طلب الترقية إلى المسؤول، ويمكنك الآن الدخول باسم المستخدم وكلمة المرور. ستجد الرد في الإشعارات.",
                    );
                  })
                }
              >
                <Icon name="send" size={14} /> إرسال طلب الترقية
              </button>
            </>
          )}

          {myRequests.length > 0 ? (
            <div style={{ marginTop: 12 }}>
              <h4 style={{ marginBottom: 6 }}>طلباتي</h4>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {myRequests.map((request) => (
                  <div
                    key={request.id}
                    style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", fontSize: 13 }}
                  >
                    <span>
                      {ROLE_LABELS[request.role]} · @{request.username}
                    </span>
                    <Badge tone={request.status === "approved" ? "success" : request.status === "rejected" ? "danger" : "warning"}>
                      {requestStatusLabel(request.status)}
                    </Badge>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </SectionCard>
      ) : null}

      {notifs.length > 0 ? (
        <SectionCard title="الإشعارات" subtitle="نتيجة طلبات الترقية وتنبيهات الحساب">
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
        <SectionCard title="طلبات الترقية (مسؤول)" subtitle="راجع بيانات المستخدم كاملة ثم اعتمد أو ارفض">
          <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
            {(["pending", "approved", "rejected"] as const).map((status) => (
              <button
                key={status}
                type="button"
                className={adminFilter === status ? "primary-button" : "ghost-button"}
                onClick={() => void loadAdminRequests(status)}
              >
                {requestStatusLabel(status)}
              </button>
            ))}
          </div>
          {adminRequests.length === 0 ? (
            <EmptyState title="لا طلبات" body="لا توجد طلبات في هذه الحالة." />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {adminRequests.map((request) => (
                <div key={request.id} style={{ border: "1px solid var(--border)", borderRadius: 12, padding: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                    <strong>{request.fullName} — {ROLE_LABELS[request.role]}</strong>
                    <Badge tone={request.status === "approved" ? "success" : request.status === "rejected" ? "danger" : "warning"}>
                      {requestStatusLabel(request.status)}
                    </Badge>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 8, marginTop: 8 }}>
                    <Info label="اسم المستخدم" value={`@${request.username}`} />
                    <Info label="البريد" value={request.profile.email || "—"} />
                    <Info label="الهاتف" value={request.phone || request.profile.phone || "—"} />
                    <Info label="تاريخ الميلاد" value={request.birthDate || request.profile.birthDate || "—"} />
                    <Info label="الاسم الحالي" value={request.profile.displayName || "—"} />
                    <Info label="حالة الحساب" value={STATUS_LABELS[(request.profile.status as keyof typeof STATUS_LABELS) ?? "active"] ?? request.profile.status} />
                    <Info label="أنشئ في" value={formatDate(request.profile.createdAt)} />
                    <Info label="آخر ظهور" value={formatDate(request.profile.lastSeenAt)} />
                  </div>
                  {request.note ? <p className="muted" style={{ marginTop: 6 }}>ملاحظة الطالب: {request.note}</p> : null}
                  {request.status === "pending" ? (
                    <>
                      <label style={{ display: "block", marginTop: 8 }}>
                        <span>ملاحظة القرار (تظهر للمستخدم عند الرفض)</span>
                        <input
                          value={decideNote[request.id] ?? ""}
                          onChange={(event) =>
                            setDecideNote({ ...decideNote, [request.id]: event.target.value })
                          }
                        />
                      </label>
                      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                        <button
                          type="button"
                          className="primary-button"
                          disabled={Boolean(busy)}
                          onClick={() =>
                            void run("approve", async () => {
                              await decideRoleRequest(request.id, true, decideNote[request.id]);
                              setNotice(`تم اعتماد ${request.fullName} ${ROLE_LABELS[request.role]}.`);
                            })
                          }
                        >
                          موافقة
                        </button>
                        <button
                          type="button"
                          className="ghost-button"
                          disabled={Boolean(busy)}
                          onClick={() =>
                            void run("reject", async () => {
                              await decideRoleRequest(request.id, false, decideNote[request.id]);
                              setNotice("تم رفض الطلب وإبلاغ صاحبه.");
                            })
                          }
                        >
                          رفض
                        </button>
                      </div>
                    </>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      ) : null}

      <AccountsPanel account={account} onChanged={refresh} />

      {invites.length > 0 ? (
        <SectionCard title="طلبات ربط واردة" subtitle="لا تُفعَّل أي علاقة قبل موافقتك">
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {invites.map((invite) => (
              <div key={invite.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap", border: "1px solid var(--border)", borderRadius: 10, padding: 10 }}>
                <span style={{ fontSize: 13 }}>
                  {invite.studentName} · {invite.role === "teacher" ? "معلم" : "ولي أمر"}
                </span>
                <button
                  type="button"
                  className="primary-button"
                  disabled={Boolean(busy)}
                  onClick={() =>
                    void run("accept-rel", async () => {
                      await acceptRelationship(invite.id);
                      setNotice("تم قبول طلب الربط.");
                    })
                  }
                >
                  موافقة
                </button>
              </div>
            ))}
          </div>
        </SectionCard>
      ) : null}

      <SectionCard title="الطلاب والأبناء" subtitle="تُعرض سجلات الطلاب المرتبطين بحسابك فقط">
        {students.length === 0 ? (
          <EmptyState title="لا طلاب مرتبطون" body="أضف طالبًا أو اقبل دعوة ربط." />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {students.map((student) => (
              <div key={student.id} style={{ border: "1px solid var(--border)", borderRadius: 12, padding: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <div>
                    <strong>{student.fullName}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>
                      @{student.username} · {student.level || "بلا مستوى"} ·{" "}
                      {student.currentSurah ? `سورة ${student.currentSurah}` : "—"} ·{" "}
                      {student.currentJuz ? `الجزء ${student.currentJuz}` : "—"}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="ghost-button"
                      disabled={Boolean(busy)}
                      onClick={() => {
                        setQrTarget(student);
                        setQrFields({ name: true, photo: true, level: true, surah: true, juz: true });
                      }}
                    >
                      البطاقة وQR
                    </button>
                    <button type="button" className="ghost-button" disabled={Boolean(busy)} onClick={() => void openRelationships(student)}>
                      العلاقات
                    </button>
                    <button type="button" className="ghost-button" onClick={() => { setLinkTarget(student); setLinkForm({ account: "", role: "teacher" }); }}>
                      ربط بحساب
                    </button>
                    <button type="button" className="ghost-button" onClick={() => { setTransferTarget(student); setTransferEmail(""); }}>
                      نقل لمعلم
                    </button>
                    <button type="button" className="ghost-button" onClick={() => setLoginTarget(student)}>
                      دخول الطالب
                    </button>
                    <button type="button" className="ghost-button" onClick={() => void showStudentActivity(student)}>
                      نشاط الطالب
                    </button>
                    <button
                      type="button"
                      className="ghost-button"
                      disabled={Boolean(busy)}
                      onClick={() =>
                        void run("invite-student", async () => {
                          const invite = await createInvite("student_link", { studentId: student.id });
                          setStudentInvite({ student, code: invite.code });
                        })
                      }
                    >
                      دعوة الطالب
                    </button>
                    <button type="button" className="ghost-button" onClick={() => setCvTarget(student)}>
                      السيرة
                    </button>
                    <button
                      type="button"
                      className="ghost-button"
                      disabled={Boolean(busy)}
                      onClick={() => void run("revoke-qr", async () => {
                        await revokeQr(student.id);
                        setNotice("تم إلغاء رمز QR لهذا الطالب.");
                      })}
                    >
                      إلغاء QR
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <details style={{ marginTop: 12 }}>
          <summary style={{ cursor: "pointer", fontWeight: 700 }}>إضافة طالب</summary>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10 }}>
            {newStudent.photoUrl ? (
              <img
                src={newStudent.photoUrl}
                alt="صورة الطالب"
                style={{ width: 54, height: 54, borderRadius: "50%", objectFit: "cover" }}
              />
            ) : (
              <span
                style={{
                  width: 54, height: 54, borderRadius: "50%", display: "grid",
                  placeItems: "center", border: "1px dashed var(--border)", fontSize: 11,
                }}
                className="muted"
              >
                صورة
              </span>
            )}
            <label style={{ margin: 0 }}>
              <span>صورة الطالب (تُصغّر وتُحفظ مع بطاقته وQR)</span>
              <input
                type="file"
                accept="image/*"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  void resizeImage(file).then((value) =>
                    setNewStudent({ ...newStudent, photoUrl: value }),
                  );
                }}
              />
            </label>
          </div>
          <div className="settings-grid" style={{ marginTop: 10 }}>
            <label>
              <span>الاسم الكامل</span>
              <input value={newStudent.fullName} onChange={(event) => setNewStudent({ ...newStudent, fullName: event.target.value })} />
            </label>
            <label>
              <span>اسم المستخدم (لاتيني)</span>
              <input value={newStudent.username} onChange={(event) => setNewStudent({ ...newStudent, username: event.target.value.toLowerCase() })} />
            </label>
            <label>
              <span>كلمة مرور الطالب (اختياري — للدخول)</span>
              <input
                type="password"
                autoComplete="new-password"
                value={newStudent.password}
                onChange={(event) => setNewStudent({ ...newStudent, password: event.target.value })}
              />
            </label>
            <label>
              <span>تأكيد كلمة المرور</span>
              <input
                type="password"
                autoComplete="new-password"
                value={newStudent.confirm}
                onChange={(event) => setNewStudent({ ...newStudent, confirm: event.target.value })}
              />
            </label>
            <label>
              <span>المستوى</span>
              <input value={newStudent.level} onChange={(event) => setNewStudent({ ...newStudent, level: event.target.value })} />
            </label>
            <label>
              <span>تاريخ الميلاد</span>
              <input type="date" value={newStudent.birthDate} onChange={(event) => setNewStudent({ ...newStudent, birthDate: event.target.value })} />
            </label>
            <label>
              <span>وسيلة التواصل</span>
              <input value={newStudent.contact} onChange={(event) => setNewStudent({ ...newStudent, contact: event.target.value })} />
            </label>
            <label>
              <span>السورة الحالية</span>
              <input type="number" min={1} max={114} value={newStudent.currentSurah} onChange={(event) => setNewStudent({ ...newStudent, currentSurah: event.target.value })} />
            </label>
            <label>
              <span>الجزء الحالي</span>
              <input type="number" min={1} max={30} value={newStudent.currentJuz} onChange={(event) => setNewStudent({ ...newStudent, currentJuz: event.target.value })} />
            </label>
            <label>
              <span>مقدار الحفظ</span>
              <input value={newStudent.memorizedAmount} onChange={(event) => setNewStudent({ ...newStudent, memorizedAmount: event.target.value })} />
            </label>
            <label>
              <span>الفقرة</span>
              <input value={newStudent.paragraph} onChange={(event) => setNewStudent({ ...newStudent, paragraph: event.target.value })} />
            </label>
          </div>
          <button
            type="button"
            className="primary-button"
            disabled={Boolean(busy)}
            onClick={() =>
              void run("add-student", async () => {
                if (newStudent.password && newStudent.password.length < 8) {
                  throw new Error("WEAK_PASSWORD");
                }
                if (newStudent.password && newStudent.password !== newStudent.confirm) {
                  throw new Error("PASSWORD_MISMATCH");
                }
                const created = await saveStudent({
                  fullName: newStudent.fullName,
                  username: newStudent.username,
                  photoUrl: newStudent.photoUrl || undefined,
                  level: newStudent.level || undefined,
                  birthDate: newStudent.birthDate || undefined,
                  contact: newStudent.contact || undefined,
                  currentSurah: newStudent.currentSurah ? Number(newStudent.currentSurah) : undefined,
                  currentJuz: newStudent.currentJuz ? Number(newStudent.currentJuz) : undefined,
                  memorizedAmount: newStudent.memorizedAmount || undefined,
                  paragraph: newStudent.paragraph || undefined,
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
                    ? "تم إنشاء ملف الطالب وربطه بحسابك، ويمكنه الدخول باسم المستخدم وكلمة المرور."
                    : "تم إنشاء ملف الطالب وربطه بحسابك.",
                );
              })
            }
          >
            حفظ الطالب
          </button>
        </details>
      </SectionCard>

      <SectionCard title="الدعوات والربط" subtitle="رمز ربط خاص وموافقة الطرف المخوّل">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="ghost-button"
            disabled={Boolean(busy) || students.length === 0}
            onClick={() =>
              void run("invite", async () => {
                const invite = await createInvite("teacher_invite", { studentId: students[0]?.id, role: "teacher" });
                setInviteCode(invite.code);
              })
            }
          >
            إنشاء رمز ربط لمعلم
          </button>
          <button
            type="button"
            className="ghost-button"
            disabled={Boolean(busy)}
            onClick={() =>
              void run("invite-guardian", async () => {
                const invite = await createInvite("guardian_invite", { studentId: students[0]?.id, role: "guardian" });
                setInviteCode(invite.code);
              })
            }
          >
            إنشاء رمز ربط لولي أمر
          </button>
        </div>
        {inviteCode ? (
          <p style={{ marginTop: 8 }}>
            رمز الربط: <strong style={{ letterSpacing: 2 }}>{inviteCode}</strong> — صالح 7 أيام.
          </p>
        ) : null}
        <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
          <input
            placeholder="أدخل رمز ربط وصل إليك"
            value={acceptCode}
            onChange={(event) => setAcceptCode(event.target.value.toUpperCase())}
            style={{ flex: "1 1 200px" }}
          />
          <button
            type="button"
            className="primary-button"
            disabled={Boolean(busy) || acceptCode.trim().length < 4}
            onClick={() =>
              void run("accept", async () => {
                await acceptInvite(acceptCode.trim());
                setAcceptCode("");
                setNotice("تم قبول الدعوة وربط الطالب بحسابك.");
              })
            }
          >
            قبول الدعوة
          </button>
        </div>
      </SectionCard>

      <SectionCard title="نشاط الحساب" subtitle={`غير نشط بعد ${activity?.inactiveDays ?? 30} يومًا بلا ظهور`}>
        {activity ? (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10 }}>
              <Info label="الحالة" value={STATUS_LABELS[activity.status]} />
              <Info label="آخر تسجيل دخول" value={formatDate(activity.lastLoginAt)} />
              <Info label="آخر ظهور" value={formatDate(activity.lastSeenAt)} />
              <Info label="عدد مرات الدخول" value={String(activity.loginCount)} />
              <Info label="آخر نشاط تعليمي" value={formatDate(activity.lastActiveAt)} />
              <Info label="آخر تسميع" value={activity.lastTasmee ? formatDate(String(activity.lastTasmee.created_at ?? "")) : "—"} />
            </div>
            <h4 style={{ marginTop: 14 }}>الأجهزة والجلسات</h4>
            {activity.devices.length === 0 ? (
              <p className="muted">لا أجهزة مسجلة بعد.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {activity.devices.map((device) => (
                  <div key={device.deviceId} style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                    <span style={{ fontSize: 13 }}>
                      {device.platform} · {device.label?.slice(0, 40) || device.deviceId.slice(0, 12)}
                      {device.revokedAt ? " (ملغى)" : ""}
                    </span>
                    {!device.revokedAt ? (
                      <button
                        type="button"
                        className="ghost-button"
                        disabled={Boolean(busy)}
                        onClick={() => void run("device", async () => {
                          await revokeDevice(device.deviceId);
                          setNotice("تم إلغاء الجهاز.");
                        })}
                      >
                        إلغاء
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
            <button type="button" className="ghost-button" style={{ marginTop: 8 }} onClick={() => void run("device-add", registerDevice)}>
              تسجيل هذا الجهاز
            </button>
            <h4 style={{ marginTop: 14 }}>آخر الأحداث</h4>
            <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 13 }}>
              {activity.events.slice(0, 10).map((event, index) => (
                <li key={`${event.createdAt}-${index}`}>
                  {activityLabel(event.kind)} — {formatDate(event.createdAt)}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted">جارٍ التحميل…</p>
        )}
      </SectionCard>

      <SectionCard
        title="دخول باسم المستخدم"
        subtitle="اسم المستخدم وكلمة المرور هما وسيلة الدخول إلى حسابك"
      >
        <p className="muted" style={{ marginTop: 0 }}>
          اسم المستخدم الحالي: <strong dir="ltr">{data.profile.username ? `@${data.profile.username}` : "لم يُعيَّن بعد"}</strong>
          {" "}— عيّن اسمًا وكلمة مرور جديدين للدخول بهما من أي جهاز.
        </p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            dir="ltr"
            placeholder="اسم المستخدم (لاتيني)"
            value={accountLogin.username}
            onChange={(event) =>
              setAccountLogin({ ...accountLogin, username: event.target.value.toLowerCase() })
            }
            style={{ flex: "1 1 180px" }}
          />
          <input
            type="password"
            placeholder="كلمة المرور (8 أحرف على الأقل)"
            autoComplete="new-password"
            value={accountLogin.password}
            onChange={(event) => setAccountLogin({ ...accountLogin, password: event.target.value })}
            style={{ flex: "1 1 180px" }}
          />
          <button
            type="button"
            className="primary-button"
            disabled={
              Boolean(busy) ||
              accountLogin.password.length < 8 ||
              !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(accountLogin.username)
            }
            onClick={() =>
              void run("profile-provision", async () => {
                await provisionProfileLogin(accountLogin);
                setAccountLogin({ ...accountLogin, password: "" });
                setNotice("تم حفظ اسم المستخدم وكلمة المرور. يمكنك الدخول بهما من أي جهاز.");
              })
            }
          >
            حفظ اسم المستخدم
          </button>
        </div>
      </SectionCard>

      {studentView ? (
        <div className="modal-backdrop" onClick={() => setStudentView(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h3>نشاط {studentView.student.fullName}</h3>
            {studentView.activity.hasLogin ? (
              <>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10 }}>
                  <Info label="الحالة" value={STATUS_LABELS[studentView.activity.status]} />
                  <Info label="آخر تسجيل دخول" value={formatDate(studentView.activity.lastLoginAt)} />
                  <Info label="آخر ظهور" value={formatDate(studentView.activity.lastSeenAt)} />
                  <Info label="عدد مرات الدخول" value={String(studentView.activity.loginCount ?? 0)} />
                  <Info label="آخر نشاط تعليمي" value={formatDate(studentView.activity.lastProgressAt)} />
                </div>
                <p className="muted" style={{ marginTop: 8 }}>
                  دخول الطالب على التطبيق مؤكد من سجل الجلسات، والحالة محسوبة بفترة عدم النشاط.
                </p>
              </>
            ) : (
              <p className="alert alert-soft">
                لم يدخل {studentView.student.fullName} على التطبيق بعد. فعّل له اسم مستخدم وكلمة مرور
                من زر «دخول الطالب» ليدخل مثل بقية المستخدمين.
              </p>
            )}
            <div className="form-actions">
              <button type="button" className="ghost-button" onClick={() => setStudentView(null)}>
                إغلاق
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <SectionCard title="الأمان" subtitle="ربط وسائل الدخول وتغيير كلمة المرور">
        <p className="muted" style={{ marginTop: 0 }}>
          غيّر كلمة المرور من هنا، والحساب محمي باسم المستخدم وكلمة المرور فقط.
        </p>
        <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
          <input
            type="password"
            placeholder="كلمة مرور جديدة (8 أحرف على الأقل)"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            style={{ flex: "1 1 220px" }}
          />
          <button
            type="button"
            className="primary-button"
            disabled={Boolean(busy) || newPassword.length < 8}
            onClick={() =>
              void run("password", async () => {
                await updatePassword(newPassword);
                setNewPassword("");
                setNotice("تم تحديث كلمة المرور.");
              })
            }
          >
            تحديث كلمة المرور
          </button>
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
          <input
            type="email"
            placeholder="بريد استعادة كلمة المرور"
            value={resetEmail}
            onChange={(event) => setResetEmail(event.target.value)}
            style={{ flex: "1 1 220px" }}
          />
          <button
            type="button"
            className="ghost-button"
            disabled={Boolean(busy) || !resetEmail.includes("@")}
            onClick={() =>
              void run("reset", async () => {
                await requestPasswordReset(resetEmail);
                setResetEmail("");
                setNotice("إن كان البريد مسجلًا فسيصلك رابط إعادة تعيين كلمة المرور.");
              })
            }
          >
            إرسال رابط الاستعادة
          </button>
        </div>
      </SectionCard>

      {report ? (
        <SectionCard title="تقرير الترحيل" subtitle="للتحقق من سلامة البيانات القديمة">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 8, fontSize: 13 }}>
            <Info label="حسابات قديمة" value={String(report.legacyAccounts)} />
            <Info label="طلاب قديمون" value={String(report.legacyStudents)} />
            <Info label="معلمون" value={String(report.legacyTeachers)} />
            <Info label="أولياء أمور" value={String(report.legacyGuardians)} />
            <Info label="جلسات تسميع" value={String(report.legacyTasmeeSessions)} />
            <Info label="ملفات v2" value={String(report.profiles)} />
            <Info label="حسابات مرتبطة" value={String(report.linkedLegacy)} />
          </div>
        </SectionCard>
      ) : null}

      {studentInvite ? (
        <div className="modal-backdrop" onClick={() => setStudentInvite(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h3>دعوة {studentInvite.student.fullName}</h3>
            <p className="muted">
              أرسل هذا الرمز إلى الطالب (أو ولي أمره). يفتح التطبيق باسم مستخدمه ثم يقبل الدعوة
              من الإعدادات ← الحساب ← الدعوات، فيرتبط حسابه بحسابك كطالب أو ابن.
            </p>
            <p style={{ fontSize: 26, letterSpacing: 4, textAlign: "center", fontWeight: 800 }}>
              {studentInvite.code}
            </p>
            <div className="form-actions">
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  void navigator.clipboard?.writeText(studentInvite.code).then(
                    () => setNotice("تم نسخ رمز الدعوة."),
                    () => setNotice("انسخ الرمز يدويًا."),
                  );
                }}
              >
                نسخ الرمز
              </button>
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  const text = `دعوة من ثمار: رمز الربط ${studentInvite.code} — افتح التطبيق واقبل الدعوة من الإعدادات ← الحساب.`;
                  const share = (navigator as Navigator & { share?: (data: { text: string }) => Promise<void> }).share;
                  if (share) {
                    void share.call(navigator, { text }).catch(() => setNotice("انسخ الرمز يدويًا."));
                  } else {
                    void navigator.clipboard?.writeText(text);
                    setNotice("تم نسخ نص الدعوة.");
                  }
                }}
              >
                إرسال الدعوة
              </button>
              <button type="button" className="ghost-button" onClick={() => setStudentInvite(null)}>
                إغلاق
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {cvTarget ? (
        <div className="modal-backdrop" onClick={() => setCvTarget(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()} style={{ maxWidth: 520 }}>
            <h3>سيرة {cvTarget.fullName}</h3>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10 }}>
              <Info label="اسم المستخدم" value={cvTarget.username ? `@${cvTarget.username}` : "—"} />
              <Info label="المستوى" value={cvTarget.level || "—"} />
              <Info label="تاريخ الميلاد" value={cvTarget.birthDate || "—"} />
              <Info label="وسيلة التواصل" value={cvTarget.contact || "—"} />
              <Info label="السورة الحالية" value={cvTarget.currentSurah ? String(cvTarget.currentSurah) : "—"} />
              <Info label="الجزء الحالي" value={cvTarget.currentJuz ? String(cvTarget.currentJuz) : "—"} />
              <Info label="مقدار الحفظ" value={cvTarget.memorizedAmount || "—"} />
              <Info label="الفقرة" value={cvTarget.paragraph || "—"} />
              <Info label="بدء المتابعة" value={formatDate(cvTarget.startedAt)} />
              <Info label="آخر تقدّم" value={formatDate(cvTarget.lastProgressAt)} />
            </div>
            {cvTarget.photoUrl ? (
              <img
                src={cvTarget.photoUrl}
                alt={cvTarget.fullName}
                style={{ width: 96, height: 96, borderRadius: "50%", objectFit: "cover", marginTop: 12 }}
              />
            ) : null}
            <div className="form-actions">
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  setQrTarget(cvTarget);
                  setCvTarget(null);
                }}
              >
                البطاقة وQR
              </button>
              <button type="button" className="ghost-button" onClick={() => setCvTarget(null)}>
                إغلاق
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {qrTarget ? (
        <div className="modal-backdrop" onClick={() => setQrTarget(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()} style={{ maxWidth: 460 }}>
            <h3>بطاقة {qrTarget.fullName}</h3>
            <p className="muted">
              يظهر عند مسح الرمز ما تختاره فقط. الرمز عشوائي، ولا يحتوي كلمة المرور ولا البريد ولا أي بيانات شخصية.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
              {([
                ["name", "الاسم"],
                ["photo", "الصورة"],
                ["level", "المستوى"],
                ["surah", "السورة والجزء"],
                ["juz", "الجزء"],
              ] as const).map(([key, label]) => (
                <label key={key} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={qrFields[key]}
                    onChange={(event) => setQrFields({ ...qrFields, [key]: event.target.checked })}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <div className="form-actions">
              <button
                type="button"
                className="primary-button"
                disabled={Boolean(busy)}
                onClick={() =>
                  void run("card", async () => {
                    const { token } = await issueQr(qrTarget.id, qrFields);
                    setCard({ student: qrTarget, token });
                    setQrTarget(null);
                  })
                }
              >
                إصدار رمز جديد وعرض البطاقة
              </button>
              <button type="button" className="ghost-button" onClick={() => setQrTarget(null)}>
                إغلاق
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {relTarget ? (
        <div className="modal-backdrop" onClick={() => setRelTarget(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()} style={{ maxWidth: 520 }}>
            <h3>علاقات {relTarget.fullName}</h3>
            {relationships.length === 0 ? (
              <p className="muted">لا علاقات مسجلة.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {relationships.map((rel) => (
                  <div key={rel.id} style={{ border: "1px solid var(--border)", borderRadius: 10, padding: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                      <strong>{rel.name}</strong>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {rel.role === "teacher" ? "معلم" : "ولي أمر"} · {relationshipStatus(rel.status)}
                      </span>
                    </div>
                    {rel.status === "active" && rel.role === "guardian" ? (
                      <div style={{ display: "flex", gap: 10, fontSize: 12, marginTop: 6, flexWrap: "wrap" }}>
                        <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
                          <input
                            type="checkbox"
                            checked={rel.permissions?.view_progress !== false}
                            disabled={Boolean(busy)}
                            onChange={(event) =>
                              void run("perm", async () => {
                                await setRelationshipPermissions(rel.id, {
                                  view_progress: event.target.checked,
                                  edit_progress: rel.permissions?.edit_progress === true,
                                });
                                await refreshRelationships(relTarget.id);
                              })
                            }
                          />
                          <span>رؤية التقدم</span>
                        </label>
                        <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
                          <input
                            type="checkbox"
                            checked={rel.permissions?.edit_progress === true}
                            disabled={Boolean(busy)}
                            onChange={(event) =>
                              void run("perm", async () => {
                                await setRelationshipPermissions(rel.id, {
                                  view_progress: rel.permissions?.view_progress !== false,
                                  edit_progress: event.target.checked,
                                });
                                await refreshRelationships(relTarget.id);
                              })
                            }
                          />
                          <span>تعديل التقدم</span>
                        </label>
                      </div>
                    ) : null}
                    <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="ghost-button"
                        disabled={Boolean(busy) || (rel.status !== "active" && rel.status !== "invited")}
                        onClick={() =>
                          void run("revoke-rel", async () => {
                            await revokeRelationship(rel.id);
                            await refreshRelationships(relTarget.id);
                            setNotice("تم إلغاء العلاقة دون حذف سجل الطالب.");
                          })
                        }
                      >
                        إلغاء العلاقة
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="form-actions">
              <button type="button" className="ghost-button" onClick={() => setRelTarget(null)}>
                إغلاق
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {linkTarget ? (
        <div className="modal-backdrop" onClick={() => setLinkTarget(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h3>ربط {linkTarget.fullName} بحساب</h3>
            <p className="muted">أدخل بريد الحساب أو اسم معرّفه لإرسال طلب ربط ينتظر موافقة صاحب الحساب.</p>
            <label>
              <span>بريد الحساب</span>
              <input value={linkForm.account} onChange={(event) => setLinkForm({ ...linkForm, account: event.target.value })} />
            </label>
            <label>
              <span>الصفة</span>
              <select value={linkForm.role} onChange={(event) => setLinkForm({ ...linkForm, role: event.target.value as "teacher" | "guardian" })}>
                <option value="teacher">معلم</option>
                <option value="guardian">ولي أمر</option>
              </select>
            </label>
            <div className="form-actions">
              <button
                type="button"
                className="primary-button"
                disabled={Boolean(busy) || !linkForm.account.trim()}
                onClick={() =>
                  void run("link", async () => {
                    const result = await linkByUsername(linkTarget.id, linkForm.account.trim(), linkForm.role);
                    setNotice(result.status === "active" ? "تم الربط." : "تم إرسال طلب الربط بانتظار الموافقة.");
                    setLinkTarget(null);
                  })
                }
              >
                إرسال طلب الربط
              </button>
              <button type="button" className="ghost-button" onClick={() => setLinkTarget(null)}>
                إغلاق
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {transferTarget ? (
        <div className="modal-backdrop" onClick={() => setTransferTarget(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h3>نقل {transferTarget.fullName} إلى معلم آخر</h3>
            <p className="muted">تُغلق علاقتك الحالية وتُفتح علاقة جديدة، ويبقى سجل الطالب وتقدمه كما هو.</p>
            <label>
              <span>بريد المعلم الجديد</span>
              <input value={transferEmail} onChange={(event) => setTransferEmail(event.target.value)} />
            </label>
            <div className="form-actions">
              <button
                type="button"
                className="primary-button"
                disabled={Boolean(busy) || !transferEmail.includes("@")}
                onClick={() =>
                  void run("transfer", async () => {
                    await transferStudent(transferTarget.id, null, transferEmail.trim());
                    setNotice("تم نقل الطالب مع حفظ سجله.");
                    setTransferTarget(null);
                  })
                }
              >
                تنفيذ النقل
              </button>
              <button type="button" className="ghost-button" onClick={() => setTransferTarget(null)}>
                إغلاق
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {card ? (
        <div className="modal-backdrop" onClick={() => setCard(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()} style={{ maxWidth: 420 }}>
            <StudentCard student={card.student} token={card.token} onClose={() => setCard(null)} />
          </div>
        </div>
      ) : null}

      {loginTarget ? (
        <div className="modal-backdrop" onClick={() => setLoginTarget(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h3>دخول الطالب المستقل</h3>
            <p className="muted">
              عيّن كلمة مرور لدخول <strong>{loginTarget.fullName}</strong> باسم المستخدم{" "}
              <strong>@{loginTarget.username}</strong>. لا تُخزَّن كلمة المرور في جداول التطبيق، ولا يستطيع
              ولي الأمر أو المعلم معرفتها بعد الحفظ.
            </p>
            <label>
              <span>كلمة مرور الطالب</span>
              <input
                type="password"
                value={studentPassword}
                onChange={(event) => setStudentPassword(event.target.value)}
                autoComplete="new-password"
              />
            </label>
            <div className="form-actions">
              <button
                type="button"
                className="primary-button"
                disabled={studentPassword.length < 8 || Boolean(busy)}
                onClick={() =>
                  void run("student-login", async () => {
                    await provisionStudentLogin({
                      studentId: loginTarget.id,
                      username: loginTarget.username,
                      password: studentPassword,
                    });
                    setStudentPassword("");
                    setLoginTarget(null);
                    setNotice("تم تفعيل دخول الطالب باسم المستخدم.");
                  })
                }
              >
                تفعيل الدخول
              </button>
              <button type="button" className="ghost-button" onClick={() => setLoginTarget(null)}>
                إغلاق
              </button>
            </div>
          </div>
        </div>
      ) : null}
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

function relationshipStatus(status: Relationship["status"]): string {
  if (status === "active") return "نشطة";
  if (status === "pending" || status === "invited") return "بانتظار الموافقة";
  if (status === "revoked") return "ملغاة";
  return "مرفوضة";
}

function requestStatusLabel(status: RoleRequest["status"]): string {
  if (status === "pending") return "بانتظار الموافقة";
  if (status === "approved") return "تمت الموافقة";
  if (status === "rejected") return "مرفوض";
  return "ملغى";
}

/** يصغّر الصورة إلى 320px ويحفظها JPEG خفيفة في بطاقة الطالب. */
function resizeImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("IMAGE_READ_FAILED"));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error("IMAGE_READ_FAILED"));
      image.onload = () => {
        const size = 320;
        const scale = Math.min(1, size / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext("2d");
        if (!context) {
          reject(new Error("IMAGE_READ_FAILED"));
          return;
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      image.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

function activityLabel(kind: string): string {
  const labels: Record<string, string> = {
    login: "تسجيل دخول",
    logout: "تسجيل خروج",
    device_added: "جهاز جديد",
    role_added: "إضافة صفة",
    student_created: "إنشاء طالب",
    student_updated: "تحديث بيانات طالب",
    relationship_linked: "ربط علاقة",
    relationship_revoked: "إلغاء علاقة",
    student_transferred: "نقل طالب",
    qr_issued: "إصدار QR",
    qr_revoked: "إلغاء QR",
    progress_recorded: "تسجيل تقدم",
    invitation_created: "إنشاء دعوة",
    invitation_accepted: "قبول دعوة",
    legacy_linked: "ربط حساب قديم",
    role_requested: "طلب ترقية",
    role_approved: "اعتماد ترقية",
    role_rejected: "رفض ترقية",
    username_login: "دخول باسم المستخدم",
  };
  return labels[kind] ?? kind;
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
    ALREADY_LINKED: "هذا الحساب مرتبط بحساب قديم بالفعل.",
    LEGACY_ALREADY_CLAIMED: "هذا الحساب القديم مرتبط بمستخدم آخر.",
    CODE_EXPIRED: "انتهت صلاحية رمز الربط.",
    CODE_USED: "تم استخدام رمز الربط.",
    CODE_NOT_FOUND: "رمز الربط غير صحيح.",
    OWN_INVITE: "لا يمكنك قبول دعوتك.",
    ACCOUNT_NOT_FOUND: "لا يوجد حساب مطابق.",
    SESSION_MISSING: "جلسة هذا الحساب منتهية؛ أعد تسجيل الدخول.",
    PROVISION_FAILED: "تعذّر تفعيل دخول الطالب.",
    INVALID_ROLE: "الصفة المطلوبة غير صحيحة.",
    NAME_REQUIRED: "اكتب الاسم الكامل (3 أحرف على الأقل).",
    ROLE_ALREADY_ACTIVE: "هذه الصفة مفعّلة لديك بالفعل.",
    REQUEST_NOT_FOUND: "طلب الترقية غير موجود.",
    REQUEST_ALREADY_DECIDED: "تم اتخاذ القرار في هذا الطلب مسبقًا.",
    AUTH_UPDATE_FAILED: "تعذّر حفظ كلمة المرور. أعد المحاولة.",
    WEAK_PASSWORD: "كلمة المرور 8 أحرف على الأقل.",
  };
  return map[raw] ?? raw;
}
