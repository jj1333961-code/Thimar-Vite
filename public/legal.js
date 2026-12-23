(function () {
  var KEY = "thimar.legal.lang";
  var html = document.documentElement;
  var params = new URLSearchParams(window.location.search);
  var requested = params.get("lang");
  var saved = "";
  try { saved = localStorage.getItem(KEY) || ""; } catch (e) { saved = ""; }
  var initial = requested === "en" || requested === "ar" ? requested : saved;
  if (initial !== "en" && initial !== "ar") {
    initial = (navigator.language || "ar").toLowerCase().indexOf("ar") === 0 ? "ar" : "en";
  }

  function apply(lang) {
    var next = lang === "en" ? "en" : "ar";
    html.setAttribute("lang", next);
    html.setAttribute("dir", next === "ar" ? "rtl" : "ltr");
    var titleAr = document.body.getAttribute("data-title-ar");
    var titleEn = document.body.getAttribute("data-title-en");
    if (titleAr && titleEn) document.title = next === "ar" ? titleAr : titleEn;
    var buttons = document.querySelectorAll("[data-set-lang]");
    for (var i = 0; i < buttons.length; i += 1) {
      buttons[i].setAttribute("aria-pressed", buttons[i].getAttribute("data-set-lang") === next ? "true" : "false");
    }
    try { localStorage.setItem(KEY, next); } catch (e) { /* ignore */ }
  }

  var buttons = document.querySelectorAll("[data-set-lang]");
  for (var i = 0; i < buttons.length; i += 1) {
    buttons[i].addEventListener("click", function (event) {
      apply(event.currentTarget.getAttribute("data-set-lang"));
    });
  }
  apply(initial);
})();
