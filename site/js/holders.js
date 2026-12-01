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

    // Distribution Charts
    let wealthChart = null;
    let concentrationChart = null;

    function initCharts(holders, circulatingSupply) {
      if (holders.length === 0 || circulatingSupply === 0) return;

      // 1. Wealth Distribution Data
      const wealthGroups = [
        { label: 'Whales (> 1%)', min: circulatingSupply * 0.01, color: '#f5a524', count: 0, total: 0 },
        { label: 'Investors (0.1% - 1%)', min: circulatingSupply * 0.001, max: circulatingSupply * 0.01, color: '#c9d0da', count: 0, total: 0 },
        { label: 'Holders (0.01% - 0.1%)', min: circulatingSupply * 0.0001, max: circulatingSupply * 0.001, color: '#5b9bd5', count: 0, total: 0 },
        { label: 'Community (< 0.01%)', max: circulatingSupply * 0.0001, color: '#c2683a', count: 0, total: 0 }
      ];

      holders.forEach(h => {
        for (const group of wealthGroups) {
          if (group.min && h.balance < group.min) continue;
          if (group.max && h.balance >= group.max) continue;
          group.count++;
          group.total += h.balance;
          break;
        }
      });

      // 2. Concentration Data
      const top10 = holders.slice(0, 10).reduce((sum, h) => sum + h.balance, 0);
      const top50 = holders.slice(0, 50).reduce((sum, h) => sum + h.balance, 0);
      const top100 = holders.slice(0, 100).reduce((sum, h) => sum + h.balance, 0);
      const others = circulatingSupply - top100;

      const concentrationData = [
        { label: 'Top 10', value: top10, color: '#f5a524' },
        { label: '11 - 50', value: top50 - top10, color: '#c9d0da' },
        { label: '51 - 100', value: top100 - top50, color: '#5b9bd5' },
        { label: 'Others', value: Math.max(0, others), color: '#4a5160' }
      ];

      renderPieChart('wealthChart', wealthGroups.map(g => g.label), wealthGroups.map(g => g.total), wealthGroups.map(g => g.color), 'wealth-info', circulatingSupply);
      renderPieChart('concentrationChart', concentrationData.map(d => d.label), concentrationData.map(d => d.value), concentrationData.map(d => d.color), 'concentration-info', circulatingSupply);
    }

    function renderPieChart(canvasId, labels, data, colors, infoId, total) {
      const ctx = document.getElementById(canvasId).getContext('2d');
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';

      if (canvasId === 'wealthChart' && wealthChart) wealthChart.destroy();
      if (canvasId === 'concentrationChart' && concentrationChart) concentrationChart.destroy();

      const config = {
        type: 'doughnut',
        data: {
          labels: labels,
          datasets: [{
            data: data,
            backgroundColor: colors,
            borderWidth: 2,
            borderColor: isDark ? '#13161b' : '#fff'
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: function (context) {
                  const value = context.raw;
                  const percent = ((value / total) * 100).toFixed(2);
                  return ` ${context.label}: ${value.toLocaleString()} S256 (${percent}%)`;
                }
              }
            }
          },
          cutout: '70%'
        }
      };

      const chart = new Chart(ctx, config);
      if (canvasId === 'wealthChart') wealthChart = chart;
      else concentrationChart = chart;

      // Render Legend
      const info = document.getElementById(infoId);
      info.innerHTML = labels.map((label, i) => `
          <div class="dist-item">
            <div class="dist-label">
              <div class="dist-color" style="background: ${colors[i]}"></div>
              ${label}
            </div>
            <div class="dist-value">${((data[i] / total) * 100).toFixed(2)}%</div>
          </div>
        `).join('');
    }

    // Load holders data
    async function loadHolders() {
      try {
        // Fetch more than 100 for distribution stats (e.g. 1000)
        const response = await fetch(`${API_BASE}/api/holders?limit=1000`);
        const data = await response.json();

        if (data.error) {
          showError(data.error);
          return;
        }

        const holders = data.holders || [];
        const circulatingSupply = data.circulatingSupply || 0;
        const topHoldersBalance = data.topHoldersBalance || 0;

        // Update stats
        document.getElementById('total-holders').textContent = data.totalHolders.toLocaleString();
        document.getElementById('circulating-supply').textContent = formatBalance(circulatingSupply);
        document.getElementById('top-holders-balance').textContent = formatBalance(topHoldersBalance);
        const topPercent = circulatingSupply > 0 ? Math.min((topHoldersBalance / circulatingSupply * 100), 100).toFixed(2) : 0;
        document.getElementById('top-holders-percent').textContent = topPercent + '%';

        // Initialize Charts
        initCharts(holders, circulatingSupply);

        // Render holders table
        if (holders.length === 0) {
          document.getElementById('holders-content').innerHTML = `
              <div class="loading-container">
                <h2>No Holders Data</h2>
                <p>No address data available yet.</p>
              </div>
            `;
          return;
        }

        // Only show top 100 in table for performance
        renderHoldersTable(holders.slice(0, 100));
      } catch (error) {
        console.error('Error loading holders:', error);
        showError('Failed to load holders data. Please try again later.');
      }
    }

    function renderHoldersTable(holders) {
      const content = document.getElementById('holders-content');
      content.innerHTML = `
          <div class="holders-table-container">
            <table class="holders-table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Address</th>
                  <th>Balance</th>
                  <th>% of Supply</th>
                  <th class="hide-mobile">Transactions</th>
                </tr>
              </thead>
              <tbody>
                ${holders.map(holder => `
                  <tr data-href="/address/${daAttr(holder.address)}">
                    <td>
                      <span class="rank-badge" style="${getRankStyle(holder.rank)}">
                        ${holder.rank}
                      </span>
                    </td>
                    <td>
                      <span class="address-cell">${truncateAddress(holder.address)}</span>
                    </td>
                    <td>
                      <div class="balance-cell">${formatBalance(holder.balance)} S256</div>
                    </td>
                    <td>
                      <div>${Math.min(holder.percentage, 100).toFixed(4)}%</div>
                      <div class="percentage-bar">
                        <div class="percentage-fill" style="width: ${Math.min(holder.percentage * 10, 100)}%"></div>
                      </div>
                    </td>
                    <td class="hide-mobile">${holder.txCount.toLocaleString()}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
    }

    // Calculate gradient color from yellow (rank 1) to blue (rank 100)
    function getRankGradientColor(rank) {
      // Rank 1: Yellow (#FFD700 - 255, 215, 0)
      // Rank 100: Blue (#0080FF - 0, 128, 255)
      const startColor = { r: 255, g: 215, b: 0 };
      const endColor = { r: 0, g: 128, b: 255 };

      // Calculate interpolation factor (0 to 1)
      const factor = Math.min(Math.max((rank - 1) / 99, 0), 1);

      // Interpolate each color channel
      const r = Math.round(startColor.r + (endColor.r - startColor.r) * factor);
      const g = Math.round(startColor.g + (endColor.g - startColor.g) * factor);
      const b = Math.round(startColor.b + (endColor.b - startColor.b) * factor);

      // Create gradient background
      const lightness = 0.85; // Make end color lighter
      const r2 = Math.round(r + (255 - r) * lightness * factor);
      const g2 = Math.round(g + (255 - g) * lightness * factor);
      const b2 = Math.round(b + (255 - b) * lightness * factor);

      return {
        background: `linear-gradient(135deg, rgb(${r}, ${g}, ${b}) 0%, rgb(${r2}, ${g2}, ${b2}) 100%)`,
        color: factor < 0.5 ? '#000' : '#fff', // Dark text for yellow, white for blue
        shadow: `0 4px 12px rgba(${r}, ${g}, ${b}, 0.4)`
      };
    }

    function getRankStyle(rank) {
      const gradientColors = getRankGradientColor(rank);
      return `background: ${gradientColors.background}; color: ${gradientColors.color}; box-shadow: ${gradientColors.shadow};`;
    }

    function truncateAddress(address) {
      if (!address) return 'N/A';
      if (address.length <= 20) return address;
      return `${address.substring(0, 10)}...${address.substring(address.length - 10)}`;
    }

    function formatBalance(balance) {
      if (balance >= 1000000) {
        return (balance / 1000000).toFixed(2) + 'M';
      } else if (balance >= 1000) {
        return (balance / 1000).toFixed(2) + 'K';
      }
      return balance.toFixed(2);
    }

    function showError(message) {
      document.getElementById('holders-content').innerHTML = `
          <div class="error-message">
            <strong>Error:</strong> ${message}
          </div>
        `;
      document.getElementById('total-holders').textContent = '0';
      document.getElementById('circulating-supply').textContent = '0';
      document.getElementById('top-holders-balance').textContent = '0';
      document.getElementById('top-holders-percent').textContent = '0%';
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
    // Rank Search Functionality
    async function handleRankSearch() {
      const input = document.getElementById('rank-search-input').value.trim();
      const resultContainer = document.getElementById('rank-result');
      const btn = document.getElementById('rank-search-btn');

      if (!input) return;

      // Clear previous result and show loading
      resultContainer.style.display = 'block';
      resultContainer.innerHTML = '<div style="text-align: center; padding: 1rem;"><div class="spinner" style="width: 24px; height: 24px; margin-bottom: 0.5rem;"></div><p>Searching Rich List...</p></div>';
      btn.disabled = true;

      try {
        let url = `${API_BASE}/api/holders/rank?`;
        // Simple check: if it contains letters, it's probably an address
        if (/[a-zA-Z]/.test(input)) {
          url += `address=${input}`;
        } else {
          url += `balance=${input}`;
        }

        const response = await fetch(url);
        const data = await response.json();

        if (data.error) {
          resultContainer.innerHTML = `<div style="color: #ff4444; text-align: center; padding: 0.5rem;">❌ ${data.error}</div>`;
        } else {
          const isAddress = !!data.address;
          const rankLabel = data.rank <= 100 ? "💎 Top Holder" : "Ranked Holder";

          resultContainer.innerHTML = `
              <div class="rank-result-grid">
                <div class="rank-result-item">
                  <div class="rank-result-label">Rank</div>
                  <div class="rank-result-value highlight">#${data.rank.toLocaleString()}</div>
                </div>
                <div class="rank-result-item">
                  <div class="rank-result-label">${isAddress ? 'Address Balance' : 'Simulated Balance'}</div>
                  <div class="rank-result-value">${(data.balance || data.searchBalance).toLocaleString()} S256</div>
                </div>
                <div class="rank-result-item">
                  <div class="rank-result-label">% of Supply</div>
                  <div class="rank-result-value">${data.percentage.toFixed(4)}%</div>
                </div>
                <div class="rank-result-item">
                  <div class="rank-result-label">Status</div>
                  <div class="rank-result-value" style="color: ${data.rank <= 100 ? 'var(--primary)' : 'var(--text)'}">${rankLabel}</div>
                </div>
              </div>
            `;
        }
      } catch (error) {
        resultContainer.innerHTML = '<div style="color: #ff4444; text-align: center; padding: 0.5rem;">⚠️ Connection error. Please try again.</div>';
        console.error('Rank lookup error:', error);
      } finally {
        btn.disabled = false;
      }
    }

    document.addEventListener("DOMContentLoaded", () => {
      initTheme();
      loadHolders();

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

      // Rank search
      const rankSearchBtn = document.getElementById('rank-search-btn');
      const rankSearchInput = document.getElementById('rank-search-input');

      if (rankSearchBtn) {
        rankSearchBtn.addEventListener('click', handleRankSearch);
      }

      if (rankSearchInput) {
        rankSearchInput.addEventListener('keypress', (e) => {
          if (e.key === 'Enter') {
            handleRankSearch();
          }
        });
      }

      // Auto-refresh every 5 minutes
      setInterval(loadHolders, 300000);
    });
  
