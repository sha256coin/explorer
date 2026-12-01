      const API_BASE = window.location.origin;
      let currentPage = 1;
      const txsPerPage = 20;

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

      // Load transactions
      async function loadTransactions(page = 1) {
        try {
          currentPage = page;
          const response = await fetch(`${API_BASE}/api/transactions/recent/${txsPerPage}?page=${page}`);
          const transactions = await response.json();

          if (transactions.error) {
            showError(transactions.error);
            return;
          }

          if (transactions.length === 0) {
            document.getElementById('transactions-content').innerHTML = `
              <div class="loading-container">
                <h2>No Transactions</h2>
                <p>No transaction data available yet.</p>
              </div>
            `;
            return;
          }

          renderTransactionsTable(transactions);
          renderPagination(page);
        } catch (error) {
          console.error('Error loading transactions:', error);
          showError('Failed to load transactions. Please try again later.');
        }
      }

      function renderTransactionsTable(transactions) {
        const content = document.getElementById('transactions-content');
        content.innerHTML = `
          <div class="transactions-table-container">
            <table class="transactions-table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Transaction Hash</th>
                  <th>Block</th>
                  <th class="hide-mobile">Time</th>
                  <th class="hide-tablet">Size</th>
                  <th>Value</th>
                  <th class="hide-mobile">Confirmations</th>
                </tr>
              </thead>
              <tbody>
                ${transactions.map(tx => `
                  <tr data-href="/tx/${daAttr(tx.txid)}">
                    <td>
                      <span class="tx-badge ${tx.isCoinbase ? 'badge-coinbase' : 'badge-regular'}">
                        ${tx.isCoinbase ? '⛏️ Coinbase' : '💸 Transfer'}
                      </span>
                    </td>
                    <td>
                      <span class="tx-hash">${truncateHash(tx.txid)}</span>
                    </td>
                    <td>
                      <a href="/block/${tx.blockheight}" class="block-link" data-action="stop">
                        ${tx.blockheight || 'Pending'}
                      </a>
                    </td>
                    <td class="hide-mobile">${formatTime(tx.time || tx.blocktime)}</td>
                    <td class="hide-tablet">${formatBytes(tx.size)}</td>
                    <td>
                      <div class="value-cell">${tx.totalOutput.toFixed(4)} S256</div>
                    </td>
                    <td class="hide-mobile">
                      <span class="confirmations-cell">${tx.confirmations ? tx.confirmations.toLocaleString() : '0'}</span>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      function renderPagination(page) {
        const container = document.getElementById('pagination-container');
        container.innerHTML = `
          <div class="pagination">
            <button class="page-btn ${page <= 1 ? 'disabled' : ''}" data-action="loadTransactions" data-args="${daArgs(page - 1)}" ${page <= 1 ? 'disabled' : ''}>
              ← Previous
            </button>
            <span class="page-info">Page ${page}</span>
            <button class="page-btn" data-action="loadTransactions" data-args="${daArgs(page + 1)}">
              Next →
            </button>
          </div>
        `;
      }

      function truncateHash(hash) {
        if (!hash) return 'N/A';
        if (hash.length <= 20) return hash;
        return `${hash.substring(0, 12)}...${hash.substring(hash.length - 8)}`;
      }

      function formatTime(timestamp) {
        if (!timestamp || isNaN(timestamp)) return "Unknown";
        const date = new Date(timestamp * 1000);
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        const hours = String(date.getHours()).padStart(2, '0');
        const minutes = String(date.getMinutes()).padStart(2, '0');
        const seconds = String(date.getSeconds()).padStart(2, '0');
        return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
      }

      function formatBytes(bytes) {
        if (!bytes) return '0 B';
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
      }

      function showError(message) {
        document.getElementById('transactions-content').innerHTML = `
          <div class="error-message">
            <strong>Error:</strong> ${message}
          </div>
        `;
      }

      // Search functionality
      async function performSearch() {
        const query = document.getElementById("header-search").value.trim();
        if (!query) return;

        // Check if query looks like an address and validate format
        if (query.startsWith("s2") || query.startsWith("S")) {
          if (!validateAddress(query)) {
            alert("Invalid S256 address format. Valid formats: s2... (bech32) or S... (legacy)");
            return;
          }
        }

        try {
          const response = await fetch(`${API_BASE}/api/search/${encodeURIComponent(query)}`);
          const result = await response.json();

          if (result.error) {
            alert(result.error);
            return;
          }

          // Redirect based on result type
          if (result.type === "block") {
            window.location.href = `/block/${result.data.hash}`;
          } else if (result.type === "transaction") {
            window.location.href = `/tx/${result.data.txid}`;
          } else if (result.type === "address") {
            window.location.href = `/address/${result.data.address}`;
          }
        } catch (error) {
          console.error("Search error:", error);
          alert("Error performing search. Please try again.");
        }
      }

      // Validate S256 address format
      function validateAddress(address) {
        const bech32Regex = /^s21[ac-hj-np-z02-9]{38,86}$/;
        const legacyRegex = /^S[a-km-zA-HJ-NP-Z1-9]{25,34}$/;
        return bech32Regex.test(address) || legacyRegex.test(address);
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
        loadTransactions(1);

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
        document.getElementById("theme-toggle").addEventListener("click", toggleTheme);

        // Search functionality
        document.getElementById("header-search-btn").addEventListener("click", performSearch);
        document.getElementById("header-search").addEventListener("keypress", (e) => {
          if (e.key === "Enter") {
            performSearch();
          }
        });

        // Auto-refresh every 30 seconds
        setInterval(() => loadTransactions(currentPage), 30000);
      });
    
