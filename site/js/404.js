      (function () {
        var root = document.documentElement;
        var icon = document.querySelector(".theme-icon");
        function setIcon() { icon.textContent = root.getAttribute("data-theme") === "dark" ? "☀️" : "🌙"; }
        setIcon();
        document.getElementById("theme-toggle").addEventListener("click", function () {
          var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
          root.setAttribute("data-theme", next);
          try { localStorage.setItem("theme", next); } catch (e) {}
          setIcon();
        });
        document.getElementById("hamburger").addEventListener("click", function () {
          ["hamburger", "nav-menu", "nav-controls"].forEach(function (id) {
            document.getElementById(id).classList.toggle("active");
          });
        });
        document.getElementById("current-year").textContent = new Date().getFullYear();
        // Show the address that was requested (textContent, so nothing is interpreted as HTML)
        var p = location.pathname + location.search;
        if (p && p !== "/404.html") {
          document.getElementById("nf-path-text").textContent = p.length > 120 ? p.slice(0, 117) + "..." : p;
          document.getElementById("nf-path").hidden = false;
        }
      })();
    
