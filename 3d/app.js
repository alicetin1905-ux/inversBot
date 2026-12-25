// InversBot market layers: every coin is its own mountain layer.
// Read-only and separate from ../index.html and the bot. It reads the state
// files the Mac pushes to GitHub, PUBLIC prices (Bybit, else OKX / Gate) and
// CoinGecko's market caps. No keys, no private API, nothing is ever sent.
//
//   swipe up/down    next or previous coin; the front layer shows its own info
//   swipe sideways   go back in time along the front ridge
//   ridge            the real price over the chosen period, own scale per coin
//   bright contour   the starting price: above it is profit, below it loss
//   sun              BTC, the bot's filter, and the last layer; the sky takes
//                    the colour of the direction it lets through
//   sparks           real trades on Bybit: buys shoot up, sells fall
// ?v= is the file's own hash: a changed file gets a new address, so a browser
// can never mix an old cached file with a new page (same for app.js in index.html)
import * as T from './vendor/three.min.js?v=4a04c3ec46';

/* ================= settings ================= */

const PAGES = /github\.io$/.test(location.hostname);
// newest first; GitHub sometimes refuses the raw files for a while, then the
// copy on this site (a few minutes older) takes over
const STATE = PAGES ? ['https://raw.githubusercontent.com/alicetin1905-ux/inversBot/main/state/demo/', '../state/demo/'] : ['../state/demo/'];
const WS = 'wss://stream.bybit.com/v5/public/';

// rim colour, face colour behind the logo, logo scale on the face, CoinGecko
// id, and a market cap (billion $, 25 Dec 2026) for when CoinGecko is silent
const COINS = {
  BTC:  { rim: '#f7a13a', face: '#f7931a', k: 1.02, id: 'bitcoin', cap: 1013 },
  ETH:  { rim: '#a9b4ff', face: '#1c2247', k: 0.92, id: 'ethereum', cap: 197 },
  XRP:  { rim: '#dfe7f2', face: '#ffffff', k: 0.86, id: 'ripple', cap: 53 },
  SOL:  { rim: '#a66bff', face: '#0c0a1d', k: 0.86, id: 'solana', cap: 37 },
  HYPE: { rim: '#97fce4', face: '#0a332d', k: 0.98, id: 'hyperliquid', cap: 16 },
  DOGE: { rim: '#dcbb4e', face: '#a18c34', k: 1.02, id: 'dogecoin', cap: 8 },
  XLM:  { rim: '#e9edf2', face: '#ffffff', k: 0.90, id: 'stellar', cap: 4.3 },
  BCH:  { rim: '#38dcae', face: '#0ac18e', k: 1.02, id: 'bitcoin-cash', cap: 3.8 },
  NEAR: { rim: '#4dffc0', face: '#00ec97', k: 0.92, id: 'near', cap: 3 },
  AVAX: { rim: '#ff6b70', face: '#e84142', k: 1.02, id: 'avalanche-2', cap: 2.7 },
  SUI:  { rim: '#74b8ff', face: '#0a1f38', k: 0.92, id: 'sui', cap: 2.5 },
  AAVE: { rim: '#b8b2ff', face: '#9391f7', k: 1.02, id: 'aave', cap: 1.5 },
  MNT:  { rim: '#8fd3c7', face: '#092c24', k: 0.94, id: 'mantle', cap: 0.7 },
};
let ORDER = Object.keys(COINS);
const NAMES = { BTC: 'Bitcoin', ETH: 'Ethereum', XRP: 'XRP', SOL: 'Solana', HYPE: 'Hyperliquid', DOGE: 'Dogecoin', XLM: 'Stellar', BCH: 'Bitcoin Cash', NEAR: 'NEAR', AVAX: 'Avalanche', SUI: 'Sui', AAVE: 'Aave', MNT: 'Mantle' };

const UP = new T.Color('#1dff9a'), DOWN = new T.Color('#ff2f55'), ICE = new T.Color('#9fd6ff'), AMBER = new T.Color('#ffac33');
const BTC_R = 3.3, SHELL_R = 4.45;   // the BTC model; placeSun() scales it
const TOUCH = matchMedia('(pointer: coarse)').matches;

const $ = (id) => document.getElementById(id);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (x) => x * x * (3 - 2 * x);
const rand = (a, b) => a + Math.random() * (b - a);
const biasColor = (b) => (b === 1 ? UP : b === -1 ? DOWN : ICE);

/* ================= market + bot data ================= */

const M = {};                       // coin -> live market data
for (const c of ORDER) M[c] = { px: null, mark: null, chg: 0, cap: COINS[c].cap, capLive: false, lin: null };
const bot = { account: null, positions: {}, pending: {}, scores: {}, trades: [], ok: false };
const flow = { live: false, buckets: {}, window: [], lastTrade: 0 };

const scoreOf = (c) => bot.scores[c + 'USD'] || {};
const btcBias = () => scoreOf('BTC').bias || 0;
const filterOn = () => !bot.account || !bot.account.settings || bot.account.settings.BTC_FILTER !== false;
// the bot's own rule: an entry against BTC's direction is stopped
const isBlocked = (c) => c !== 'BTC' && filterOn() && btcBias() !== 0 && scoreOf(c).bias === -btcBias();

let botRetry = null, botTries = 0;
async function loadBot() {
  const FILES = ['account', 'positions', 'pending', 'scores', 'trades'];
  const get = async (base, n) => {
    const r = await fetch(`${base}${n}.json?_=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined });
    if (!r.ok) throw new Error(n + ' HTTP ' + r.status);
    return r.json();
  };
  clearTimeout(botRetry); let got = null;
  // all files from one source, so they belong together
  for (const base of STATE) { try { got = await Promise.all(FILES.map((n) => get(base, n))); break; } catch (e) { /* next source */ } }
  if (got) {
    const [account, positions, pending, scores, trades] = got; botTries = 0; bot.ok = true;
    if (!bot.account || account.updatedAt >= bot.account.updatedAt) Object.assign(bot, { account, positions, pending, scores, trades }); // never back in time
    for (const c of ORDER) if (M[c].px == null && account.prices) M[c].px = account.prices[c + 'USD'] || null;
  } else { bot.ok = false; botTries++; botRetry = setTimeout(loadBot, Math.min(60000, 4000 * botTries)); }
  applyBot();
}

async function loadCaps() {
  const KEY = 'market3d:caps';
  let list = null;
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=' + ORDER.map((c) => COINS[c].id).join(','));
    if (r.ok) { list = (await r.json()).map((x) => ({ id: x.id, cap: x.market_cap, chg: x.price_change_percentage_24h })); localStorage.setItem(KEY, JSON.stringify(list)); }
  } catch (e) { /* below */ }
  if (!list) { try { list = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* bundled numbers */ } }
  for (const x of Array.isArray(list) ? list : []) {
    const c = ORDER.find((k) => COINS[k].id === x.id);
    if (!c || !(x.cap > 0)) continue;
    M[c].cap = x.cap / 1e9; M[c].capLive = true;
    if (!M[c].chgWs && x.chg != null) M[c].chg = x.chg;
  }
}

// Bybit public streams. Prices: the inverse contracts the bot trades. Trades:
// the USDT perps of the same coins, where nearly all of the volume is.
function stream(kind, topics, onData) {
  let ws, ping, retry, wait = 1500, closed = false;
  const open = () => {
    clearTimeout(retry);
    try { ws = new WebSocket(WS + kind); } catch (e) { return; }
    ws.onopen = () => {
      wait = 1500;
      for (let i = 0; i < topics.length; i += 10) ws.send(JSON.stringify({ op: 'subscribe', args: topics.slice(i, i + 10) }));
      ping = setInterval(() => { try { ws.send('{"op":"ping"}'); } catch (e) { /* closing */ } }, 20000);
    };
    ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch (e) { return; } if (m.topic && m.data) onData(m); };
    ws.onerror = () => { try { ws.close(); } catch (e) { /* already */ } };
    ws.onclose = () => { clearInterval(ping); if (!closed) { retry = setTimeout(open, wait); wait = Math.min(wait * 1.7, 30000); } };
  };
  open();
  return () => { closed = true; clearTimeout(retry); clearInterval(ping); try { ws.onclose = null; ws.close(); } catch (e) { /* gone */ } };
}

let stopStreams = null;
function startStreams() {
  if (stopStreams || typeof WebSocket === 'undefined') return;
  const a = stream('inverse', ORDER.map((c) => `tickers.${c}USD`), ({ data: d }) => {
    const m = M[String(d.symbol).replace(/USD$/, '')];
    if (!m) return;
    if (+d.lastPrice > 0) m.px = +d.lastPrice;
    if (+d.markPrice > 0) m.mark = +d.markPrice;
    if (d.price24hPcnt != null) { m.chg = +d.price24hPcnt * 100; m.chgWs = true; }
  });
  const b = stream('linear', ORDER.map((c) => `publicTrade.${c}USDT`), ({ topic, data }) => {
    const c = topic.slice(12).replace(/USDT$/, '');
    if (!M[c] || !Array.isArray(data)) return;
    const k = flow.buckets[c] || (flow.buckets[c] = { buy: 0, sell: 0, n: 0 });
    M[c].lin = +data[data.length - 1].p || M[c].lin;
    for (const t of data) { k[t.S === 'Buy' ? 'buy' : 'sell'] += t.v * t.p; k.n++; }
    flow.lastTrade = Date.now();
  });
  stopStreams = () => { a(); b(); stopStreams = null; };
}

const view = { az: 0, el: 0.2, azT: 0, zoom: 1, dist: 60, target: new T.Vector3(0, 6, 0), idle: 9, w: 1, h: 1, fit: 24, p: 0, lift: 0, floor: 0, head: 50 };   // lift: the mountain moves until its time axis stands just above the bar (floor)
// which layer is in front: foc moves smoothly towards focT (a whole number)
let layers = Object.keys(COINS).slice(1).concat('BTC');
const nav = { foc: 0, focT: 0, chosen: false };
// the layers are a ring: foc may run on for ever, after BTC comes the first coin again
const ring = (i) => ((i % layers.length) + layers.length) % layers.length;
const nearest = (i) => i + layers.length * Math.round((nav.focT - i) / layers.length);   // the shortest way round to layer i
const front = () => layers[ring(Math.round(nav.focT))];
function go(c) { nav.focT = typeof c === 'number' ? c : nearest(layers.indexOf(c)); nav.chosen = true; view.idle = 0; hud(); }

/* ================= price history ================= */

const N = 128, NB = 44;               // points on a ridge, steps to find high and low
const FRAMES = {
  '24u': { by: '15', okx: '15m', gate: '15m', ms: 9e5, n: 96 },
  '7d': { by: '60', okx: '1H', gate: '1h', ms: 36e5, n: 168 },
  '30d': { by: '240', okx: '4H', gate: '4h', ms: 144e5, n: 180 },
  '90d': { by: 'D', okx: '1Dutc', gate: '1d', ms: 864e5, n: 90 },
  '1j': { by: 'D', okx: '2Dutc', okxN: 183, gate: '1d', ms: 864e5, n: 365 },
  'Max': { by: 'W', okx: '1Wutc', okxN: 300, gate: '7d', ms: 6048e5, n: 1000 }, // as far back as the exchange goes
};
let period = '24u';
const hist = {};                       // period -> coin -> [{t,o,h,l,c,v}], oldest first
const SOURCES = [
  async (c, f) => { const d = await json(`https://api.bybit.com/v5/market/kline?category=linear&symbol=${c}USDT&interval=${f.by}&limit=${f.n}`); return d.result.list.map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[6] })).reverse(); },
  async (c, f) => { const d = await json(`https://www.okx.com/api/v5/market/candles?instId=${c}-USDT-SWAP&bar=${f.okx}&limit=${f.okxN || f.n}`); return d.data.map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[7] })).reverse(); },
  async (c, f) => { const d = await json(`https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=${c}_USDT&interval=${f.gate}&limit=${f.n}`); return d.map((k) => ({ t: +k[0] * 1000, o: +k[5], h: +k[3], l: +k[4], c: +k[2], v: +k[1] })); },
];
async function json(url) { const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout ? AbortSignal.timeout(9000) : undefined }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
async function loadHistory(p) {
  const box = hist[p] || (hist[p] = {});
  await Promise.all(ORDER.map(async (c) => {
    for (const src of SOURCES) {
      try { const rows = await src(c, FRAMES[p]); if (rows.length > 10 && rows.every((k) => k.c > 0)) { box[c] = rows; if (p === period) shape(c); return; } } catch (e) { /* next source */ }
    }
  }));
}

