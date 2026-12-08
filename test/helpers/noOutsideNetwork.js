// Loaded with `node --require` into the explorer processes the tests start.
// The explorer makes every HTTP call through axios, so this replaces axios's
// transport: calls to this machine (the fake node) go through as usual, the
// NestEx price list gets a fixed answer, and anything else is refused without
// leaving the machine. Each outside attempt is reported on stderr so a test
// can check what was tried.
const axios = require('axios');

const passThrough = axios.getAdapter('http');

const FIXED = {
  'api.nestex.one/cg/tickers': () => [
    { ticker_id: 'DOGE_USDT', last_price: '0.1' },
    {
      ticker_id: 'S256_USDT',
      last_price: '0.0027',
      oldltp24h: '0.0018',
      target_volume: '93.38',
      liquidity: '248.9',
    },
  ],
};

axios.defaults.adapter = async (config) => {
  const url = new URL(config.url, config.baseURL);
  if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return passThrough(config);
  const key = url.hostname + url.pathname;
  process.stderr.write(`[test-network] outside request: ${config.method} ${key}\n`);
  if (FIXED[key]) {
    return { data: FIXED[key](config), status: 200, statusText: 'OK', headers: {}, config, request: {} };
  }
  throw Object.assign(new Error(`test: outside request refused (${url.hostname})`), { config, code: 'ETESTBLOCKED' });
};
