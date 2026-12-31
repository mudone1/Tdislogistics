// The TDIS aviation news video, drawn one frame at a time: setup(script) once,
// then draw(seconds) for every frame. The same time always gives the same
// picture, so the renderer can take its time.
const W = 1080, H = 1920;
const NAVY = "#001072", ROYAL = "#0033A2", HEAD = "#001485", SKY = "#4FBBFC", GOLD = "#F2B632", WHITE = "#FFFFFF", PALE = "#F1F8FE";
const INTRO = 3, STORY = 4, END = 4, FADE = 0.4;
const P = { x: 60, y: 330, w: 960, h: 850, r: 44 }; // the picture
const g = document.getElementById("c").getContext("2d", { willReadFrequently: true }); // drawn by the processor: the servers have no graphics card
const logo = new Image();
let S = null;

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const out = (v) => 1 - Math.pow(1 - clamp(v), 3);
const inOut = (v) => ((v = clamp(v)), v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2);
const back = (v) => ((v = clamp(v)), 1 + 2.2 * Math.pow(v - 1, 3) + 1.2 * Math.pow(v - 1, 2));
const span = (t, from, to) => clamp((t - from) / (to - from));
const at = (alpha, fn) => { g.save(); g.globalAlpha *= clamp(alpha); fn(); g.restore(); };
const font = (weight, size) => (g.font = `${weight} ${size}px Montserrat`);
function fit(lines, weight, size, width, least = 20) {
  for (let s = size; s > least; s -= 1) { font(weight, s); if (lines.every((l) => g.measureText(l).width <= width)) return s; }
  font(weight, least); return least;
}
function text(t, x, y, { weight = 700, size = 40, color = WHITE, align = "left", width = 0 } = {}) {
  if (width) size = fit([t], weight, size, width); else font(weight, size);
  g.textAlign = align; g.textBaseline = "alphabetic"; g.fillStyle = color; g.fillText(t, x, y);
  return size;
}
const box = (x, y, w, h, r, color) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = color; g.fill(); };
const disc = (x, y, r, color) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = color; g.fill(); };
function fade(x0, y0, x1, y1, ...stops) { const f = g.createLinearGradient(x0, y0, x1, y1); stops.forEach((c, i) => f.addColorStop(i / (stops.length - 1), c)); return f; }

// ---- Things drawn in several pictures ----