// per coin: change since the start of the period at N points, volume 0..1,
// and the range its own scale covers
const Y0 = 5.9; let YR = 3.7;              // the price lives between Y0 and Y0 + YR; the slope below carries the text
const pctT = {}, volT = {}, H = {}, rng = {};
for (const c of ORDER) { pctT[c] = new Float32Array(N); volT[c] = new Float32Array(N); H[c] = new Float32Array(N).fill(Y0); rng[c] = { lo: -1, hi: 1, loT: -1, hiT: 1, iMax: 0, iMin: 0, p0: null, vol: 0 }; }
const rowsOf = (c) => (hist[period] && hist[period][c]) || null;
const nowPx = (c) => { const r = rowsOf(c); return M[c].lin || (r ? r[r.length - 1].c : null); };
const lerpAt = (A, u) => { const x = clamp(u, 0, 1) * (N - 1), i = Math.min(N - 2, Math.floor(x)); return lerp(A[i], A[i + 1], x - i); };
// a contract price (stop, target) as a change on this ridge
const pctOf = (c, price) => ((1 + pctT[c][N - 1] / 100) * (price / px(c)) - 1) * 100;
const yOf = (c, p) => Y0 + ((p - rng[c].lo) / (rng[c].hi - rng[c].lo)) * YR;
function shape(c) {
  const r = rowsOf(c); if (!r) return;
  const p0 = r[0].o, n = r.length, live = nowPx(c), P = pctT[c], V = volT[c], vm = Math.max(...r.map((k) => k.v)) || 1, g = rng[c];
  const close = (i) => (i <= 0 ? p0 : i >= n ? live : r[i - 1].c);
  for (let i = 0; i < N; i++) { const x = (i / (N - 1)) * n, k = Math.floor(x); P[i] = (lerp(close(k), close(k + 1), x - k) / p0 - 1) * 100; V[i] = Math.sqrt(r[Math.min(n - 1, k)].v / vm); }
  g.p0 = p0; g.vol = 0; for (const k of r) g.vol += k.v;
  let lo = 0, hi = 0; g.max = -1e9; g.min = 1e9;
  for (let i = 0; i < NB; i++) {
    const s = r.slice(Math.floor((i * n) / NB), Math.max(Math.floor((i * n) / NB) + 1, Math.floor(((i + 1) * n) / NB))), k = { o: s[0].o, c: i === NB - 1 ? live : s[s.length - 1].c, h: Math.max(...s.map((x) => x.h)), l: Math.min(...s.map((x) => x.l)) };
    if (i === NB - 1) { k.h = Math.max(k.h, live); k.l = Math.min(k.l, live); }
    for (const q of 'ohlc') k[q] = (k[q] / p0 - 1) * 100;
    if (k.h > g.max) { g.max = k.h; g.iMax = i; } if (k.l < g.min) { g.min = k.l; g.iMin = i; }
  }
  lo = Math.min(lo, g.min); hi = Math.max(hi, g.max);
  // a waiting order: keep its price in view as well
  if (px(c)) for (const x of levelsOf(c)) if (x.fit) { const v = pctOf(c, x.price); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const pad = Math.max(0.5, hi - lo) * 0.04; g.loT = lo - pad; g.hiT = hi + pad;
}
function levelsOf(c) { // only a waiting order; an open trade has its own bar (posView)
  const q = bot.pending[c + 'USD']; return q ? [{ price: q.price, label: 'limiet', color: ICE, fit: true }] : [];
}

// "now" along the ridges: the replay sweeps it, a sideways swipe drags it
const play = { u: 0, on: false, wait: true, scrub: false };
function replay() { play.u = 0; play.on = true; play.wait = !rowsOf(front()); play.since = performance.now(); view.idle = 0; }
function setPeriod(p) { if (period === p) return; period = p; for (const c of ORDER) shape(c); loadHistory(p); replay(); hud(); }

/* ================= renderer ================= */

const canvas = $('scene');
let renderer;
try { renderer = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); } catch (e) {
  document.body.classList.add('nogl');
  throw e;
}
// iOS can drop the 3D context while the page is in the background
canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
canvas.addEventListener('webglcontextrestored', () => location.reload());
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.setClearColor('#03050b');

const scene = new T.Scene();
const camera = new T.PerspectiveCamera(42, 1, 0.5, 400);

// studio lights for the metal: a dark room with a few bright strips
{
  const room = new T.Scene();
  room.add(new T.Mesh(new T.BoxGeometry(40, 40, 40), new T.MeshBasicMaterial({ color: '#070b16', side: T.BackSide })));
  const strip = (color, power, w, h, x, y, z) => {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(power), side: T.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); room.add(m);
  };
  strip('#ffffff', 4, 16, 3, 0, 17, 8);
  strip('#cfe6ff', 3.2, 3, 18, -17, 2, 6);
  strip('#ffd9a8', 3, 3, 18, 17, 0, 4);
  strip('#7fb6ff', 3, 18, 2, 0, -14, -10);
  const pm = new T.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(room, 0.03).texture;
  pm.dispose();
}
const key = new T.DirectionalLight('#ffffff', 1); key.position.set(-8, 14, 18); scene.add(key);

/* ================= coins ================= */

const reed = (() => { // the ridged edge of a coin
  const c = document.createElement('canvas'); c.width = 16; c.height = 4;
  const g = c.getContext('2d'); const l = g.createLinearGradient(0, 0, 16, 0);
  l.addColorStop(0, '#000'); l.addColorStop(0.5, '#fff'); l.addColorStop(1, '#000');
  g.fillStyle = l; g.fillRect(0, 0, 16, 4);
  const t = new T.CanvasTexture(c); t.wrapS = T.RepeatWrapping; return t;
})();

function faceTexture(sym) {
  const S = sym === 'BTC' ? 1024 : 512, d = COINS[sym];
  const c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  const paint = (img) => {
    g.fillStyle = d.face; g.fillRect(0, 0, S, S);
    if (!img) return;
    g.save(); g.beginPath(); g.arc(S / 2, S / 2, S / 2, 0, 7); g.clip();
    const k = S * d.k; g.imageSmoothingQuality = 'high'; g.drawImage(img, (S - k) / 2, (S - k) / 2, k, k); g.restore();
  };
  paint();
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
  const img = new Image(); img.onload = () => { paint(img); t.needsUpdate = true; }; img.src = `logos/${sym}.webp`;
  return t;
}

