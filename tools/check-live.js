// Checks a running explorer from outside: the site, what today's wallets ask
// for, and /api/wallet/history against /api/address for known addresses.
//
//   node tools/check-live.js                          the live explorer, after a deploy
//   node tools/check-live.js --before                 the same before it: the new endpoint may be missing
//   node tools/check-live.js http://127.0.0.1:3000    another one
//
// It only reads. It prints no address. Exit code 0: everything is fine.

const args = process.argv.slice(2);
const before = args.includes("--before");
const BASE = args.find((a) => a.startsWith("http")) || "https://explorer.sha256coin.eu";
const WALLET_ORIGIN = "https://sha256coin.eu"; // the web wallet calls from here

let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${detail}`}`);
}

async function ask(path, options = {}) {
  await new Promise((r) => setTimeout(r, 150)); // stay far below the rate limits
  const started = Date.now();
  const res = await fetch(BASE + path, { ...options, signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: res.status, headers: res.headers, text, json, ms: Date.now() - started };
}

const history = (body) =>
  ask("/api/wallet/history", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WALLET_ORIGIN },
    body: JSON.stringify(body),
  });

const sats = (coins) => Math.round(coins * 1e8);

// Every transaction of an address as "received/sent", read page by page.
async function oldHistory(address) {
  const all = new Map();
  for (let offset = 0; ; offset += 100) {
    const { json } = await ask(`/api/address/${address}/txs?offset=${offset}&limit=100`);
    for (const t of json.transactions) {
      all.set(t.txid, `${sats(t.addressAmount.received)}/${sats(t.addressAmount.sent)}`);
    }
    if (offset + 100 >= json.txCount) return all;
  }
}

async function newHistory(address) {
  const all = new Map();
  for (let offset = 0; ; offset += 100) {
    const { status, json } = await history({ addresses: [address], offset, limit: 100 });
    if (status !== 200) throw new Error(`status ${status}`);
    for (const t of json.transactions) all.set(t.txid, `${t.received}/${t.sent}`);
    if (offset + 100 >= json.total) return all;
  }
}

function differences(a, b) {
  return [...new Set([...a.keys(), ...b.keys()])].filter((id) => a.get(id) !== b.get(id));
}

async function site() {
  const home = await ask("/");
  const files = [...home.text.matchAll(/(?:src|href)="(\/?(?:js|css|static|img|vendor)\/[^"]+)"/g)]
    .map((m) => (m[1].startsWith("/") ? m[1] : `/${m[1]}`));
  const pages = ["/", "/transactions.html", "/holders.html", "/charts.html", "/mempool.html",
    "/peers.html", "/nodemap.html", "/api.html"];
  for (const page of pages) {
    const { status, text } = await ask(page);
    check(`page ${page}`, status === 200 && text.includes("</html>"), `status ${status}`);
  }
  const broken = [];
  for (const file of new Set(files)) {
    if ((await ask(file)).status !== 200) broken.push(file);
  }
  check(`${new Set(files).size} files of the start page`, files.length > 0 && broken.length === 0, broken.join(" "));
  check("unknown page is a 404", (await ask("/no-such-page")).status === 404);
}

async function api() {
  const count = await ask("/api/getblockcount");
  check("block count", Number(count.text) > 0, count.text.slice(0, 80));
  const recent = await ask("/api/blocks/recent/1");
  const top = recent.json?.[0] ?? recent.json?.blocks?.[0];
  check("the database is at the height the node told the sync (2 blocks tolerance)",
    Math.abs(Number(count.text) - top?.height) <= 2, `node ${count.text}, database ${top?.height}`);
  // The two processes, each on its own: these need an answer from the node.
  const health = await ask("/api/health");
  check("the sync heard from the node in the last 2 minutes",
    parseInt(health.json?.statsAge, 10) <= 120, health.json?.statsAge);
  const info = await ask("/api/blockchain-info");
  check("the site reaches the node", info.json?.nextDifficulty > 0);
  for (const path of ["/api/supply", "/api/price", "/api/network-health", "/api/mempool"]) {
    const { status, json } = await ask(path);
    check(path, status === 200 && json !== null, `status ${status}`);
  }
}