/** An airliner seen from above, nose to the right; no airline's colours. */
function plane(x, y, size, angle = 0, color = WHITE) {
  if (S.grave) return; // no flying plane anywhere in a video that tells of a crash or deaths
  g.save(); g.translate(x, y); g.rotate(angle); g.scale(size / 100, size / 100); g.fillStyle = color;
  const half = new Path2D("M50 0 C47 -4 40 -5 32 -5 L16 -5 L-8 -46 L-18 -46 L-6 -5 L-32 -4.4 L-42 -18 L-49 -18 L-44 0 Z");
  g.fill(half); g.scale(1, -1); g.fill(half); g.restore();
}
function cloud(x, y, s, alpha) {
  at(alpha, () => { g.fillStyle = WHITE; g.beginPath(); for (const [dx, dy, r] of [[-62, 6, 30], [-22, -16, 42], [28, -8, 36], [66, 10, 25]]) { g.moveTo(x + (dx + r) * s, y + dy * s); g.arc(x + dx * s, y + dy * s, r * s, 0, 7); } g.roundRect(x - 92 * s, y + 6 * s, 183 * s, 30 * s, 15 * s); g.fill("nonzero"); });
}
function skyBack(t, still = false) {
  g.fillStyle = fade(0, 0, 0, P.h, ROYAL, "#1E78D6", SKY); g.fillRect(0, 0, P.w, P.h);
  disc(P.w * 0.8, 170, 210, "rgba(255,255,255,.07)"); disc(P.w * 0.8, 170, 135, "rgba(255,255,255,.10)"); disc(P.w * 0.8, 170, 74, GOLD);
  const go = still ? 0 : t;
  [[120, 300, 1.05, 0.55, 16], [560, 480, 1.5, 0.75, 26], [30, 640, 1.9, 0.9, 36], [780, 735, 2.3, 0.95, 46]].forEach(([x, y, s, a, v]) => cloud(((x + go * v + 250) % (P.w + 500)) - 250, y, s, a));
}
const navyBack = () => { g.fillStyle = fade(0, 0, P.w, P.h, NAVY, "#00218A", ROYAL); g.fillRect(0, 0, P.w, P.h); };
function trail(x0, y0, x1, y1) { if (S.grave) return; g.lineWidth = 7; g.lineCap = "round"; g.strokeStyle = fade(x0, y0, x1, y1, "rgba(255,255,255,0)", "rgba(255,255,255,.75)"); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); }
/** A point on the curve between two places, and its direction. */
function arc(a, b, k, lift) {
  const c = { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - lift };
  const q = (n) => (1 - k) * (1 - k) * a[n] + 2 * (1 - k) * k * c[n] + k * k * b[n];
  const d = (n) => 2 * (1 - k) * (c[n] - a[n]) + 2 * k * (b[n] - c[n]);
  return { x: q("x"), y: q("y"), angle: Math.atan2(d("y"), d("x")) };
}
function curve(a, b, k, lift, color, width, dash) {
  g.save(); g.beginPath(); for (let i = 0; i <= 60; i++) { const p = arc(a, b, (i / 60) * k, lift); i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y); }
  g.strokeStyle = color; g.lineWidth = width; g.lineCap = "round"; if (dash) g.setLineDash(dash); g.stroke(); g.restore();
}

// Nigeria with true coordinates: longitude shortened by the latitude (9 degrees north).
const box4 = NIGERIA.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [99, 99, -99, -99]);
const K = Math.cos((9 * Math.PI) / 180);
const SCALE = Math.min(860 / ((box4[2] - box4[0]) * K), 700 / (box4[3] - box4[1]));
const onMap = (lon, lat) => ({ x: P.w / 2 + (lon - (box4[0] + box4[2]) / 2) * K * SCALE, y: P.h / 2 + 10 - (lat - (box4[1] + box4[3]) / 2) * SCALE });
function map(t) {
  navyBack();
  g.save(); g.beginPath(); NIGERIA.forEach(([x, y], i) => { const p = onMap(x, y); i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y); }); g.closePath();
  at(out(t / 0.7), () => { g.fillStyle = fade(0, 100, 0, 760, "#2B84DC", "#1B62C4"); g.fill(); g.lineJoin = "round"; g.lineWidth = 5; g.strokeStyle = SKY; g.stroke(); });
  g.restore();
}
function pin(p, name, k, side) {
  if (k <= 0) return;
  const drop = (1 - back(k)) * -90;
  at(k * 3, () => {
    disc(p.x, p.y, 9, WHITE);
    g.save(); g.translate(p.x, p.y + drop); g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(-10, -26, -34, -38, -34, -66); g.arc(0, -66, 34, Math.PI, 0); g.bezierCurveTo(34, -38, 10, -26, 0, 0); g.fillStyle = GOLD; g.fill(); disc(0, -66, 13, NAVY); g.restore();
    font(800, 42); const w = g.measureText(name).width + 48;
    const x = clamp(p.x - w / 2, 24, P.w - w - 24), y = side === "up" ? p.y - 188 : p.y + 24;
    box(x, y, w, 68, 34, WHITE); text(name, x + w / 2, y + 48, { weight: 800, size: 42, color: NAVY, align: "center" });
  });
}

// ---- The pictures: t runs from 0 to 4 seconds ----