// the score dial round a coin: arc = |score|, small gate at the entry minimum
const dialMat = () => new T.ShaderMaterial({
  transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending,
  uniforms: { uScore: { value: 0 }, uMin: { value: 0.65 }, uColor: { value: ICE.clone() }, uPos: { value: 0 }, uTime: { value: 0 }, uDim: { value: 1 } },
  vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec2 vP; uniform float uScore,uMin,uPos,uTime,uDim; uniform vec3 uColor;
    float band(float r,float a,float b){ float w=fwidth(r); return smoothstep(a-w,a+w,r)*(1.-smoothstep(b-w,b+w,r)); }
    void main(){
      float r=length(vP); float a=fract(atan(vP.x,vP.y)/6.2831853+1.);
      float dash=smoothstep(.18,.3,abs(fract(a*60.)-.5)*2.*1.0); dash=1.-dash*.0;
      float seg=step(.22,fract(a*60.));
      float on=1.-step(uScore,a);
      float v=band(r,1.12,1.20)*seg*(on*1.0+.13);
      float gate=band(r,1.07,1.27)*(1.-smoothstep(.0,.006,abs(a-uMin)-.002));
      v+=gate*.8;
      float spin=fract(a*3.-uTime*.25);
      v+=uPos*band(r,1.32,1.38)*(.25+pow(spin,3.)*1.6);
      gl_FragColor=vec4(uColor*v*1.25*uDim,1.);
    }`,
});

const coins = {};
function makeCoin(sym) {
  const d = COINS[sym], group = new T.Group(), body = new T.Group();
  const face = new T.MeshPhysicalMaterial({ map: faceTexture(sym), color: '#b4b8c0', metalness: 0.2, roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.2, envMapIntensity: 0.55, emissive: '#ffffff', emissiveIntensity: 0.26 });
  face.emissiveMap = face.map;
  const metal = new T.MeshStandardMaterial({ color: new T.Color(d.rim), metalness: 1, roughness: 0.24, emissive: new T.Color(d.rim), emissiveIntensity: 0.05 });
  const edge = metal.clone(); const n = sym === 'BTC' ? 120 : 72;
  edge.bumpMap = reed.clone(); edge.bumpMap.repeat.set(n, 1); edge.bumpScale = 2.2; edge.roughness = 0.32;
  const seg = sym === 'BTC' ? 128 : 72, h = 0.2;
  const front = new T.Mesh(new T.CircleGeometry(0.91, seg), face); front.position.z = h / 2 - 0.02;
  const back = new T.Mesh(front.geometry, face); back.position.z = -h / 2 + 0.02; back.rotation.y = Math.PI;
  const rim = new T.Mesh(new T.CylinderGeometry(1, 1, h, seg, 1, true), edge); rim.rotation.x = Math.PI / 2;
  const lip = new T.TorusGeometry(0.95, 0.055, 14, seg);
  const l1 = new T.Mesh(lip, metal), l2 = new T.Mesh(lip, metal); l1.position.z = h / 2 - 0.01; l2.position.z = -h / 2 + 0.01;
  body.add(front, back, rim, l1, l2);
  const dial = new T.Mesh(new T.PlaneGeometry(2.9, 2.9), dialMat());
  group.add(body, dial); scene.add(group);
  for (const o of [front, back, rim]) o.userData.sym = sym;
  const label = document.createElement('button');
  label.className = 'tag'; label.type = 'button'; label.innerHTML = `<b>${sym}</b><span></span>`;
  label.setAttribute('aria-label', sym + ' bekijken');
  label.addEventListener('click', (e) => { e.stopPropagation(); go(sym); });
  $('tags').append(label);
  coins[sym] = {
    sym, group, body, dial, face, metal, edge, label, labelText: label.lastChild,
    r: 0.01, rT: 1, pos: new T.Vector3(), kick: 0, heat: 0, flip: 0, flipNext: rand(9, 25), phase: rand(0, 6.28), shown: 0, dim: 1,
  };
}
ORDER.forEach(makeCoin);

// the layers, front to back: big coins first, BTC (the filter) last, by the sun
const GAP = 7;
const depth = (c) => ring(coins[c].row - nav.foc + 1.5) - 1.5;       // 0 = in front, 1 = next, below 0 = passed; jumps to the back out of sight
const widthAt = (d) => lerp(19, 9.4, view.p) * (1 + 0.17 * Math.max(0, d));
const lift = (d) => (d >= 0 ? d * lerp(2.6, 2.8, view.p) : d * 7);
const alphaOf = (d) => (d >= 0 ? clamp((4.6 - d) / 1.4, 0, 1) : clamp(1 + d * 1.8, 0, 1));
const mistOf = (d) => 1 - Math.exp(-Math.max(0, d) * 0.42);
function layout() {
  const cur = front();
  layers = ORDER.filter((c) => c !== 'BTC').sort((a, b) => M[b].cap - M[a].cap).concat('BTC');
  layers.forEach((c, i) => { coins[c].row = i; coins[c].rT = c === 'BTC' ? 5 : lerp(0.95, 0.72, i / 11); });
  const i = nearest(layers.indexOf(cur)); if (i !== Math.round(nav.focT)) { nav.foc += i - nav.focT; nav.focT = i; }
}

/* ================= the BTC filter: shell, text ring ================= */

const shell = new T.Mesh(new T.SphereGeometry(SHELL_R, 72, 48), new T.ShaderMaterial({
  transparent: true, depthWrite: false, blending: T.AdditiveBlending,
  uniforms: { uTime: { value: 0 }, uColor: { value: ICE.clone() }, uBeat: { value: 0 }, uHits: { value: Array.from({ length: 8 }, () => new T.Vector4(0, 1, 0, 9)) }, uHitC: { value: Array.from({ length: 8 }, () => new T.Color()) } },
  vertexShader: 'varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vP=normalize(position); vN=normalize(normalMatrix*normal); vec4 mv=modelViewMatrix*vec4(position,1.); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }',
  fragmentShader: `varying vec3 vN; varying vec3 vV; varying vec3 vP; uniform float uTime,uBeat; uniform vec3 uColor; uniform vec4 uHits[8]; uniform vec3 uHitC[8];
    void main(){
      float f=pow(1.-abs(dot(vN,vV)),3.2);
      float lat=vP.y*22.; float g=1.-smoothstep(.0,.06,abs(fract(lat)-.5)-.44+.44*step(.5,0.));
      float scan=smoothstep(.93,1.,sin(vP.y*7.-uTime*1.3));
      vec3 c=uColor*(f*(.32+uBeat*.4)+scan*f*.4);
      for(int i=0;i<8;i++){ float age=uHits[i].w; if(age<1.4){ float d=acos(clamp(dot(vP,uHits[i].xyz),-1.,1.));
        float ring=exp(-pow((d-age*1.1)*9.,2.)); c+=uHitC[i]*(ring*.4+exp(-d*d*60.)*.5)*pow(1.-age/1.4,2.); } }
      gl_FragColor=vec4(c,1.);
    }`,
}));
scene.add(shell);
let hitI = 0;
function hitShell(dir, color) {
  const u = shell.material.uniforms, i = hitI++ % 8;
  u.uHits.value[i].set(dir.x, dir.y, dir.z, 0); u.uHitC.value[i].copy(color);
}

const bandC = document.createElement('canvas'); bandC.width = 4096; bandC.height = 128;
const bandT = new T.CanvasTexture(bandC); bandT.wrapS = T.RepeatWrapping; bandT.anisotropy = 8; bandT.colorSpace = T.SRGBColorSpace;
const band = new T.Mesh(new T.CylinderGeometry(5.35, 5.35, 0.92, 128, 1, true), new T.MeshBasicMaterial({ map: bandT, transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
// the far half, seen from inside: its own mirrored copy, so the text still reads
const bandT2 = bandT.clone(); bandT2.repeat.x = -1;
const bandBack = new T.Mesh(band.geometry, new T.MeshBasicMaterial({ map: bandT2, color: '#6a6a6a', transparent: true, side: T.BackSide, depthWrite: false, blending: T.AdditiveBlending }));
const bandTilt = new T.Group(); bandTilt.add(band, bandBack); bandTilt.rotation.set(0.3, 0, -0.16); scene.add(bandTilt);
let bandKey = '';
function drawBand() {
  const b = btcBias(), on = filterOn(), k = `${b}|${on}`;
  if (k === bandKey) return; bandKey = k;
  const g = bandC.getContext('2d'), W = bandC.width, Hh = bandC.height;
  g.clearRect(0, 0, W, Hh); g.fillStyle = '#000'; g.fillRect(0, 0, W, Hh);
  const parts = !on ? [['BTC-FILTER UIT', '#9fd6ff']] : b === 0 ? [['BTC-FILTER', '#ffc36b'], ['LONG OPEN', '#1dff9a'], ['SHORT OPEN', '#ff5a78']]
    : [['BTC-FILTER', '#ffc36b'], [b === 1 ? 'LONG OPEN' : 'SHORT OPEN', b === 1 ? '#1dff9a' : '#ff5a78'], [b === 1 ? 'SHORT DICHT' : 'LONG DICHT', '#6f7f95']];
  g.font = '600 78px "Saira Semi Condensed", "Arial Narrow", sans-serif'; g.textBaseline = 'middle';
  const gap = 90, total = parts.reduce((a, [t]) => a + g.measureText(t).width + gap, 0), reps = Math.max(1, Math.floor(W / total)), pad = (W - total * reps) / (parts.length * reps);
  let x = pad / 2;
  for (let i = 0; i < reps; i++) for (const [t, col] of parts) { g.fillStyle = col; g.fillText(t, x + gap / 2, Hh / 2 + 4); x += g.measureText(t).width + gap + pad; }
  g.fillStyle = 'rgba(159,214,255,.35)'; g.fillRect(0, 6, W, 3); g.fillRect(0, Hh - 9, W, 3);
  bandT.needsUpdate = bandT2.needsUpdate = true;
}

/* ================= the mountain layers ================= */

const NR = ORDER.length, KZ = 10;
const hTex = new T.DataTexture(new Float32Array(N * NR * 2), N, NR, T.RGFormat, T.FloatType);
hTex.minFilter = hTex.magFilter = T.NearestFilter; hTex.needsUpdate = true;
const NOISE_GL = `float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
  float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }`;
const sheet = (() => {
  const nz = KZ * 2 + 1, g = new T.BufferGeometry(), pos = new Float32Array(N * nz * 3), idx = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < N; i++) pos.set([i, j / KZ - 1, 0], (j * N + i) * 3);
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < N - 1; i++) { const a = j * N + i, b = a + 1, c = a + N, d = c + 1; idx.push(a, b, c, b, d, c); }
  g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setIndex(idx); return g;
})();
const shared = { uH: { value: hTex }, uNow: { value: 0 }, uTime: { value: 0 }, uSun: { value: new T.Vector3() }, uGlow: { value: ICE.clone() }, uUp: { value: UP }, uDown: { value: DOWN }, uIce: { value: ICE } };
const range = {};
ORDER.forEach((c, r) => {
  const m = new T.Mesh(sheet, new T.ShaderMaterial({
    side: T.DoubleSide, transparent: true,
    uniforms: { ...shared, uW: { value: 10 }, uB: { value: Y0 }, uA: { value: 0 }, uMist: { value: 0 }, uBrand: { value: new T.Color(COINS[c].rim) } },
    vertexShader: `uniform sampler2D uH; uniform float uW; varying vec3 vL,vW; varying float vU,vD; ${NOISE_GL}
      void main(){ int i=int(position.x+.5); float u=position.x/${N - 1}., D=position.y, f=abs(D);
        float h=texelFetch(uH,ivec2(i,${r}),0).r*pow(max(0.,1.-f),1.7);
        float rock=vn(vec2(position.x*.42+${r}.*17.,D*5.))+.5*vn(vec2(position.x*1.1+${r}.*31.,D*11.)); h*=1.-(rock-.7)*1.5*f*(1.-f);
        vec3 p=vec3((u-.5)*uW,h,D*3.6); vL=p; vU=u; vD=D; vec4 w=modelMatrix*vec4(p,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform sampler2D uH; uniform float uNow,uB,uTime,uA,uMist; uniform vec3 uSun,uGlow,uUp,uDown,uIce,uBrand; varying vec3 vL,vW; varying float vU,vD;
      float line(float x,float w){ float d=abs(fract(x-.5)-.5)/fwidth(x); return 1.-smoothstep(w,w+1.,d); }
      void main(){
        float x=clamp(vU,0.,1.)*${N - 1}.; int i=int(x), j=min(i+1,${N - 1});
        vec2 s=mix(texelFetch(uH,ivec2(i,${r}),0).rg,texelFetch(uH,ivec2(j,${r}),0).rg,fract(x));
        vec3 n=normalize(cross(dFdx(vW),dFdy(vW))); if(n.y<0.) n=-n;
        float live=smoothstep(uNow+.004,uNow-.004,vU), k=clamp(vL.y/max(s.r,.01),0.,1.), near=1.-uMist;
        vec3 tint=mix(uDown,uUp,smoothstep(uB-.1,uB+.1,s.r)); float amt=.45+.55*smoothstep(0.,1.2,abs(s.r-uB));
        float sun=max(dot(n,normalize(uSun-vW)),0.), fill=max(dot(n,normalize(vec3(-.5,.45,.75))),0.);
        vec3 c=vec3(.007,.012,.028)+(vec3(.012,.022,.05)+uBrand*uBrand*.055)*fill*fill+uGlow*pow(sun,3.)*.08;
        c+=tint*pow(k,3.5)*.20*amt*live*(.35+fill);
        c+=uBrand*line(vL.y/.5,.0)*.07*k*live*near;
        c+=mix(uIce,tint,.2)*line((vL.y-uB)/60.,.4)*step(uB,s.r)*live*.32*near;
        float rib=line(vU*44.,.15); c+=uBrand*rib*s.g*s.g*smoothstep(.85,.0,k)*.30*live*near;
        float beat=fract(uTime*.09-${r}.*.17)*1.4-.2; c+=tint*exp(-pow((vU-beat)*(vU<beat?8.:36.),2.))*pow(k,1.6)*.30*live;
        c+=mix(uIce,tint,.5)*exp(-pow((vU-uNow)*80.,2.))*.4*near;
        c=mix(c,vec3(.012,.022,.05)+uGlow*.03,uMist*.62);
        float side=smoothstep(0.,.04,vU)*smoothstep(1.,.985,vU), foot=smoothstep(.0,1.1,vL.y);
        gl_FragColor=vec4(c,uA*side*foot*mix(.3,1.,live)); }`,
  }));
  m.frustumCulled = false; scene.add(m); range[c] = m;
});

/* What used to be a card is written on the slope of the mountain in front; the
   ones behind carry their ticker and change. Painted on canvases per coin,
   drawn right after their own ridge, so nearer ridges cover them. */
const TW = 1024, TH = 512, NW = 512, NH = 96, slopes = {};
function slopeText(w, h) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const map = new T.CanvasTexture(cv); map.colorSpace = T.SRGBColorSpace; map.anisotropy = 8;
  const m = new T.Mesh(new T.PlaneGeometry(1, 1), new T.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uMap: { value: map }, uA: { value: 0 } },
    // depth a little nearer than it is: over its own rough slope, still behind the next layer
    vertexShader: 'varying vec2 vT; void main(){ vT=uv; vec4 v=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*v; v.z+=3.; vec4 n=projectionMatrix*v; gl_Position.z=n.z/n.w*gl_Position.w; }',
    fragmentShader: `varying vec2 vT; uniform sampler2D uMap; uniform float uA; void main(){ vec4 t=texture2D(uMap,vT); gl_FragColor=vec4(t.rgb*1.12,t.a*uA); }`,
  }));
  m.frustumCulled = false; scene.add(m); return { m, g: cv.getContext('2d'), map };
}
for (const c of ORDER) slopes[c] = { ...slopeText(TW, TH), name: slopeText(NW, NH), nw: NW, key: '', u: 0.3, uT: 0.3 };
function drawSlopes(dt) { // lies along the slope, from just under the price to the foot
  const px1 = Math.min(widthAt(0) * 0.92, 9) / TW;                  // world size of a canvas pixel
  layers.forEach((c, row) => {
    const o = slopes[c], d = depth(c), a = alphaOf(d), W = widthAt(d), w = TW * px1, h = TH * px1, { m, name: n } = o;
    m.material.uniforms.uA.value = clamp(1.15 - Math.abs(d) * 2.4, 0, 1); m.visible = m.material.uniforms.uA.value > 0.02;
    m.scale.set(w, h, 1); m.rotation.x = -0.3; m.position.set(-(W * 0.96 - w) / 2, lift(d) + Y0 - 0.62 - h / 2, -d * GAP + 2.1); m.renderOrder = -9.6 - d;
    // behind: where this ridge stands highest above the one before it
    const na = a * clamp(d * 2.4 - 1.1, 0, 1) * clamp((3.7 - d) * 3, 0, 1) * lerp(1, 0.6, mistOf(d)); n.m.material.uniforms.uA.value = na; n.m.visible = na > 0.02; if (!n.m.visible) return;
    const own = H[c], before = layers[ring(row - 1)], near = H[before], k = lerp(1.25, 1.1, view.p), peak = d < 1.5 ? (rng[before].iMax + 0.5) / NB : -9, tagW = lerp(0.06, 0.13, view.p), half = (o.nw * px1 * k) / W / 2, room = (u) => {
      let lo = 1e9, hi = 0; for (let q = -1; q <= 1; q += 0.25) { lo = Math.min(lo, lerpAt(own, u + q * half)); hi = Math.max(hi, near ? lerpAt(near, u + q * half) + (Math.abs(u + q * half - peak) < tagW ? 1 : 0) : 0); } return { lo, free: Math.min(lo - hi, 2) + lo * 0.05 };
    };
    if (!o.next || o.next < last) { o.next = last + 700; let best = o.uT, top = room(o.uT).free + 0.25; for (let u = half + 0.02; u < 0.84 - half; u += 0.04) { const f = room(u).free; if (f > top) { top = f; best = u; } } o.uT = best; }
    o.fa = (o.fa || 0) + ((sun.on && d > sun.d ? 0 : 1) - (o.fa || 0)) * (1 - Math.exp(-dt * 6)); n.m.material.uniforms.uA.value = na * o.fa;   // half hidden behind BTC: leave it out
    o.u += (o.uT - o.u) * (1 - Math.exp(-dt * 2.5)); const y = room(o.u).lo; o.y = o.y == null ? y : o.y + (y - o.y) * (1 - Math.exp(-dt * 4));
    n.m.scale.set(NW * px1 * k, NH * px1 * k, 1); n.m.position.set((o.u - 0.5) * W + ((NW - o.nw) * px1 * k) / 2, lift(d) + o.y - 0.62, -d * GAP + 0.5); n.m.renderOrder = -9.6 - d;
  });
}
const INK = { ink: '#eef5fc', dim: '#b9cadb', up: '#3dffb0', down: '#ff7189', '': '#eef5fc' };
const FONT = '"Saira Semi Condensed", "Arial Narrow", sans-serif';
function paintSlope(c, i) {
  const { map, name } = slopes[c]; let { g } = slopes[c]; g.clearRect(0, 0, TW, TH);
  const put = (t, x, y, size, weight, col, align = 'left', max = TW) => {
    g.font = `${weight} ${size}px ${FONT}`; g.textAlign = align; g.fillStyle = INK[col] || col;
    g.shadowColor = 'rgba(1,5,12,.95)'; for (const b of [22, 9]) { g.shadowBlur = b; g.fillText(t, x, y, max); } g.shadowBlur = 0; return g.measureText(t).width;
  };
  const wp = put(i.price, TW - 14, 84, 92, 500, 'ink', 'right'), wn = Math.min(put(i.name, 14, 84, 84, 600, 'ink', 'left', 520), 520);
  put(i.pct, 14 + wn + 24, 84, 54, 500, i.dir, 'left', TW - wn - wp - 76);
  g.font = `400 50px ${FONT}`; const lines = [''];                 // at most two lines
  for (const q of i.st.split(' ')) { const n = lines.length - 1, t = lines[n] ? lines[n] + ' ' + q : q; if (n < 1 && g.measureText(t).width > TW - 28) lines.push(q); else lines[n] = t; }
  lines.forEach((t, n) => put(t, 14, 150 + n * 52, 49, 400, 'ink', 'left', TW - 28));
  i.cells.forEach(([k, v, col], n) => { const x = [14, 226, 500, 768][n]; put(k, x, 262, 43, 400, 'dim'); put(v, x, 322, 62, 600, col || 'ink', 'left', 246); });
  let sx = 14 + put(i.save[0], 14, 392, 50, 400, 'ink') + 22;       // savings: coins, percent, dollars
  i.save.slice(2).forEach((t, n) => { sx += put(t, sx, 392, n ? 50 : 56, n ? 500 : 600, i.save[1], 'left', TW - 14 - sx) + 26; });
  const y = 416, B = TW - 28; g.fillStyle = 'rgba(1,5,12,.7)'; g.fillRect(10, y - 4, B + 8, 20);
  if (i.all) {
    const b = (B * i.share) / 100; g.fillStyle = INK.up; g.fillRect(14, y, Math.max(0, b - 4), 12); g.fillStyle = INK.down; g.fillRect(14 + b + 4, y, Math.max(0, B - b - 4), 12);
    put(`${i.share}% koop`, 14, 478, 46, 500, 'up'); put(`${i.all} in 1 min`, TW / 2, 478, 46, 400, 'dim', 'center'); put(`${100 - i.share}% verkoop`, TW - 14, 478, 46, 500, 'down', 'right');
  } else put('Nog geen live trades', 14, 478, 46, 400, 'dim');
  g = name.g; g.clearRect(0, 0, NW, NH); const wt = put(c, 10, 72, 76, 600, 'ink'), wc = put(i.pct, 10 + wt + 18, 72, 62, 500, i.dir, 'left', NW - wt - 38);
  slopes[c].nw = Math.min(NW, wt + wc + 38); map.needsUpdate = name.map.needsUpdate = true;
}
let slopeNext = 0;
function writeSlopes() { // the front one at once, the others in turn
  const f = front(), rest = layers.filter((c) => c !== f && alphaOf(depth(c)) > 0.02), todo = [f];
  if (rest.length && !play.on) todo.push(rest[slopeNext++ % rest.length]);
  for (const c of ORDER) if (!slopes[c].key && !todo.includes(c)) todo.push(c);
  for (const c of todo) {
    const i = coinInfo(c), k = JSON.stringify(i); if (k !== slopes[c].key) { slopes[c].key = k; paintSlope(c, i); }
    if (c === f && (!play.on || $('panel').dataset.c !== c)) $('panel').dataset.c = c, html($('panel'), `<h2>${i.name}</h2> ${i.price} ${i.pct}. ${i.st} ${i.cells.map((x) => `${x[0]} ${x[1]}`).join(', ')}. ${[i.save[0], ...i.save.slice(2)].join(' ')}`);
  }
}

// the crest: one fine bright line per coin, exactly the price
const crest = fatLines(NR * (N - 1), 1.7), levels = fatLines(12, 1.4);
function fatLines(n, w) {
  const g = new T.LineSegmentsGeometry(), p = new Float32Array(n * 6), c = new Float32Array(n * 6); g.setPositions(p); g.setColors(c);
  const m = new T.LineSegments2(g, new T.LineMaterial({ vertexColors: true, linewidth: w, transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
  m.frustumCulled = false; scene.add(m);
  return { m, p, c, flush() { for (const [k, a] of [['instanceStart', p], ['instanceColorStart', c]]) { g.attributes[k].data.array.set(a); g.attributes[k].data.needsUpdate = true; } } };
}
levels.m.material.depthTest = false; levels.m.renderOrder = 5;   // stop and targets stay visible in front of the ridge
function drawRange(dt, t) {
  const k = 1 - Math.exp(-dt * 3.6), D = hTex.image.data, P = crest.p, C = crest.c; let o = 0;
  ORDER.forEach((c, r) => {
    const h = H[c], pc = pctT[c], v = volT[c], g = rng[c], d = depth(c), a = alphaOf(d), W = widthAt(d), y = lift(d), z = -d * GAP, m = range[c], u = m.material.uniforms;
    g.lo += (g.loT - g.lo) * k; g.hi += (g.hiT - g.hi) * k; const base = yOf(c, 0);
    m.visible = a > 0.01; m.position.set(0, y, z); m.renderOrder = -10 - d; u.uW.value = W; u.uB.value = base; u.uA.value = a; u.uMist.value = mistOf(d);
    for (let i = 0; i < N; i++) { h[i] += (Math.max(0.3, yOf(c, pc[i])) - h[i]) * k; const q = (r * N + i) * 2; D[q] = h[i]; D[q + 1] += (v[i] - D[q + 1]) * k; }
    const glow = a * lerp(1.05, 0.28, mistOf(d));
    for (let i = 0; i < N - 1; i++, o += 6) {
      const u0 = i / (N - 1), past = u0 < play.u, u1 = past && !play.scrub ? Math.min((i + 1) / (N - 1), play.u) : (i + 1) / (N - 1), h1 = lerpAt(h, u1), b0 = glow * (past ? 1 : play.on ? 0 : 0.3);
      P[o] = (u0 - 0.5) * W; P[o + 1] = y + h[i] + 0.02; P[o + 2] = z; P[o + 3] = (u1 - 0.5) * W; P[o + 4] = y + h1 + 0.02; P[o + 5] = z;
      for (let e = 0; e < 2; e++) { const col = (e ? h1 : h[i]) >= base ? UP : DOWN; C[o + e * 3] = col.r * b0; C[o + e * 3 + 1] = col.g * b0; C[o + e * 3 + 2] = col.b * b0; }
    }
  });
  hTex.needsUpdate = true; crest.flush();
  shared.uNow.value = play.u; shared.uTime.value = t; shared.uSun.value.copy(coins.BTC.pos); shared.uGlow.value.copy(shell.material.uniforms.uColor.value).lerp(AMBER, 0.45);
}

// the tags of the front layer fade in once it has arrived
let grow = 0, onCoin = null;
function settle(dt) {
  const c = layers[ring(Math.round(nav.foc))];
  if (c !== onCoin) { onCoin = c; grow = 0; }
  grow = clamp(grow + dt * (Math.abs(depth(c)) < 0.12 ? 1.4 : -4), 0, 1);
}

const sky = new T.Mesh(new T.SphereGeometry(180, 32, 20), new T.ShaderMaterial({
  side: T.BackSide, depthWrite: false, depthTest: false,
  uniforms: { uTime: { value: 0 }, uC: { value: ICE.clone() }, uSun: { value: new T.Vector3(0, 0, -1) }, uP: { value: 0 } },
  vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec3 vP; uniform float uTime,uP; uniform vec3 uC,uSun; ${NOISE_GL}
    void main(){ vec3 d=normalize(vP); float s=max(dot(d,uSun),0.);
      vec3 c=mix(vec3(.010,.018,.042),vec3(.003,.005,.014),smoothstep(-.1,.5,d.y));
      c+=vec3(1.,.55,.18)*(pow(s,26.)*.16+pow(s,220.)*.25)+uC*pow(s,6.)*.035;
      float a=atan(d.x,-d.z); float fold=vn(vec2(a*3.+uTime*.03,uTime*.05))*1.3+vn(vec2(a*9.-uTime*.05,4.))*.4;
      float lo=.02+fold*.12, cur=smoothstep(lo-.03,lo+.02,d.y)*exp(-(d.y-lo)*5.5);
      float ray=.45+.55*vn(vec2(a*42.+fold*5.,uTime*.22)); 
      c+=mix(uC,vec3(.25,.35,1.),smoothstep(.0,.45,d.y-lo)*.75)*max(cur,0.)*ray*.17;
      gl_FragColor=vec4(c,1.); }`,
}));
sky.renderOrder = -40; sky.frustumCulled = false; scene.add(sky);

