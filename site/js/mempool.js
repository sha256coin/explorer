      const API_BASE = window.location.origin;
      let autoRefreshInterval = null;
      let mempoolTransactions = new Map();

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

      // Load mempool
      async function loadMempool() {
        const refreshBtn = document.getElementById('refresh-btn');
        const refreshIcon = document.getElementById('refresh-icon');

        refreshBtn.classList.add('loading');
        refreshBtn.disabled = true;

        try {
          const response = await fetch(`${API_BASE}/api/mempool`);
          const data = await response.json();

          if (data.error) {
            showError(data.error);
            return;
          }

          const transactions = data.transactions || [];
          const stats = data.stats || { count: 0, totalSize: 0, totalFees: 0, totalVSize: 0 };

          // Update stats
          document.getElementById('stat-count').textContent = stats.count.toLocaleString();
          document.getElementById('stat-size').textContent = formatBytes(stats.totalSize);
          document.getElementById('stat-fees').textContent = `${stats.totalFees.toFixed(8)} S256`;
          document.getElementById('stat-avg-fee').textContent = stats.count > 0
            ? `${(stats.totalFees / stats.count).toFixed(8)} S256`
            : '0 S256';

          if (transactions.length === 0) {
            document.getElementById('mempool-stats-section').style.display = 'none';
            document.getElementById('mempool-content').innerHTML = `
              <div class="mempool-empty">
                <div class="mempool-empty-icon">✨</div>
                <h2>Mempool is Empty</h2>
                <p style="color: var(--text-light);">No unconfirmed transactions at the moment. All transactions have been mined!</p>
              </div>
            `;
            return;
          }

          document.getElementById('mempool-stats-section').style.display = 'block';

          // Update Pressure Monitor
          updatePressureMonitor(stats);

          // Update Visual Blocks
          updateVisualBlocks(transactions);

          // Populate the mempoolTransactions map
          mempoolTransactions.clear();
          transactions.forEach(tx => {
            mempoolTransactions.set(tx.txid, tx);
          });

          renderMempoolTable(transactions);
        } catch (error) {
          console.error('Error loading mempool:', error);
          showError('Failed to load mempool data. Please try again later.');
        } finally {
          refreshBtn.classList.remove('loading');
          refreshBtn.disabled = false;
        }
      }

      function updatePressureMonitor(stats) {
        const MAX_BLOCK_SIZE = 1000000; // 1MB standard S256 block size
        const pressure = Math.min((stats.totalSize / MAX_BLOCK_SIZE) * 100, 100);
        
        const bar = document.getElementById('pressure-bar');
        const percent = document.getElementById('pressure-percent');
        const text = document.getElementById('pressure-text');

        bar.style.width = `${pressure}%`;
        percent.textContent = `${pressure.toFixed(1)}%`;

        if (pressure > 90) {
          text.textContent = "CRITICAL CONGESTION";
          bar.style.filter = "hue-rotate(-45deg) brightness(1.2)";
        } else if (pressure > 50) {
          text.textContent = "HIGH PRESSURE";
          bar.style.filter = "none";
        } else if (pressure > 20) {
          text.textContent = "MODERATE TRAFFIC";
          bar.style.filter = "none";
        } else {
          text.textContent = "STABLE";
          bar.style.filter = "none";
        }
      }

      function updateVisualBlocks(transactions) {
        const MAX_BLOCK_VSIZE = 1000000; // 1MB
        const blocks = [];
        let currentBlock = { vsize: 0, txs: [], fees: 0 };

        // Sort by fee rate descending to simulate miner selection
        const sortedTxs = [...transactions].sort((a, b) => {
          const rateA = a.fees?.base && a.vsize ? a.fees.base / a.vsize : 0;
          const rateB = b.fees?.base && b.vsize ? b.fees.base / b.vsize : 0;
          return rateB - rateA;
        });

        sortedTxs.forEach(tx => {
          if (currentBlock.vsize + tx.vsize > MAX_BLOCK_VSIZE) {
            blocks.push(currentBlock);
            currentBlock = { vsize: 0, txs: [], fees: 0 };
          }
          currentBlock.vsize += tx.vsize;
          currentBlock.fees += (tx.fees?.base || 0);
          currentBlock.txs.push(tx);
        });
        blocks.push(currentBlock);

        const container = document.getElementById('visual-blocks');
        container.innerHTML = blocks.map((block, i) => {
          const fullness = (block.vsize / MAX_BLOCK_VSIZE) * 100;
          return `
            <div class="mempool-block ${i === 0 ? 'active' : ''}">
              <div class="mempool-block-header">
                <span>${i === 0 ? 'Next Block' : `Pending Block +${i}`}</span>
                <span>${(block.vsize / 1024).toFixed(0)} KB</span>
              </div>
              <div class="mempool-block-body">
                ${block.txs.map(tx => {
                  const feeRate = tx.fees?.base && tx.vsize ? (tx.fees.base / tx.vsize) * 100000000 / 1000 : 0; // sat/vB
                  let colorClass = 'tx-fee-blue';
                  if (feeRate > 100) colorClass = 'tx-fee-purple';
                  else if (feeRate > 50) colorClass = 'tx-fee-red';
                  else if (feeRate > 10) colorClass = 'tx-fee-orange';
                  else if (feeRate > 5) colorClass = 'tx-fee-yellow';
                  else if (feeRate > 1) colorClass = 'tx-fee-green';

                  return `<div class="mempool-tx-pixel ${colorClass}" 
                               title="${feeRate.toFixed(2)} sat/vB | ${formatBytes(tx.size)}"
                               data-action="showTransactionModal" data-args="${daArgs(tx.txid)}"></div>`;
                }).join('')}
              </div>
              <div class="mempool-block-footer">
                <div style="display: flex; justify-content: space-between; margin-bottom: 0.25rem;">
                  <span style="color: var(--text-light)">Total Fees</span>
                  <span style="font-weight: 700; color: var(--primary)">${block.fees.toFixed(4)} S256</span>
                </div>
                <div class="mempool-progress-bar">
                  <div class="mempool-progress-fill" style="width: ${fullness}%"></div>
                </div>
              </div>
            </div>
          `;
        }).join('');
      }

      function renderMempoolTable(transactions) {
        const content = document.getElementById('mempool-content');
        content.innerHTML = `
          <div class="mempool-table-container">
            <table class="mempool-table">
              <thead>
                <tr>
                  <th>Transaction Hash</th>
                  <th>Fee</th>
                  <th class="hide-mobile">Size</th>
                  <th class="hide-tablet">Time in Mempool</th>
                  <th class="hide-mobile">Fee Rate</th>
                </tr>
              </thead>
              <tbody>
                ${transactions.map(tx => {
                  const feeClass = getFeeClass(tx.fees?.base || 0);
                  const timeInMempool = Date.now() / 1000 - (tx.time || 0);

                  return `
                    <tr data-action="showTransactionModal" data-args="${daArgs(tx.txid)}">
                      <td>
                        <span class="tx-hash">${truncateHash(tx.txid)}</span>
                      </td>
                      <td>
                        <span class="fee-badge ${feeClass}">
                          ${(tx.fees?.base || 0).toFixed(8)} S256
                        </span>
                      </td>
                      <td class="hide-mobile">${formatBytes(tx.size || 0)}</td>
                      <td class="hide-tablet">
                        <span class="time-badge">${formatTimeAgo(timeInMempool)}</span>
                      </td>
                      <td class="hide-mobile">
                        ${tx.fees?.base && tx.vsize ? ((tx.fees.base / tx.vsize) * 1000).toFixed(2) : '0'} sat/vB
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      function getFeeClass(fee) {
        if (fee > 0.001) return 'fee-high';
        if (fee > 0.0001) return 'fee-medium';
        return 'fee-low';
      }

      function truncateHash(hash) {
        if (!hash) return 'N/A';
        if (hash.length <= 20) return hash;
        return `${hash.substring(0, 12)}...${hash.substring(hash.length - 8)}`;
      }

      function formatBytes(bytes) {
        if (!bytes) return '0 B';
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
      }

      function formatTimeAgo(seconds) {
        if (seconds < 60) return `${Math.floor(seconds)}s ago`;
        if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
        if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
        return `${Math.floor(seconds / 86400)}d ago`;
      }

      function showError(message) {
        document.getElementById('mempool-stats-section').style.display = 'none';
        document.getElementById('mempool-content').innerHTML = `
          <div class="error-message">
            <strong>Error:</strong> ${message}
          </div>
        `;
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
        loadMempool();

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

        // Auto-refresh every 10 seconds
        autoRefreshInterval = setInterval(loadMempool, 10000);
      });
    
