// InversBot market landscape: the live market as a mountain range.
// Read-only and separate from ../index.html and the bot. It reads the state
// files the Mac pushes to GitHub, PUBLIC prices (Bybit, else OKX / Gate) and
// CoinGecko's market caps. No keys, no private API, nothing is ever sent.
//
//   mountain ridge   the real price of one coin over the chosen period;
//                    left is the past, the coin rides on "now"
//   bright contour   the starting price: above it is profit, below it loss
//   sun and candles  BTC, the bot's filter; the sky takes its direction
//   green/red pulse  a real trade on Bybit (blue/violet/gold: idle)
//   level lines      stop and targets of an open trade, on that coin's ridge
import * as T from './vendor/three.min.js';

/* ================= settings ================= */

const PAGES = /github\.io$/.test(location.hostname);
const STATE = PAGES ? 'https://raw.githubusercontent.com/alicetin1905-ux/inversBot/main/state/demo/' : '../state/demo/';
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

const UP = new T.Color('#1dff9a'), DOWN = new T.Color('#ff2f55'), ICE = new T.Color('#9fd6ff'), AMBER = new T.Color('#ffac33');
const IDLE = ['#2fa8ff', '#9a5cff', '#ffb52e', '#25e0ff'].map((c) => new T.Color(c)); // never green or red: those are trades
const BTC_R = 3.3, SHELL_R = 4.45;   // the BTC model; layout() scales it to the sun
const TOUCH = matchMedia('(pointer: coarse)').matches;

const $ = (id) => document.getElementById(id);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (x) => x * x * (3 - 2 * x);
const rand = (a, b) => a + Math.random() * (b - a);
const biasColor = (b) => (b === 1 ? UP : b === -1 ? DOWN : ICE);

const view = { az: 0, el: 0.4, azU: 0, elU: 0, zoom: 1, dist: 60, target: new T.Vector3(), idle: 9, w: 1, h: 1, fit: 40, p: 0 };
let selected = null;

/* ================= market + bot data ================= */

const M = {};                       // coin -> live market data
for (const c of ORDER) M[c] = { px: null, mark: null, chg: 0, cap: COINS[c].cap, capLive: false, lin: null };
const bot = { account: null, positions: {}, pending: {}, scores: {}, ok: false };
const flow = { live: false, buckets: {}, window: [], lastTrade: 0 };

const scoreOf = (c) => bot.scores[c + 'USD'] || {};
const btcBias = () => scoreOf('BTC').bias || 0;
const filterOn = () => !bot.account || !bot.account.settings || bot.account.settings.BTC_FILTER !== false;
// the bot's own rule: an entry against BTC's direction is stopped
const isBlocked = (c) => c !== 'BTC' && filterOn() && btcBias() !== 0 && scoreOf(c).bias === -btcBias();

async function loadBot() {
  const get = async (n) => {
    const r = await fetch(`${STATE}${n}.json?_=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(n + ' HTTP ' + r.status);
    return r.json();
  };
  try {
    const [account, positions, pending, scores] = await Promise.all(['account', 'positions', 'pending', 'scores'].map(get));
    Object.assign(bot, { account, positions, pending, scores, ok: true });
    for (const c of ORDER) if (M[c].px == null && account.prices) M[c].px = account.prices[c + 'USD'] || null;
  } catch (e) { bot.ok = false; }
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

/* ================= price history ================= */

const N = 128, NB = 44;               // points on a ridge, BTC candles
const FRAMES = {
  '24u': { by: '15', okx: '15m', gate: '15m', ms: 9e5, n: 96 },
  '7d': { by: '60', okx: '1H', gate: '1h', ms: 36e5, n: 168 },
  '30d': { by: '240', okx: '4H', gate: '4h', ms: 144e5, n: 180 },
};
let period = '24u';
const hist = {};                       // period -> coin -> [{t,o,h,l,c,v}], oldest first
const SOURCES = [
  async (c, f) => { const d = await json(`https://api.bybit.com/v5/market/kline?category=linear&symbol=${c}USDT&interval=${f.by}&limit=${f.n}`); return d.result.list.map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[6] })).reverse(); },
  async (c, f) => { const d = await json(`https://www.okx.com/api/v5/market/candles?instId=${c}-USDT-SWAP&bar=${f.okx}&limit=${f.n}`); return d.data.map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[7] })).reverse(); },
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

// per coin: change since the start of the period at N points, and volume 0..1
const pctT = {}, volT = {}, H = {};
for (const c of ORDER) { pctT[c] = new Float32Array(N); volT[c] = new Float32Array(N); H[c] = new Float32Array(N).fill(BASE()); }
function BASE() { return 1.6; }        // height of the starting price
let S = 0.5, SB = 0.8;                 // height per percent: coins, BTC candles
let candles = [];
const rowsOf = (c) => (hist[period] && hist[period][c]) || null;
const nowPx = (c) => { const r = rowsOf(c); return M[c].lin || (r ? r[r.length - 1].c : null); };
function shape(c) {
  const r = rowsOf(c); if (!r) return;
  const p0 = r[0].o, n = r.length, live = nowPx(c), P = pctT[c], V = volT[c], vm = Math.max(...r.map((k) => k.v)) || 1;
  const close = (i) => (i <= 0 ? p0 : i >= n ? live : r[i - 1].c);
  for (let i = 0; i < N; i++) { const x = (i / (N - 1)) * n, k = Math.floor(x); P[i] = (lerp(close(k), close(k + 1), x - k) / p0 - 1) * 100; V[i] = Math.sqrt(r[Math.min(n - 1, k)].v / vm); }
  // one scale for all coins, set by the third-largest move: one crash must not flatten the rest
  const alts = ORDER.filter((a) => a !== 'BTC'), third = (l) => l.sort((x, y) => y - x)[2];
  const hi = Math.max(1, third(alts.map((a) => Math.max(...pctT[a])))), lo = -Math.max(1, third(alts.map((a) => -Math.min(...pctT[a]))));
  S = Math.min(0.55, 3 / hi, (BASE() - 0.2) / -lo);
  if (c === 'BTC') {
    candles = [];
    for (let i = 0; i < NB; i++) { const g = r.slice(Math.floor((i * n) / NB), Math.floor(((i + 1) * n) / NB)), e = g[g.length - 1], last = i === NB - 1, k = { o: g[0].o, c: last ? live : e.c, h: Math.max(...g.map((x) => x.h)), l: Math.min(...g.map((x) => x.l)) }; for (const q of 'ohlc') k[q] = (k[q] / p0 - 1) * 100; candles.push(k); }
    const top = Math.max(...candles.map((k) => k.h), 0.5), bot0 = Math.min(...candles.map((k) => k.l), -0.5); SB = Math.min(1.5, 5 / (top - bot0)); candles.min = bot0;
  }
}
const lerpAt = (A, u) => { const x = clamp(u, 0, 1) * (N - 1), i = Math.min(N - 2, Math.floor(x)); return lerp(A[i], A[i + 1], x - i); };