/* ================= sparks and dust ================= */

const MAXS = 420, DUST = TOUCH ? 260 : 420, PN = MAXS + DUST;
const pg = new T.BufferGeometry();
const pPos = new Float32Array(PN * 3), pCol = new Float32Array(PN * 3), pSize = new Float32Array(PN);
pg.setAttribute('position', new T.BufferAttribute(pPos, 3).setUsage(T.DynamicDrawUsage));
pg.setAttribute('aColor', new T.BufferAttribute(pCol, 3).setUsage(T.DynamicDrawUsage));
pg.setAttribute('aSize', new T.BufferAttribute(pSize, 1).setUsage(T.DynamicDrawUsage));
const pm = new T.ShaderMaterial({
  transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { uScale: { value: 1 } },
  vertexShader: 'attribute vec3 aColor; attribute float aSize; uniform float uScale; varying vec3 vC; void main(){ vC=aColor; vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; gl_PointSize=aSize*uScale/max(1.,-mv.z); }',
  fragmentShader: 'varying vec3 vC; void main(){ float d=length(gl_PointCoord-.5)*2.; if(d>1.) discard; float g=pow(1.-d,2.2); gl_FragColor=vec4(vC*g+vec3(pow(1.-d,9.))*dot(vC,vec3(.33))*.5,1.); }',
});
const points = new T.Points(pg, pm); points.frustumCulled = false; scene.add(points);

