      const API_BASE = window.location.origin;
      let currentPeriod = 7;
      let charts = {};

      // Theme Management
      function initTheme() {
        const savedTheme = localStorage.getItem("theme") || "dark";
        document.documentElement.setAttribute("data-theme", savedTheme);
        updateThemeIcon(savedTheme);
        return savedTheme;
      }

      function toggleTheme() {
        const currentTheme = document.documentElement.getAttribute("data-theme");
        const newTheme = currentTheme === "dark" ? "light" : "dark";
        document.documentElement.setAttribute("data-theme", newTheme);
        localStorage.setItem("theme", newTheme);
        updateThemeIcon(newTheme);

        // Update all charts with new theme colors
        Object.keys(charts).forEach(key => {
          if (charts[key]) {
            updateChartTheme(charts[key]);
          }
        });
      }

      function updateThemeIcon(theme) {
        const icon = document.querySelector(".theme-icon");
        icon.textContent = theme === "dark" ? "☀️" : "🌙";
      }

      function getChartColors() {
        const theme = document.documentElement.getAttribute("data-theme");
        return {
          primary: theme === "dark" ? "#f5a524" : "#a85f00",
          secondary: theme === "dark" ? "#c9d0da" : "#586170",
          grid: theme === "dark" ? "rgba(214, 222, 235, 0.06)" : "rgba(20, 24, 31, 0.08)",
          text: theme === "dark" ? "#98a1b0" : "#586170"
        };
      }

      function updateChartTheme(chart) {
        const colors = getChartColors();
        chart.options.scales.x.ticks.color = colors.text;
        chart.options.scales.x.grid.color = colors.grid;
        chart.options.scales.y.ticks.color = colors.text;
        chart.options.scales.y.grid.color = colors.grid;
        chart.update();
      }

      // Change time period
      function changePeriod(days) {
        currentPeriod = days;

        // Update button states
        document.querySelectorAll('.period-btn').forEach(btn => {
          btn.classList.remove('active');
          if (parseInt(btn.dataset.period) === days) {
            btn.classList.add('active');
          }
        });

        // Reload all charts
        loadAllCharts();
      }

      // Load chart data
      async function loadChartData(metric) {
        const loadingEl = document.getElementById(`${metric}-loading`);
        if (loadingEl) loadingEl.style.display = 'flex';

        try {
          const response = await fetch(`${API_BASE}/api/charts/${metric}?days=${currentPeriod}`);
          const result = await response.json();

          if (result.error) {
            throw new Error(result.error);
          }

          return result.data;
        } catch (error) {
          console.error(`Error loading ${metric} chart:`, error);
          return [];
        } finally {
          if (loadingEl) loadingEl.style.display = 'none';
        }
      }

      // Create or update chart
      function createOrUpdateChart(canvasId, metric, label, data, yAxisCallback) {
        const ctx = document.getElementById(canvasId);
        if (!ctx) return;

        const colors = getChartColors();
        const labels = data.map(d => new Date(d.timestamp).toLocaleDateString());
        const values = data.map(d => d.value);

        const chartConfig = {
          type: 'line',
          data: {
            labels: labels,
            datasets: [{
              label: label,
              data: values,
              borderColor: colors.primary,
              backgroundColor: `${colors.primary}20`,
              borderWidth: 2,
              fill: true,
              tension: 0.4,
              pointRadius: 0,
              pointHoverRadius: 0
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: {
                display: false
              },
              tooltip: {
                mode: 'index',
                intersect: false,
                backgroundColor: 'rgba(0, 0, 0, 0.8)',
                titleColor: '#fff',
                bodyColor: '#fff',
                borderColor: colors.primary,
                borderWidth: 1,
                padding: 12,
                displayColors: false,
                callbacks: {
                  label: function(context) {
                    return yAxisCallback ? yAxisCallback(context.parsed.y) : context.parsed.y.toLocaleString();
                  }
                }
              }
            },
            scales: {
              x: {
                grid: {
                  color: colors.grid,
                  drawBorder: false
                },
                ticks: {
                  color: colors.text,
                  maxTicksLimit: 8,
                  autoSkip: true,
                  maxRotation: 0,
                  minRotation: 0
                }
              },
              y: {
                beginAtZero: true,
                grid: {
                  color: colors.grid,
                  drawBorder: false
                },
                ticks: {
                  color: colors.text,
                  callback: yAxisCallback || function(value) {
                    return value.toLocaleString();
                  }
                }
              }
            },
            interaction: {
              mode: 'nearest',
              axis: 'x',
              intersect: false
            }
          }
        };

        if (charts[metric]) {
          charts[metric].data.labels = labels;
          charts[metric].data.datasets[0].data = values;
          charts[metric].data.datasets[0].borderColor = colors.primary;
          charts[metric].data.datasets[0].backgroundColor = `${colors.primary}20`;
          updateChartTheme(charts[metric]);
        } else {
          if (metric === 'difficulty') chartConfig.plugins = [nextLabelPlugin];
          charts[metric] = new Chart(ctx, chartConfig);
        }
      }

      // Format hashrate
      function formatHashrate(hps) {
        if (hps >= 1e15) return (hps / 1e15).toFixed(2) + ' PH/s';
        if (hps >= 1e12) return (hps / 1e12).toFixed(2) + ' TH/s';
        if (hps >= 1e9) return (hps / 1e9).toFixed(2) + ' GH/s';
        if (hps >= 1e6) return (hps / 1e6).toFixed(2) + ' MH/s';
        if (hps >= 1e3) return (hps / 1e3).toFixed(2) + ' KH/s';
        return hps.toFixed(2) + ' H/s';
      }

      // Format difficulty
      function formatDifficulty(d) {
        if (d >= 1e12) return (d / 1e12).toFixed(2) + 'T';
        if (d >= 1e9) return (d / 1e9).toFixed(2) + 'G';
        if (d >= 1e6) return (d / 1e6).toFixed(2) + 'M';
        if (d >= 1e3) return (d / 1e3).toFixed(2) + 'K';
        return d.toFixed(2);
      }

      // Format bytes
      function formatBytes(bytes) {
        if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
        if (bytes >= 1024) return (bytes / 1024).toFixed(2) + ' KB';
        return bytes.toFixed(0) + ' B';
      }

      // Next-block difficulty: LWMA retargets every block and the next value is
      // already known from the node, so draw it as a dashed projection.
      const nextLabelPlugin = {
        id: 'nextLabel',
        afterDatasetsDraw(chart) {
          const info = chart.$next;
          const ds = chart.data.datasets[1];
          if (!info || !ds) return;
          const el = chart.getDatasetMeta(1).data[info.idx];
          if (!el) return;
          const { ctx, chartArea } = chart;
          const text = `Next ${formatDifficulty(info.next)} ${info.pct > 0 ? '▲' : info.pct < 0 ? '▼' : ''} ${Math.abs(info.pct).toFixed(2)}%`;
          ctx.save();
          ctx.font = '600 12px ui-monospace, monospace';
          const w = ctx.measureText(text).width + 16;
          let x = el.x - w / 2;
          if (x + w > chartArea.right) x = chartArea.right - w;
          if (x < chartArea.left) x = chartArea.left;
          const y = el.y - 40;
          ctx.fillStyle = 'rgba(0,0,0,0.75)';
          ctx.strokeStyle = info.color;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(x, y, w, 24, 6);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = info.color;
          ctx.textBaseline = 'middle';
          ctx.fillText(text, x + 8, y + 12);
          ctx.restore();
        }
      };

      async function addNextDifficulty(data) {
        const chart = charts.difficulty;
        if (!chart || !data || !data.length) return;
        try {
          const r = await fetch(`${API_BASE}/api/blockchain-info`);
          const info = await r.json();
          if (!info.nextDifficulty || !info.difficulty) return;
          const pct = (info.nextDifficulty / (info.nextBase || info.difficulty) - 1) * 100;
          const color = pct > 0 ? '#e5534b' : pct < 0 ? '#3fb950' : '#f5a524';
          const n = data.length;
          const pad = new Array(n).fill(null);
          chart.data.labels = [...chart.data.labels.slice(0, n), 'Now', 'Next block', ...new Array(Math.max(4, Math.round(n * 0.07))).fill('')];
          chart.data.datasets[0].data = [...data.map(d => d.value), info.difficulty];
          chart.data.datasets[1] = {
            label: 'Next block',
            data: [...pad, info.difficulty, info.nextDifficulty],
            borderColor: color,
            backgroundColor: color,
            borderWidth: 3,
            borderDash: [6, 5],
            fill: false,
            tension: 0,
            pointRadius: (c) => (c.dataIndex === n + 1 ? 7 : 0),
            pointHoverRadius: (c) => (c.dataIndex === n + 1 ? 9 : 0),
            pointBorderColor: '#fff',
            pointBorderWidth: 2
          };
          chart.options.scales.y.beginAtZero = false;
          chart.options.scales.y.grace = '18%';
          chart.$next = { next: info.nextDifficulty, pct, color, idx: n + 1 };
          chart.update();
        } catch (e) {
          console.error('Next difficulty unavailable:', e);
        }
      }

      // Load all charts
      async function loadAllCharts() {
        // Hashrate
        const hashrateData = await loadChartData('hashrate');
        createOrUpdateChart('hashrate-chart', 'hashrate', 'Network Hashrate', hashrateData, formatHashrate);

        // Difficulty
        const difficultyData = await loadChartData('difficulty');
        createOrUpdateChart('difficulty-chart', 'difficulty', 'Difficulty', difficultyData, formatDifficulty);
        await addNextDifficulty(difficultyData);

        // Transactions
        const transactionsData = await loadChartData('transactions');
        createOrUpdateChart('transactions-chart', 'transactions', 'Daily Transactions', transactionsData);

        // Block Size
        const blocksizeData = await loadChartData('blocksize');
        createOrUpdateChart('blocksize-chart', 'blocksize', 'Avg Block Size', blocksizeData, formatBytes);

        // Blocks Mined
        const blocksData = await loadChartData('blocks');
        createOrUpdateChart('blocks-chart', 'blocks', 'Blocks Mined', blocksData);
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
        loadAllCharts();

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
      });
    