const FLAPS = " ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
function flaps(word, y, t, start, w, h, color) {
  const n = word.length, gap = 10, x0 = (P.w - n * (w + gap) + gap) / 2;
  Array.from(word).forEach((ch, i) => {
    const x = x0 + i * (w + gap), stop = start + 0.35 + i * 0.09, turning = t < stop;
    const shown = turning ? FLAPS[(Math.floor(t * 22) + i * 7) % FLAPS.length] : ch;
    box(x, y, w, h, 12, "#0B1B4F"); box(x, y, w, h / 2, 12, "#14286B");
    text(shown, x + w / 2, y + h / 2 + Math.min(h * 0.62, w * 0.98) * 0.36, { weight: 800, size: Math.min(h * 0.62, w * 0.98), color, align: "center" });
    g.fillStyle = "rgba(0,0,0,.45)"; g.fillRect(x, y + h / 2 - 2, w, 4);
  });
}

const DRAW = {
  plain_sky(v, t) {
    if (S.grave) return DRAW.plain_navy();
    skyBack(t);
    const k = t / STORY, x = -80 + k * (P.w + 40), y = 470 - k * 210, a = -0.2;
    trail(x - 420, y + 85, x - 60, y + 12); plane(x, y, 230, a);
  },
  plain_navy() { navyBack(); g.fillStyle = "rgba(255,255,255,.14)"; g.fillRect(P.w / 2 - 90, P.h / 2 - 2, 180, 4); },
  route_map(v, t) {
    map(t);
    const a = onMap(v.from.lon, v.from.lat), b = onMap(v.to.lon, v.to.lat);
    const lift = 60 + Math.hypot(a.x - b.x, a.y - b.y) * 0.22, k = inOut(span(t, 0.9, 2.9));
    pin(a, v.from.name, span(t, 0.3, 0.8), a.y <= b.y ? "up" : "down"); pin(b, v.to.name, span(t, 0.55, 1.05), a.y <= b.y ? "down" : "up");
    curve(a, b, 1, lift, "rgba(255,255,255,.35)", 5, [2, 16]); if (k > 0) { curve(a, b, k, lift, WHITE, 7); const p = arc(a, b, k * 0.8, lift); at(span(t, 0.9, 1.1), () => plane(p.x, p.y, 96, p.angle)); }
  },
  location_pin(v, t) {
    map(t);
    const p = onMap(v.at.lon, v.at.lat);
    for (const d of [0, 0.7]) { const k = ((Math.max(0, t - 0.7) + d) % 1.4) / 1.4; if (t > 0.7) at((1 - k) * 0.7, () => { g.beginPath(); g.arc(p.x, p.y, 14 + k * 120, 0, 7); g.lineWidth = 6; g.strokeStyle = GOLD; g.stroke(); }); }
    pin(p, v.at.name, span(t, 0.35, 0.85), "down");
  },
  big_number(v, t) {
    navyBack();
    at(0.16, () => { g.lineWidth = 3; g.strokeStyle = SKY; for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(P.w / 2, P.h / 2 - 20, 210 + i * 80 + t * 14, 0, 7); g.stroke(); } });
    const k = back(span(t, 0.15, 0.8)), size = fit([v.value], 800, 270, 840);
    at(span(t, 0.15, 0.4), () => { g.save(); g.translate(P.w / 2, P.h / 2 + 40); g.scale(0.6 + 0.4 * k, 0.6 + 0.4 * k); text(v.value, 0, 0, { weight: 800, size, color: GOLD, align: "center" }); g.restore(); });
    at(span(t, 0.7, 1.1), () => { box(P.w / 2 - 60, P.h / 2 + 100, 120 * out(span(t, 0.7, 1.2)), 8, 4, SKY); text(v.label, P.w / 2, P.h / 2 + 190, { weight: 700, size: 52, align: "center", width: 840 }); });
  },
  flap_board(v, t) {
    navyBack(); box(50, 170, P.w - 100, 510, 34, "#040B2C"); disc(100, 220, 9, GOLD); disc(130, 220, 9, "rgba(255,255,255,.25)");
    const row = (word, y, start, h, color) => { const w = Math.min(96, (P.w - 170) / word.length - 10); flaps(word, y, t, start, w, h, color); };
    row(v.subject.toUpperCase(), 270, 0.1, 140, WHITE); row(v.word, 460, 0.5, 160, GOLD);
  },
  new_airline(v, t) {
    skyBack(t);
    const k = out(span(t, 0.1, 3.6)), x = 60 + k * 640, y = 640 - k * 400; trail(x - 330, y + 206, x - 60, y + 38); plane(x, y, 250, -0.56);
    at(span(t, 0.5, 0.9), () => { const s = fit([v.name], 800, 92, 780); const w = Math.max(400, g.measureText(v.name).width + 110); box((P.w - w) / 2, 560, w, 200, 36, NAVY); text("NEW AIRLINE", P.w / 2, 624, { weight: 700, size: 34, color: GOLD, align: "center" }); text(v.name, P.w / 2, 624 + 20 + s * 0.85, { weight: 800, size: s, align: "center" }); });
  },
  phone_scan(v, t) {
    navyBack(); const rise = (1 - out(t / 0.7)) * 260, x = P.w / 2 - 165, y = 70 + rise;
    box(x - 12, y - 12, 354, 614, 58, SKY); box(x, y, 330, 590, 48, WHITE); box(x + 115, y + 20, 100, 16, 8, NAVY);
    const cell = 22, qx = x + 55, qy = y + 130;
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) { const corner = (r < 3 && c < 3) || (r < 3 && c > 6) || (r > 6 && c < 3); const ring = corner && !((r === 1 || r === 8) && (c === 1 || c === 8)); if (corner ? ring : (r * 7 + c * 13 + r * c) % 5 < 2) { g.fillStyle = NAVY; g.fillRect(qx + c * cell, qy + r * cell, cell - 1, cell - 1); } }
    const sy = qy - 14 + ((1 - Math.cos(t * 2.6)) / 2) * 248; g.fillStyle = fade(0, sy - 46, 0, sy, "rgba(79,187,252,0)", "rgba(79,187,252,.55)"); g.fillRect(x + 28, sy - 46, 274, 46); g.fillStyle = GOLD; g.fillRect(x + 28, sy, 274, 6);
    const done = back(span(t, 2.3, 2.8)); if (done > 0) { g.save(); g.translate(P.w / 2, y + 465); g.scale(done, done); disc(0, 0, 52, ROYAL); g.strokeStyle = WHITE; g.lineWidth = 12; g.lineCap = g.lineJoin = "round"; g.beginPath(); g.moveTo(-22, 2); g.lineTo(-6, 19); g.lineTo(24, -16); g.stroke(); g.restore(); }
    at(span(t, 0.6, 1), () => text(v.label, P.w / 2, 780, { weight: 800, size: 62, align: "center", width: 860 }));
  },
  airport_codes(v, t) {
    navyBack(); const a = { x: 215, y: 420 }, b = { x: P.w - 215, y: 420 }, k = inOut(span(t, 0.7, 2.8));
    curve(a, b, 1, 260, "rgba(255,255,255,.35)", 5, [2, 16]); if (k > 0) { curve(a, b, k, 260, SKY, 7); const p = arc(a, b, k * 0.9, 260); at(span(t, 0.7, 0.9), () => plane(p.x, p.y, 120, p.angle)); }
    [[a, v.from, 0.1], [b, v.to, 0.35]].forEach(([p, c, s]) => at(span(t, s, s + 0.35), () => { disc(p.x, p.y, 13, GOLD); const up = (1 - out(span(t, s, s + 0.5))) * 50; text(c.code, p.x, p.y + 180 + up, { weight: 800, size: 160, align: "center", width: 390 }); text(c.name, p.x, p.y + 255 + up, { weight: 700, size: 46, color: SKY, align: "center", width: 390 }); }));
  },
  dial(v, t) {
    navyBack(); const x = P.w / 2, y = P.h / 2, r = 290, k = inOut(span(t, 0.2, 2.6));
    g.lineWidth = 40; g.lineCap = "round"; g.strokeStyle = "rgba(255,255,255,.14)"; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke();
    for (let i = 0; i < 60; i++) { const a = (i / 60) * Math.PI * 2, l = i % 5 ? 12 : 26; g.lineWidth = i % 5 ? 4 : 7; g.strokeStyle = "rgba(255,255,255,.4)"; g.beginPath(); g.moveTo(x + Math.cos(a) * (r - 40), y + Math.sin(a) * (r - 40)); g.lineTo(x + Math.cos(a) * (r - 40 - l), y + Math.sin(a) * (r - 40 - l)); g.stroke(); }
    if (k > 0.002) { g.lineWidth = 40; g.strokeStyle = GOLD; g.beginPath(); g.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k); g.stroke(); }
    at(span(t, 0.2, 0.6), () => { text(v.value, x, y + 60, { weight: 800, size: 210, align: "center", width: 380 }); text(v.unit, x, y + 135, { weight: 700, size: 58, color: SKY, align: "center" }); });
  },
};