const sparks = Array.from({ length: MAXS }, () => ({ life: 0 }));
let sparkI = 0;
// a real trade at the coin itself: buys shoot up, sells fall away
function fountain(c, buy, usd) {
  const o = coins[c], d = depth(c); if (d < -0.3 || d > 3) return;
  const n = clamp(Math.round(Math.log10(usd) * 2.4 - 4), 2, 14), big = c === 'BTC' ? 2.4 : 1;
  for (let i = 0; i < n; i++) {
    const s = sparks[sparkI++ % MAXS]; s.life = s.max = rand(0.6, 1.3); s.c = (buy ? UP : DOWN).clone();
    s.p = o.pos.clone(); s.p.x += rand(-0.6, 0.6) * o.r; s.p.y += (buy ? 0.8 : -0.8) * o.r; s.p.z += 0.3; s.v = new T.Vector3(rand(-0.5, 0.5), (buy ? 1 : -1) * rand(1.6, 4.4), rand(0, 0.6)).multiplyScalar(big);
  }
}
const dust = Array.from({ length: DUST }, () => ({ x: rand(-30, 30), y: rand(0.5, 26), z: rand(-46, 6), w: rand(0.1, 0.5), s: rand(0.05, 0.13), f: rand(0, 6.28) }));

function drawPoints(dt, t) {
  let i = 0;
  const put = (x, y, z, c, k, s) => { pPos[i * 3] = x; pPos[i * 3 + 1] = y; pPos[i * 3 + 2] = z; pCol[i * 3] = c.r * k; pCol[i * 3 + 1] = c.g * k; pCol[i * 3 + 2] = c.b * k; pSize[i++] = s; };
  for (const s of sparks) {
    if (s.life <= 0) continue; s.life -= dt; s.p.addScaledVector(s.v, dt); s.v.multiplyScalar(Math.exp(-dt * 2.4));
    const f = Math.max(0, s.life / s.max); put(s.p.x, s.p.y, s.p.z, s.c, f * 1.5, 0.2 * f + 0.04);
  }
  for (const d of dust) { d.x += d.w * dt; if (d.x > 30) d.x = -30; put(d.x, d.y, d.z, ICE, 0.16 + 0.12 * Math.sin(t * 0.9 + d.f), d.s); }
  pg.setDrawRange(0, i);
  for (const n of ['position', 'aColor', 'aSize']) pg.attributes[n].needsUpdate = true;
}

/* ================= live trades ================= */

setInterval(() => { // bundled per coin, 4x a second
  if (document.hidden) { flow.buckets = {}; return; }
  const now = Date.now(); flow.live = now - flow.lastTrade < 12000;
  for (const [c, k] of Object.entries(flow.buckets)) {
    const usd = k.buy + k.sell; if (!usd) continue;
    flow.window.push({ t: now, c, buy: k.buy, sell: k.sell, n: k.n });
    const buy = k.buy >= k.sell, o = coins[c]; o.heat = Math.min(1, o.heat + 0.12 + clamp(Math.log10(usd) - 3, 0, 3) * 0.12);
    fountain(c, buy, usd);
    if (c === 'BTC' && usd > 20000) hitShell(vS.set(rand(-0.8, 0.8), rand(-0.6, 0.8), 1).normalize(), buy ? UP : DOWN);
    if (usd > (c === 'BTC' ? 6e5 : 1.5e5)) { o.kick = 1; if (c !== 'BTC' && o.flip <= 0) o.flip = 1; }
  }
  flow.buckets = {};
  while (flow.window.length && now - flow.window[0].t > 60000) flow.window.shift();
}, 250);

/* ================= camera ================= */

function resize() {
  const w = innerWidth, h = innerHeight; view.w = w; view.h = h;
  camera.aspect = w / h; camera.updateProjectionMatrix();
  view.p = clamp((1.25 - camera.aspect) / 0.75, 0, 1);                // 0 = landscape, 1 = phone upright
  YR = lerp(3.7, 3, view.p); camera.fov = lerp(46, 60, view.p); camera.updateProjectionMatrix();
  const tan = Math.tan(T.MathUtils.degToRad(camera.fov / 2));
  view.fit = Math.max((widthAt(0) / 2 + 1.5) / (tan * camera.aspect) / lerp(0.6, 1, view.p), lerp(21, 22, view.p));
  layout();
  setQuality();
}
// quality steps down by itself on slow devices
let q = TOUCH ? 1 : 0, composer, bloom;
const Q = [{ dpr: 2, bloom: 1, msaa: 4 }, { dpr: 1.75, bloom: 0.5, msaa: 4 }, { dpr: 1.25, bloom: 0.5, msaa: 0 }, { dpr: 1, bloom: 0, msaa: 0 }];
let builtMsaa = -1;
function setQuality() {
  const s = Q[q], dpr = Math.min(devicePixelRatio || 1, s.dpr);
  if (builtMsaa !== s.msaa) {
    if (composer) composer.dispose();
    composer = new T.EffectComposer(renderer, new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: s.msaa }));
    composer.addPass(new T.RenderPass(scene, camera));
    bloom = new T.UnrealBloomPass(new T.Vector2(4, 4), 0.38, 0.35, 1.05); composer.addPass(bloom);
    composer.addPass(new T.OutputPass()); builtMsaa = s.msaa;
  }
  renderer.setPixelRatio(dpr); renderer.setSize(view.w, view.h, false);
  composer.setPixelRatio(dpr); composer.setSize(view.w, view.h);
  bloom.enabled = s.bloom > 0; if (s.bloom) bloom.setSize(view.w * dpr * s.bloom, view.h * dpr * s.bloom);
  pm.uniforms.uScale.value = (view.h * dpr) / (2 * Math.tan(T.MathUtils.degToRad(camera.fov / 2)));
}

