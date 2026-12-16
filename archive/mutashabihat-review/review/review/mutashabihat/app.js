/* أداة مراجعة متشابهات ثمار — واجهة داخلية. لا تُنشر مع التطبيق. */
const $ = (selector) => document.querySelector(selector);
const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

const STATUS_CLASS = {
  "معتمد بشريًا": "approved",
  "متحقق آليًا فقط": "auto",
  "يحتاج مراجعة": "review",
  "مرفوض": "rejected",
};
const STATUS_ORDER = { "يحتاج مراجعة": 0, "متحقق آليًا فقط": 1, "معتمد بشريًا": 2, "مرفوض": 3 };

const view = {
  status: "",
  surah: "",
  type: "",
  source: "records",
  hetero: false,
  dupes: false,
  q: "",
  page: 1,
  pageSize: 60,
};
let DATA = { records: [], candidates: [], stats: {} };
let selectedId = "";
let detail = null;
let reviewer = localStorage.getItem("thimar.mutashabihat.reviewer") || "";
const guardDrafts = {};

const api = async (path, options = {}) => {
  const response = await fetch(path, {
    headers: { "content-type": "application/json" },
    ...options,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `خطأ ${response.status}`);
  return payload;
};

const toast = (message, error = false) => {
  const box = $("#toast");
  box.textContent = message;
  box.classList.toggle("error", error);
  box.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    box.hidden = true;
  }, 4200);
};

const statusBadge = (status) =>
  `<span class="badge ${STATUS_CLASS[status] || "gray"}">${esc(status || "غير محدد")}</span>`;

const fmtDate = (value) => {
  if (!value) return "";
  try {
    return new Date(value).toLocaleString("ar", { dateStyle: "short", timeStyle: "short" });
  } catch {
    return value;
  }
};

/* ---------------- التحميل ---------------- */
async function loadDataset() {
  DATA = await api("/api/dataset");
  renderStats();
  renderSurahOptions();
  renderTypeOptions();
  renderList();
  if (selectedId) {
    const found = [...DATA.records, ...DATA.candidates].some((item) => item.id === selectedId);
    if (found) await selectRecord(selectedId, false);
    else {
      selectedId = "";
      $("#detail").innerHTML = `<div class="empty">اختر سجلًا من القائمة لبدء المراجعة.</div>`;
    }
  }
}

function renderStats() {
  const stats = DATA.stats || {};
  const significant = stats.significant || 0;
  const approved = (stats.counts && stats.counts["معتمد بشريًا"]) || 0;
  const percent = significant ? Math.round(((stats.significant_ready || 0) / significant) * 100) : 0;
  $("#progress").innerHTML = `
    <div class="stat"><b>${stats.total ?? 0}</b><span>سجل نشط</span></div>
    <div class="stat ok"><b>${approved}</b><span>معتمد بشريًا</span></div>
    <div class="stat"><b>${stats.auto ?? 0}</b><span>متحقق آليًا فقط</span></div>
    <div class="stat warn"><b>${stats.review ?? 0}</b><span>يحتاج مراجعة</span></div>
    <div class="stat"><b>${stats.rejected ?? 0}</b><span>مرفوض</span></div>
    <div class="stat"><b>${percent}%</b><span>جاهز للبنك · ${stats.approved_surahs ?? 0}/114 سورة</span></div>
    <div class="stat warn"><b>${stats.approved_pending_guard ?? 0}</b><span>معتمد ينتظر تأكيد الضابط</span></div>
    <div class="stat warn"><b>${stats.heterogeneous_pending ?? 0}</b><span>غير متجانسة بانتظار التفكيك</span></div>
    <div class="stat warn"><b>${stats.duplicate_groups_pending ?? 0}</b><span>نص متطابق بانتظار المراجعة</span></div>
    <div class="stat"><b>${stats.children ?? 0}</b><span>مجموعة ناتجة عن تفكيك</span></div>
    <div class="stat"><b>${stats.candidate_approved ?? 0}/${stats.candidates ?? 0}</b><span>مرشحات معتمدة</span></div>`;
}

function renderSurahOptions() {
  const select = $("#surah");
  if (select.dataset.filled) return;
  const names = new Map();
  for (const item of [...DATA.records, ...DATA.candidates]) {
    for (const surah of item.surahs) names.set(surah, "");
  }
  const options = [...names.keys()].sort((a, b) => a - b);
  select.innerHTML = `<option value="">كل السور</option>${options.map((s) => `<option value="${s}">${s}</option>`).join("")}`;
  select.dataset.filled = "1";
}