// the replay: "now" sweeps from the start of the period to the present
const play = { u: 0, on: false, wait: true };
function replay() { play.u = 0; play.on = true; play.wait = !rowsOf('BTC'); play.since = performance.now(); view.idle = 0; }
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
  label.addEventListener('click', (e) => { e.stopPropagation(); select(selected === sym ? null : sym); });
  $('tags').append(label);
  coins[sym] = {
    sym, group, body, dial, face, metal, edge, label, labelText: label.lastChild,
    r: 0.01, rT: 1, pos: new T.Vector3(), kick: 0, heat: 0, flip: 0, flipNext: rand(9, 25), phase: rand(0, 6.28), shown: 0, dim: 1,
  };
}
ORDER.forEach(makeCoin);

// Size by market cap, compressed (radius ~ cap^0.22) so the smallest stay visible.
const SUN_R = 4.6;
const radiusOf = (c) => (c === 'BTC' ? SUN_R : clamp(1.6 * Math.pow(M[c].cap / M.BTC.cap, 0.22), 0.42, 1.12));

let rows = [];                         // coins front (small) to back (big)
const GAP = () => lerp(2.9, 3, view.p);
const depthOf = (i) => -i * GAP();
const widthAt = (z) => lerp(21, 9.6, view.p) + -z * lerp(0.42, 0.2, view.p); // wider to the back, so the range fills the screen
const xAt = (u, z) => (u - 0.5) * widthAt(z);
function layout() {
  for (const c of ORDER) coins[c].rT = radiusOf(c);
  rows = ORDER.filter((c) => c !== 'BTC').sort((a, b) => M[a].cap - M[b].cap);
  rows.forEach((c, i) => { coins[c].row = i; coins[c].z = depthOf(i); });
  buildLinks();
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

/* ================= the mountain range ================= */

const NR = ORDER.length - 1, KZ = 9;
const hTex = new T.DataTexture(new Float32Array(N * NR * 2), N, NR, T.RGFormat, T.FloatType);
hTex.minFilter = hTex.magFilter = T.NearestFilter; hTex.needsUpdate = true;
const NOISE_GL = `float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
  float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }`;
const terrain = (() => {
  const rowsZ = (NR + 1) * KZ + 1, g = new T.BufferGeometry(), pos = new Float32Array(N * rowsZ * 3), idx = [];
  for (let j = 0; j < rowsZ; j++) for (let i = 0; i < N; i++) pos.set([i, j / KZ - 1, 0], (j * N + i) * 3);
  for (let j = 0; j < rowsZ - 1; j++) for (let i = 0; i < N - 1; i++) { const a = j * N + i, b = a + 1, c = a + N, d = c + 1; idx.push(a, b, c, b, d, c); }
  g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setIndex(idx);
  const m = new T.Mesh(g, new T.ShaderMaterial({
    side: T.DoubleSide, transparent: true,
    uniforms: {
      uH: { value: hTex }, uNow: { value: 0 }, uGap: { value: 2 }, uW: { value: new T.Vector2(24, 0.3) }, uB: { value: BASE() }, uTime: { value: 0 }, uSel: { value: -1 }, uSelK: { value: 0 },
      uSun: { value: new T.Vector3() }, uGlow: { value: ICE.clone() }, uUp: { value: UP }, uDown: { value: DOWN }, uIce: { value: ICE },
    },
    vertexShader: `uniform sampler2D uH; uniform float uNow,uGap; uniform vec2 uW; varying vec3 vW; varying float vU,vD;
      ${NOISE_GL}
      float hh(int i,int r){ if(r<0||r>=${NR}) return .02; return texelFetch(uH,ivec2(i,r),0).r; }
      float prof(float d){ return pow(max(0.,1.-d),2.1); }
      void main(){ int i=int(position.x+.5); float u=position.x/${N - 1}.; float D=position.y; float a=floor(D), f=D-a; int r=int(a);
        float h=max(hh(i,r)*prof(f),hh(i,r+1)*prof(1.-f));
        float rock=vn(vec2(position.x*.42,D*5.))+.5*vn(vec2(position.x*1.1,D*11.)); h*=1.-(rock-.7)*1.5*f*(1.-f);
        h*=smoothstep(uNow+.012,uNow-.004,u);
        float z=-D*uGap; vec3 p=vec3((u-.5)*(uW.x-z*uW.y),h,z); vW=p; vU=u; vD=D;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`,
    fragmentShader: `uniform sampler2D uH; uniform float uNow,uB,uTime,uSel,uSelK; uniform vec3 uSun,uGlow,uUp,uDown,uIce; varying vec3 vW; varying float vU,vD;
      float line(float x,float w){ float d=abs(fract(x-.5)-.5)/fwidth(x); return 1.-smoothstep(w,w+1.,d); }
      void main(){
        float row=clamp(floor(vD+.5),0.,${NR - 1}.), x=clamp(vU,0.,1.)*${N - 1}.; int i=int(x); int j=min(i+1,${N - 1});
        vec2 s=mix(texelFetch(uH,ivec2(i,int(row)),0).rg,texelFetch(uH,ivec2(j,int(row)),0).rg,fract(x));
        vec3 n=normalize(cross(dFdx(vW),dFdy(vW))); if(n.y<0.) n=-n;
        float live=smoothstep(uNow+.004,uNow-.004,vU), up=step(uB,s.r), k=clamp(vW.y/max(s.r,.01),0.,1.);
        vec3 tint=mix(uDown,uUp,smoothstep(uB-.12,uB+.12,s.r)); float amt=.35+.65*smoothstep(0.,1.4,abs(s.r-uB));
        float sun=max(dot(n,normalize(uSun-vW)),0.), fill=max(dot(n,normalize(vec3(-.5,.45,.75))),0.);
        vec3 c=vec3(.008,.014,.032)+vec3(.022,.04,.085)*fill*fill+uGlow*pow(sun,3.)*.07;
        c+=tint*pow(k,4.)*.13*amt*live*(.35+fill);
        c+=tint*line(vW.y/.42,.0)*.10*amt*live*k;
        c+=mix(uIce,tint,.3)*line((vW.y-uB)/40.,.35)*up*live*.2;
        float rib=line(vU*64.,.15); c+=tint*rib*s.g*s.g*smoothstep(.75,.0,k)*.34*live;
        float beat=fract(uTime*.11-row*.083)*1.35-.17; float sw=exp(-pow((vU-beat)*(vU<beat?9.:40.),2.)); c+=tint*sw*pow(k,1.6)*.42*live;
        c+=uIce*line(vU*4.,.1)*.07;
        float edge=exp(-pow((vU-uNow)*70.,2.)); c+=mix(uIce,tint,.5)*edge*.35;
        c*=mix(1.,abs(row-uSel)<.5?1.25:.3,uSelK);
        float side=smoothstep(0.,.05,vU)*smoothstep(1.,.99,vU)*smoothstep(-1.,-.7,vD);
        gl_FragColor=vec4(c,side*mix(.22,1.,live)); }`,
  }));
  m.frustumCulled = false; m.renderOrder = -5; scene.add(m); return m;
})();

// the crest: one fine bright line per coin, exactly the price
const crest = fatLines(NR * (N - 1), 1.5);
const levels = fatLines(40, 1.4);
function fatLines(n, w) {
  const g = new T.LineSegmentsGeometry(), p = new Float32Array(n * 6), c = new Float32Array(n * 6); g.setPositions(p); g.setColors(c);
  const m = new T.LineSegments2(g, new T.LineMaterial({ vertexColors: true, linewidth: w, transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
  m.frustumCulled = false; scene.add(m);
  return { m, p, c, flush() { for (const [k, a] of [['instanceStart', p], ['instanceColorStart', c]]) { g.attributes[k].data.array.set(a); g.attributes[k].data.needsUpdate = true; } } };
}
const heightAt = (c, u) => lerpAt(H[c], u);
function drawRange(dt, t) {
  const k = 1 - Math.exp(-dt * 3.2), D = hTex.image.data, P = crest.p, C = crest.c; let o = 0;
  rows.forEach((c, r) => {
    const h = H[c], pc = pctT[c], v = volT[c], z = coins[c].z, dim = coins[c].dim, open = bot.positions[c + 'USD'] ? 1.5 : 1;
    for (let i = 0; i < N; i++) { h[i] += (clamp(BASE() + pc[i] * S, 0.15, BASE() + 4.6) - h[i]) * k; const q = (r * N + i) * 2; D[q] = h[i]; D[q + 1] += (v[i] - D[q + 1]) * k; }
    for (let i = 0; i < N - 1; i++, o += 6) {
      const u0 = i / (N - 1), u1 = Math.min((i + 1) / (N - 1), play.u), vis = u0 < play.u ? 1 : 0, h1 = lerpAt(h, u1);
      P[o] = xAt(u0, z); P[o + 1] = h[i] + 0.02; P[o + 2] = z; P[o + 3] = xAt(Math.max(u0, u1), z); P[o + 4] = h1 + 0.02; P[o + 5] = z;
      for (let e = 0; e < 2; e++) { const col = (e ? h1 : h[i]) >= BASE() ? UP : DOWN, b = vis * dim * open * (0.5 + 0.6 * Math.pow(e ? u1 : u0, 2)); C[o + e * 3] = col.r * b; C[o + e * 3 + 1] = col.g * b; C[o + e * 3 + 2] = col.b * b; }
    }
  });
  hTex.needsUpdate = true; crest.flush();
  const u = terrain.material.uniforms; u.uNow.value = play.u; u.uGap.value = GAP(); u.uW.value.set(widthAt(0), widthAt(-1) - widthAt(0)); u.uTime.value = t; u.uSun.value.copy(coins.BTC.pos); u.uGlow.value.copy(shell.material.uniforms.uColor.value).lerp(AMBER, 0.45);
  const sel = selected && selected !== 'BTC'; if (sel) u.uSel.value = coins[selected].row; u.uSelK.value += ((sel ? 1 : 0) - u.uSelK.value) * (1 - Math.exp(-dt * 4));
}

/* ================= BTC: candle skyline and sky ================= */

const backZ = () => depthOf(NR - 1) - 4.5;
const boxG = new T.BoxGeometry(1, 1, 1);
const bodies = new T.InstancedMesh(boxG, new T.MeshBasicMaterial(), NB), wicks = new T.InstancedMesh(boxG, new T.MeshBasicMaterial(), NB);
bodies.frustumCulled = wicks.frustumCulled = false; scene.add(bodies, wicks);
const cur = Array.from({ length: NB }, () => ({ o: 0, h: 0, l: 0, c: 0 })), obj = new T.Object3D(), ccol = new T.Color();
function drawCandles(dt) {
  const z = backZ(), w = widthAt(z) * 1.18, step = w / NB, k = 1 - Math.exp(-dt * 4), y0 = 1.2 - (candles.min || 0) * SB;
  for (let i = 0; i < NB; i++) {
    const a = cur[i], b = candles[i]; if (b) for (const q of 'ohlc') a[q] += (b[q] * SB - a[q]) * k;
    const on = b && i / NB <= play.u ? 1 : 0, x = -w / 2 + (i + 0.5) * step, up = a.c >= a.o, last = i === NB - 1 || (i + 1) / NB > play.u;
    obj.position.set(x, y0 + (a.o + a.c) / 2, z); obj.scale.set(step * 0.6 * on, Math.max(0.07, Math.abs(a.c - a.o)) * on, 0.5 * on); obj.updateMatrix(); bodies.setMatrixAt(i, obj.matrix);
    obj.position.y = y0 + (a.h + a.l) / 2; obj.scale.set(0.05 * on, Math.max(0.07, a.h - a.l) * on, 0.05 * on); obj.updateMatrix(); wicks.setMatrixAt(i, obj.matrix);
    ccol.copy(up ? UP : DOWN).multiplyScalar((last ? 1.25 : 0.42 + 0.3 * (i / NB)) * lerp(0.35, 1, coins.BTC.dimB)); bodies.setColorAt(i, ccol); wicks.setColorAt(i, ccol.multiplyScalar(0.7));
  }
  for (const m of [bodies, wicks]) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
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
sky.renderOrder = -10; sky.frustumCulled = false; scene.add(sky);

/* ================= threads ================= */

let star = [], chain = [], arcs = null;
const S1 = 26, S2 = 8;
const SHELL = () => SHELL_R * (coins.BTC.r / BTC_R);
function buildLinks() {
  star = rows.map((c) => ({ a: c, b: 'BTC', seed: rand(0, 999), bow: 0.13 }));
  chain = rows.slice(1).map((c, i) => ({ a: rows[i], b: c, seed: rand(0, 999), bow: 0.22 }));
  if (!arcs) arcs = fatLines(star.length * S1 + chain.length * S2, 1);
}
const vA = new T.Vector3(), vB = new T.Vector3(), vM = new T.Vector3(), vD = new T.Vector3(), vS = new T.Vector3();
// the curve between two coins, from rim to rim; stop = radius to end at
function curve(l, stop) {
  const a = coins[l.a], b = coins[l.b];
  vA.copy(a.pos); vB.copy(b.pos); vD.subVectors(vB, vA); const len = vD.length() || 1; vD.divideScalar(len);
  vA.addScaledVector(vD, a.r); vB.addScaledVector(vD, -(stop || b.r * 1.02));
  vM.addVectors(vA, vB).multiplyScalar(0.5); vM.y += len * l.bow; vM.x += len * l.bow * (l.b === 'BTC' ? 0.2 : 0.9);
}
const at = (s, out) => { const k = 1 - s; return out.set(k * k * vA.x + 2 * k * s * vM.x + s * s * vB.x, k * k * vA.y + 2 * k * s * vM.y + s * s * vB.y, k * k * vA.z + 2 * k * s * vM.z + s * s * vB.z); };
const cc = new T.Color();
function drawArcs(t) {
  let o = 0; const P = arcs.p, C = arcs.c;
  const put = (l, n, color, power, stop) => {
    curve(l, stop); at(0, vD);
    for (let i = 1; i <= n; i++, o += 6) {
      const k = power * (0.8 + 0.2 * Math.sin((i / n) * 9 - t * 2.4 + l.seed));
      P[o] = vD.x; P[o + 1] = vD.y; P[o + 2] = vD.z; at(i / n, vD); P[o + 3] = vD.x; P[o + 4] = vD.y; P[o + 5] = vD.z;
      C[o] = C[o + 3] = color.r * k; C[o + 1] = C[o + 4] = color.g * k; C[o + 2] = C[o + 5] = color.b * k;
    }
  };
  for (const l of star) { const c = coins[l.a], s = scoreOf(l.a); cc.copy(ICE).lerp(biasColor(s.bias || 0), 0.6); put(l, S1, cc, (0.08 + (Math.abs(s.score || 0) / 100) * 0.3 + c.heat * 0.12) * c.dim * c.shown, isBlocked(l.a) ? SHELL() : 0); }
  for (const l of chain) put(l, S2, ICE, 0.2 * Math.min(coins[l.a].dim, coins[l.b].dim) * coins[l.a].shown, 0);
  arcs.flush();
}

/* ================= pulses, sparks, dust ================= */

const MAXP = 90, TRAIL = 22, MAXS = 360, DUST = TOUCH ? 260 : 420, PN = MAXP * TRAIL + MAXS + DUST;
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

const pulses = [], sparks = Array.from({ length: MAXS }, () => ({ life: 0 }));
let sparkI = 0;
const linkOf = (a, b) => star.concat(chain).find((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a));
function pulse(from, to, color, size, real) {
  if (pulses.length >= MAXP) return;
  const l = linkOf(from, to); if (!l) return;
  const starL = l.b === 'BTC';
  pulses.push({
    l, rev: l.a !== from, from, to,
    color: color.clone(), size, t: 0, dur: rand(0.9, 1.4) * (starL ? 1 : 0.7), real, blocked: starL && isBlocked(l.a),
  });
}
function burst(p, color, n, speed) {
  for (let i = 0; i < n; i++) {
    const s = sparks[sparkI++ % MAXS];
    s.life = s.max = rand(0.35, 0.8); s.p = p.clone(); s.v = new T.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(rand(0.3, 1) * speed); s.c = color.clone();
  }
}
// a real trade at the coin itself: buys shoot up, sells fall away
function fountain(c, buy, usd) {
  const o = coins[c], n = clamp(Math.round(Math.log10(usd) * 2.2 - 4), 2, 12), big = c === 'BTC' ? 2.2 : 1;
  for (let i = 0; i < n; i++) {
    const s = sparks[sparkI++ % MAXS]; s.life = s.max = rand(0.6, 1.3); s.c = (buy ? UP : DOWN).clone();
    s.p = o.pos.clone(); s.p.x += rand(-0.6, 0.6) * o.r; s.p.y += (buy ? 0.8 : -0.8) * o.r; s.p.z += 0.3; s.v = new T.Vector3(rand(-0.5, 0.5), (buy ? 1 : -1) * rand(1.6, 4.4), rand(0, 0.6)).multiplyScalar(big);
  }
}
const dust = Array.from({ length: DUST }, () => ({ x: rand(-30, 30), y: rand(0.5, 26), z: rand(-46, 6), w: rand(0.1, 0.5), s: rand(0.05, 0.13), f: rand(0, 6.28) }));

function drawPoints(dt, t) {
  let i = 0;
  const put = (x, y, z, c, k, s) => { pPos[i * 3] = x; pPos[i * 3 + 1] = y; pPos[i * 3 + 2] = z; pCol[i * 3] = c.r * k; pCol[i * 3 + 1] = c.g * k; pCol[i * 3 + 2] = c.b * k; pSize[i++] = s; };
  const close = clamp(view.dist / view.fit, 0.4, 1);
  for (let k = pulses.length - 1; k >= 0; k--) {
    const p = pulses[k]; p.t += dt / p.dur;
    curve(p.l, p.blocked ? SHELL() : 0);
    const head = p.t < 1 ? p.t * p.t * (1.6 - 0.6 * p.t) : 1;
    // a small train of data: one long bit in front, two short ones behind it
    for (let j = 0; j < TRAIL; j++) {
      const gap = j < 12 ? 0 : j < 17 ? 0.035 : 0.07, s = head - j * 0.0065 * lerp(1, 1.5, view.p) - gap * lerp(1, 1.5, view.p); if (s < 0 || s > 1) continue;
      const f = j < 12 ? 1 - j / 15 : j < 17 ? 0.5 : 0.28, spark = j && Math.random() < 0.12 ? 0.07 : 0; // electric crackle
      at(p.rev ? 1 - s : s, vD);
      put(vD.x + rand(-spark, spark), vD.y + rand(-spark, spark), vD.z + rand(-spark, spark), p.color, f * (p.real ? 2 : 1.7) * (p.to === 'BTC' ? 1 - 0.65 * s : 1), p.size * (j ? 0.3 : 0.46) * lerp(1, 1.75, view.p) * close);
    }
    if (p.t >= 1) {
      at(p.rev ? 0 : 1, vD); const c = coins[p.to];
      if (p.blocked && p.to === 'BTC') { hitShell(vS.copy(vD).sub(coins.BTC.pos).normalize(), DOWN); burst(vD, DOWN, p.real ? 6 : 3, 3); } else {
        if (p.to === 'BTC') hitShell(vS.copy(vD).sub(coins.BTC.pos).normalize(), p.color);
        c.heat = Math.min(1, c.heat + (p.real ? 0.35 : 0.12)); burst(vD, p.color, p.real ? 4 : 2, 2);
      }
      pulses.splice(k, 1);
    }
  }
  for (const s of sparks) {
    if (s.life <= 0) continue; s.life -= dt; s.p.addScaledVector(s.v, dt); s.v.multiplyScalar(Math.exp(-dt * 2.4));
    const f = Math.max(0, s.life / s.max); put(s.p.x, s.p.y, s.p.z, s.c, f * 1.5, 0.2 * f + 0.04);
  }
  for (const d of dust) { d.x += d.w * dt; if (d.x > 30) d.x = -30; put(d.x, d.y, d.z, ICE, 0.16 + 0.12 * Math.sin(t * 0.9 + d.f), d.s); }
  pg.setDrawRange(0, i);
  for (const n of ['position', 'aColor', 'aSize']) pg.attributes[n].needsUpdate = true;
}

/* ================= from trades to pulses ================= */

const pick = (l) => l[Math.floor(Math.random() * l.length)];
const partner = (c) => { if (c === 'BTC') return pick(rows); const r = coins[c].row, n = [rows[r - 1], rows[r + 1]].filter(Boolean); return Math.random() < 0.7 ? 'BTC' : pick(n); };
setInterval(() => { // real trades, bundled per coin 4x a second
  if (document.hidden) { flow.buckets = {}; return; }
  const now = Date.now(); flow.live = now - flow.lastTrade < 12000;
  for (const [c, k] of Object.entries(flow.buckets)) {
    const usd = k.buy + k.sell; if (!usd) continue;
    flow.window.push({ t: now, c, buy: k.buy, sell: k.sell, n: k.n });
    const buy = k.buy >= k.sell, color = buy ? UP : DOWN, size = clamp(0.35 + Math.log10(usd + 1) * 0.16, 0.5, 1.45);
    // the busiest coins trade every tick: thin those out, never the big trades
    if (usd > 40000 || Math.random() < 0.6) {
      const n = c === 'BTC' ? (usd > 1e6 ? 6 : usd > 2e5 ? 3 : 1) : 1; for (let i = 0; i < n; i++) pulse(c, partner(c), color, size, true);
      fountain(c, buy, usd); coins[c].heat = Math.min(1, coins[c].heat + 0.15);
    }
    if (usd > (c === 'BTC' ? 6e5 : 1.5e5)) { coins[c].kick = 1; if (c !== 'BTC' && coins[c].flip <= 0) coins[c].flip = 1; }
  }
  flow.buckets = {};
  while (flow.window.length && now - flow.window[0].t > 60000) flow.window.shift();
}, 250);

let idleNext = 0, beatNext = 1.5;
function idle(t) {
  if (t > idleNext) { idleNext = t + (flow.live ? rand(0.12, 0.3) : rand(0.06, 0.16)); const a = Math.random() < 0.3 ? 'BTC' : pick(rows); pulse(a, partner(a), pick(IDLE), rand(0.5, 0.8), false); }
  if (t > beatNext) { beatNext = t + 4.2; shell.material.uniforms.uBeat.value = 1; for (const c of rows) if (Math.random() < 0.5) pulse('BTC', c, AMBER, 0.6, false); }
}

/* ================= camera ================= */

function resize() {
  const w = innerWidth, h = innerHeight; view.w = w; view.h = h;
  camera.aspect = w / h; camera.updateProjectionMatrix();
  view.p = clamp((1.25 - camera.aspect) / 0.75, 0, 1);                // 0 = landscape, 1 = phone upright
  camera.fov = lerp(46, 60, view.p); camera.updateProjectionMatrix();
  const tan = Math.tan(T.MathUtils.degToRad(camera.fov / 2));
  // wide enough for the front ridge plus its coin and label
  view.fit = Math.max((widthAt(0) / 2 + lerp(3, 2.8, view.p)) / (tan * camera.aspect) + lerp(2, 0, view.p), lerp(22, 24, view.p));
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

const ptr = new Map(); let moved = 0, pinch = 0;
canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]); if (ptr.size === 1) moved = 0; pinch = 0; });
canvas.addEventListener('pointermove', (e) => {
  const p = ptr.get(e.pointerId); if (!p) return;
  const dx = e.clientX - p[0], dy = e.clientY - p[1]; ptr.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.abs(dx) + Math.abs(dy); view.idle = 0;
  if (ptr.size === 1) { view.azU = clamp(view.azU - dx * 0.005, -1.25, 1.25); view.elU = clamp(view.elU + dy * 0.004, -0.4, 0.75); } else {
    const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) view.zoom = clamp(view.zoom * (pinch / d), 0.4, 1.7); pinch = d;
  }
});
const ray = new T.Raycaster(), nd = new T.Vector2();
const up = (e) => {
  if (!ptr.delete(e.pointerId)) return; pinch = 0;
  if (e.type !== 'pointerup' || moved > 8 || ptr.size) return;
  nd.set((e.clientX / view.w) * 2 - 1, -(e.clientY / view.h) * 2 + 1); ray.setFromCamera(nd, camera);
  const hit = ray.intersectObjects(ORDER.map((c) => coins[c].body), true)[0];
  select(hit ? hit.object.userData.sym || null : null);
};
canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
canvas.addEventListener('wheel', (e) => { e.preventDefault(); view.zoom = clamp(view.zoom * Math.exp(e.deltaY * 0.001), 0.4, 1.7); view.idle = 0; }, { passive: false });
addEventListener('keydown', (e) => { if (e.key === 'Escape') select(null); });
addEventListener('resize', resize);

function moveCamera(dt, t) {
  view.idle += dt;
  if (view.idle > 8) { const k = Math.exp(-dt * 0.5); view.azU *= k; view.elU *= k; }
  const s = selected && coins[selected], p = view.p, k = 1 - Math.exp(-dt * 1.9);
  // always a slow drift, so the range keeps turning in the light
  const az = view.azU + Math.sin(t * 0.13) * lerp(0.2, 0.13, p) - lerp(0.05, 0, p), el = lerp(0.42, 0.6, p) + view.elU + Math.sin(t * 0.09 + 1) * 0.035;
  view.az += (az - view.az) * (1 - Math.exp(-dt * 6)); view.el += (el - view.el) * (1 - Math.exp(-dt * 6));
  const want = s ? (selected === 'BTC' ? view.fit * 0.95 : view.fit * lerp(0.55, 0.72, p)) : view.fit;
  view.dist += (want * view.zoom - view.dist) * k;
  if (!s) vD.set(lerp(1, 0.55, p), lerp(1.4, 1, p), lerp(-5, -5, p)); else if (selected === 'BTC') vD.copy(s.pos).multiplyScalar(0.75); else vD.set(s.pos.x - lerp(4.5, 1.7, p), s.pos.y - lerp(0.6, 1.6, p), s.pos.z);
  view.target.lerp(vD, 1 - Math.exp(-dt * 2.2));
  const ce = Math.cos(view.el);
  camera.position.set(view.target.x + Math.sin(view.az) * ce * view.dist, Math.max(1.2, view.target.y + Math.sin(view.el) * view.dist), view.target.z + Math.cos(view.az) * ce * view.dist);
  camera.setViewOffset(view.w, view.h, 0, view.h * lerp(-0.045, -0.035, p), view.w, view.h);
  camera.lookAt(view.target);
}

/* ================= frame ================= */

let T0 = performance.now(), last = T0, slow = 0, frames = 0, fpsT = 0, autoNext = 100;
const proj = new T.Vector3();
const ppuAt = (d) => view.h / (2 * Math.tan(T.MathUtils.degToRad(camera.fov / 2)) * d);
function screen(v) { proj.copy(v); const d = proj.distanceTo(camera.position); proj.project(camera); return { x: (proj.x * 0.5 + 0.5) * view.w, y: (-proj.y * 0.5 + 0.5) * view.h, d, off: proj.z > 1 }; }
function stepPlay(dt, t) {
  if (play.on) {
    if (play.wait) { if (rowsOf('BTC') && Object.keys(hist[period]).length >= ORDER.length - 2 || performance.now() - play.since > 7000) play.wait = false; else return; }
    play.u = Math.min(1, play.u + dt / 7); if (play.u >= 1) { play.on = false; autoNext = t + 100; hud(); }
  } else if (t > autoNext && view.idle > 20 && !selected) replay(); // the day passes by again now and then
}
function placeCoins(dt, t) {
  const z = backZ() - 5, B = coins.BTC, by = lerp(6.2, 8, view.p) + clamp(lerpAt(pctT.BTC, play.u) * 0.12, -0.8, 1.2);
  B.y = B.y == null ? by : lerp(B.y, by, 1 - Math.exp(-dt * 2)); B.pos.set(0, B.y + Math.sin(t * 0.5) * 0.15, z); B.dimB = selected && selected !== 'BTC' ? 0.3 : 1;
  for (const c of rows) { const o = coins[c]; o.pos.set(xAt(play.u, o.z), heightAt(c, play.u) + o.r * 1.02 + Math.sin(t * 1.1 + o.phase) * 0.04, o.z); }
}
function drawCoins(dt, t) {
  const min = (bot.account && bot.account.settings && bot.account.settings.ENTRY_MIN_SCORE) || 65;
  ORDER.forEach((c, i) => {
    const o = coins[c], s = scoreOf(c), age = t - 0.3 - i * 0.08, big = c === 'BTC';
    o.shown = smooth(clamp(age / 1.1, 0, 1)); o.r += (o.rT * o.shown - o.r) * (1 - Math.exp(-dt * 7));
    o.kick *= Math.exp(-dt * 5); o.heat *= Math.exp(-dt * 1.7);
    o.dim += ((!selected || selected === c || big ? 1 : 0.3) - o.dim) * (1 - Math.exp(-dt * 5));
    o.group.position.copy(o.pos); o.group.scale.setScalar(Math.max(0.001, o.r * (1 + o.kick * (big ? 0.03 : 0.1))));
    if (o.flip > 0) o.flip = Math.max(0, o.flip - dt / (big ? 2.6 : 1.5)); else if (t > o.flipNext) { o.flip = 1; o.flipNext = t + (big ? rand(25, 45) : rand(9, 22)); }
    o.body.lookAt(camera.position); o.body.rotateY(Math.sin(t * 0.55 + o.phase) * (big ? 0.3 : 0.5) + smooth(1 - o.flip) * Math.PI * 2); o.body.rotateX(Math.sin(t * 0.4 + o.phase * 2) * 0.1);
    if (play.on && !big) o.body.rotateZ(-play.u * 24);          // rolls along its own ridge
    o.dial.lookAt(camera.position);
    o.face.emissiveIntensity = ((big ? 0.42 : 0.3) + o.heat * 0.2) * lerp(0.4, 1, o.dim); o.metal.emissiveIntensity = o.edge.emissiveIntensity = (big ? 0.16 : 0.05) + o.heat * 0.3;
    const u = o.dial.material.uniforms, pos = bot.positions[c + 'USD'], pend = bot.pending[c + 'USD'];
    u.uScore.value += (Math.abs(s.score || 0) / 100 - u.uScore.value) * (1 - Math.exp(-dt * 2)); u.uMin.value = min / 100;
    u.uColor.value.lerp(biasColor(s.bias || 0), 0.08); u.uPos.value += ((pos ? 1 : pend ? 0.45 : 0) - u.uPos.value) * 0.05; u.uTime.value = t; u.uDim.value = o.dim * o.shown * (big ? 0.7 : 1);
    const p = screen(o.pos), r = o.r * ppuAt(p.d);
    if (big && view.p > 0.5) o.label.style.transform = `translate(${(p.x - r * 1.2).toFixed(1)}px,${(p.y + r * 0.75).toFixed(1)}px) translate(-100%,-50%)`;
    else if (big) o.label.style.transform = `translate(${(p.x + r * 1.62).toFixed(1)}px,${(p.y - r * 0.6).toFixed(1)}px) translate(0,-50%)`;
    else { o.lx = Math.min(p.x + r * 1.3 + 2, view.w - o.lw - 2); o.ly0 = p.y; }
    o.label.style.opacity = p.off || o.shown < 0.6 ? 0 : lerp(0.2, 1, (o.dim - 0.3) / 0.7).toFixed(2);
  });
  placeLabels(dt);
}

// push labels apart where they would cover each other
function placeLabels(dt) {
  const l = rows.map((c) => coins[c]).sort((a, b) => a.ly0 - b.ly0); for (const o of l) o.y = o.ly0;
  for (let n = 0; n < 12; n++) for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
    const a = l[i], b = l[j]; if (Math.abs(a.lx - b.lx) > Math.max(a.lw, b.lw)) continue;
    const gap = (view.w > 560 ? 21 : 30) - (b.y - a.y); if (gap > 0) { a.y -= gap / 2; b.y += gap / 2; }
  }
  for (const o of l) { const d = o.y - o.ly0; o.ld = o.ld == null ? d : lerp(o.ld, d, 1 - Math.exp(-dt * 6)); o.label.style.transform = `translate(${o.lx.toFixed(1)}px,${(o.ly0 + o.ld).toFixed(1)}px) translate(0,-50%)`; }
}

