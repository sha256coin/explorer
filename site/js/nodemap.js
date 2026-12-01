      const API_BASE = window.location.origin;
      let map;
      let markers = [];

      // Country coordinates (capitals for better accuracy)
      const countryCoords = {
        'US': [37.0902, -95.7129],
        'FR': [46.6034, 1.8883],
        'DE': [51.1657, 10.4515],
        'IS': [64.9631, -19.0208],
        'RU': [61.5240, 105.3188],
        'NL': [52.3702, 4.8952],
        'RO': [45.9432, 24.9668],
        'GB': [51.5074, -0.1278],
        'CN': [35.8617, 104.1954],
        'JP': [36.2048, 138.2529],
        'AU': [-25.2744, 133.7751],
        'CA': [56.1304, -106.3468],
        'BR': [-14.2350, -51.9253],
        'IN': [20.5937, 78.9629],
        'IT': [41.8719, 12.5674],
        'ES': [40.4637, -3.7492],
        'SE': [60.1282, 18.6435],
        'PL': [51.9194, 19.1451],
        'UA': [48.3794, 31.1656],
        'KR': [35.9078, 127.7669]
      };

      const countryNames = {
        'US': 'United States',
        'FR': 'France',
        'DE': 'Germany',
        'IS': 'Iceland',
        'RU': 'Russia',
        'NL': 'Netherlands',
        'RO': 'Romania',
        'GB': 'United Kingdom',
        'CN': 'China',
        'JP': 'Japan',
        'AU': 'Australia',
        'CA': 'Canada',
        'BR': 'Brazil',
        'IN': 'India',
        'IT': 'Italy',
        'ES': 'Spain',
        'SE': 'Sweden',
        'PL': 'Poland',
        'UA': 'Ukraine',
        'KR': 'South Korea'
      };

      // Initialize map
      function initMap() {
        map = L.map('node-map', {
          center: [30, 0],
          zoom: 2,
          minZoom: 2,
          maxZoom: 10,
          worldCopyJump: true,
          zoomControl: true
        });

        // Dark theme tiles from CartoDB
        L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=cb1_2a1q_1_cb573a61a8ea2472e6db8908', {
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> | &copy; <a href="https://carto.com/attributions">CARTO</a>',
          subdomains: 'abcd',
          maxZoom: 20
        }).addTo(map);
      }

      function peerCountry(peer) {
        return countryNames[peer.countryCode] || peer.countryCode || 'Unknown';
      }

      function peerPing(peer) {
        return peer.pingtime ? `${(peer.pingtime * 1000).toFixed(0)} ms` : 'N/A';
      }

      function peerNetwork(peer) {
        return peer.network === 'ipv6' ? 'IPv6' : 'IPv4';
      }

      // "/SHA256Coin:3.0.1/" -> "3.0.1"
      function peerVersion(peer) {
        const match = (peer.subver || '').match(/:([\d.]+)/);
        return match ? match[1] : 'N/A';
      }

      function popupStat(label, value) {
        return `
              <div class="popup-stat">
                <span class="popup-stat-label">${label}</span>
                <span class="popup-stat-value">${value}</span>
              </div>`;
      }

      // Popup for a location with one node
      function peerPopup(peer) {
        return `
            <div class="popup-header">
              ${peer.addr || 'Unknown'}
            </div>
            <div class="popup-body">
              ${popupStat('Country', peerCountry(peer))}
              ${popupStat('Ping', peerPing(peer))}
              ${popupStat('Version', peer.subver || 'N/A')}
              ${popupStat('Direction', peer.inbound ? 'Inbound' : 'Outbound')}
              ${popupStat('Network', peerNetwork(peer))}
            </div>
          `;
      }

      // Popup for a location with several nodes: one line per node
      function groupPopup(group) {
        const countries = [...new Set(group.map(peerCountry))].join(', ');
        return `
            <div class="popup-header">
              ${group.length} nodes
            </div>
            <div class="popup-body popup-body-scroll">
              ${popupStat('Country', countries)}
              <div class="popup-peers-list">
                ${group.map(peer => `
                  <div class="popup-peer">
                    <div class="popup-peer-addr">${peer.addr || 'Unknown'}</div>
                    <div>${peerVersion(peer)} · ${peer.inbound ? 'Inbound' : 'Outbound'} · ${peerNetwork(peer)} · ${peerPing(peer)}</div>
                  </div>
                `).join('')}
              </div>
            </div>
          `;
      }

      // Add peer markers to map
      function addPeerMarkers(peers) {
        // Clear existing markers
        markers.forEach(marker => map.removeLayer(marker));
        markers = [];

        // Group peers that share a location, so nodes in the same city are
        // one marker with a count instead of dots stacked on top of each other
        const groups = new Map();

        peers.forEach(peer => {
          // Get coordinates for this peer
          let coords = null;

          if (peer.lat && peer.lon) {
            // Use actual geolocation coordinates
            coords = [peer.lat, peer.lon];
          } else if (peer.countryCode && countryCoords[peer.countryCode]) {
            // Fallback to country center
            coords = countryCoords[peer.countryCode];
          }

          if (!coords) return; // Skip if no coordinates available

          const coordKey = `${coords[0].toFixed(4)},${coords[1].toFixed(4)}`;
          if (!groups.has(coordKey)) groups.set(coordKey, { coords, peers: [] });
          groups.get(coordKey).peers.push(peer);
        });

        groups.forEach(({ coords, peers: group }) => {
          const count = group.length;

          // Plain dot, with the node count inside for a group; the details
          // are in the popup on click
          const markerSize = count > 1 ? 24 : 16;
          const marker = L.marker(coords, {
            icon: L.divIcon({
              className: 'custom-div-icon',
              html: `<div class="custom-marker" style="width: ${markerSize}px; height: ${markerSize}px;">${count > 1 ? count : ''}</div>`,
              iconSize: [markerSize, markerSize],
              iconAnchor: [markerSize / 2, markerSize / 2]
            }),
            title: count > 1 ? `${count} nodes` : ''
          });

          const popupContent = count > 1 ? groupPopup(group) : peerPopup(group[0]);

          marker.bindPopup(popupContent, {
            maxWidth: 300,
            className: 'custom-popup'
          });

          marker.addTo(map);
          markers.push(marker);
        });

        // Hide loading overlay
        document.getElementById('loading-overlay').style.display = 'none';
      }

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
            throw new Error(data.error);
          }

          const peers = data.peers || [];

          // Update stats
          const countries = new Set(peers.map(p => p.countryCode).filter(Boolean));
          const avgPing = peers.length > 0
            ? (peers.reduce((sum, p) => sum + (p.pingtime || 0), 0) / peers.length * 1000).toFixed(0)
            : 0;
          const versionCounts = {};
          peers.forEach(p => {
            const v = p.subver || 'N/A';
            versionCounts[v] = (versionCounts[v] || 0) + 1;
          });
          const mostCommonSubver = Object.keys(versionCounts).reduce(
            (best, v) => (versionCounts[v] > (versionCounts[best] || 0) ? v : best),
            'N/A'
          );
          const commonVersion = peers.length > 0 ? mostCommonSubver.replace(/\//g, ' ').trim() : 'N/A';

          document.getElementById('total-nodes').textContent = peers.length;
          document.getElementById('total-countries').textContent = countries.size;
          document.getElementById('avg-ping').textContent = avgPing;
          document.getElementById('network-version').textContent = commonVersion.split(' ')[0] || 'N/A';

          // Update map
          if (map && peers.length > 0) {
            addPeerMarkers(peers);
          } else if (peers.length === 0) {
            document.getElementById('loading-overlay').innerHTML = `
              <div class="loading-content">
                <p>No active nodes found</p>
              </div>
            `;
          }
        } catch (error) {
          console.error('Error loading peers:', error);
          document.getElementById('loading-overlay').innerHTML = `
            <div class="loading-content">
              <p style="color: #ff4444;">Failed to load node data</p>
              <p style="font-size: 0.9rem;">${error.message}</p>
            </div>
          `;
        }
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
        initMap();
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
        document.getElementById("theme-toggle").addEventListener("click", toggleTheme);

        // Auto-refresh every 30 seconds
        setInterval(loadPeers, 30000);
      });
    
