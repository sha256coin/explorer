      const API_BASE = window.location.origin;

      // Theme Management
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

      // Load peers data
      async function loadPeers() {
        try {
          const response = await fetch(`${API_BASE}/api/peers`);
          const data = await response.json();

          if (data.error) {
            showError(data.error);
            return;
          }

          const peers = data.peers || [];

          // Update stats
          const inbound = peers.filter(p => p.inbound).length;
          const outbound = peers.length - inbound;
          const avgPing = peers.length > 0
            ? (peers.reduce((sum, p) => sum + (p.pingtime || 0), 0) / peers.length * 1000).toFixed(0)
            : 0;

          document.getElementById('total-peers').textContent = peers.length;
          document.getElementById('inbound-peers').textContent = inbound;
          document.getElementById('outbound-peers').textContent = outbound;
          document.getElementById('avg-ping').textContent = avgPing;

          // Render peers table
          if (peers.length === 0) {
            document.getElementById('peers-content').innerHTML = `
              <div class="no-peers">
                <h2>No Connected Peers</h2>
                <p>The node is not currently connected to any peers.</p>
              </div>
            `;
            return;
          }

          renderPeersTable(peers);
        } catch (error) {
          console.error('Error loading peers:', error);
          showError('Failed to load network peers. Please try again later.');
        }
      }

      function renderPeersTable(peers) {
        const content = document.getElementById('peers-content');
        content.innerHTML = `
          <div class="peers-table-container">
            <table class="peers-table">
              <thead>
                <tr>
                  <th>Country</th>
                  <th>Address</th>
                  <th>User Agent</th>
                  <th>Direction</th>
                  <th>Connection Time</th>
                  <th>Ping (ms)</th>
                  <th>Version</th>
                </tr>
              </thead>
              <tbody>
                ${peers.map(peer => `
                  <tr>
                    <td data-label="Country"><span title="${countryName(peer.countryCode)}"><span class="country-flag">${getCountryFlag(peer.countryCode)}</span> <span style="color: var(--text-light); font-size: 0.85rem;">${peer.countryCode || '??'}</span></span></td>
                    <td data-label="Address"><span class="peer-addr">${peer.addr || 'Unknown'}</span></td>
                    <td data-label="User Agent"><span class="peer-version">${truncateUserAgent(peer.subver || 'Unknown')}</span></td>
                    <td data-label="Direction"><span class="peer-badge ${peer.inbound ? 'badge-inbound' : 'badge-outbound'}">${peer.inbound ? 'Inbound' : 'Outbound'}</span></td>
                    <td data-label="Connected">${formatConnectionTime(peer.conntime)}</td>
                    <td data-label="Ping (ms)">${peer.pingtime ? (peer.pingtime * 1000).toFixed(0) : 'N/A'}</td>
                    <td data-label="Version">${peer.version || 'N/A'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      function getCountryFlag(countryCode) {
        if (!countryCode) {
          return '<span class="globe-icon">🌐</span>';
        }

        const code = countryCode.toLowerCase();
        return `<span class="fi fi-${code} country-flag"></span>`;
      }

      // Full country name for the flag tooltip, from the browser's own list
      const regionNames = typeof Intl.DisplayNames === 'function'
        ? new Intl.DisplayNames(['en'], { type: 'region' })
        : null;

      function countryName(countryCode) {
        if (!countryCode) return 'Unknown location';
        try {
          return regionNames?.of(countryCode.toUpperCase()) || countryCode;
        } catch (e) {
          return countryCode;
        }
      }

      function truncateUserAgent(agent) {
        const cleaned = agent.replace(/\//g, ' ').trim();
        return cleaned.length > 50 ? cleaned.substring(0, 47) + '...' : cleaned;
      }

      function formatConnectionTime(timestamp) {
        if (!timestamp) return 'Unknown';

        const now = Math.floor(Date.now() / 1000);
        const diff = now - timestamp;

        if (diff < 60) return `${diff}s`;
        if (diff < 3600) return `${Math.floor(diff / 60)}m`;
        if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
        return `${Math.floor(diff / 86400)}d`;
      }

      function showError(message) {
        document.getElementById('peers-content').innerHTML = `
          <div class="error-message">
            <strong>Error:</strong> ${message}
          </div>
        `;
        document.getElementById('total-peers').textContent = '0';
        document.getElementById('inbound-peers').textContent = '0';
        document.getElementById('outbound-peers').textContent = '0';
        document.getElementById('avg-ping').textContent = '0';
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

      // Initialize
      document.addEventListener("DOMContentLoaded", () => {
        initTheme();
        loadPeers();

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

        // Theme toggle
        document
          .getElementById("theme-toggle")
          .addEventListener("click", toggleTheme);

        // Auto-refresh every 30 seconds
        setInterval(loadPeers, 30000);
      });
    
