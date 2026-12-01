import { useCallback, useEffect, useState } from "react";
import { SectionCard, Badge, Icon, EmptyState } from "./dashboard/ui";
import StudentCard from "./StudentCard";
import type { Account } from "../lib/auth";
import {
  ROLE_LABELS,
  STATUS_LABELS,
  acceptInvite,
  acceptRelationship,
  activeSavedAccount,
  activitySummary,
  addRole,
  bootstrap,
  beginOAuth,
  claimLegacyAccount,
  completeOAuthCallback,
  createInvite,
  exchangeLegacySession,
  issueQr,
  linkByUsername,
  migrationReport,
  pendingRelationships,
  requestPasswordReset,
  revokeRelationship,
  setRelationshipPermissions,
  studentRelationships,
  transferStudent,
  provisionStudentLogin,
  registerDevice,
  revokeDevice,
  revokeQr,
  saveStudent,
  savedAccounts,
  signOutAccount,
  signOutAll,
  switchToAccount,
  updatePassword,
  type ActivitySummary,
  type Bootstrap,
  type MigrationReport,
  type PendingInvite,
  type Relationship,
  type SavedAccount,
  type V2Role,
  type V2Student,
} from "../lib/accountsV2";

const emptyStudent = {
  fullName: "",
  username: "",
  level: "",
  birthDate: "",
  contact: "",
  currentSurah: "",
  currentJuz: "",
  memorizedAmount: "",
  paragraph: "",
};