// swipe down: pull the mountain behind to the front, up: back again. Sideways: back in time. Two fingers or wheel+ctrl: zoom.
const ptr = new Map(); let mode = null, from = null, pinch = 0;
canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]); if (ptr.size === 1) { mode = null; from = { x: e.clientX, y: e.clientY, f: nav.focT, t: performance.now() }; } pinch = 0; });
canvas.addEventListener('pointermove', (e) => {
  if (!ptr.has(e.pointerId)) return; ptr.set(e.pointerId, [e.clientX, e.clientY]); view.idle = 0;
  if (ptr.size > 1) { mode = 'zoom'; const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) view.zoom = clamp(view.zoom * (pinch / d), 0.6, 1.5); pinch = d; return; }
  const dx = e.clientX - from.x, dy = e.clientY - from.y;
  if (!mode && Math.hypot(dx, dy) > 9) mode = Math.abs(dy) >= Math.abs(dx) ? 'layer' : 'time';
  if (mode === 'layer') nav.focT = from.f + dy / (view.h * 0.19);
  if (mode === 'time') { play.on = false; play.scrub = true; const W = widthAt(0), a = screen(vS.set(-W / 2, 3, 0)).x, b = screen(vS.set(W / 2, 3, 0)).x; play.u = clamp((e.clientX - a) / (b - a), 0, 1); }
});
const ray = new T.Raycaster(), nd = new T.Vector2();
const up = (e) => {
  if (!ptr.delete(e.pointerId) || ptr.size) return;
  if (mode === 'layer') { const dy = e.clientY - from.y, fast = Math.abs(dy) > 24 && performance.now() - from.t < 320; go(fast && Math.abs(nav.focT - from.f) < 1 ? from.f + Math.sign(dy) : Math.round(nav.focT)); }
  play.scrub = false;
  if (mode || e.type !== 'pointerup') return;
  const tb = coins.BTC.label.getBoundingClientRect(); if (e.clientX > tb.left && e.clientX < tb.right && e.clientY > tb.top && e.clientY < tb.bottom) { go('BTC'); return; }
  nd.set((e.clientX / view.w) * 2 - 1, -(e.clientY / view.h) * 2 + 1); ray.setFromCamera(nd, camera);
  const hit = ray.intersectObjects(ORDER.filter((c) => alphaOf(depth(c)) > 0.3 || c === 'BTC').map((c) => coins[c].body), true)[0];
  if (hit && hit.object.userData.sym) { go(hit.object.userData.sym); return; }
  for (const c of [...layers].sort((x, y) => depth(x) - depth(y))) { // or the mountain itself, nearest first
    const d = depth(c), W = widthAt(d); if (d < -0.3 || alphaOf(d) < 0.3) continue;
    const at = (u) => screen(vS.set((u - 0.5) * W, lift(d) + lerpAt(H[c], u), -d * GAP)), a = at(0).x, b = at(1).x, u = (e.clientX - a) / (b - a);
    if (u > 0 && u < 1 && e.clientY > at(u).y) { go(c); return; }
  }
};
canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
let wAcc = 0, wLast = 0, wStep = 0;
addEventListener('wheel', (e) => {
  if (e.target.closest && e.target.closest('#legend')) return; e.preventDefault(); const n = performance.now(); view.idle = 0;
  if (e.ctrlKey) { view.zoom = clamp(view.zoom * Math.exp(e.deltaY * 0.01), 0.6, 1.5); return; }
  const fresh = n - wLast > 160; if (fresh) wAcc = 0; wLast = n; wAcc += e.deltaY;       // one step per flick, also with trackpad inertia
  if (Math.abs(wAcc) > 30 && n - wStep > (fresh ? 120 : 700)) { go(Math.round(nav.focT) - Math.sign(wAcc)); wStep = n; wAcc = 0; }
}, { passive: false });
addEventListener('keydown', (e) => { const d = { ArrowUp: 1, ArrowDown: -1, PageUp: 1, PageDown: -1 }[e.key]; if (d) { e.preventDefault(); go(Math.round(nav.focT) + d); } if (e.key === 'Escape') $('legend').hidden = true; });
addEventListener('resize', resize);

function moveCamera(dt, t) {
  view.idle += dt; const p = view.p;
  nav.foc += (nav.focT - nav.foc) * (1 - Math.exp(-dt * (mode === 'layer' && ptr.size ? 14 : 5.5)));
  // a slow drift, so the layers keep sliding along each other
  view.az = Math.sin(t * 0.17) * lerp(0.1, 0.07, p); view.el = lerp(0.19, 0.2, p) + Math.sin(t * 0.11 + 1) * 0.025;
  view.dist += (view.fit * view.zoom - view.dist) * (1 - Math.exp(-dt * 2));
  view.target.lerp(vD.set(lerp(0.4, 0.35, p), 6.2, 0), 1 - Math.exp(-dt * 2));
  const ce = Math.cos(view.el);
  camera.position.set(view.target.x + Math.sin(view.az) * ce * view.dist, view.target.y + Math.sin(view.el) * view.dist, Math.cos(view.az) * ce * view.dist);
  camera.setViewOffset(view.w, view.h, -view.w * lerp(0.15, 0, p), view.h * view.lift, view.w, view.h);
  camera.lookAt(view.target);
}

/* ================= frame ================= */

let T0 = performance.now(), last = T0, slow = 0, frames = 0, fpsT = 0, autoNext = 100, beatNext = 1.5;
const vD = new T.Vector3(), vS = new T.Vector3();
const proj = new T.Vector3();
const ppuAt = (d) => view.h / (2 * Math.tan(T.MathUtils.degToRad(camera.fov / 2)) * d);
function screen(v) { proj.copy(v); const d = proj.distanceTo(camera.position); proj.project(camera); return { x: (proj.x * 0.5 + 0.5) * view.w, y: (-proj.y * 0.5 + 0.5) * view.h, d, off: proj.z > 1 }; }
function stepPlay(dt, t) {
  if (play.on) {
    if (play.wait) { if (Object.keys(hist[period] || {}).length >= ORDER.length - 2 || performance.now() - play.since > 7000) play.wait = false; else return; }
    play.u = Math.min(1, play.u + dt / 6); if (play.u >= 1) { play.on = false; autoNext = t + 100; hud(); }
  } else if (!play.scrub && play.u < 1) { play.u = Math.min(1, play.u + dt * 1.6); if (play.u >= 1) hud(); }
  else if (t > autoNext && view.idle > 25) { replay(); autoNext = t + 100; }
}
const sun = { on: false, d: 9 };
function placeCoins(dt, t) {
  // the sun keeps its distance while you pass the coins, and comes close at BTC
  const B = coins.BTC, dB = depth('BTC'), k = smooth(clamp(dB > 0 ? dB / 4.2 : -dB / 1.3, 0, 1)), p = view.p;
  B.rT = lerp(lerp(3, 3.6, p), lerp(7.6, 6.4, p), k); B.pos.set(lerp(lerp(3.5, 0, p), lerp(4, 0, p), k), lerp(lerp(12.4, 13.4, p), lerp(23, 25.5, p), k) + Math.sin(t * 0.5) * 0.15, -lerp(2.8, 42, k));
  sun.on = p > 0.5; if (sun.on) {
    // upright: right under the header, in front of the layers it would otherwise vanish behind
    const tall = clamp((view.floor - 470) / 170, 0, 1), rp = lerp(lerp(54, 88, tall), lerp(52, 66, tall), k), cy = view.head + rp * 1.12 + 4;
    sun.d = lerp(0.4, tall > 0.6 ? 1.45 : 0.4, k); const z = -sun.d * GAP;
    vD.set(0, -(cy / view.h) * 2 + 1, 0.5).unproject(camera).sub(camera.position); vD.multiplyScalar((z - camera.position.z) / vD.z).add(camera.position);
    B.pos.copy(vD); B.rT = rp / ppuAt(vD.distanceTo(camera.position)); B.r += (B.rT * B.shown - B.r) * 0.2;
  }
  for (const c of layers) { if (c === 'BTC') continue; const o = coins[c], d = depth(c); o.pos.set((play.u - 0.5) * widthAt(d), lift(d) + lerpAt(H[c], play.u) + o.r * 1.02 + Math.sin(t * 1.1 + o.phase) * 0.04, -d * GAP); }
}
function drawCoins(dt, t) {
  const min = (bot.account && bot.account.settings && bot.account.settings.ENTRY_MIN_SCORE) || 65;
  ORDER.forEach((c, i) => {
    const o = coins[c], s = scoreOf(c), age = t - 0.3 - i * 0.08, big = c === 'BTC';
    o.shown = smooth(clamp(age / 1.1, 0, 1)); o.r += (o.rT * o.shown - o.r) * (1 - Math.exp(-dt * 7));
    o.kick *= Math.exp(-dt * 5); o.heat *= Math.exp(-dt * 1.7);
    const d = depth(c), a = big ? 1 : alphaOf(d); o.dim = big ? 1 : lerp(1, 0.4, mistOf(d));
    o.group.position.copy(o.pos); o.group.scale.setScalar(Math.max(0.001, o.r * a * (1 + o.kick * (big ? 0.03 : 0.1))));
    if (o.flip > 0) o.flip = Math.max(0, o.flip - dt / 1.5); else if (!big && t > o.flipNext) { o.flip = 1; o.flipNext = t + rand(9, 22); }   // BTC never turns away: its logo stays readable
    o.group.visible = a > 0.02; if (!o.group.visible) { o.label.style.opacity = 0; o.label.style.pointerEvents = 'none'; o.lx = -999; o.ly0 = -999; return; }
    o.body.lookAt(camera.position); o.body.rotateY(Math.sin(t * 0.55 + o.phase) * (big ? 0.3 : 0.5) + smooth(1 - o.flip) * Math.PI * 2); o.body.rotateX(Math.sin(t * 0.4 + o.phase * 2) * 0.1);
    if (!big) o.body.rotateZ((1 - play.u) * 24);                 // rolls along its own ridge
    o.dial.lookAt(camera.position);
    o.face.emissiveIntensity = ((big ? 0.42 : 0.3) + o.heat * 0.2) * lerp(0.4, 1, o.dim); o.metal.emissiveIntensity = o.edge.emissiveIntensity = (big ? 0.16 : 0.05) + o.heat * 0.3;
    const u = o.dial.material.uniforms, pos = bot.positions[c + 'USD'], pend = bot.pending[c + 'USD'];
    u.uScore.value += (Math.abs(s.score || 0) / 100 - u.uScore.value) * (1 - Math.exp(-dt * 2)); u.uMin.value = min / 100;
    u.uColor.value.lerp(biasColor(s.bias || 0), 0.08); u.uPos.value += ((pos ? 1 : pend ? 0.45 : 0) - u.uPos.value) * 0.05; u.uTime.value = t; u.uDim.value = o.dim * o.shown * (big ? 0.7 : 1);
    const p = screen(o.pos), r = o.r * ppuAt(p.d);
    // names only on the layers behind; the front one has its own panel
    if (big) { // BTC: its live price sits on the coin itself, whichever layer is in front
      o.lx = -999; o.ly0 = -999; o.label.style.opacity = p.off || o.shown < 0.6 ? 0 : 1; o.label.style.pointerEvents = 'none';   // swipes pass through, see up()
      const y = Math.max(p.y + r * lerp(0.7, 0.8, view.p), lerp(40, 100, view.p));
      o.label.style.transform = `translate(${clamp(p.x, o.lw / 2 + 6, view.w - o.lw / 2 - 6).toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`; return;
    }
    const show = false;
    o.lx = Math.min(p.x + r * 1.35 + 2, view.w - o.lw - 2); o.ly0 = p.y;
    o.label.style.opacity = show ? lerp(1, 0.55, mistOf(d)).toFixed(2) : 0; o.label.style.pointerEvents = show ? 'auto' : 'none'; if (!show) o.ly0 = -999;
  });
  placeLabels(dt);
}

// push labels apart where they would cover each other
function placeLabels(dt) {
  const l = layers.map((c) => coins[c]).filter((o) => o.ly0 > -900).sort((a, b) => a.ly0 - b.ly0); for (const o of l) o.y = o.ly0;
  for (let n = 0; n < 12; n++) for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
    const a = l[i], b = l[j]; if (Math.abs(a.lx - b.lx) > Math.max(a.lw, b.lw)) continue;
    const gap = (view.w > 560 ? 21 : 30) - (b.y - a.y); if (gap > 0) { a.y -= gap / 2; b.y += gap / 2; }
  }
  for (const o of l) { const d = o.y - o.ly0; o.ld = o.ld == null ? d : lerp(o.ld, d, 1 - Math.exp(-dt * 6)); o.label.style.transform = `translate(${o.lx.toFixed(1)}px,${(o.ly0 + o.ld).toFixed(1)}px) translate(0,-50%)`; }
}

