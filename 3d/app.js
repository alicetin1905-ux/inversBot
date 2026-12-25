// InversBot market core: a live 3D picture of the market around the bot.
// Read-only and separate from ../index.html and the bot. It reads the state
// files the Mac pushes to GitHub, Bybit's PUBLIC price and trade streams, and
// CoinGecko's market caps. No keys, no private API, nothing is ever sent.
//
//   sizes        market cap (compressed, so the small coins stay visible)
//   BTC + shell  the BTC filter: signals against BTC's direction are stopped
//   coloured pulse   a real trade on Bybit (green buy, red sell)
//   pale pulse   idle current, so the network never stands still
//   floor        24h price change per coin: hills are up, pits are down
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
const BTC_R = 3.3, SHELL_R = 4.45, FLOOR_Y = -7;
const TOUCH = matchMedia('(pointer: coarse)').matches;

const $ = (id) => document.getElementById(id);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (x) => x * x * (3 - 2 * x);
const rand = (a, b) => a + Math.random() * (b - a);
const biasColor = (b) => (b === 1 ? UP : b === -1 ? DOWN : ICE);

/* ================= market + bot data ================= */

const M = {};                       // coin -> live market data
for (const c of ORDER) M[c] = { px: null, mark: null, chg: 0, cap: COINS[c].cap, capLive: false };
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
    for (const t of data) { k[t.S === 'Buy' ? 'buy' : 'sell'] += t.v * t.p; k.n++; }
    flow.lastTrade = Date.now();
  });
  stopStreams = () => { a(); b(); stopStreams = null; };
}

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
const camera = new T.PerspectiveCamera(42, 1, 0.5, 260);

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
const key = new T.DirectionalLight('#ffffff', 0.9); key.position.set(-8, 14, 18); scene.add(key);
const core = new T.PointLight('#ffac33', 40, 40, 1.8); scene.add(core);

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
    r: 0.01, rT: 1, pos: new T.Vector3(), kick: 0, heat: 0, flip: 0, flipNext: sym === 'BTC' ? 25 : rand(3, 14), phase: rand(0, 6.28), shown: 0, dim: 1,
  };
}
ORDER.forEach(makeCoin);

// Size by market cap: radius ~ cap^0.28. True volume would be cap^0.33, but
// then the smallest coins disappear next to BTC.
const radiusOf = (c) => (c === 'BTC' ? BTC_R : clamp(BTC_R * 1.02 * Math.pow(M[c].cap / M.BTC.cap, 0.28), 0.44, 2.4));

let rings = [];
function layout() {
  for (const c of ORDER) coins[c].rT = radiusOf(c);
  const alts = ORDER.filter((c) => c !== 'BTC').sort((a, b) => M[b].cap - M[a].cap);
  const n = Math.min(5, alts.length);
  // big coins inside, spread so that heavy ones don't sit side by side
  const inner = [0, 3, 1, 4, 2].filter((i) => i < n).map((i) => alts[i]);
  rings = [{ list: inner, R: 9.6, w: 0.052 }, { list: alts.slice(n), R: 15, w: -0.034 }];
  if (!mesh.length) buildLinks();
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
        float ring=exp(-pow((d-age*1.1)*9.,2.)); c+=uHitC[i]*(ring*.9+exp(-d*d*40.)*1.2)*pow(1.-age/1.4,2.); } }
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

/* ================= floor: the market as a landscape ================= */