// ---- The screens ----

function drawLogo(cx, cy, w, alpha = 1) { const h = (w * logo.height) / logo.width; at(alpha, () => g.drawImage(logo, cx - w / 2, cy - h / 2, w, h)); }
const paper = () => { g.fillStyle = fade(0, 0, 0, H, WHITE, WHITE, PALE); g.fillRect(0, 0, W, H); };

function header(i, t) {
  drawLogo(60 + 105, 130, 210);
  text("Aviation news check", 310, 122, { weight: 800, size: 58, color: NAVY, width: 710 }); text(S.date, 312, 176, { weight: 500, size: 36, color: ROYAL });
  const n = S.stories.length, gap = 12, w = (960 - gap * (n - 1)) / n;
  for (let s = 0; s < n; s++) { const x = 60 + s * (w + gap); box(x, 246, w, 12, 6, "#D6E6F6"); const k = s < i ? 1 : s === i ? clamp(t / STORY) : 0; if (k > 0) box(x, 246, Math.max(12, w * k), 12, 6, s === i && !S.grave ? GOLD : ROYAL); }
}

function story(i, t) {
  const s = S.stories[i];
  g.save(); g.beginPath(); g.roundRect(P.x, P.y, P.w, P.h, P.r); g.clip(); g.translate(P.x, P.y); g.save(); (DRAW[s.visual.type] ?? DRAW[S.grave ? "plain_navy" : "plain_sky"])(s.visual, t); g.restore(); g.restore();
  const rise = (from) => (1 - out(span(t, from, from + 0.55))) * 44;
  const size = fit(s.headline, 800, 78, 960, 40), y = 1322;
  at(span(t, 0.1, 0.45), () => s.headline.forEach((l, n) => text(l, 60, y + n * size * 1.16 + rise(0.1), { weight: 800, size, color: HEAD })));
  const below = y + (s.headline.length - 1) * size * 1.16;
  if (!S.grave) box(60, below + 42, 130 * out(span(t, 0.4, 1)), 10, 5, GOLD);
  const small = s.detail.length ? fit(s.detail, 500, 42, 960, 28) : 0;
  at(span(t, 0.35, 0.75), () => s.detail.forEach((l, n) => text(l, 60, below + 128 + n * small * 1.36 + rise(0.35), { weight: 500, size: small, color: "#1C2A5E" })));
  at(span(t, 0.55, 0.95), () => text(`Source: ${s.source}`, 60, 1790, { weight: 700, size: 34, color: ROYAL, width: 960 }));
}