// stop and targets of open trades, limit of waiting orders: lines on the ridge
const lvTags = [];
function drawLevels() {
  const P = levels.p, C = levels.c; P.fill(0); C.fill(0); let o = 0, n = 0;
  const show = play.on ? 0 : 1;
  const add = (c, price, color, label, power) => {
    const m = px(c); if (!m || !rowsOf(c) || o >= P.length) return;
    const k = coins[c], pc = ((1 + pctT[c][N - 1] / 100) * (price / m) - 1) * 100, y = clamp(BASE() + pc * S, 0.1, BASE() + 7), x0 = xAt(lerp(0.66, 0.74, view.p), k.z), x1 = xAt(1, k.z) + k.r * 1.5, z = k.z + 0.05, b = power * k.dim * show;
    P.set([x0, y, z, x1, y, z], o); C.set([color.r * b * 0.5, color.g * b * 0.5, color.b * b * 0.5, color.r * b, color.g * b, color.b * b], o); o += 6;
    if (view.p > 0.5 && selected !== c) return;
    const el = lvTags[n] || (lvTags[n] = $('tags').appendChild(Object.assign(document.createElement('div'), { className: 'lv' }))); n++;
    const s = screen(vS.set(x0, y, z)); text(el, label); el.style.color = '#' + color.getHexString(); el.style.opacity = s.off || (selected && selected !== c) ? 0 : show; el.style.transform = `translate(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px) translate(-105%,-50%)`;
  };
  for (const p of Object.values(bot.positions)) { const c = known(p.symbol); if (!c) continue; const f = p.filled || {}; add(c, p.stop, DOWN, 'stop ' + price(p.stop), 1); for (const t of ['t1', 't2', 't3']) if (!f[t]) add(c, p[t], AMBER, `T${t[1]} ${price(p[t])}`, 1.1); }
  for (const q of Object.values(bot.pending)) { const c = known(q.symbol); if (c) add(c, q.price, ICE, 'limiet ' + price(q.price), 0.8); }
  for (let i = n; i < lvTags.length; i++) lvTags[i].style.opacity = 0;
  levels.flush();
}
const axis = [0, 0.25, 0.5, 0.75, 1].map((u) => { const el = $('tags').appendChild(document.createElement('div')); el.className = 'ax'; return { u, el }; });
const whenAt = (u) => Date.now() - (1 - u) * FRAMES[period].n * FRAMES[period].ms;
const stamp = (ms) => { const d = new Date(ms); return period === '24u' ? hhmm(ms) : d.toLocaleDateString('nl-BE', period === '7d' ? { weekday: 'short' } : { day: 'numeric', month: 'short' }); };
function drawAxis() { for (const a of axis) { const s = screen(vS.set(xAt(a.u, 0), 0, GAP() * 0.55)); text(a.el, a.u === 1 ? 'nu' : stamp(whenAt(a.u))); a.el.style.opacity = s.off || selected ? 0 : 1; a.el.style.transform = `translate(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px) translate(-50%,0)`; } }

