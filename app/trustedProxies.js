// Whose X-Forwarded-For header may be believed. nginx runs on this machine and
// adds the address of whoever connected to it. That is the visitor, unless the
// connection came from Cloudflare: Cloudflare adds the visitor's address in
// front of its own. Every other address is a visitor, and what a visitor wrote
// into the header is ignored.
//
// Cloudflare's list: https://www.cloudflare.com/ips-v4 and /ips-v6 (checked
// 2026-12-31).
const CLOUDFLARE = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
];

module.exports = ["loopback", ...CLOUDFLARE];