async function wallets(address) {
  // Web wallet 3.2 and Android 1.7.2 read these.
  const page = await ask(`/api/address/${address}/txs?offset=0&limit=10`, { headers: { Origin: WALLET_ORIGIN } });
  const tx = page.json?.transactions?.[0];
  check("wallets today: history of an address",
    page.status === 200 && page.json.txCount > 0 && tx?.addressAmount?.direction !== undefined, `status ${page.status}`);
  check("wallets today: allowed from the web wallet",
    ["*", WALLET_ORIGIN].includes(page.headers.get("access-control-allow-origin")));
  const old = await ask(`/ext/getaddresstxs/${address}/0/10`);
  check("wallets today: /ext/getaddresstxs", old.status === 200 && old.json !== null, `status ${old.status}`);
  const detail = await ask(`/ext/gettx/${tx?.txid}`);
  check("wallets today: /ext/gettx", detail.status === 200 && detail.json !== null, `status ${detail.status}`);
}

async function endpoint(addresses) {
  const probe = await history({ addresses: [addresses[0]] });
  if (before && probe.status === 404) return console.log("--   new endpoint: not there yet, as expected before the deploy");

  const preflight = await ask("/api/wallet/history", {
    method: "OPTIONS",
    headers: {
      Origin: WALLET_ORIGIN,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type",
    },
  });
  check("new endpoint: allowed from the web wallet",
    preflight.status < 300 && /content-type/i.test(preflight.headers.get("access-control-allow-headers") || ""),
    `status ${preflight.status}`);
  check("new endpoint: answers are not cached", probe.headers.get("cache-control") === "no-store");
  check("new endpoint: an empty list is refused with 400", (await history({ addresses: [] })).status === 400);
  check("new endpoint: a wrong address is refused with 400", (await history({ addresses: ["nonsense"] })).status === 400);

  const union = new Set();
  for (const [i, address] of addresses.entries()) {
    let old, now, wrong;
    // Again if a block came in between the two answers.
    for (let attempt = 0; attempt < 3; attempt++) {
      [old, now] = [await oldHistory(address), await newHistory(address)];
      wrong = differences(old, now);
      if (wrong.length === 0) break;
    }
    check(`new endpoint: known address ${i + 1}, ${old.size} transactions with the same amounts as today's endpoint`,
      wrong.length === 0, `${wrong.length} differ, first ${wrong[0]}`);
    for (const id of now.keys()) union.add(id);
  }
  const together = await history({ addresses, limit: 1 });
  check("new endpoint: all of them in one request", together.json?.total >= union.size
    && together.json.total <= union.size + 2, `${together.json?.total} instead of ${union.size}`);
  check("new endpoint: every known address is reported as used", together.json?.used?.length === addresses.length);
  console.log(`     it took ${together.ms} ms for ${addresses.length} addresses`);
}

async function main() {
  console.log(`Checking ${BASE}`);
  await site();
  await api();
  // Known addresses: from the public holders page, one with many transactions
  // and two with fewer.
  const { json } = await ask("/api/holders");
  const holders = (json?.holders ?? []).filter((h) => h.txCount >= 5 && h.txCount <= 1500);
  const known = [holders.find((h) => h.txCount > 100), ...holders.filter((h) => h.txCount <= 100).slice(0, 2)]
    .filter(Boolean)
    .map((h) => h.address);
  check("holders", known.length > 0);
  if (known.length > 0) {
    await wallets(known[0]);
    await endpoint(known);
  }
  console.log(failures === 0 ? "\nRESULT: all fine" : `\nRESULT: ${failures} FAILED`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(`\nRESULT: the check stopped: ${error.message}`);
  process.exitCode = 1;
});