function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) { last = now; return; }
  const raw = (now - last) / 1000; last = now; const dt = Math.min(raw, 0.05), t = (now - T0) / 1000;
  frames++; fpsT += raw; if (fpsT > 2) { const fps = frames / fpsT; frames = fpsT = 0; slow = t > 5 && fps < 38 ? slow + 1 : 0; if (slow >= 2 && q < Q.length - 1 && !window.__lockQuality) { q++; slow = 0; setQuality(); } }
  stepPlay(Math.min(raw, window.__lockQuality ? 0.4 : 0.05), t); placeCoins(dt, t); moveCamera(dt, t); camera.updateMatrixWorld(); drawCoins(dt, t); idle(t);
  const su = shell.material.uniforms, sc = coins.BTC.r / BTC_R; su.uTime.value = t; su.uBeat.value *= Math.exp(-dt * 1.8); su.uColor.value.lerp(filterOn() ? (btcBias() ? biasColor(btcBias()) : AMBER) : ICE, 0.04); for (const h of su.uHits.value) h.w += dt;
  shell.scale.setScalar(Math.max(0.001, sc)); shell.position.copy(coins.BTC.pos); bandTilt.position.copy(coins.BTC.pos); bandTilt.scale.setScalar(Math.max(0.001, sc)); band.rotation.y = bandBack.rotation.y = -t * 0.16; bandTilt.rotation.x = 0.2 + Math.sin(t * 0.3) * 0.06;
  const ku = sky.material.uniforms; sky.position.copy(camera.position); ku.uTime.value = t; ku.uC.value.copy(su.uColor.value); ku.uSun.value.subVectors(coins.BTC.pos, camera.position).normalize();
  drawRange(dt, t); drawCandles(dt); drawArcs(t); drawPoints(dt, t); drawLevels(); drawAxis();
  composer.render(dt);
}