export default function AccountCenter({ account }: { account: Account }) {
  const [data, setData] = useState<Bootstrap | null>(null);
  const [accounts, setAccounts] = useState<SavedAccount[]>(savedAccounts());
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

  const refresh = useCallback(async () => {
    try {
      const session = await completeOAuthCallback();
      const boot = session ?? (await bootstrap());
      setData(boot);
      setAccounts(savedAccounts());
      if (boot) {
        setInvites(await pendingRelationships().catch(() => []));
        setActivity(await activitySummary().catch(() => null));
        setReport(await migrationReport().catch(() => null));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذّر تحميل الحساب.");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function run(label: string, task: () => Promise<unknown>) {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await task();
      setAccounts(savedAccounts());
      setData(await bootstrap().catch(() => null));
      setInvites(await pendingRelationships().catch(() => []));
      setActivity(await activitySummary().catch(() => null));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy("");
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
  const current = activeSavedAccount();

  if (!data) {
    return (
      <SectionCard title="الحساب" subtitle="نظام الحسابات الجديد (Supabase Auth)">
        <p className="muted">
          لم يُسجَّل دخول بنظام الحسابات الجديد على هذا الجهاز بعد. يمكنك إنشاء حساب أو الدخول
          بـGoogle/Facebook/البريد من صفحة الدخول، أو ربط حسابك الحالي <strong>@{account.username}</strong> بعد
          إثبات كلمة المرور.
        </p>
        {error ? <div className="alert" role="alert">{error}</div> : null}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          <button type="button" className="primary-button" onClick={() => void run("google", () => beginOAuth("google"))}>
            الدخول بـGoogle
          </button>
          <button type="button" className="ghost-button" onClick={() => void run("facebook", () => beginOAuth("facebook"))}>
            الدخول بـFacebook
          </button>
        </div>

        <hr style={{ opacity: 0.2, margin: "16px 0" }} />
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
              await claimLegacyAccount(legacy.username, legacy.password);
              setNotice("تم ربط الحساب القديم دون تغيير معرّفاته أو حذف بياناته.");
              setLegacy({ username: "", password: "" });
            })
          }
        >
          ربط الحساب
        </button>
      </SectionCard>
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
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {(["teacher", "guardian", "student"] as const).map((role) => (
            <button
              key={role}
              type="button"
              className="ghost-button"
              disabled={Boolean(busy) || roles.includes(role)}
              onClick={() =>
                void run(role, async () => {
                  const username =
                    role === "student"
                      ? `s-${Math.random().toString(36).slice(2, 8)}`
                      : undefined;
                  await addRole(role, { username, fullName: data.profile.displayName });
                  setNotice(`تم تفعيل صفة ${ROLE_LABELS[role]} فورًا.`);
                })
              }
            >
              <Icon name="plus" size={14} /> إضافة صفة {ROLE_LABELS[role]}
            </button>
          ))}
        </div>
      </SectionCard>

      <SectionCard title="الحسابات المحفوظة" subtitle="جلسات مستقلة لكل حساب على هذا الجهاز">
        {accounts.length === 0 ? (
          <EmptyState title="لا حسابات محفوظة" body="أضف حسابًا جديدًا للبدء." />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {accounts.map((saved) => (
              <div
                key={saved.profileId}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  padding: "10px 12px",
                  border: `1px solid ${saved.profileId === current?.profileId ? "var(--primary)" : "var(--border)"}`,
                  borderRadius: 12,
                }}
              >
                <div>
                  <strong>{saved.displayName}</strong>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {saved.email || "—"} · {providerLabel(saved.provider)}
                    {saved.profileId === current?.profileId ? " · الحساب الحالي" : ""}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  {saved.profileId !== current?.profileId ? (
                    <button
                      type="button"
                      className="ghost-button"
                      disabled={Boolean(busy)}
                      onClick={() => void run("switch", async () => {
                        await switchToAccount(saved.profileId);
                        const bridged = await exchangeLegacySession();
                        if (bridged) {
                          window.dispatchEvent(
                            new CustomEvent("thimar:switch-account", { detail: bridged.account }),
                          );
                        }
                        setNotice(`تم التبديل إلى ${saved.displayName}.`);
                      })}
                    >
                      تبديل
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={Boolean(busy)}
                    onClick={() => void run("signout", async () => {
                      await signOutAccount(saved.profileId);
                      setNotice("تم تسجيل الخروج من هذا الحساب.");
                    })}
                  >
                    خروج
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          <button type="button" className="ghost-button" onClick={() => void run("google-add", () => beginOAuth("google"))}>
            إضافة حساب Google
          </button>
          <button type="button" className="ghost-button" onClick={() => void run("facebook-add", () => beginOAuth("facebook"))}>
            إضافة حساب Facebook
          </button>
          <button
            type="button"
            className="ghost-button"
            disabled={Boolean(busy)}
            onClick={() => void run("signout-all", async () => {
              await signOutAll();
              setData(null);
              setNotice("تم تسجيل الخروج من جميع الحسابات على هذا الجهاز.");
            })}
          >
            خروج من جميع الحسابات
          </button>
        </div>
      </SectionCard>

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
                await saveStudent({
                  fullName: newStudent.fullName,
                  username: newStudent.username,
                  level: newStudent.level || undefined,
                  birthDate: newStudent.birthDate || undefined,
                  contact: newStudent.contact || undefined,
                  currentSurah: newStudent.currentSurah ? Number(newStudent.currentSurah) : undefined,
                  currentJuz: newStudent.currentJuz ? Number(newStudent.currentJuz) : undefined,
                  memorizedAmount: newStudent.memorizedAmount || undefined,
                  paragraph: newStudent.paragraph || undefined,
                });
                setNewStudent(emptyStudent);
                setNotice("تم إنشاء ملف الطالب وربطه بحسابك.");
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

      <SectionCard title="الأمان" subtitle="ربط وسائل الدخول وتغيير كلمة المرور">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="ghost-button" disabled={Boolean(busy)} onClick={() => void run("link-google", () => beginOAuth("google", { link: true }))}>
            ربط Google بهذا الحساب
          </button>
          <button type="button" className="ghost-button" disabled={Boolean(busy)} onClick={() => void run("link-facebook", () => beginOAuth("facebook", { link: true }))}>
            ربط Facebook بهذا الحساب
          </button>
        </div>
        <p className="muted" style={{ marginTop: 8 }}>
          الربط يتم بعد إثبات ملكية الوسيلة عبر مزوّد الهوية؛ لا يُدمج حسابان لمجرد تطابق البريد.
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

function providerLabel(provider: SavedAccount["provider"]): string {
  if (provider === "google") return "Google";
  if (provider === "facebook") return "Facebook";
  if (provider === "student") return "طالب";
  return "بريد إلكتروني";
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
  };
  return map[raw] ?? raw;
}
