// Click handling without inline onclick attributes, so the Content-Security-Policy
// can drop 'unsafe-inline' for scripts. Markup uses:
//   data-action="fn"            data-args='[1, "x"]'    -> calls window.fn(1, "x")
//   data-action="a;b"           data-args='[[], ["x"]]' -> a(); b("x")
//   data-action="stop"                                  -> swallows the click for parent actions
//   data-href="/tx/abc"                                 -> navigates there
// Build data-args in templates with daArgs(...) and plain attribute values with daAttr(v).
(function () {
  function daAttr(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }
  window.daAttr = daAttr;
  window.daArgs = function () {
    return daAttr(JSON.stringify(Array.prototype.slice.call(arguments)));
  };

  document.addEventListener("click", function (event) {
    var el = event.target.closest && event.target.closest("[data-action],[data-href]");
    if (!el) return;
    var action = el.getAttribute("data-action");
    if (action) {
      if (action === "stop") return;
      var args = [];
      try {
        args = JSON.parse(el.getAttribute("data-args") || "[]");
      } catch (e) {
        return;
      }
      var names = action.split(";");
      if (names.length === 1) args = [args];
      names.forEach(function (name, i) {
        var fn = window[name];
        if (typeof fn === "function") fn.apply(null, args[i] || []);
      });
    } else {
      var href = el.getAttribute("data-href");
      if (href) window.location.href = href;
    }
  });
})();