/* ================= panels ================= */

const nl = (x, d) => x.toLocaleString('nl-BE', { minimumFractionDigits: d, maximumFractionDigits: d });
const price = (x) => (x == null ? '–' : nl(x, x >= 1000 ? 0 : x >= 100 ? 2 : x >= 1 ? 3 : 5));
const money = (x, d = 2) => (x < 0 ? '−$' : '$') + nl(Math.abs(x), d);
const signed = (x, d = 2) => (x < 0 ? '−$' : '+$') + nl(Math.abs(x), d);
const pct = (x) => (x < 0 ? '−' : '+') + nl(Math.abs(x), 2) + '%';
const cls = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');
const text = (el, s) => { if (el.textContent !== s) el.textContent = s; };
const html = (el, s) => { if (el._h !== s) { el._h = s; el.innerHTML = s; } };
const hhmm = (ms) => new Date(ms).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' });
const side = (b) => (b === 1 ? 'long' : 'short');
const px = (c) => M[c].mark || M[c].px;
const known = (s) => { const c = String(s).replace(/USD$/, ''); return M[c] ? c : null; };

function openPnl(p, c) { const m = px(c) || p.markPrice; return m ? p.bias * p.qtyRemaining * (1 / p.entry - 1 / m) * m : 0; }
function tradeCard(p, c) {
  const m = px(c) || p.markPrice || p.entry, u = openPnl(p, c), f = p.filled || {};
  const lo = p.breakeven ? p.entry : p.stop, at2 = (x) => clamp(((x - lo) / (p.t3 - lo)) * 100, 0, 100);
  const next = !f.t1 ? 't1' : !f.t2 ? 't2' : 't3';
  const mark = (k) => `<i class="${f[k] ? 'hit' : ''}" style="left:${at2(p[k]).toFixed(1)}%"></i>`;
  return `<button type="button" class="trade" data-c="${c}"><span class="row"><b>${c} ${side(p.bias)}</b><b class="${cls(u)}">${signed(u)}</b></span>
    <span class="track"><s style="width:${at2(m).toFixed(1)}%"></s>${mark('t1')}${mark('t2')}${mark('t3')}</span>
    <span class="row dim"><span>nu ${price(m)}</span><span>${p.breakeven ? 'stop op break-even, ' : ''}T${next[1]} op ${price(p[next])}</span></span></button>`;
}
const WHY = {
  weak: (s, min) => `Score nog te laag: ${Math.abs(s.score)}, nodig is ${min}.`, stale: () => 'Signaal kwam te laat. De bot kijkt opnieuw na de volgende 4-uurscandle.',
  chase: () => 'De koers is te ver van het signaal weggelopen.', adx: () => 'De trend is al te ver opgerekt.', btc: () => 'Tegengehouden door de BTC-filter.',
  used: () => 'Dit signaal is al gebruikt. De bot wacht op een nieuw.', fib: () => 'Geen goed Fibonacci-niveau.',
};
function coinCard(c) {
  const m = M[c], s = scoreOf(c), min = (bot.account && bot.account.settings && bot.account.settings.ENTRY_MIN_SCORE) || 65, p = bot.positions[c + 'USD'], o = bot.pending[c + 'USD'];
  const w = bot.account && bot.account.wallet && bot.account.wallet[c];
  let st;
  if (c === 'BTC') st = !filterOn() ? 'De BTC-filter staat uit.' : btcBias() === 1 ? 'BTC wijst omhoog: longs mogen, shorts worden tegengehouden.' : btcBias() === -1 ? 'BTC wijst omlaag: shorts mogen, longs worden tegengehouden.' : 'BTC kiest geen richting: longs en shorts mogen allebei.';
  else if (p) st = `${side(p.bias) === 'long' ? 'Long' : 'Short'} open vanaf ${price(p.entry)}, nu ${signed(openPnl(p, c))}.`;
  else if (o) st = `Wacht tot ${hhmm(o.expiresAt)} op een ${side(o.bias)}-instap op ${price(o.price)}.`;
  else if (isBlocked(c)) st = 'Dit signaal gaat tegen BTC in en wordt tegengehouden.';
  else if (s.wait && WHY[s.wait]) st = WHY[s.wait](s, min);
  else st = s.bias ? 'Geen trade open.' : 'Geen richting, dus geen signaal.';
  const cell = (k, v, x = '') => `<div><dt>${k}</dt><dd class="${x}">${v}</dd></div>`;
  return `<header><img src="logos/${c}.webp" alt="" style="background:${COINS[c].face}"><h2>${c}</h2><button type="button" id="close" aria-label="Sluiten">×</button></header><p>${st}</p><dl>
    ${cell('Koers', price(px(c)))}${cell({ '24u': '24 uur', '7d': '7 dagen', '30d': '30 dagen' }[period], pct(rowsOf(c) ? pctT[c][N - 1] : m.chg), cls(rowsOf(c) ? pctT[c][N - 1] : m.chg))}${cell('Score', s.score == null ? '–' : `${s.score > 0 ? '+' : s.score < 0 ? '−' : ''}${Math.abs(s.score)}`, cls(s.bias))}
    ${cell('Marktwaarde', `$${m.cap >= 100 ? nl(m.cap, 0) : nl(m.cap, 1)} mld`)}${c !== 'BTC' && w ? cell('In je wallet', money(w.equity * (px(c) || 0), 0)) : ''}</dl>`;
}

