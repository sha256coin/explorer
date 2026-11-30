// pm2 start app/ecosystem.config.js   (run from anywhere; the project root is the working folder)
const path = require("path");
const root = path.join(__dirname, "..");

module.exports = {
  apps: [
    {
      // API + site: serves site/ on :3000
      name: "s256-explorer-api",
      script: "app/server-mongodb.js",
      cwd: root,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "800M",
      env: { NODE_ENV: "production", PORT: 3000 },
      error_file: "logs/api-error.log",
      out_file: "logs/api-out.log",
      log_date_format: "YYYY-MM-DD HH:mm:ss",
    },
    {
      // Syncs blocks from the node into MongoDB
      name: "s256-explorer-sync",
      script: "app/sync.js",
      cwd: root,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "500M",
      env: { NODE_ENV: "production" },
      error_file: "logs/sync-error.log",
      out_file: "logs/sync-out.log",
      log_date_format: "YYYY-MM-DD HH:mm:ss",
    },
  ],
};