function intro(t) {
  paper();
  const n = S.stories.length;
  if (!S.grave) { g.save(); g.beginPath(); g.rect(0, 1330, W, 590); g.clip(); g.fillStyle = fade(0, 1330, 0, H, PALE, SKY, "#1E78D6"); g.fillRect(0, 1330, W, 590); [[120, 1560, 1.5, 24], [640, 1680, 2.1, 38], [930, 1500, 1.1, 18]].forEach(([x, y, s, v]) => cloud(x + t * v, y, s, 0.85)); const k = inOut(t / INTRO), x = -160 + k * (W + 330), y = 1700 - k * 250; trail(x - 380, y + 88, x - 60, y + 14); plane(x, y, 250, -0.22); g.restore(); }
  const k = out(t / 0.7); drawLogo(W / 2, 560, 640 * (0.94 + 0.06 * k), k);
  at(span(t, 0.4, 0.8), () => { const up = (1 - out(span(t, 0.4, 1))) * 40; text("Aviation news check", W / 2, 940 + up, { weight: 800, size: 92, color: HEAD, align: "center", width: 940 }); });
  if (!S.grave) box(W / 2 - 80 * out(span(t, 0.7, 1.2)), 990, 160 * out(span(t, 0.7, 1.2)), 10, 5, GOLD);
  at(span(t, 0.7, 1.1), () => { text(S.date, W / 2, 1084, { weight: 700, size: 52, color: ROYAL, align: "center" }); text(n === 1 ? "1 story today" : `${n} stories today`, W / 2, 1160, { weight: 500, size: 42, color: "#1C2A5E", align: "center" }); });
}