function renderTypeOptions() {
  const select = $("#type");
  const types = [...new Set([...DATA.records, ...DATA.candidates].map((item) => item.type))].sort();
  select.innerHTML = `<option value="">كل الأنواع</option>${types
    .map((type) => `<option value="${esc(type)}">${esc(type)}</option>`)
    .join("")}`;
  if (view.type) select.value = view.type;
}

/* ---------------- القائمة ---------------- */
function filtered() {
  const pools =
    view.source === "records"
      ? DATA.records
      : view.source === "candidates"
        ? DATA.candidates
        : [...DATA.records, ...DATA.candidates];
  const query = view.q.trim();
  return pools
    .filter((item) => {
      if (view.status && item.review_status !== view.status) return false;
      if (view.surah && !item.surahs.map(String).includes(view.surah)) return false;
      if (view.type && item.type !== view.type) return false;
      if (view.hetero && !item.heterogeneous) return false;
      if (view.dupes && !(item.duplicate_count > 0)) return false;
      if (query) {
        const haystack = `${item.id} ${item.ayah_refs.join(" ")} ${item.shared_phrase} ${item.first_text}`;
        if (!haystack.includes(query)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const status = (STATUS_ORDER[a.review_status] ?? 9) - (STATUS_ORDER[b.review_status] ?? 9);
      if (status) return status;
      return a.surahs[0] - b.surahs[0] || a.ayah_refs[0].localeCompare(b.ayah_refs[0], "ar", { numeric: true });
    });
}

function renderList() {
  const items = filtered();
  const shown = items.slice(0, view.page * view.pageSize);
  $("#list").innerHTML = shown.length
    ? shown
        .map((item) => {
          const refs = item.ayah_refs.slice(0, 3).join(" · ") + (item.ayah_refs.length > 3 ? ` +${item.ayah_refs.length - 3}` : "");
          const flags = [
            item.heterogeneous ? "غير متجانسة" : "",
            item.duplicate_count ? `نص متطابق ×${item.duplicate_count}` : "",
            item.collection === "candidate" ? "مرشح" : "",
            item.split_from ? "مفكك" : "",
            item.review_status === "معتمد بشريًا" && !item.bank_ready ? "ينتظر تأكيد الضابط" : "",
          ]
            .filter(Boolean)
            .map((flag) => `<span class="chip">${esc(flag)}</span>`)
            .join("");
          return `<div class="item ${item.id === selectedId ? "active" : ""}" data-id="${esc(item.id)}">
            <div class="row"><span class="refs">${esc(refs)}</span>${statusBadge(item.review_status)}</div>
            <div class="phrase">${esc(item.shared_phrase || item.type)}</div>
            <div class="row"><span class="meta">${esc(item.type)}</span><span>${flags}</span></div>
          </div>`;
        })
        .join("")
    : `<div class="empty">لا نتائج بهذه المرشحات.</div>`;
  $("#more").hidden = shown.length >= items.length;
  $("#more").textContent = `عرض المزيد (${shown.length}/${items.length})`;
}

/* ---------------- التفاصيل ---------------- */
async function selectRecord(id, scroll = true) {
  selectedId = id;
  renderList();
  $("#detail").innerHTML = `<div class="empty">جارٍ التحميل…</div>`;
  try {
    detail = await api(`/api/record/${encodeURIComponent(id)}`);
    renderDetail();
    if (scroll) $("#detail").scrollTop = 0;
  } catch (error) {
    $("#detail").innerHTML = `<div class="empty">${esc(error.message)}</div>`;
  }
}

const suggestGuard = (record) => {
  if (record.guard_human) return record.guard_human;
  if (record.note) return record.note;
  const parts = (record.guard_locator || [])
    .filter((item) => item.before || item.after)
    .slice(0, 5)
    .map((item) => `في ${item.ref}: المقطع مسبوق بـ«${item.before || "أول الآية"}» ومتبوع بـ«${item.after || "آخر الآية"}»`);
  return parts.join("؛ ");
};

function renderDetail() {
  const record = detail.record;
  const tokens = (position) =>
    position.tokens
      .map((token) => `<span class="tok ${token.same ? "same" : "diff"}">${esc(token.w)}</span>`)
      .join(" ");
  const positions = record.positions
    .map((position) => {
      const note =
        position.shared_here === false && record.shared_phrase
          ? `<div class="notfound">المقطع المشترك غير موجود في هذا الموضع؛ يظهر النص كاملًا كاختلاف.</div>`
          : "";
      return `<div class="ayah">
        <div class="ref"><strong>${esc(position.ref)}</strong> — ${esc(position.surah_name || "")}</div>
        <div class="text">${tokens(position)}</div>
        ${note}
      </div>`;
    })
    .join("");
  const differences = (record.differences || [])
    .map((difference) => {
      const parts = [];
      if (difference.before?.length) parts.push(`قبل: ${difference.before.map((w) => `<span class="w">${esc(w)}</span>`).join("")}`);
      if (difference.after?.length) parts.push(`بعد: ${difference.after.map((w) => `<span class="w">${esc(w)}</span>`).join("")}`);
      if (!parts.length) parts.push(difference.note ? esc(difference.note) : "لا اختلاف خارج المقطع");
      return `<li><span class="r">${esc(difference.ref)}</span>${parts.join(" — ")}</li>`;
    })
    .join("");
  const duplicateCount = (record.duplicate_text_groups || []).length;
  const dupes = (record.duplicate_text_groups || [])
    .map((group) => `<div>نص واحد في: ${group.map((ref) => `<code>${esc(ref)}</code>`).join("، ")}</div>`)
    .join("");
  const history = (record.history || [])
    .slice()
    .reverse()
    .map(
      (entry) => `<div class="h"><time>${esc(fmtDate(entry.at))}</time> — ${esc(entry.reviewer || "")} · ${esc(entry.action)}
        <div>${esc(entry.before?.review_status || "")} ← ${esc(entry.after?.review_status || "")}
        ${entry.after?.guard ? ` · ضابط: ${esc(entry.after.guard.slice(0, 90))}` : ""}
        ${entry.after?.reason ? ` · سبب: ${esc(entry.after.reason)}` : ""}</div></div>`,
    )
    .join("");
  const childLinks = (record.split_into || [])
    .map((id) => `<button class="btn soft link-child" data-id="${esc(id)}">${esc(id)}</button>`)
    .join(" ");
  const suggestion = (detail.suggestion || []).filter((group) => !group.excluded && group.refs.length >= 2);
  const suggestionText = suggestion.map((group) => group.refs.join(", ")).join("\n");
  const excludedText = (detail.suggestion || [])
    .filter((group) => group.excluded)
    .map((group) => `- ${group.refs.join(", ")}`)
    .join("\n");

  $("#detail").innerHTML = `
    <div class="detail-head">
      <div>
        <h1>${esc(record.id)}</h1>
        <div class="sub">${esc(record.provenance || "")} · ${esc(record.verified_against || "")}</div>
        <div class="chips">
          ${statusBadge(record.review_status)}
          <span class="chip">${esc(record.type)}</span>
          <span class="chip">${esc(record.classification)}</span>
          <span class="chip">${esc(record.scope)}</span>
          <span class="chip">سور: ${record.surahs.join("، ")}</span>
          <span class="chip">تشابه: ${record.shared_words} كلمات (${Math.round((record.similarity || 0) * 100)}%)</span>
          <span class="chip">صعوبة: ${record.difficulty}</span>
          ${record.reviewer ? `<span class="chip">آخر مراجع: ${esc(record.reviewer)}</span>` : ""}
        </div>
      </div>
      <div class="sub">${record.archived ? "مؤرشف (مفكك)" : ""}</div>
    </div>

    ${
      (record.review_reasons || []).length
        ? `<div class="card warnbox"><h2>سبب الحالة</h2>${record.review_reasons.map((reason) => `<div>• ${esc(reason)}</div>`).join("")}</div>`
        : ""
    }
          ${record.archived ? `<div class="card warnbox"><h2>هذا السجل مفكك</h2><div>المجموعات الناتجة: ${childLinks || "لا شيء"}</div></div>` : ""}
    ${
      record.review_status === "معتمد بشريًا" && !record.guard_human
        ? `<div class="card warnbox"><h2>ينتظر تأكيد ضابط الحفظ</h2>المصدر اعتمد هذا السجل، لكنه لم يدخل بنك المحترفين بعد. راجع الضابط ثم اضغط «اعتماد بشريًا».</div>`
        : ""
    }

    <div class="card">
      <h2>المواضع (${record.positions.length})</h2>
      <div class="legend"><span><i class="swatch same"></i>كلمات المقطع المشترك</span><span><i class="swatch diff"></i>كلمات مختلفة</span></div>
      ${positions}
    </div>

    <div class="card">
      <h2>المقطع المشترك</h2>
      ${record.shared_phrase ? `<div class="phrase">${esc(record.shared_phrase)}</div>` : `<div class="note">لا يوجد مقطع لفظي مشترك؛ السجل تصنيف معنوي.</div>`}
      ${record.shared_phrase_stored && record.shared_phrase_stored !== record.shared_phrase ? `<div class="note">المقطع المحفوظ سابقًا: «${esc(record.shared_phrase_stored)}» — حُدّث بعد المطابقة.</div>` : ""}
    </div>

    <div class="card">
      <h2>وجه الاختلاف المحسوب</h2>
      <ul class="diff-list">${differences || "<li>لا اختلافات محسوبة.</li>"}</ul>
    </div>

    <div class="card">
      <h2>ضابط الحفظ</h2>
      <div class="note">من المصدر: ${record.note ? esc(record.note) : "لا يوجد ضابط منقول."}</div>
      ${record.guard_human ? `<div class="guard-box">ضابط المراجع: ${esc(record.guard_human)}</div>` : ""}
      <div class="guard-box">ضابط موضعي محسوب: ${esc(record.guard_auto || "—")}</div>
    </div>

    ${
      duplicateCount
        ? `<div class="card warnbox">
            <h2>مواضع بنص متطابق (${duplicateCount})</h2>
            <div class="dupes">${dupes}</div>
            <div class="note">المواضع لا تُحذف. المراجعة تعني: لا يُسأل السؤال نفسه مرتين، ويُبقى موضع واحد لكل نص في تحديات الحفظ.</div>
            ${
              record.duplicate_reviewed
                ? `<div class="chip">تمت مراجعة التكرار</div>`
                : `<div class="actions"><button class="btn warn" id="confirm-dupes">تأكيد مراجعة التكرار</button></div>`
            }
          </div>`
        : ""
    }

    <div class="card">
      <h2>الاعتماد البشري</h2>
      <div class="form-grid">
        <label>ضابط الحفظ البشري (يلزم للاعتماد)</label>
        <textarea id="guard" placeholder="اكتب ضابط الحفظ المعتمد…">${esc(guardDrafts[record.id] ?? suggestGuard(record))}</textarea>
        <label>ملاحظة المراجع أو سبب الرفض</label>
        <textarea id="note" placeholder="ملاحظة اختيارية">${esc(record.note || "")}</textarea>
      </div>
      <div class="actions">
        <button class="btn primary" data-action="approve">اعتماد بشريًا</button>
        <button class="btn" data-action="auto">متحقق آليًا فقط</button>
        <button class="btn warn" data-action="review">إعادة للمراجعة</button>
        <button class="btn danger" data-action="reject">رفض</button>
      </div>
      <div class="note">الاعتماد يتطلب: نصًا مطابقًا للمصحف، مقطعًا من كلمتين أو أكثر، مواضع متجانسة، ومراجعة التكرار إن وجد.</div>
    </div>

    ${
      record.classification === "لفظي" && !record.archived
        ? `<div class="card split">
            <h2>تفكيك المجموعة</h2>
            <div class="suggestion">المقترح الآلي: ${suggestion.length} مجموعة${excludedText ? " + مواضع مستبعدة" : ""}.</div>
            <div class="actions"><button class="btn soft" id="fill-split">املأ بالتفكيك المقترح</button></div>
            <div class="note">كل سطر مجموعة، مراجعها مفصولة بفاصلة. السطر الذي يبدأ بـ «-» يُستبعد من المجموعات ويُحفظ في السجل.</div>
            <textarea id="split-input" placeholder="2:5, 31:5&#10;27:4"></textarea>
            <div class="actions"><button class="btn warn" id="do-split">تفكيك السجل</button></div>
          </div>`
        : ""
    }

    ${history ? `<div class="card"><h2>سجل التعديلات</h2><div class="history">${history}</div></div>` : ""}
  `;

  for (const button of $("#detail").querySelectorAll("[data-action]")) {
    button.addEventListener("click", () => review(record.id, button.dataset.action));
  }
  $("#guard")?.addEventListener("input", (event) => {
    guardDrafts[record.id] = event.target.value;
  });
  $("#confirm-dupes")?.addEventListener("click", () => confirmDuplicates(record.id));
  $("#fill-split")?.addEventListener("click", () => {
    $("#split-input").value = [suggestionText, excludedText].filter(Boolean).join("\n");
  });
  $("#do-split")?.addEventListener("click", () => splitRecord(record.id));
  for (const link of $("#detail").querySelectorAll(".link-child")) {
    link.addEventListener("click", () => selectRecord(link.dataset.id));
  }
}

/* ---------------- الإجراءات ---------------- */
async function review(id, action) {
  const name = $("#reviewer").value.trim();
  if (name.length < 2) return toast("اكتب اسم المراجع أولًا", true);
  localStorage.setItem("thimar.mutashabihat.reviewer", name);
  const guard = $("#guard")?.value.trim() || "";
  const note = $("#note")?.value.trim() || "";
  if (action === "approve" && guard.length < 10) return toast("ضابط الحفظ مطلوب (10 أحرف على الأقل)", true);
  if (action === "reject" && note.length < 3) return toast("اكتب سبب الرفض في الملاحظة", true);
  try {
    const result = await api("/api/review", {
      method: "POST",
      body: JSON.stringify({ id, action, reviewer: name, guard, note, reason: note }),
    });
    delete guardDrafts[id];
    toast(
      action === "approve"
        ? "اعتُمد السجل بشريًا"
        : action === "reject"
          ? "رُفض السجل"
          : action === "auto"
            ? "حُوّل إلى متحقق آليًا"
            : "أُعيد إلى المراجعة",
    );
    DATA.stats = result.stats;
    renderStats();
    await loadDataset();
    await selectRecord(id, false);
  } catch (error) {
    toast(error.message, true);
  }
}

async function confirmDuplicates(id) {
  const name = $("#reviewer").value.trim();
  if (name.length < 2) return toast("اكتب اسم المراجع أولًا", true);
  try {
    const result = await api("/api/duplicates", {
      method: "POST",
      body: JSON.stringify({ id, reviewer: name, note: "لا يُسأل النص نفسه مرتين؛ تُحفظ المواضع كلها." }),
    });
    toast(`سُجلت ${result.groups.length} مجموعة نص متطابق`);
    await loadDataset();
    await selectRecord(id, false);
  } catch (error) {
    toast(error.message, true);
  }
}

async function splitRecord(id) {
  const name = $("#reviewer").value.trim();
  if (name.length < 2) return toast("اكتب اسم المراجع أولًا", true);
  const raw = $("#split-input").value;
  const groups = [];
  const excluded = [];
  for (const line of raw.split("\n")) {
    const text = line.trim();
    if (!text) continue;
    if (text.startsWith("-")) {
      excluded.push(...text.slice(1).split(/[,،\s]+/).filter(Boolean));
    } else {
      groups.push(text.split(/[,،\s]+/).filter(Boolean));
    }
  }
  if (!groups.length) return toast("اكتب مجموعة واحدة على الأقل، كل سطر مجموعة", true);
  try {
    const result = await api("/api/split", {
      method: "POST",
      body: JSON.stringify({ id, groups, excluded, reviewer: name, note: "تفكيك مجموعة غير متجانسة" }),
    });
    toast(
      result.children.length === 1
        ? "فُكك السجل إلى مجموعة واحدة"
        : `فُكك السجل إلى ${result.children.length} مجموعات`,
    );
    await loadDataset();
    await selectRecord(result.children[0]?.id || id, false);
  } catch (error) {
    toast(error.message, true);
  }
}

async function exportApproved() {
  const name = $("#reviewer").value.trim();
  try {
    const result = await api("/api/export", { method: "POST", body: JSON.stringify({ reviewer: name }) });
    toast(`صُدّر ${result.approved} سجلًا معتمدًا بشريًا`);
  } catch (error) {
    toast(error.message, true);
  }
}

/* ---------------- الأحداث ---------------- */
let searchTimer;
$("#search").addEventListener("input", (event) => {
  clearTimeout(searchTimer);
  const value = event.target.value;
  searchTimer = setTimeout(() => {
    view.q = value;
    view.page = 1;
    renderList();
  }, 180);
});
$("#status").addEventListener("change", (event) => {
  view.status = event.target.value;
  view.page = 1;
  renderList();
});
$("#surah").addEventListener("change", (event) => {
  view.surah = event.target.value;
  view.page = 1;
  renderList();
});
$("#type").addEventListener("change", (event) => {
  view.type = event.target.value;
  view.page = 1;
  renderList();
});
$("#source").addEventListener("change", (event) => {
  view.source = event.target.value;
  view.page = 1;
  renderList();
});
$("#hetero").addEventListener("change", (event) => {
  view.hetero = event.target.checked;
  view.page = 1;
  renderList();
});
$("#dupes").addEventListener("change", (event) => {
  view.dupes = event.target.checked;
  view.page = 1;
  renderList();
});
$("#more").addEventListener("click", () => {
  view.page += 1;
  renderList();
});
$("#export").addEventListener("click", exportApproved);
$("#reviewer").value = reviewer;
$("#reviewer").addEventListener("input", (event) => {
  reviewer = event.target.value.trim();
  localStorage.setItem("thimar.mutashabihat.reviewer", reviewer);
});
$("#list").addEventListener("click", (event) => {
  const item = event.target.closest(".item");
  if (item) selectRecord(item.dataset.id);
});

loadDataset().catch((error) => {
  $("#list").innerHTML = `<div class="empty">${esc(error.message)}</div>`;
});