function select(c) { selected = c; document.body.classList.toggle('focus', !!c); view.idle = 0; view.zoom = 1; hud(); }
$('panel').addEventListener('click', (e) => { if (e.target.closest('#close')) return select(null); const b = e.target.closest('[data-c]'); if (b) select(b.dataset.c); });

function applyBot() { drawBand(); layout(); hud(); }
function hud() {
  for (const c of ORDER) shape(c);    // the end of each ridge follows the live price
  const a = bot.account, w = (a && a.wallet) || {};
  const total = Object.entries(w).reduce((s, [c, v]) => s + (M[c] && px(c) && v.equity != null ? v.equity * px(c) : +v.usdValue || 0), 0);
  text($('total'), total ? money(total, 0) : '–');
  const age = a ? (Date.now() - a.updatedAt) / 60000 : null;
  text($('run'), !a ? (bot.ok ? 'laden' : 'botdata niet bereikbaar') : age > 100 ? `bot zweeg ${Math.round(age / 60)} uur` : `bot om ${hhmm(a.updatedAt)}`);
  $('run').classList.toggle('down', !!a && age > 100);
  const b = btcBias();
  html($('filter'), !filterOn() ? 'BTC-filter staat uit' : !a ? '' : b === 1 ? 'BTC laat <b class="up">longs</b> door, shorts niet' : b === -1 ? 'BTC laat <b class="down">shorts</b> door, longs niet' : 'BTC laat <b>beide richtingen</b> door');
  const pos = Object.values(bot.positions).map((p) => [p, known(p.symbol)]).filter((x) => x[1]), pen = Object.values(bot.pending).map((o) => [o, known(o.symbol)]).filter((x) => x[1]);
  html($('panel'), selected ? `<section class="card">${coinCard(selected)}</section>`
    : pos.map(([p, c]) => tradeCard(p, c)).join('') + (pen.length ? '<div class="waits">' + pen.map(([o, c]) => `<button type="button" class="trade wait" data-c="${c}"><b>${c}</b> wacht op ${price(o.price)}</button>`).join('') + '</div>' : '') || (a ? '<p class="none">Geen trades open. De bot wacht op een signaal.</p>' : ''));
  let buy = 0, sell = 0, n = 0; for (const x of flow.window) { buy += x.buy; sell += x.sell; n += x.n; }
  const all = buy + sell, live = flow.live && all > 0;
  document.body.classList.toggle('live', live);
  $('press').style.setProperty('--buy', live ? ((buy / all) * 100).toFixed(1) + '%' : '50%');
  text($('buy'), live ? `${Math.round((buy / all) * 100)}% koop` : ''); text($('sell'), live ? `${Math.round((sell / all) * 100)}% verkoop` : '');
  text($('vol'), live ? `$${all >= 1e6 ? nl(all / 1e6, 1) + ' mln' : nl(all / 1e3, 0) + 'k'} in ${n.toLocaleString('nl-BE')} trades, laatste minuut` : 'Geen live trades van Bybit. De pulsen zijn nu ruststroom.');
  labels();
  const known13 = ORDER.filter(rowsOf), upN = known13.filter((c) => pctT[c][N - 1] > 0).length;
  text($('breadth'), known13.length ? `${upN} van ${known13.length} stijgen` : 'koersen laden');
  for (const b of document.querySelectorAll('#frames button')) b.setAttribute('aria-pressed', b.dataset.p === period);
}

