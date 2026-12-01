      // Theme toggle functionality
      function initTheme() {
        const savedTheme = localStorage.getItem("theme") || "dark";
        document.documentElement.setAttribute("data-theme", savedTheme);
        updateThemeIcon(savedTheme);
      }

      function toggleTheme() {
        const currentTheme = document.documentElement.getAttribute("data-theme");
        const newTheme = currentTheme === "dark" ? "light" : "dark";
        document.documentElement.setAttribute("data-theme", newTheme);
        localStorage.setItem("theme", newTheme);
        updateThemeIcon(newTheme);
      }

      function updateThemeIcon(theme) {
        const icon = document.querySelector(".theme-icon");
        icon.textContent = theme === "dark" ? "☀️" : "🌙";
      }

      // Hamburger Menu Toggle
      function toggleMobileMenu() {
        const hamburger = document.getElementById("hamburger");
        const navMenu = document.getElementById("nav-menu");
        const navControls = document.getElementById("nav-controls");

        hamburger.classList.toggle("active");
        navMenu.classList.toggle("active");
        navControls.classList.toggle("active");
      }

      // Matrix Terminal Easter Egg
      let terminalContentLoaded = false;

      async function openMatrixTerminal() {
        const terminal = document.getElementById("matrix-terminal");
        terminal.classList.add("active");

        if (!terminalContentLoaded) {
          await loadCoinSupply();
          terminalContentLoaded = true;
        }
      }

      function closeMatrixTerminal() {
        const terminal = document.getElementById("matrix-terminal");
        terminal.classList.remove("active");
      }

      async function loadCoinSupply() {
        const content = document.getElementById("terminal-content");

        try {
          content.innerHTML = `
            <div class="terminal-line">Initializing secure connection...</div>
            <div class="terminal-line">Decrypting blockchain parameters...</div>
            <div class="terminal-line">Accessing S256_SUPPLY.dat...</div>
            <div class="terminal-line">Loading...</div>
          `;

          const response = await fetch('/COIN_SUPPLY.txt');
          const text = await response.text();

          setTimeout(() => {
            displayTerminalContent(text);
          }, 1000);

        } catch (error) {
          content.innerHTML = `
            <div class="terminal-line">ERROR: Unable to access COIN_SUPPLY.txt</div>
            <div class="terminal-line">Connection failed: ${error.message}</div>
            <div class="terminal-line"><span class="terminal-cursor"></span></div>
          `;
        }
      }

      function displayTerminalContent(text) {
        const content = document.getElementById("terminal-content");
        const lines = text.split('\n');

        content.innerHTML = `
          <div class="terminal-line">Connection established...</div>
          <div class="terminal-line">Decryption complete.</div>
          <div class="terminal-line">Displaying: COIN_SUPPLY.txt</div>
          <div class="terminal-line">═══════════════════════════════════════════════════════════════════</div>
          <br>
        `;

        lines.forEach((line, index) => {
          setTimeout(() => {
            const lineDiv = document.createElement('div');
            lineDiv.className = 'terminal-line';
            lineDiv.textContent = line;
            lineDiv.style.animationDelay = '0s';
            content.appendChild(lineDiv);
            content.scrollTop = content.scrollHeight;
          }, index * 20);
        });

        setTimeout(() => {
          const cursorDiv = document.createElement('div');
          cursorDiv.className = 'terminal-line';
          cursorDiv.innerHTML = '<br><span class="terminal-cursor"></span>';
          content.appendChild(cursorDiv);
          content.scrollTop = content.scrollHeight;
        }, lines.length * 20 + 100);
      }

      document.addEventListener("DOMContentLoaded", () => {
        initTheme();

        console.log(
          "%c S256 - Digital Platinum ",
          "background: linear-gradient(100deg, #2a3038 0%, #6b7482 45%, #2a3038 100%); color: white; font-size: 20px; padding: 10px;",
        );
        console.log(
          "%c Double the Work, Double the Value ",
          "color: #a85f00; font-size: 14px;",
        );

        // Hamburger menu
        const hamburger = document.getElementById("hamburger");
        if (hamburger) {
          hamburger.addEventListener("click", toggleMobileMenu);
        }

        // Close mobile menu when clicking a link
        const navLinks = document.querySelectorAll(".nav-link");
        navLinks.forEach(link => {
          link.addEventListener("click", () => {
            const navMenu = document.getElementById("nav-menu");
            const navControls = document.getElementById("nav-controls");
            const hamburger = document.getElementById("hamburger");

            if (navMenu && navMenu.classList.contains("active")) {
              hamburger.classList.remove("active");
              navMenu.classList.remove("active");
              navControls.classList.remove("active");
            }
          });
        });

        // Matrix Terminal Easter Egg
        const piSymbol = document.getElementById("pi-easter-egg");
        const terminalClose = document.getElementById("terminal-close");
        const matrixTerminal = document.getElementById("matrix-terminal");

        if (piSymbol) {
          piSymbol.addEventListener("click", openMatrixTerminal);
        }

        if (terminalClose) {
          terminalClose.addEventListener("click", closeMatrixTerminal);
        }

        if (matrixTerminal) {
          matrixTerminal.addEventListener("click", (e) => {
            if (e.target === matrixTerminal) {
              closeMatrixTerminal();
            }
          });
        }

        document
          .getElementById("theme-toggle")
          .addEventListener("click", toggleTheme);
      });

      // Smooth scroll for navigation
      document.querySelectorAll('.api-nav a').forEach(anchor => {
        anchor.addEventListener('click', function (e) {
          e.preventDefault();
          const target = document.querySelector(this.getAttribute('href'));
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      });
    