const NC = ORDER.length, FS = TOUCH ? 120 : 170;
const floor = new T.Mesh(new T.PlaneGeometry(92, 92, FS, FS).rotateX(-Math.PI / 2), new T.ShaderMaterial({
  transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide,
  defines: { NC },
  uniforms: { uTime: { value: 0 }, uC: { value: Array.from({ length: NC }, () => new T.Vector4()) }, uRip: { value: Array.from({ length: 10 }, () => new T.Vector4(0, 0, 99, 0)) }, uUp: { value: UP }, uDown: { value: DOWN }, uIce: { value: new T.Color('#2f6fa8') } },
  vertexShader: `uniform float uTime; uniform vec4 uC[NC]; uniform vec4 uRip[10]; varying float vH; varying vec2 vP; varying float vR;
    void main(){ vec3 p=position; float h=0.;
      for(int i=0;i<NC;i++){ vec2 d=p.xz-uC[i].xy; h+=uC[i].z*exp(-dot(d,d)/(2.*uC[i].w*uC[i].w)); }
      float r=0.; for(int i=0;i<10;i++){ float a=uRip[i].z; if(a<3.5){ float d=length(p.xz-uRip[i].xy); r+=uRip[i].w*exp(-pow((d-a*8.)*.7,2.))*(1.-a/3.5); } }
      vH=h; vR=r;
      p.y+=h+r*.9+sin(p.x*.32+uTime*.8)*.16+sin(p.z*.27-uTime*.6)*.2+sin((p.x+p.z)*.17+uTime*.45)*.22;
      vP=p.xz; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`,
  fragmentShader: `uniform vec3 uUp,uDown,uIce; varying float vH; varying vec2 vP; varying float vR;
    float line(float x,float w){ float d=abs(fract(x-.5)-.5)/fwidth(x); return 1.-smoothstep(w,w+1.,d); }
    void main(){
      float fade=smoothstep(44.,10.,length(vP)); if(fade<=.001) discard;
      float s=clamp(vH/1.6,-1.,1.); vec3 c=mix(uIce,s>0.?uUp:uDown,smoothstep(.04,.6,abs(s)));
      float grid=max(line(vP.x/1.6,.2),line(vP.y/1.6,.2))*.20;
      float cont=line(vH*2.6,.5)*smoothstep(.12,.4,abs(vH))*.6;
      float v=grid+cont+abs(s)*.05+max(vR,0.)*.5*(grid*3.+.12);
      gl_FragColor=vec4(c*v*fade*fade,1.); }`,
}));
floor.position.y = FLOOR_Y; scene.add(floor);
let ripI = 0;
function ripple(x, z, s) { floor.material.uniforms.uRip.value[ripI++ % 10].set(x, z, 0, s); }

// a thread of light from every coin down to its own hill
const beamG = new T.BufferGeometry();
beamG.setAttribute('position', new T.BufferAttribute(new Float32Array(NC * 6), 3).setUsage(T.DynamicDrawUsage));
beamG.setAttribute('color', new T.BufferAttribute(new Float32Array(NC * 6), 3).setUsage(T.DynamicDrawUsage));
const beams = new T.LineSegments(beamG, new T.LineBasicMaterial({ vertexColors: true, transparent: true, blending: T.AdditiveBlending, depthWrite: false }));
beams.frustumCulled = false; scene.add(beams);

/* ================= connections: arcs and mesh ================= */