// tags and level lines on the front ridge: high, low, start, stop, targets
const pool = [], boxes = []; let used = 0;
function tag(label, color, x, y, side, dir = 1) { // side: -1 left of the point, 0 centred, 1 right
  const el = pool[used] || (pool[used] = $('tags').appendChild(Object.assign(document.createElement('div'), { className: 'lv' }))); used++;
  text(el, label); el.style.color = color; el.style.opacity = grow.toFixed(2); const w = el.offsetWidth;
  const left = clamp(x + (side < 0 ? -w - 4 : side > 0 ? 4 : -w / 2), 4, view.w - w - 4); let top = y - 9;
  for (let n = 0; n < 6; n++) { const b = boxes.find((q) => left < q[0] + q[2] + 3 && q[0] < left + w + 3 && Math.abs(q[1] - top) < 19); if (!b) break; top = b[1] + dir * 19.5; }
  boxes.push([left, top, w]); el.style.transform = `translate(${left.toFixed(1)}px,${top.toFixed(1)}px)`;
}
const HEX = { up: '#2dffa8', down: '#ff5674', ice: '#b9dcf8', amber: '#ffbe5c', dim: '#8fa3b8' };
// each coin has its own history, so the time axis follows the front coin
const whenAt = (u) => { const r = rowsOf(front()), now = Date.now(), t0 = r ? r[0].t : now - FRAMES[period].n * FRAMES[period].ms; return t0 + u * (now - t0); };
const DAY = { day: 'numeric', month: 'short' }, MONTH = { month: 'short', year: 'numeric' };
const stamp = (ms) => (period === '24u' ? hhmm(ms) : new Date(ms).toLocaleDateString('nl-BE', { '7d': { weekday: 'short' }, '30d': DAY, '90d': DAY }[period] || MONTH));
const axis = [0, 0.25, 0.5, 0.75, 1].map((u) => { const el = $('tags').appendChild(document.createElement('div')); el.className = 'ax'; return { u, el }; });
function drawLevels() {
  const P = levels.p, C = levels.c, c = front(), W = widthAt(0); P.fill(0); C.fill(0); used = 0; boxes.length = 0; let o = 0;
  if (rowsOf(c) && grow > 0.02 && Math.abs(depth(c)) < 0.3) {
    const g = rng[c], put = (value, label, color, col, x0, power) => {
      const pc = pctOf(c, value), raw = yOf(c, pc), out = raw > Y0 + YR + 0.6, y = Math.min(raw, Y0 + YR + 0.9);
      if (!out) { P.set([x0, y, 0.25, W / 2 + 0.9, y, 0.25], o); const b = power * grow; C.set([col.r * b * 0.4, col.g * b * 0.4, col.b * b * 0.4, col.r * b, col.g * b, col.b * b], o); o += 6; }
      const s = screen(vS.set(x0, y, 0.25)); tag(`${label} ${price(value)}${out ? ' ↑' : ''}`, color, s.x, s.y, 1, 1);
    };
    if (!play.on) {
      const at_ = (i, pc, dy, label, col) => { const u = (i + 0.5) / NB, s = screen(vS.set((u - 0.5) * W, dy < 0 ? Math.max(lerpAt(H[c], u - 0.02), lerpAt(H[c], u), lerpAt(H[c], u + 0.02)) : lerpAt(H[c], u), 0.1)); tag(`${label} ${price(g.p0 * (1 + pc / 100))}`, col, s.x, s.y + dy, 0, Math.sign(dy)); };
      if (!play.scrub) { at_(g.iMax, g.max, -13, 'hoog', HEX.up); at_(g.iMin, g.min, 15, 'laag', HEX.down); }
    }
    if (!play.on && !play.scrub && px(c)) for (const x of levelsOf(c)) put(x.price, x.label, HEX.ice, x.color, -W / 2 + 0.2, 0.9);
    if (play.on || play.u < 1) { const s = screen(vS.set((play.u - 0.5) * W, lerpAt(H[c], play.u) + coins[c].r * 2.6, 0)); tag(price(priceAt(c, play.u)), HEX.ice, s.x, s.y, 0); }
  }
  for (let i = used; i < pool.length; i++) pool[i].style.opacity = 0;
  levels.flush(); let low = 0;
  for (const a of axis) { const s = screen(vS.set((a.u - 0.5) * W, 0.55, 2.6)); text(a.el, a.u === 1 ? 'nu' : stamp(whenAt(a.u))); a.el.style.opacity = grow; const w = a.el.offsetWidth; low = Math.max(low, s.y); a.el.style.transform = `translate(${clamp(s.x - w / 2, 6, view.w - w - 6).toFixed(1)}px,${s.y.toFixed(1)}px)`; }
  if (view.floor) view.lift = clamp(view.lift + ((low + 22 - view.floor) / view.h) * 0.08, -0.25, 0.25);
}
const priceAt = (c, u) => (rowsOf(c) ? rng[c].p0 * (1 + lerpAt(pctT[c], u) / 100) : px(c));

function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) { last = now; return; }
  const raw = (now - last) / 1000; last = now; const dt = Math.min(raw, 0.05), t = (now - T0) / 1000;
  frames++; fpsT += raw; if (fpsT > 2) { const fps = frames / fpsT; frames = fpsT = 0; slow = t > 5 && fps < 38 ? slow + 1 : 0; if (slow >= 2 && q < Q.length - 1 && !window.__lockQuality) { q++; slow = 0; setQuality(); } }
  stepPlay(Math.min(raw, window.__lockQuality ? 0.4 : 0.05), t); moveCamera(dt, t); camera.updateMatrixWorld(); placeCoins(dt, t); drawCoins(dt, t); if (t > beatNext) { beatNext = t + 4.2; shell.material.uniforms.uBeat.value = 1; }
  const su = shell.material.uniforms, sc = coins.BTC.r / BTC_R; su.uTime.value = t; su.uBeat.value *= Math.exp(-dt * 1.8); su.uColor.value.lerp(filterOn() ? (btcBias() ? biasColor(btcBias()) : AMBER) : ICE, 0.04); for (const h of su.uHits.value) h.w += dt;
  shell.scale.setScalar(Math.max(0.001, sc)); shell.position.copy(coins.BTC.pos); bandTilt.position.copy(coins.BTC.pos); bandTilt.scale.setScalar(Math.max(0.001, sc)); band.rotation.y = bandBack.rotation.y = -t * 0.16; bandTilt.rotation.x = 0.2 + Math.sin(t * 0.3) * 0.06;
  const ku = sky.material.uniforms; sky.position.copy(camera.position); ku.uTime.value = t; ku.uC.value.copy(su.uColor.value); ku.uSun.value.subVectors(coins.BTC.pos, camera.position).normalize();
  drawRange(dt, t); drawSlopes(dt); settle(dt); drawPoints(dt, t); drawLevels();
  composer.render(dt);
}

/* ================= panels ================= */

const nl = (x, d) => x.toLocaleString('nl-BE', { minimumFractionDigits: d, maximumFractionDigits: d });
const price = (x) => (x == null ? '–' : nl(x, x >= 1000 ? 0 : x >= 100 ? 2 : x >= 1 ? 3 : 5));
const money = (x, d = 2) => (x < 0 ? '−$' : '$') + nl(Math.abs(x), d);
const signed = (x, d = 2) => (x < 0 ? '−$' : '+$') + nl(Math.abs(x), d);
const pct = (x) => (x < 0 ? '−' : '+') + nl(Math.abs(x), Math.abs(x) >= 100 ? 0 : 2) + '%';
const cls = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');
const text = (el, s) => { if (el.textContent !== s) el.textContent = s; };
const html = (el, s) => { if (el._h !== s) { el._h = s; el.innerHTML = s; } };
const hhmm = (ms) => new Date(ms).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' });
const side = (b) => (b === 1 ? 'long' : 'short');
const px = (c) => M[c].mark || M[c].px;
const known = (s) => { const c = String(s).replace(/USD$/, ''); return M[c] ? c : null; };

function openPnl(p, c) { const m = px(c) || p.markPrice; return m ? p.bias * p.qtyRemaining * (1 / p.entry - 1 / m) * m : 0; }

/* The open position, always on screen: a bar from the stop to T3 with, under
   every level, its price and what it pays in coins and dollars. Same sums and
   fees as the live dashboard (src/inverse.js): maker for entry and targets,
   taker for the stop. */
const MAKER = 0.0002, TAKER = 0.00055;
const pays = (p, q, x, fee) => (q > 0 && x > 0 ? p.bias * q * (1 / p.entry - 1 / x) - q * (MAKER / p.entry + fee / x) : 0);
const coinAmt = (x) => { const a = Math.abs(x); return (x < 0 ? '−' : '+') + nl(a, a >= 100 ? 0 : a >= 10 ? 2 : a >= 1 ? 3 : 4); };
let posSel = null;
const openOnes = () => layers.filter((c) => bot.positions[c + 'USD']);
function posCoin() { const o = openOnes(), f = front(); if (o.includes(f)) posSel = f; else if (!o.includes(posSel)) posSel = o[0] || null; return posSel; }
function booked(p, k) { // what a target really paid, from the bot's own trade list
  const l = (bot.trades || []).filter((t) => t.symbol === p.symbol && t.openedAt === p.openedAt && String(t.reason).startsWith(k.toUpperCase() + ' hit'));
  return l.length ? { coin: l.reduce((a, t) => a + t.pnl, 0), usd: l.reduce((a, t) => a + (t.pnlUsd || 0), 0) } : null;
}
function posView(c) {
  const p = bot.positions[c + 'USD'], m = px(c) || p.markPrice || p.entry, f = p.filled || {}, d = openPnl(p, c);
  const at = [p.stop, p.t1, p.t2, p.t3], q = p.qtyRemaining;
  let u = 0; for (let i = 0; i < 3; i++) { const k = (m - at[i]) / (at[i + 1] - at[i]); if (k >= 0) u = (i + Math.min(1, k)) / 3; if (k < 1) break; } // equal steps, price in between
  const col = (name, x, v, usd, hit) => `<div class="${hit ? 'hit' : ''}"><dt>${name}${hit ? ' ✓' : ''} <b>${price(x)}</b></dt><dd class="${cls(v)}">${coinAmt(v)} <b>${signed(usd)}</b></dd></div>`;
  const st = pays(p, q, p.stop, TAKER), cols = [col('SL', p.stop, st, st * p.stop, false)];
  for (const k of ['t1', 't2', 't3']) { const b = f[k] && booked(p, k), v = b ? b.coin : pays(p, p['q' + 'ty' + k.toUpperCase()], p[k], MAKER); cols.push(col(k.toUpperCase(), p[k], v, b ? b.usd : v * p[k], !!f[k])); }
  return `<header><b class="${cls(p.bias)}">${side(p.bias) === 'long' ? 'Long' : 'Short'} ${c}</b><span class="dim"><i>open </i>vanaf ${price(p.entry)}</span><span class="now ${cls(d)}">${coinAmt(d / m)} ${c} <b>${signed(d)}</b></span></header>
    <div class="rail"><s style="width:${(u * 100).toFixed(1)}%"></s>${[0, 1, 2, 3].map((i) => `<i class="${i === 0 ? 'sl' : f['t' + i] ? 'hit' : ''}" style="left:${(i * 100 / 3).toFixed(2)}%"></i>`).join('')}<u style="left:${(u * 100).toFixed(1)}%"></u></div>
    <dl>${cols.join('')}</dl>`;
}
function drawPos() {
  const c = posCoin(), o = openOnes(); if (!bot.account) return;
  document.body.classList.toggle('haspos', !!c); document.body.classList.toggle('onpos', !!c && c === front());
  // several trades: all of them with their profit now; the buttons themselves stay put, so a tap is never lost
  html($('postabs'), !c ? '<span>Geen open positie</span>' : o.length > 1 ? o.map((x) => `<button type="button" data-c="${x}"><img src="logos/${x}.webp" alt="${x}" style="background:${COINS[x].face}"><b></b></button>`).join('') : '');
  for (const b of $('postabs').querySelectorAll('button')) { const x = b.dataset.c, d = openPnl(bot.positions[x + 'USD'], x); b.setAttribute('aria-pressed', x === c); text(b.lastChild, signed(d, Math.abs(d) >= 100 ? 0 : 2)); b.lastChild.className = cls(d); }
  html($('posbody'), c ? posView(c) : '');
  view.floor = $(view.p > 0.5 ? 'pos' : 'frames').getBoundingClientRect().top; view.head = $('filter').getBoundingClientRect().bottom;
}


