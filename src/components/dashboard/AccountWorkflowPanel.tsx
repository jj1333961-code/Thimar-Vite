import { useEffect, useState, type CSSProperties } from "react";
import { rpcFunction } from "../../lib/api";
import type { Account } from "../../lib/auth";

type RoleRequest = { id: string; role: "teacher" | "guardian"; status: string; createdAt: string; reviewNote?: string };
type Student = { id: string; full_name?: string; username: string; student?: Record<string, unknown> };
type PendingRequest = { id: string; accountId: string; role: "teacher" | "guardian"; username: string; fullName: string; email: string; phone: string; birthDate: string };

const fieldStyle: CSSProperties = { width: "100%", padding: "11px 12px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--card)", color: "var(--text)" };

export default function AccountWorkflowPanel({ account }: { account: Account }) {
  const [role, setRole] = useState<"teacher" | "guardian">("guardian");
  const [username, setUsername] = useState("");
  const [rolePassword, setRolePassword] = useState("");
  const [phone, setPhone] = useState(account.phone || "");
  const [birthDate, setBirthDate] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [requests, setRequests] = useState<RoleRequest[]>([]);
  const [pending, setPending] = useState<PendingRequest[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [child, setChild] = useState({ fullName: "", username: "", password: "", birthDate: "", phone: "", track: "quran", surahs: "", juz: "", level: "مبتدئ", tuhfaHouse: "", tuhfaParagraph: "", photoUrl: "" });
  const [qrToken, setQrToken] = useState("");
  const [activity, setActivity] = useState<Array<{event:string;createdAt:string;details:Record<string,unknown>}>>([]);
  const isAdmin = account.type === "admin";
  const canManageStudents = ["teacher", "guardian", "admin"].includes(account.type);

  async function load() {
    try {
      const mine = await rpcFunction<{requests:RoleRequest[]}>("thimar_account_workflow","role.requests.mine");
      setRequests(mine.requests || []);
      if (isAdmin) {
        const all = await rpcFunction<{requests:PendingRequest[]}>("thimar_account_workflow","role.requests.pending");
        setPending(all.requests || []);
      }
      if (canManageStudents) {
        const list = await rpcFunction<{students:Student[]}>("thimar_account_workflow","student.list");
        setStudents(list.students || []);
      }
    } catch (e) { setNotice(e instanceof Error ? e.message : "تعذر تحميل بيانات الحساب."); }
  }

  useEffect(() => { void load(); }, [account.id, account.type]);

  async function submitRoleRequest() {
    setBusy(true); setNotice("");
    try {
      await rpcFunction("thimar_account_workflow","role.request",{role,username,password:rolePassword,phone,birthDate});
      setRolePassword("");
      setNotice("تم إرسال طلب الترقية إلى المسؤول. ستصلك النتيجة في الإشعارات.");
      await load();
    } catch (e) { setNotice(e instanceof Error ? e.message : "تعذر إرسال الطلب."); }
    finally { setBusy(false); }
  }

  async function review(id: string, decision: "approve"|"reject") {
    setBusy(true); setNotice("");
    try {
      await rpcFunction("thimar_account_workflow",decision==="approve"?"role.approve":"role.reject",{requestId:id});
      setNotice(decision==="approve"?"تم اعتماد الطلب وإرسال إشعار لصاحبه.":"تم رفض الطلب وإرسال إشعار لصاحبه.");
      await load();
    } catch(e) { setNotice(e instanceof Error?e.message:"تعذرت مراجعة الطلب."); }
    finally { setBusy(false); }
  }

  async function createStudent() {
    setBusy(true); setNotice(""); setQrToken("");
    try {
      const surahs = child.surahs.split(",").map(x=>Number(x.trim())).filter(x=>Number.isInteger(x)&&x>=1&&x<=114);
      const juz = child.juz.split(",").map(x=>Number(x.trim())).filter(x=>Number.isInteger(x)&&x>=1&&x<=30);
      await rpcFunction("thimar_account_workflow","student.create",{...child,surahs,juz});
      setChild({...child,fullName:"",username:"",password:"",birthDate:"",phone:"",photoUrl:""});
      setNotice("تم إنشاء حساب الطالب وربطه بحسابك. يمكنه الآن الدخول باسم المستخدم وكلمة المرور.");
      await load();
    } catch(e) { setNotice(e instanceof Error?e.message:"تعذر إنشاء حساب الطالب."); }
    finally { setBusy(false); }
  }

  async function makeQr(studentId: string) {
    setBusy(true); setNotice("");
    try {
      const result=await rpcFunction<{token:string;hint:string}>("thimar_account_workflow","student.qr.create",{studentId});
      setQrToken(result.token);
      setNotice("هذا رمز سري جديد. انسخه واحفظه الآن؛ لن يُعرض كاملاً مرة أخرى.");
    } catch(e) { setNotice(e instanceof Error?e.message:"تعذر إنشاء الرمز."); }
    finally { setBusy(false); }
  }

  async function showActivity(accountId: string) {
    setBusy(true);
    try {
      const result=await rpcFunction<{activity:Array<{event:string;createdAt:string;details:Record<string,unknown>}>}>("thimar_account_workflow","activity.list",{accountId});
      setActivity(result.activity||[]);
    } catch(e) { setNotice(e instanceof Error?e.message:"تعذر تحميل النشاط."); }
    finally { setBusy(false); }
  }

  return <div style={{display:"grid",gap:14}}>
    {notice ? <p role="status" className="muted">{notice}</p> : null}
    {!isAdmin && account.type==="student" && <>
      <section className="settings-card" style={{display:"grid",gap:10}}>
        <h3>ترقية الحساب إلى معلم أو ولي أمر</h3>
        <p className="muted">حسابك وملفاتك ومهماتك الحالية ستبقى كما هي. تُضاف الصلاحية بعد مراجعة المسؤول.</p>
        <select style={fieldStyle} value={role} onChange={e=>setRole(e.target.value as "teacher"|"guardian")}><option value="guardian">ولي أمر</option><option value="teacher">معلم</option></select>
        <input style={fieldStyle} value={phone} onChange={e=>setPhone(e.target.value)} placeholder="رقم الهاتف"/>
        <input style={fieldStyle} type="date" value={birthDate} onChange={e=>setBirthDate(e.target.value)} aria-label="تاريخ الميلاد"/>
        <input style={fieldStyle} value={username} onChange={e=>setUsername(e.target.value)} placeholder="اسم المستخدم الجديد (4 أحرف على الأقل)"/>
        <input style={fieldStyle} type="password" value={rolePassword} onChange={e=>setRolePassword(e.target.value)} placeholder="كلمة مرور اسم المستخدم (8 أحرف على الأقل)"/>
        <button type="button" className="primary-button" disabled={busy||!username||!rolePassword} onClick={()=>void submitRoleRequest()}>{busy?"جارٍ الإرسال…":"إرسال طلب الترقية"}</button>
        {requests.map(r=><p key={r.id} className="muted">طلب {r.role==="teacher"?"معلم":"ولي أمر"}: {r.status==="pending"?"قيد المراجعة":r.status==="approved"?"تمت الموافقة":"مرفوض"} {r.reviewNote||""}</p>)}
      </section>
    </>}
    {canManageStudents && <>
      <section className="settings-card" style={{display:"grid",gap:10}}>
        <h3>إضافة طالب أو ابن</h3>
        <p className="muted">ينشأ للطالب حساب مستقل باسم مستخدم وكلمة مرور، ويرتبط بك تلقائياً. يمكنك إضافة عدد كبير من الطلاب.</p>
        <input style={fieldStyle} value={child.fullName} onChange={e=>setChild({...child,fullName:e.target.value})} placeholder="اسم الطالب الكامل"/>
        <input style={fieldStyle} value={child.username} onChange={e=>setChild({...child,username:e.target.value})} placeholder="اسم مستخدم الطالب"/>
        <input style={fieldStyle} type="password" value={child.password} onChange={e=>setChild({...child,password:e.target.value})} placeholder="كلمة مرور الطالب (8 أحرف على الأقل)"/>
        <input style={fieldStyle} type="date" value={child.birthDate} onChange={e=>setChild({...child,birthDate:e.target.value})} aria-label="تاريخ ميلاد الطالب"/>
        <input style={fieldStyle} value={child.phone} onChange={e=>setChild({...child,phone:e.target.value})} placeholder="رقم الهاتف أو وسيلة التواصل"/>
        <select style={fieldStyle} value={child.track} onChange={e=>setChild({...child,track:e.target.value})}><option value="quran">القرآن الكريم</option><option value="tuhfa">تحفة الأطفال</option><option value="both">القرآن وتحفة الأطفال</option></select>
        <input style={fieldStyle} value={child.surahs} onChange={e=>setChild({...child,surahs:e.target.value})} placeholder="أرقام السور (افصل بينها بفاصلة)"/>
        <input style={fieldStyle} value={child.juz} onChange={e=>setChild({...child,juz:e.target.value})} placeholder="أرقام الأجزاء (افصل بينها بفاصلة)"/>
        <input style={fieldStyle} value={child.level} onChange={e=>setChild({...child,level:e.target.value})} placeholder="مستوى الحفظ"/>
        <input style={fieldStyle} value={child.tuhfaHouse} onChange={e=>setChild({...child,tuhfaHouse:e.target.value})} placeholder="رقم بيت تحفة الأطفال"/>
        <input style={fieldStyle} value={child.tuhfaParagraph} onChange={e=>setChild({...child,tuhfaParagraph:e.target.value})} placeholder="فقرة تحفة الأطفال"/>
        <input style={fieldStyle} value={child.photoUrl} onChange={e=>setChild({...child,photoUrl:e.target.value})} placeholder="رابط صورة الطالب (اختياري)"/>
        <button type="button" className="primary-button" disabled={busy||!child.fullName||!child.username||!child.password} onClick={()=>void createStudent()}>{busy?"جارٍ الإنشاء…":"إنشاء حساب الطالب"}</button>
      </section>
      <section className="settings-card" style={{display:"grid",gap:10}}>
        <h3>الطلاب المرتبطون بحسابك ({students.length})</h3>
        {students.length===0?<p className="muted">لم تضف طلاباً بعد.</p>:students.map(s=><div key={s.id} style={{display:"flex",gap:8,alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",borderBottom:"1px solid var(--border)",padding:"9px 0"}}>
          <span><strong>{s.full_name||"طالب"}</strong> <small className="muted">@{s.username}</small></span>
          <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
            <button type="button" className="ghost-button" disabled={busy} onClick={()=>void makeQr(s.id)}>إنشاء QR سري</button>
            <button type="button" className="ghost-button" disabled={busy} onClick={()=>void showActivity(s.id)}>النشاط</button>
          </div>
        </div>)}
        {qrToken?<div style={{padding:10,border:"1px dashed var(--border)",borderRadius:10,overflowWrap:"anywhere"}}><strong>رمز QR السري (احفظه الآن)</strong><p>{qrToken}</p><button type="button" className="ghost-button" onClick={()=>void navigator.clipboard?.writeText(qrToken)}>نسخ الرمز</button></div>:null}
        {activity.length>0?<div><strong>سجل النشاط</strong>{activity.map((a,i)=><p key={i} className="muted">{a.event} — {new Date(a.createdAt).toLocaleString()}</p>)}</div>:null}
      </section>
    </>}
    {isAdmin && <section className="settings-card" style={{display:"grid",gap:10}}>
      <h3>طلبات ترقية الحسابات ({pending.length})</h3>
      {pending.length===0?<p className="muted">لا توجد طلبات جديدة.</p>:pending.map(r=><div key={r.id} style={{borderBottom:"1px solid var(--border)",padding:"10px 0",display:"grid",gap:6}}>
        <strong>{r.fullName} — {r.role==="teacher"?"طلب معلم":"طلب ولي أمر"}</strong>
        <span className="muted">البريد: {r.email||"غير متاح"} • الهاتف: {r.phone||"غير مسجل"} • الميلاد: {r.birthDate||"غير مسجل"}</span>
        <span className="muted">اسم المستخدم المطلوب: @{r.username}</span>
        <div style={{display:"flex",gap:8}}><button type="button" className="success-button" disabled={busy} onClick={()=>void review(r.id,"approve")}>موافقة</button><button type="button" className="danger-button" disabled={busy} onClick={()=>void review(r.id,"reject")}>رفض</button></div>
      </div>)}
    </section>}
  </div>;
}