function endCard(t) {
  paper(); const k = out(t / 0.6);
  drawLogo(W / 2, 430, 620, k);
  g.fillStyle = fade(0, 860, 0, H, NAVY, ROYAL); g.beginPath(); g.moveTo(0, 900 + (1 - k) * 300); g.quadraticCurveTo(W / 2, 760 + (1 - k) * 300, W, 900 + (1 - k) * 300); g.lineTo(W, H); g.lineTo(0, H); g.fill();
  at(span(t, 0.3, 0.7), () => text("Book with TDIS", W / 2, 1090, { weight: 800, size: 104, align: "center", width: 940 }));
  box(W / 2 - 80 * out(span(t, 0.5, 1)), 1138, 160 * out(span(t, 0.5, 1)), 10, 5, GOLD);
  [["+2348146841993", 1320, 66, 800], ["contactus@tdislogistics.com", 1440, 50, 700], ["@tdis.logistics", 1555, 50, 700]].forEach(([l, y, size, weight], i) => at(span(t, 0.6 + i * 0.2, 1 + i * 0.2), () => text(l, W / 2, y + (1 - out(span(t, 0.6 + i * 0.2, 1.2 + i * 0.2))) * 36, { weight, size, color: i ? WHITE : GOLD, align: "center", width: 940 })));
}

/** Seconds, and where the parts begin (the sound follows them). */
window.setup = async (script) => {
  S = script;
  logo.src = "assets/logo.png";
  await Promise.all([logo.decode(), ...[500, 700, 800].map((w) => document.fonts.load(`${w} 40px Montserrat`, "A\u20a6"))]);
  await document.fonts.ready;
};
window.draw = (time) => {
  const n = S.stories.length, stories = time - INTRO, i = Math.floor(stories / STORY);
  g.globalAlpha = 1;
  const total = INTRO + n * STORY + (S.grave ? 0 : END);
  if (stories < 0) intro(time);
  else if (i >= n) endCard(stories - n * STORY);
  else {
    const t = stories - i * STORY;
    paper(); header(i, t);
    if (t < FADE && i > 0) { at(1, () => story(i - 1, STORY + t)); g.save(); g.globalAlpha = inOut(t / FADE); g.fillStyle = WHITE; g.fillRect(0, 290, W, H); story(i, t); g.restore(); } else story(i, t);
  }
  // Soft changes into the stories and the end card, and out at the end.
  const near = Math.min(Math.abs(time - INTRO), S.grave ? 9 : Math.abs(time - INTRO - n * STORY));
  const veil = Math.max(1 - near / 0.22, S.grave ? (time - total + 0.6) / 0.6 : (time - total + 0.25) / 0.25);
  if (veil > 0) at(veil, () => { g.fillStyle = WHITE; g.fillRect(0, 0, W, H); });
};
