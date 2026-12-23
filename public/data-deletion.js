(function () {
  "use strict";

  var SUPABASE_URL = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
  var ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impic3ZtcGl3ZHdvd2l6emZ6bHFyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0NDU2NzksImV4cCI6MjEwMjAyMTY3OX0.CPq3jBruh47_ZS8i_W7FKs_dRWynrQi2znSTzHMJEQk";
  var SESSION_KEY = "thimar.deletion.session.v1";
  var OAUTH_FLAG = "thimar.deletion.oauth";
  var PKCE_KEY = "thimar.deletion.pkce";

  function isEnglish() { return document.documentElement.lang === "en"; }
  function t(ar, en) { return isEnglish() ? en : ar; }
  function suffix() { return isEnglish() ? "-en" : ""; }
  function el(base) { return document.getElementById(base + suffix()); }

  function showStatus(base, message, kind) {
    var node = el(base);
    if (!node) return;
    node.textContent = message;
    node.className = "status show " + (kind || "info");
  }

  function hideStatus(base) {
    var node = el(base);
    if (node) node.className = "status";
  }

  function readSession() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch (e) { return null; }
  }

  function writeSession(session) {
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch (e) { /* ignore */ }
  }

  function clearSession() {
    try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
  }

  function expired(session) {
    if (!session || !session.access_token) return true;
    var expiresAt = Number(session.expires_at || 0);
    if (!expiresAt && session.expires_in) expiresAt = Math.floor(Date.now() / 1000) + Number(session.expires_in);
    return !expiresAt || expiresAt * 1000 <= Date.now() + 30000;
  }

  async function refreshSession(session) {
    if (!session || !session.refresh_token) return null;
    try {
      var response = await fetch(SUPABASE_URL + "/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: ANON_KEY },
        body: JSON.stringify({ refresh_token: session.refresh_token })
      });
      if (!response.ok) return null;
      var data = await response.json();
      var next = {
        access_token: data.access_token,
        refresh_token: data.refresh_token || session.refresh_token,
        expires_in: data.expires_in,
        expires_at: data.expires_at || Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600),
        token_type: data.token_type || "bearer",
        user: data.user || session.user
      };
      writeSession(next);
      return next;
    } catch (e) {
      return null;
    }
  }

  async function ensureSession() {
    var session = readSession();
    if (!session) return null;
    if (expired(session)) session = await refreshSession(session);
    if (!session || expired(session)) { clearSession(); return null; }
    return session;
  }

  async function fetchUser(token) {
    try {
      var response = await fetch(SUPABASE_URL + "/auth/v1/user", {
        headers: { apikey: ANON_KEY, Authorization: "Bearer " + token }
      });
      if (!response.ok) return null;
      return await response.json();
    } catch (e) {
      return null;
    }
  }

  function randomString(length) {
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
    var result = "";
    var values = new Uint8Array(length);
    crypto.getRandomValues(values);
    for (var i = 0; i < length; i += 1) result += chars[values[i] % chars.length];
    return result;
  }

  async function sha256Base64Url(value) {
    var data = new TextEncoder().encode(value);
    var digest = await crypto.subtle.digest("SHA-256", data);
    var bytes = new Uint8Array(digest);
    var binary = "";
    for (var i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function cleanUrl() {
    try { history.replaceState({}, document.title, location.pathname); } catch (e) { /* ignore */ }
  }

  function mapAuthError(data) {
    var message = String((data && (data.error_description || data.msg || data.error)) || "");
    if (/invalid login credentials/i.test(message)) return t("البريد أو كلمة المرور غير صحيحة.", "Incorrect email or password.");
    if (/email not confirmed/i.test(message)) return t("يرجى تأكيد البريد الإلكتروني أولاً.", "Please confirm your email first.");
    if (/provider is not enabled/i.test(message)) return t("تسجيل الدخول بفيسبوك غير مفعّل حاليًا.", "Facebook sign-in is not enabled in the current live version.");
    return message || t("تعذّر تسجيل الدخول.", "Sign-in failed.");
  }

  function showSignedOut() {
    var signin = el("signin-panel");
    var deletion = el("delete-panel");
    var receipt = el("receipt");
    if (signin) signin.style.display = "";
    if (deletion) deletion.classList.remove("show");
    if (receipt) receipt.classList.remove("show");
    var email = el("signed-in-email");
    if (email) email.textContent = "";
    var confirm = el("confirm-delete");
    if (confirm) confirm.value = "";
  }

  function showSignedIn(user) {
    var signin = el("signin-panel");
    var deletion = el("delete-panel");
    if (signin) signin.style.display = "none";
    if (deletion) deletion.classList.add("show");
    var email = el("signed-in-email");
    if (email) email.textContent = (user && (user.email || user.id)) || "";
    hideStatus("delete-status");
  }

  async function restoreSession() {
    var session = await ensureSession();
    if (!session) { showSignedOut(); return; }
    var user = await fetchUser(session.access_token);
    if (!user) { clearSession(); showSignedOut(); return; }
    session.user = user;
    writeSession(session);
    showSignedIn(user);
  }

  async function handleCallback() {
    var params = new URLSearchParams(location.search);
    var hash = new URLSearchParams(location.hash.replace(/^#/, ""));
    var error = params.get("error") || hash.get("error");
    if (error) {
      var description = params.get("error_description") || hash.get("error_description") || error;
      showStatus("signin-status", mapAuthError({ error_description: description }), "err");
      cleanUrl();
      await restoreSession();
      return;
    }

    var accessToken = hash.get("access_token");
    if (accessToken) {
      writeSession({
        access_token: accessToken,
        refresh_token: hash.get("refresh_token") || null,
        expires_in: Number(hash.get("expires_in") || 3600),
        expires_at: hash.get("expires_at")
          ? Number(hash.get("expires_at"))
          : Math.floor(Date.now() / 1000) + Number(hash.get("expires_in") || 3600),
        token_type: hash.get("token_type") || "bearer",
        user: null
      });
      cleanUrl();
      await restoreSession();
      return;
    }

    var code = params.get("code");
    if (code) {
      var verifier = null;
      try { verifier = sessionStorage.getItem(PKCE_KEY); } catch (e) { verifier = null; }
      if (!verifier) {
        showStatus("signin-status", t("تعذّر إكمال تسجيل الدخول. أعد المحاولة.", "Could not complete sign-in. Try again."), "err");
        cleanUrl();
        await restoreSession();
        return;
      }
      try { sessionStorage.removeItem(PKCE_KEY); } catch (e) { /* ignore */ }
      var redirectUri = location.origin + "/?legal=deletion";
      try {
        var response = await fetch(SUPABASE_URL + "/auth/v1/token?grant_type=pkce", {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: ANON_KEY },
          body: JSON.stringify({
            auth_code: code,
            code_verifier: verifier,
            redirect_to: redirectUri
          })
        });
        var data = await response.json().catch(function () { return null; });
        if (!response.ok || !data || !data.access_token) {
          showStatus("signin-status", mapAuthError(data), "err");
          cleanUrl();
          await restoreSession();
          return;
        }
        writeSession({
          access_token: data.access_token,
          refresh_token: data.refresh_token || null,
          expires_in: data.expires_in,
          expires_at: data.expires_at || Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600),
          token_type: data.token_type || "bearer",
          user: data.user || null
        });
        cleanUrl();
        await restoreSession();
      } catch (e) {
        showStatus("signin-status", t("تعذّر إكمال تسجيل الدخول. أعد المحاولة.", "Could not complete sign-in. Try again."), "err");
        cleanUrl();
        await restoreSession();
      }
    }
  }

  async function emailLogin(email, password) {
    showStatus("signin-status", t("جارٍ تسجيل الدخول...", "Signing in..."), "info");
    try {
      var response = await fetch(SUPABASE_URL + "/auth/v1/token?grant_type=password", {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: ANON_KEY },
        body: JSON.stringify({ email: email, password: password })
      });
      var data = await response.json().catch(function () { return null; });
      if (!response.ok || !data || !data.access_token) {
        showStatus("signin-status", mapAuthError(data), "err");
        return;
      }
      writeSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token || null,
        expires_in: data.expires_in,
        expires_at: data.expires_at || Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600),
        token_type: data.token_type || "bearer",
        user: data.user || null
      });
      await restoreSession();
    } catch (e) {
      showStatus("signin-status", t("تعذّر تسجيل الدخول.", "Sign-in failed."), "err");
    }
  }

  async function startOAuth(provider) {
    try {
      var verifier = randomString(64);
      var challenge = await sha256Base64Url(verifier);
      sessionStorage.setItem(PKCE_KEY, verifier);
      sessionStorage.setItem(OAUTH_FLAG, "1");
      var redirectUri = location.origin + "/?legal=deletion";
      var url = SUPABASE_URL + "/auth/v1/authorize?provider=" + encodeURIComponent(provider) +
        "&redirect_to=" + encodeURIComponent(redirectUri) +
        "&code_challenge=" + encodeURIComponent(challenge) +
        "&code_challenge_method=S256";
      location.href = url;
    } catch (e) {
      showStatus("signin-status", t("تعذّر بدء تسجيل الدخول.", "Could not start sign-in."), "err");
    }
  }

  function clearLocalData(showStatusFlag) {
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i += 1) keys.push(localStorage.key(i));
      keys.forEach(function (key) {
        if (key && (key.indexOf("thimar.") === 0 || key.indexOf("thimar_") === 0 || key.indexOf("thimar-") === 0) && key !== "thimar.legal.lang") {
          localStorage.removeItem(key);
        }
      });
    } catch (e) { /* ignore */ }
    try {
      if ("caches" in window) {
        caches.keys().then(function (names) {
          names.forEach(function (name) {
            if (name.toLowerCase().indexOf("thimar") !== -1) caches.delete(name);
          });
        }).catch(function () { /* ignore */ });
      }
    } catch (e) { /* ignore */ }
    if (showStatusFlag) {
      showStatus("local-status", t("تم مسح البيانات المحلية من هذا الجهاز.", "Local data on this device has been cleared."), "ok");
    }
  }

  async function deleteAccount() {
    var session = await ensureSession();
    if (!session) {
      showSignedOut();
      showStatus("delete-status", t("سجّل الدخول مرة أخرى.", "Sign in again."), "err");
      return;
    }
    var input = String((el("confirm-delete") && el("confirm-delete").value) || "").trim().toUpperCase();
    if (input !== "DELETE") {
      showStatus("delete-status", t("اكتب DELETE للتأكيد.", "Type DELETE to confirm."), "err");
      return;
    }
    var button = el("delete-account");
    if (button) button.disabled = true;
    showStatus("delete-status", t("جارٍ حذف الحساب والبيانات...", "Deleting account and data..."), "info");
    try {
      var response = await fetch("/api/privacy/delete-account", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + session.access_token
        },
        body: JSON.stringify({ confirm: "DELETE" })
      });
      var data = await response.json().catch(function () { return null; });
      if (button) button.disabled = false;
      if (response.status === 401 && data && data.error === "REAUTH_REQUIRED") {
        clearSession();
        showSignedOut();
        showStatus("delete-status", t("انتهت صلاحية جلسة الدخول. سجّل الدخول مرة أخرى.", "Your sign-in session expired. Sign in again."), "err");
        return;
      }
      if (!response.ok) {
        showStatus("delete-status", (data && (data.detail || data.error)) || t("فشل حذف الحساب.", "Account deletion failed."), "err");
        return;
      }
      var receipt = el("receipt");
      var receiptId = el("receipt-id");
      var receiptTime = el("receipt-time");
      if (receiptId) receiptId.textContent = data && data.requestId ? data.requestId : "";
      if (receiptTime) receiptTime.textContent = t("وقت التنفيذ: ", "Completed at: ") + new Date((data && data.deletedAt) || Date.now()).toLocaleString();
      if (el("delete-panel")) el("delete-panel").classList.remove("show");
      if (receipt) receipt.classList.add("show");
      clearSession();
      clearLocalData(false);
      showStatus("delete-status", t("تم حذف الحساب والبيانات المرتبطة به.", "Your account and linked data have been deleted."), "ok");
    } catch (e) {
      if (button) button.disabled = false;
      showStatus("delete-status", t("تعذّر الاتصال بالخادم.", "Could not reach the server."), "err");
    }
  }

  function attachHandlers() {
    var forms = document.querySelectorAll("[id^='email-form']");
    forms.forEach(function (form) {
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var idSuffix = form.id === "email-form" ? "" : "-en";
        var emailInput = document.getElementById("email" + idSuffix);
        var passwordInput = document.getElementById("password" + idSuffix);
        var email = emailInput ? emailInput.value.trim() : "";
        var password = passwordInput ? passwordInput.value : "";
        if (!email || !password) return;
        // Keep the active language stable while the async request runs.
        emailLogin(email, password);
      });
    });

    var googleButtons = document.querySelectorAll("[id^='google-login']");
    googleButtons.forEach(function (button) {
      button.addEventListener("click", function () { startOAuth("google"); });
    });

    var facebookButtons = document.querySelectorAll("[id^='facebook-login']");
    facebookButtons.forEach(function (button) {
      button.addEventListener("click", function () { startOAuth("facebook"); });
    });

    var deleteButtons = document.querySelectorAll("[id^='delete-account']");
    deleteButtons.forEach(function (button) {
      button.addEventListener("click", function () { deleteAccount(); });
    });

    var signoutButtons = document.querySelectorAll("[id^='signout']");
    signoutButtons.forEach(function (button) {
      button.addEventListener("click", function () {
        clearSession();
        showSignedOut();
        restoreSession();
      });
    });

    var clearButtons = document.querySelectorAll("[id^='clear-local']");
    clearButtons.forEach(function (button) {
      button.addEventListener("click", function () { clearLocalData(true); });
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    attachHandlers();
    var hasCallback = location.search.indexOf("code=") !== -1 ||
      location.search.indexOf("error=") !== -1 ||
      location.hash.indexOf("access_token") !== -1 ||
      location.hash.indexOf("error=") !== -1;
    if (hasCallback) {
      handleCallback();
    } else {
      restoreSession();
    }
  });
})();