$('info').addEventListener('click', () => { const on = $('legend').hidden; $('legend').hidden = !on; $('info').setAttribute('aria-expanded', on); });
$('legend').addEventListener('click', () => { $('legend').hidden = true; $('info').setAttribute('aria-expanded', false); });

function labels() {
  for (const c of ORDER) { const o = coins[c], v = rowsOf(c) ? lerpAt(pctT[c], play.u) : M[c].chg; html(o.labelText, `<em class="${cls(v)}">${pct(v)}</em>`); o.label.classList.toggle('open', !!bot.positions[c + 'USD']); o.lw = o.label.offsetWidth; }
  text($('when'), play.on ? new Date(whenAt(play.u)).toLocaleString('nl-BE', period === '30d' ? { day: 'numeric', month: 'short' } : { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : 'Herhaal');
}
setInterval(() => { if (play.on) labels(); }, 90);
$('frames').addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (b) setPeriod(b.dataset.p); });
$('replay').addEventListener('click', () => { select(null); replay(); labels(); });

/* ================= start ================= */

resize(); drawBand(); replay(); hud();
view.dist = view.fit * 1.9; view.target.set(0, 4, -8);
startStreams(); loadBot(); loadHistory(period).then(hud); loadCaps().then(() => { layout(); hud(); });
setInterval(hud, 500); setInterval(loadBot, 60000); setInterval(() => loadCaps().then(layout), 300000); setInterval(() => { if (!document.hidden) loadHistory(period); }, 240000);
if (document.fonts) document.fonts.load('600 78px "Saira Semi Condensed"').then(() => { bandKey = ''; drawBand(); }).catch(() => {});
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (stopStreams) stopStreams(); } else { last = performance.now(); startStreams(); loadBot(); loadHistory(period); } });
window.__market3d = { coins, M, bot, flow, view, select, pulses, play, hist, setPeriod, quality: () => q };
requestAnimationFrame(frame);