let star = [], ringLinks = [], mesh = [];
let arcs, arcPos, arcCol, web, webPos, webCol;
const S1 = 24, S2 = 14;
function buildLinks() {
  const alts = ORDER.filter((c) => c !== 'BTC');
  star = alts.map((c) => ({ a: c, b: 'BTC', seed: rand(0, 999), bow: 0.1 }));
  const [i, o] = rings.map((x) => x.list);
  const loop = (l) => (l.length > 2 ? l.map((c, k) => [c, l[(k + 1) % l.length]]) : []);
  const spokes = o.map((c, k) => [c, i[Math.floor((k * i.length) / o.length)]]).filter((x) => x[1]);
  ringLinks = [...loop(i), ...loop(o), ...spokes].map(([a, b]) => ({ a, b, seed: rand(0, 999), bow: 0.12 }));
  mesh = [];
  for (let x = 0; x < ORDER.length; x++) for (let y = x + 1; y < ORDER.length; y++) mesh.push({ a: ORDER[x], b: ORDER[y], seed: rand(0, 999), bow: 0.14, glow: 0 });
  const N = star.length * S1 * 2 + ringLinks.length * S2;
  arcPos = new Float32Array(N * 6); arcCol = new Float32Array(N * 6);
  const g = new T.LineSegmentsGeometry(); g.setPositions(arcPos); g.setColors(arcCol);
  arcs = new T.LineSegments2(g, new T.LineMaterial({ vertexColors: true, linewidth: 2, transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
  arcs.frustumCulled = false; scene.add(arcs);
  const W = mesh.length * 10;
  webPos = new Float32Array(W * 6); webCol = new Float32Array(W * 6);
  const wg = new T.BufferGeometry();
  wg.setAttribute('position', new T.BufferAttribute(webPos, 3).setUsage(T.DynamicDrawUsage));
  wg.setAttribute('color', new T.BufferAttribute(webCol, 3).setUsage(T.DynamicDrawUsage));
  web = new T.LineSegments(wg, new T.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
  web.frustumCulled = false; scene.add(web);
}

const vA = new T.Vector3(), vB = new T.Vector3(), vM = new T.Vector3(), vD = new T.Vector3(), vS = new T.Vector3(), vU = new T.Vector3(), vQ = new T.Vector3();
// the curve between two coins, from rim to rim; stop = radius to end at
function curve(l, stop) {
  const a = coins[l.a], b = coins[l.b];
  vA.copy(a.pos); vB.copy(b.pos); vD.subVectors(vB, vA); const len = vD.length() || 1; vD.divideScalar(len);
  vA.addScaledVector(vD, a.r * 1.02); vB.addScaledVector(vD, -(stop || b.r * 1.02));
  vM.addVectors(vA, vB).multiplyScalar(0.5); vM.y += len * l.bow;
  if (l.b !== 'BTC') { vS.set(vM.x, 0, vM.z); const m = vS.length() || 1; vM.addScaledVector(vS.divideScalar(m), Math.max(0, 7.2 - m)); } // go round BTC, not through it
  return len;
}
const at = (s, out) => { const k = 1 - s; return out.set(k * k * vA.x + 2 * k * s * vM.x + s * s * vB.x, k * k * vA.y + 2 * k * s * vM.y + s * s * vB.y, k * k * vA.z + 2 * k * s * vM.z + s * s * vB.z); };

const NOISE = Float32Array.from({ length: 4096 }, () => Math.random() * 2 - 1);
const n1 = (x) => { const i = Math.floor(x), f = smooth(x - i); return lerp(NOISE[i & 4095], NOISE[(i + 1) & 4095], f); };
// electric jitter: coarse bends plus fine crackle, re-struck about 22x a second
const jag = (s, seed, t) => { const k = Math.floor(t * 22 + seed) * 37.7; return n1(s * 4 + seed * 7 + t * 2.2) * 0.55 + n1(s * 13 + k) * 0.45; };

const cc = new T.Color();
function drawArcs(t) {
  if (!arcs) return;
  let o = 0;
  const put = (l, n, amp, color, power, stop, off) => {
    curve(l, stop);
    vS.subVectors(vB, vA).normalize(); vU.set(0, 1, 0).cross(vS).normalize(); vQ.crossVectors(vS, vU);
    let px, py, pz;
    for (let i = 0; i <= n; i++) {
      const s = i / n, env = Math.sin(Math.PI * s) * amp;
      at(s, vD);
      const j1 = jag(s, l.seed + off, t) * env, j2 = jag(s, l.seed + off + 311, t) * env;
      const x = vD.x + vU.x * j1 + vQ.x * j2, y = vD.y + vU.y * j1 + vQ.y * j2, z = vD.z + vU.z * j1 + vQ.z * j2;
      if (i) {
        const flick = power * (0.72 + 0.28 * n1(s * 6 - t * 9 + l.seed));
        arcPos.set([px, py, pz, x, y, z], o);
        arcCol[o] = arcCol[o + 3] = color.r * flick; arcCol[o + 1] = arcCol[o + 4] = color.g * flick; arcCol[o + 2] = arcCol[o + 5] = color.b * flick;
        o += 6;
      }
      px = x; py = y; pz = z;
    }
  };
  for (const l of star) {
    const c = coins[l.a], s = scoreOf(l.a), blocked = isBlocked(l.a);
    const w = (0.18 + (Math.abs(s.score || 0) / 100) * 0.75 + c.heat * 0.9) * c.dim * c.shown;
    put(l, S1, 0.55 + c.heat * 0.5, biasColor(s.bias || 0), w, blocked ? SHELL_R : 0, 0);
    cc.copy(ICE).lerp(biasColor(s.bias || 0), 0.25);
    put(l, S1, 0.95, cc, w * (0.25 + 0.5 * Math.max(0, n1(t * 3 + l.seed))), blocked ? SHELL_R : 0, 57);
  }
  for (const l of ringLinks) {
    const a = coins[l.a], b = coins[l.b];
    put(l, S2, 0.32, ICE, (0.16 + (a.heat + b.heat) * 0.35) * Math.min(a.dim, b.dim) * Math.min(a.shown, b.shown), 0, 0);
  }
  const g = arcs.geometry;
  g.attributes.instanceStart.data.array.set(arcPos); g.attributes.instanceStart.data.needsUpdate = true;
  g.attributes.instanceColorStart.data.array.set(arcCol); g.attributes.instanceColorStart.data.needsUpdate = true;
}
function drawWeb(dt) {
  if (!web) return;
  let o = 0;
  for (const l of mesh) {
    l.glow *= Math.exp(-dt * 2.2);
    curve(l); const v = (0.035 + l.glow * 0.4) * Math.min(coins[l.a].shown, coins[l.b].shown) * Math.min(coins[l.a].dim, coins[l.b].dim);
    let last;
    for (let i = 0; i <= 10; i++) {
      at(i / 10, vD);
      if (i) { webPos[o] = last[0]; webPos[o + 1] = last[1]; webPos[o + 2] = last[2]; webPos[o + 3] = vD.x; webPos[o + 4] = vD.y; webPos[o + 5] = vD.z; for (let k = 0; k < 6; k += 3) { webCol[o + k] = ICE.r * v; webCol[o + k + 1] = ICE.g * v; webCol[o + k + 2] = ICE.b * v; } o += 6; }
      last = [vD.x, vD.y, vD.z];
    }
  }
  web.geometry.attributes.position.needsUpdate = web.geometry.attributes.color.needsUpdate = true;
}

/* ================= pulses, sparks, dust ================= */

const MAXP = 90, TRAIL = 12, MAXS = 360, DUST = TOUCH ? 500 : 900, PN = MAXP * TRAIL + MAXS + DUST;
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
const meshOf = (a, b) => mesh.find((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a));
function pulse(from, to, color, size, real) {
  if (pulses.length >= MAXP || !mesh.length) return;
  const l = meshOf(from, to); if (!l) return;
  const starL = l.a === 'BTC' || l.b === 'BTC', alt = l.a === 'BTC' ? l.b : l.a;
  pulses.push({
    l: starL ? { a: alt, b: 'BTC', bow: 0.1 } : l, rev: starL ? from === 'BTC' : l.a !== from, web: l, from, to,
    color: color.clone(), size, t: 0, dur: rand(0.75, 1.15) * (starL ? 1 : 1.25), real, stop: starL && isBlocked(alt) ? SHELL_R : 0,
  });
}
function burst(p, color, n, speed) {
  for (let i = 0; i < n; i++) {
    const s = sparks[sparkI++ % MAXS];
    s.life = s.max = rand(0.35, 0.8); s.p = p.clone(); s.v = new T.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(rand(0.3, 1) * speed); s.c = color.clone();
  }
}
const dust = Array.from({ length: DUST }, () => ({ r: rand(7, 34), a: rand(0, 6.28), y: rand(-9, 14), w: rand(0.01, 0.05), s: rand(0.05, 0.16), f: rand(0, 6.28) }));

function drawPoints(dt, t) {
  let i = 0;
  const put = (x, y, z, c, k, s) => { pPos[i * 3] = x; pPos[i * 3 + 1] = y; pPos[i * 3 + 2] = z; pCol[i * 3] = c.r * k; pCol[i * 3 + 1] = c.g * k; pCol[i * 3 + 2] = c.b * k; pSize[i++] = s; };
  for (let k = pulses.length - 1; k >= 0; k--) {
    const p = pulses[k]; p.t += dt / p.dur; p.web.glow = Math.max(p.web.glow, p.real ? 0.55 : 0.2);
    curve(p.l, p.stop);
    const head = p.t < 1 ? p.t * p.t * (1.6 - 0.6 * p.t) : 1;
    for (let j = 0; j < TRAIL; j++) {
      const s = head - j * 0.018, f = 1 - j / TRAIL; if (s < 0 || s > 1) continue;
      at(p.rev ? 1 - s : s, vD); put(vD.x, vD.y, vD.z, p.color, f * f * (p.real ? 1.6 : 0.8), p.size * (0.35 + 0.65 * f));
    }
    if (p.t >= 1) {
      at(p.rev ? 0 : 1, vD); const c = coins[p.to];
      if (p.stop && p.to === 'BTC') { hitShell(vS.copy(vD).normalize(), DOWN); burst(vD, DOWN, p.real ? 9 : 4, 4); } else {
        if (p.to === 'BTC') hitShell(vS.copy(vD).normalize(), p.color);
        c.heat = Math.min(1, c.heat + (p.real ? 0.35 : 0.12)); burst(vD, p.color, p.real ? 6 : 2, 2.6);
      }
      pulses.splice(k, 1);
    }
  }
  for (const s of sparks) {
    if (s.life <= 0) continue; s.life -= dt; s.p.addScaledVector(s.v, dt); s.v.multiplyScalar(Math.exp(-dt * 2.4));
    const f = Math.max(0, s.life / s.max); put(s.p.x, s.p.y, s.p.z, s.c, f * 1.5, 0.34 * f + 0.05);
  }
  for (const d of dust) { d.a += d.w * dt; d.y += dt * 0.12; if (d.y > 14) d.y = -9; put(Math.cos(d.a) * d.r, d.y, Math.sin(d.a) * d.r, ICE, 0.16 + 0.12 * Math.sin(t * 0.9 + d.f), d.s); }
  pg.setDrawRange(0, i);
  for (const n of ['position', 'aColor', 'aSize']) pg.attributes[n].needsUpdate = true;
}

/* ================= from trades to pulses ================= */

const pick = (l) => l[Math.floor(Math.random() * l.length)];
const others = (c) => ORDER.filter((x) => x !== c);
setInterval(() => { // real trades, bundled per coin 4x a second
  if (document.hidden) { flow.buckets = {}; return; }
  const now = Date.now(); flow.live = now - flow.lastTrade < 12000;
  for (const [c, k] of Object.entries(flow.buckets)) {
    const usd = k.buy + k.sell; if (!usd) continue;
    flow.window.push({ t: now, c, buy: k.buy, sell: k.sell, n: k.n });
    const color = k.buy >= k.sell ? UP : DOWN, size = clamp(0.35 + Math.log10(usd + 1) * 0.16, 0.5, 1.45);
    // the busiest coins trade every tick: thin those out, never the big trades
    if (usd > 40000 || Math.random() < (c === 'BTC' ? 0.75 : 0.6)) {
      if (c === 'BTC') { const n = usd > 1e6 ? 6 : usd > 2e5 ? 3 : 1; for (let i = 0; i < n; i++) pulse('BTC', pick(others('BTC')), color, size, true); } else pulse(c, Math.random() < 0.68 ? 'BTC' : pick(others(c)), color, size, true);
      coins[c].heat = Math.min(1, coins[c].heat + 0.15);
    }
    if (usd > (c === 'BTC' ? 6e5 : 1.5e5)) { const p = coins[c].pos; ripple(p.x, p.z, clamp(Math.log10(usd) - 4.6, 0.6, 1.8)); coins[c].kick = 1; if (c !== 'BTC' && coins[c].flip <= 0) coins[c].flip = 1; }
  }
  flow.buckets = {};
  while (flow.window.length && now - flow.window[0].t > 60000) flow.window.shift();
}, 250);

let idleNext = 0, beatNext = 1.5;
function idle(t) {
  if (t > idleNext) { idleNext = t + (flow.live ? rand(0.25, 0.6) : rand(0.07, 0.2)); const a = Math.random() < 0.3 ? 'BTC' : pick(ORDER); pulse(a, a === 'BTC' ? pick(others('BTC')) : Math.random() < 0.5 ? 'BTC' : pick(others(a)), ICE, rand(0.4, 0.75), false); }
  if (t > beatNext) { beatNext = t + 4.2; shell.material.uniforms.uBeat.value = 1; coins.BTC.kick = Math.max(coins.BTC.kick, 0.6); ripple(0, 0, 0.8); for (const c of others('BTC')) if (Math.random() < 0.55) pulse('BTC', c, AMBER, 0.6, false); }
}

/* ================= camera ================= */

const view = { az: 0.35, el: 0.5, elT: null, zoom: 1, dist: 90, target: new T.Vector3(), idle: 9, w: 1, h: 1, fit: 40, p: 0 };
let selected = null;
function resize() {
  const w = innerWidth, h = innerHeight; view.w = w; view.h = h;
  camera.aspect = w / h; camera.updateProjectionMatrix();
  view.p = clamp((1.25 - camera.aspect) / 0.75, 0, 1);                // 0 = landscape, 1 = phone upright
  const tan = Math.tan(T.MathUtils.degToRad(camera.fov / 2));
  view.fit = Math.max(lerp(23, 12.2, view.p) / (tan * camera.aspect), lerp(13.2, 18.5, view.p) / tan);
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
  if (ptr.size === 1) { view.az -= dx * 0.006; view.elT = clamp((view.elT ?? view.el) + dy * 0.005, -0.05, 1.35); } else {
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

function moveCamera(dt) {
  view.idle += dt;
  view.az += dt * 0.045 * smooth(clamp((view.idle - 1.5) / 3, 0, 1));
  const rest = lerp(0.5, 0.86, view.p) + Math.sin(performance.now() / 9000) * 0.05;
  if (view.idle > 7) view.elT = null;
  view.el += ((view.elT ?? rest) - view.el) * (1 - Math.exp(-dt * (view.elT == null ? 0.9 : 9)));
  const s = selected && coins[selected];
  const want = s ? (selected === 'BTC' ? view.fit * 0.62 : view.fit * lerp(0.36, 0.42, view.p) + s.r * 3) : view.fit;
  const k = 1 - Math.exp(-dt * 1.9);
  view.dist += (want * view.zoom - view.dist) * k;
  vD.set(0, lerp(-1.2, -0.4, view.p), 0); if (s) vD.copy(s.pos);
  view.target.lerp(vD, 1 - Math.exp(-dt * (s ? 4 : 1.9)));
  const ce = Math.cos(view.el);
  camera.position.set(view.target.x + Math.sin(view.az) * ce * view.dist, view.target.y + Math.sin(view.el) * view.dist, view.target.z + Math.cos(view.az) * ce * view.dist);
  // the lower part of the screen holds the panels: look a little below centre
  camera.setViewOffset(view.w, view.h, -view.w * lerp(0.035, 0, view.p), view.h * lerp(0.045, 0.115, view.p) * (s ? 1.6 : 1), view.w, view.h);
  camera.lookAt(view.target);
}

/* ================= frame ================= */

let T0 = performance.now(), last = T0, slow = 0, frames = 0, fpsT = 0, orbit = 0;
const proj = new T.Vector3();
function placeCoins(dt, t) {
  orbit += dt;
  const ca = Math.cos(view.az), sa = Math.sin(view.az), p = view.p;
  coins.BTC.pos.set(0, Math.sin(t * 0.5) * 0.22, 0);
  rings.forEach((ring, ri) => {
    const ax = ri ? lerp(1.2, 0.58, p) : lerp(1.12, 0.74, p), az = ri ? lerp(0.9, 1.12, p) : lerp(0.95, 1.1, p);
    ring.list.forEach((c, i) => {
      const o = coins[c], a = (i / ring.list.length) * Math.PI * 2 + orbit * ring.w + ri * 0.45;
      const x = Math.cos(a) * ring.R * ax, z = Math.sin(a) * ring.R * az;
      // the oval turns with the camera, so it always fits the screen
      o.pos.set(x * ca + z * sa, Math.sin(a * 2 + ri) * (ri ? 1.5 : 1) + Math.sin(t * 0.7 + o.phase) * 0.35 + (ri ? -0.6 : 0.5), -x * sa + z * ca);
    });
  });
  const alts = ORDER.filter((c) => c !== 'BTC'); // keep them from touching
  for (let n = 0; n < 2; n++) for (let i = 0; i < alts.length; i++) for (let j = i + 1; j < alts.length; j++) {
    const a = coins[alts[i]], b = coins[alts[j]], min = (a.rT + b.rT) * 1.3 + 0.7; vD.subVectors(b.pos, a.pos); const d = vD.length();
    if (d < min && d > 0.01) { vD.multiplyScalar((min - d) / d / 2); a.pos.sub(vD); b.pos.add(vD); }
  }
}
function drawCoins(dt, t) {
  const min = (bot.account && bot.account.settings && bot.account.settings.ENTRY_MIN_SCORE) || 65;
  ORDER.forEach((c, i) => {
    const o = coins[c], s = scoreOf(c), age = t - 0.5 - i * 0.13;
    o.shown = smooth(clamp(age / 1.1, 0, 1)); o.r += (o.rT * o.shown - o.r) * (1 - Math.exp(-dt * 7));
    o.kick *= Math.exp(-dt * 5); o.heat *= Math.exp(-dt * 1.7);
    o.dim += ((!selected || selected === c || c === 'BTC' ? 1 : 0.35) - o.dim) * (1 - Math.exp(-dt * 5));
    o.group.position.copy(o.pos); o.group.scale.setScalar(Math.max(0.001, o.r * (1 + o.kick * 0.07)));
    if (o.flip > 0) o.flip = Math.max(0, o.flip - dt / 1.5); else if (t > o.flipNext) { o.flip = 1; o.flipNext = t + (c === 'BTC' ? rand(25, 45) : rand(9, 22)); }
    o.body.lookAt(camera.position); o.body.rotateY(Math.sin(t * 0.55 + o.phase) * 0.5 + smooth(1 - o.flip) * Math.PI * 2); o.body.rotateX(Math.sin(t * 0.4 + o.phase * 2) * 0.14);
    o.dial.lookAt(camera.position);
    o.face.emissiveIntensity = (0.26 + o.heat * 0.2) * lerp(0.4, 1, o.dim); o.metal.emissiveIntensity = o.edge.emissiveIntensity = 0.04 + o.heat * 0.3;
    const u = o.dial.material.uniforms, pos = bot.positions[c + 'USD'], pend = bot.pending[c + 'USD'];
    u.uScore.value += (Math.abs(s.score || 0) / 100 - u.uScore.value) * (1 - Math.exp(-dt * 2)); u.uMin.value = min / 100;
    u.uColor.value.lerp(biasColor(s.bias || 0), 0.08); u.uPos.value += ((pos ? 1 : pend ? 0.45 : 0) - u.uPos.value) * 0.05; u.uTime.value = t; u.uDim.value = o.dim * o.shown;
    // label
    proj.copy(o.pos); const camD = proj.distanceTo(camera.position); proj.project(camera);
    const lx = (proj.x * 0.5 + 0.5) * view.w, ppu = view.h / (2 * Math.tan(T.MathUtils.degToRad(camera.fov / 2)) * camD);
    const py = (-proj.y * 0.5 + 0.5) * view.h + o.r * 1.42 * ppu;
    const hidden = c !== 'BTC' && camD > camera.position.distanceTo(coins.BTC.pos) && Math.hypot(lx - view.btcX, (-proj.y * 0.5 + 0.5) * view.h - view.btcY) < BTC_R * view.btcP * 1.0;
    if (c === 'BTC') { view.btcX = lx; view.btcY = (-proj.y * 0.5 + 0.5) * view.h; view.btcP = ppu; }
    o.label.style.transform = `translate(${lx.toFixed(1)}px,${py.toFixed(1)}px) translate(-50%,0)`;
    o.label.style.opacity = hidden || proj.z > 1 || o.shown < 0.6 ? 0 : (lerp(0.25, 1, (o.dim - 0.35) / 0.65)).toFixed(2);
    // hill under the coin: +/-8% a day is a full peak
    const h = clamp(M[c].chg / 8, -1, 1) * 2.6, v = floor.material.uniforms.uC.value[i]; v.x = o.pos.x; v.y = o.pos.z; v.z += (h * o.shown - v.z) * 0.05; v.w = 1.1 + o.r * 0.55;
    const P = beamG.attributes.position.array, C = beamG.attributes.color.array, col = v.z >= 0 ? UP : DOWN, b = 0.4 * o.dim * o.shown;
    P.set([o.pos.x, o.pos.y - o.r * 1.05, o.pos.z, o.pos.x, FLOOR_Y + v.z, o.pos.z], i * 6); C.set([0, 0, 0, col.r * b, col.g * b, col.b * b], i * 6);
  });
  beamG.attributes.position.needsUpdate = beamG.attributes.color.needsUpdate = true;
}

function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) { last = now; return; }
  const raw = (now - last) / 1000; last = now; const dt = Math.min(raw, 0.05), t = (now - T0) / 1000;
  frames++; fpsT += raw; if (fpsT > 2) { const fps = frames / fpsT; frames = fpsT = 0; slow = t > 5 && fps < 38 ? slow + 1 : 0; if (slow >= 2 && q < Q.length - 1 && !window.__lockQuality) { q++; slow = 0; setQuality(); } }
  moveCamera(dt); camera.updateMatrixWorld();
  placeCoins(dt, t); drawCoins(dt, t); idle(t);
  const su = shell.material.uniforms; su.uTime.value = t; su.uBeat.value *= Math.exp(-dt * 1.8); su.uColor.value.lerp(filterOn() ? (btcBias() ? biasColor(btcBias()) : AMBER) : ICE, 0.04); for (const h of su.uHits.value) h.w += dt;
  shell.scale.setScalar(Math.max(0.001, coins.BTC.r / BTC_R)); shell.position.copy(coins.BTC.pos); bandTilt.position.copy(coins.BTC.pos); bandTilt.scale.setScalar(Math.max(0.001, coins.BTC.r / BTC_R)); band.rotation.y = bandBack.rotation.y = -t * 0.16;
  bandTilt.rotation.x = 0.3 + Math.sin(t * 0.3) * 0.06; core.position.copy(coins.BTC.pos); core.intensity = 26 + coins.BTC.heat * 26 + su.uBeat.value * 30;
  const fu = floor.material.uniforms; fu.uTime.value = t; for (const r of fu.uRip.value) r.z += dt;
  drawArcs(t); drawWeb(dt); drawPoints(dt, t);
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
    ${cell('Koers', price(px(c)))}${cell('24 uur', pct(m.chg), cls(m.chg))}${cell('Score', s.score == null ? '–' : `${s.score > 0 ? '+' : s.score < 0 ? '−' : ''}${Math.abs(s.score)}`, cls(s.bias))}
    ${cell('Marktwaarde', `$${m.cap >= 100 ? nl(m.cap, 0) : nl(m.cap, 1)} mld`)}${c !== 'BTC' && w ? cell('In je wallet', money(w.equity * (px(c) || 0), 0)) : ''}</dl>`;
}

function select(c) { selected = c; document.body.classList.toggle('focus', !!c); view.idle = 0; view.zoom = 1; hud(); }
$('panel').addEventListener('click', (e) => { if (e.target.closest('#close')) return select(null); const b = e.target.closest('[data-c]'); if (b) select(b.dataset.c); });

function applyBot() { drawBand(); layout(); hud(); }
function hud() {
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
  text($('vol'), live ? `$${all >= 1e6 ? nl(all / 1e6, 1) + ' mln' : nl(all / 1e3, 0) + 'k'} in ${n.toLocaleString('nl-BE')} trades, laatste minuut` : 'Geen live trades van Bybit. De lichte pulsen zijn ruststroom.');
  for (const c of ORDER) { const o = coins[c]; html(o.labelText, `<em class="${cls(M[c].chg)}">${pct(M[c].chg)}</em>`); o.label.classList.toggle('open', !!bot.positions[c + 'USD']); }
}

$('info').addEventListener('click', () => { const on = $('legend').hidden; $('legend').hidden = !on; $('info').setAttribute('aria-expanded', on); });
$('legend').addEventListener('click', () => { $('legend').hidden = true; $('info').setAttribute('aria-expanded', false); });

/* ================= start ================= */

view.btcX = view.btcY = view.btcP = 0;
resize(); layout(); drawBand(); hud();
view.dist = view.fit * 2.1;
startStreams(); loadBot(); loadCaps().then(() => { layout(); hud(); });
setInterval(hud, 500); setInterval(loadBot, 60000); setInterval(() => loadCaps().then(layout), 300000);
if (document.fonts) document.fonts.load('600 78px "Saira Semi Condensed"').then(() => { bandKey = ''; drawBand(); }).catch(() => {});
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (stopStreams) stopStreams(); } else { last = performance.now(); startStreams(); loadBot(); } });
window.__market3d = { coins, M, bot, flow, view, select, pulses, quality: () => q };
requestAnimationFrame(frame);