const WHY = {
  weak: (s, min) => `Score nog te laag: ${Math.abs(s.score)}, nodig is ${min}.`, stale: () => 'Signaal kwam te laat. De bot kijkt opnieuw na de volgende 4-uurscandle.',
  chase: () => 'De koers is te ver van het signaal weggelopen.', adx: () => 'De trend is al te ver opgerekt.', btc: () => 'Tegengehouden door de BTC-filter.',
  used: () => 'Dit signaal is al gebruikt. De bot wacht op een nieuw.', fib: () => 'Geen goed Fibonacci-niveau.',
};
// what trading has added to or taken from a coin since the bot began: closed
// trades after fees and funding, so not the trade that is still open
function savings(c) {
  const all = (bot.account && bot.account.coins) || {}, of = (x) => (all[x] ? all[x].balance - all[x].startingBalance : 0);
  if (c === 'BTC') { const usd = Object.keys(all).reduce((a, x) => a + (M[x] ? of(x) * (px(x) || 0) : 0), 0); return ['Spaarmeter, alle coins samen', cls(usd), signed(usd)]; }
  const d = of(c); if (!all[c]) return ['Spaarmeter', '', '–'];
  if (!d) return ['Spaarmeter', 'dim', 'nog niets verdiend of verloren'];
  return ['Spaarmeter', cls(d), `${coinAmt(d)} ${c}`, pct((d / all[c].startingBalance) * 100), signed(d * (px(c) || 0))];
}
function coinInfo(c) {
  const m = M[c], s = scoreOf(c), min = (bot.account && bot.account.settings && bot.account.settings.ENTRY_MIN_SCORE) || 65, p = bot.positions[c + 'USD'], o = bot.pending[c + 'USD'];
  const w = bot.account && bot.account.wallet && bot.account.wallet[c];
  let st;
  if (c === 'BTC') st = !filterOn() ? 'De BTC-filter staat uit.' : btcBias() === 1 ? 'BTC wijst omhoog: longs mogen, shorts worden tegengehouden.' : btcBias() === -1 ? 'BTC wijst omlaag: shorts mogen, longs worden tegengehouden.' : 'BTC kiest geen richting: longs en shorts mogen allebei.';
  else if (p) st = `${side(p.bias) === 'long' ? 'Long' : 'Short'} open vanaf ${price(p.entry)}.`;
  else if (o) st = `Wacht tot ${hhmm(o.expiresAt)} op een ${side(o.bias)}-instap op ${price(o.price)}.`;
  else if (isBlocked(c)) st = 'Dit signaal gaat tegen BTC in en wordt tegengehouden.';
  else if (s.wait && WHY[s.wait]) st = WHY[s.wait](s, min);
  else st = s.bias ? 'Geen trade open.' : 'Geen richting, dus geen signaal.';
  const u = play.u, g = rng[c], has = rowsOf(c);
  const ch = has ? lerpAt(pctT[c], u) : m.chg, big = (x) => (x >= 1e12 ? '$' + nl(x / 1e12, 1) + ' bln' : x >= 1e9 ? '$' + nl(x / 1e9, 1) + ' mld' : x >= 1e6 ? '$' + nl(x / 1e6, 0) + ' mln' : '$' + nl(x / 1e3, 0) + 'k');
  let buy = 0, sell = 0; for (const x of flow.window) if (x.c === c) { buy += x.buy; sell += x.sell; }
  const all = buy + sell, share = all ? (buy / all) * 100 : 50;
  return {
    name: NAMES[c], price: price(u < 1 ? priceAt(c, u) : px(c)), pct: pct(ch), dir: cls(ch), st, save: savings(c), share: Math.round(share), all: all ? big(all) : '',
    cells: [['Score', s.score == null ? '–' : `${s.score > 0 ? '+' : s.score < 0 ? '−' : ''}${Math.abs(s.score)}`, cls(s.bias)],
      c === 'BTC' ? ['Filter', !filterOn() ? 'uit' : btcBias() === 1 ? 'long' : btcBias() === -1 ? 'short' : 'beide', cls(filterOn() ? btcBias() : 0)] : ['In je wallet', w ? money(w.equity * (px(c) || 0), 0) : '–', ''],
      ['Omzet', has ? big(g.vol) : '–', ''], ['Marktwaarde', `$${m.cap >= 100 ? nl(m.cap, 0) : nl(m.cap, 1)} mld`, '']],
  };
}

function applyBot() {
  drawBand(); layout();
  if (!nav.chosen && bot.ok) { const p = Object.values(bot.positions).map((x) => known(x.symbol)).find(Boolean); nav.chosen = true; if (p) nav.focT = nearest(layers.indexOf(p)); } // start at the open trade
  hud();
}
function hud() {
  for (const c of ORDER) shape(c);    // the end of each ridge follows the live price
  const a = bot.account, w = (a && a.wallet) || {};
  const total = Object.entries(w).reduce((s, [c, v]) => s + (M[c] && px(c) && v.equity != null ? v.equity * px(c) : +v.usdValue || 0), 0);
  text($('total'), total ? money(total, 0) : '–');
  const age = a ? (Date.now() - a.updatedAt) / 60000 : null;
  text($('run'), !a ? (botTries > 1 ? 'botdata niet bereikbaar, probeert opnieuw' : 'botdata laden') : age > 100 ? `bot zweeg ${Math.round(age / 60)} uur` : `bot om ${hhmm(a.updatedAt)}`);
  $('run').classList.toggle('down', !!a && age > 100);
  const b = btcBias();
  html($('filter'), !filterOn() ? 'BTC-filter staat uit' : !a ? '' : b === 1 ? 'BTC laat <b class="up">longs</b> door, shorts niet' : b === -1 ? 'BTC laat <b class="down">shorts</b> door, longs niet' : 'BTC laat <b>beide richtingen</b> door');
  labels();
  const known13 = ORDER.filter(rowsOf), upN = known13.filter((c) => pctT[c][N - 1] > 0).length;
  text($('breadth'), known13.length ? `${upN} van ${known13.length} stijgen` : 'koersen laden');
  for (const b of $('dock').children) { const c = b.dataset.c; b.setAttribute('aria-current', c === front()); b.classList.toggle('open', !!bot.positions[c + 'USD']); b.classList.toggle('wait', !!bot.pending[c + 'USD']); }
  if ($('dock')._o !== layers.join()) { $('dock')._o = layers.join(); $('dock').append(...layers.map((c) => dockBtn[c])); }
  for (const b of document.querySelectorAll('#frames button')) b.setAttribute('aria-pressed', b.dataset.p === period);
}

$('info').addEventListener('click', () => { const on = $('legend').hidden; $('legend').hidden = !on; $('info').setAttribute('aria-expanded', on); });
$('legend').addEventListener('click', () => { $('legend').hidden = true; $('info').setAttribute('aria-expanded', false); });

let btcShown = null;
function btcTag() { // live, five times a second, flashing in the direction of the last move
  const o = coins.BTC, x = px('BTC'), v = rowsOf('BTC') ? pctT.BTC[N - 1] : M.BTC.chg; if (!x) return;
  o.label.classList.add('sun'); html(o.label, `<b>$${nl(x, x >= 1000 ? 1 : 3)}</b><em class="${cls(v)}">${pct(v)}</em>`); o.lw = o.label.offsetWidth;
  if (btcShown != null && x !== btcShown) { const k = x > btcShown ? 'tickUp' : 'tickDown'; o.label.classList.remove('tickUp', 'tickDown'); void o.label.offsetWidth; o.label.classList.add(k); }
  btcShown = x;
}
setInterval(btcTag, 200);
function labels() {
  for (const c of ORDER) { if (c === 'BTC') continue; const o = coins[c], v = rowsOf(c) ? lerpAt(pctT[c], play.u) : M[c].chg; html(o.labelText, `<em class="${cls(v)}">${pct(v)}</em>`); o.label.classList.toggle('open', !!bot.positions[c + 'USD']); o.lw = o.label.offsetWidth; }
  writeSlopes(); drawPos();
  text($('when'), play.u < 1 ? new Date(whenAt(play.u)).toLocaleString('nl-BE', { '30d': DAY, '90d': DAY, '1j': DAY, 'Max': MONTH }[period] || { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : 'Herhaal');
}
const dockBtn = {};
for (const c of ORDER) { const b = dockBtn[c] = document.createElement('button'); b.type = 'button'; b.dataset.c = c; b.setAttribute('aria-label', NAMES[c]); b.innerHTML = `<img src="logos/${c}.webp" alt="" style="background:${COINS[c].face}">`; $('dock').append(b); }
$('dock').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (b) go(b.dataset.c); });
setInterval(() => { if (play.u < 1 || play.on) labels(); }, 90);
$('pos').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'), c = b ? b.dataset.c : posSel; if (c) { posSel = c; go(c); } });
$('frames').addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (b) setPeriod(b.dataset.p); });
$('replay').addEventListener('click', () => { replay(); labels(); });

/* ================= start ================= */

resize(); drawBand(); replay(); hud();
view.dist = view.fit * 1.7;
startStreams(); loadBot(); loadHistory(period).then(hud); loadCaps().then(() => { layout(); hud(); });
setInterval(hud, 500); setInterval(loadBot, 120000); setInterval(() => loadCaps().then(layout), 300000); setInterval(() => { if (!document.hidden) loadHistory(period); }, 240000);
if (document.fonts) document.fonts.load('600 78px "Saira Semi Condensed"').then(() => { bandKey = ''; drawBand(); }).catch(() => {});
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (stopStreams) stopStreams(); } else { last = performance.now(); startStreams(); loadBot(); loadHistory(period); } });
window.__market3d = { coins, M, bot, flow, view, nav, select: go, pulses: [], play, hist, setPeriod, quality: () => q };
requestAnimationFrame(frame);
window.__started = true;
