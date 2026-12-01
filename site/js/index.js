      // Load 7-day hashrate chart
      let hashrateChart = null;

      async function loadHashrateChart() {
        try {
          const response = await fetch('/api/charts/hashrate?days=7');
          const result = await response.json();

          if (result.error) {
            console.error('Error loading hashrate data:', result.error);
            document.getElementById('hashrate-chart-loading').innerHTML = '<p style="color: var(--text-light);">Failed to load hashrate data</p>';
            return;
          }

          // Extract data array from response
          const data = result.data || result;

          if (!Array.isArray(data) || data.length === 0) {
            console.error('Invalid data format:', result);
            document.getElementById('hashrate-chart-loading').innerHTML = '<p style="color: var(--text-light);">No hashrate data available</p>';
            return;
          }

          // Hide loading overlay
          document.getElementById('hashrate-chart-loading').style.display = 'none';

          // Get theme colors
          const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
          const colors = {
            primary: isDark ? '#f5a524' : '#a85f00',
            text: isDark ? '#98a1b0' : '#586170',
            grid: isDark ? 'rgba(214, 222, 235, 0.06)' : 'rgba(20, 24, 31, 0.08)'
          };

          // Prepare chart data
          const labels = data.map(d => new Date(d.timestamp).toLocaleDateString());
          const values = data.map(d => d.value);

          const ctx = document.getElementById('hashrate-chart').getContext('2d');

          if (hashrateChart) {
            hashrateChart.destroy();
          }

          hashrateChart = new Chart(ctx, {
            type: 'line',
            data: {
              labels: labels,
              datasets: [{
                label: 'Network Hashrate',
                data: values,
                borderColor: colors.primary,
                backgroundColor: `${colors.primary}20`,
                fill: true,
                tension: 0.4,
                borderWidth: 2,
                pointRadius: 0,
                pointHoverRadius: 0
              }]
            },
            options: {
              responsive: true,
              maintainAspectRatio: true,
              interaction: {
                intersect: false,
                mode: 'index'
              },
              plugins: {
                legend: {
                  display: false
                },
                tooltip: {
                  mode: 'index',
                  intersect: false,
                  callbacks: {
                    label: function(context) {
                      return 'Hashrate: ' + formatHashrate(context.parsed.y);
                    }
                  }
                }
              },
              scales: {
                y: {
                  beginAtZero: true,
                  ticks: {
                    color: colors.text,
                    callback: function(value) {
                      return formatHashrate(value);
                    }
                  },
                  grid: {
                    color: colors.grid
                  }
                },
                x: {
                  ticks: {
                    color: colors.text,
                    maxRotation: 0,
                    minRotation: 0,
                    maxTicksLimit: 8,
                    autoSkip: true
                  },
                  grid: {
                    color: colors.grid
                  }
                }
              }
            }
          });
        } catch (error) {
          console.error('Error loading hashrate chart:', error);
          document.getElementById('hashrate-chart-loading').innerHTML = '<p style="color: var(--text-light);">Failed to load hashrate data</p>';
        }
      }

      function formatHashrate(value) {
        if (value >= 1e15) return (value / 1e15).toFixed(2) + ' PH/s';
        if (value >= 1e12) return (value / 1e12).toFixed(2) + ' TH/s';
        if (value >= 1e9) return (value / 1e9).toFixed(2) + ' GH/s';
        if (value >= 1e6) return (value / 1e6).toFixed(2) + ' MH/s';
        if (value >= 1e3) return (value / 1e3).toFixed(2) + ' KH/s';
        return value.toFixed(2) + ' H/s';
      }

      // Load chart when page loads
      window.addEventListener('DOMContentLoaded', () => {
        loadHashrateChart();

        console.log(
          "%c S256 - Digital Platinum ",
          "background: linear-gradient(100deg, #2a3038 0%, #6b7482 45%, #2a3038 100%); color: white; font-size: 20px; padding: 10px;",
        );
        console.log(
          "%c Double the Work, Double the Value ",
          "color: #a85f00; font-size: 14px;",
        );

        // Reload chart when theme changes
        const themeToggle = document.getElementById('theme-toggle');
        if (themeToggle) {
          themeToggle.addEventListener('click', () => {
            setTimeout(() => {
              loadHashrateChart();
            }, 100);
          });
        }
      });
    
