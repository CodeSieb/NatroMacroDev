'use strict';
/* Natro Macro web dashboard. Talks to submacros/Dashboard.ps1 on this PC. */

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const DAY = 86400;
const KEEP_DAYS = 14;

const FIELDS = ['Blue Flower', 'Bamboo', 'Cactus', 'Clover', 'Coconut', 'Dandelion', 'Mountain Top', 'Mushroom', 'Pepper', 'Pine Tree', 'Pineapple', 'Pumpkin', 'Rose', 'Spider', 'Strawberry', 'Stump', 'Sunflower'];
const NECTARS = ['comforting', 'motivating', 'satisfying', 'refreshing', 'invigorating'];
const BUFF_NAMES = {
	haste: 'Haste', melody: 'Melody', redboost: 'Red Boost', blueboost: 'Blue Boost', whiteboost: 'White Boost', focus: 'Focus',
	bombcombo: 'Bomb Combo', balloonaura: 'Balloon Aura', clock: 'Wealth Clock', jbshare: 'Jelly Bean Sharing', babylove: 'Baby Love',
	inspire: 'Inspire', bear: 'Bear Morph', pollenmark: 'Pollen Mark', honeymark: 'Honey Mark', festivemark: 'Festive Mark',
	popstar: 'Pop Star', comforting: 'Comforting', motivating: 'Motivating', satisfying: 'Satisfying', refreshing: 'Refreshing',
	invigorating: 'Invigorating', blessing: 'Blessing', bloat: 'Bloat', guiding: 'Guiding Star', mondo: 'Mondo', reindeerfetch: 'Reindeer Fetch',
	tideblessing: 'Tide Blessing'
};
const SPLIT = [
	{ key: 'gather', label: 'Gathering', color: 'var(--s-gather)' },
	{ key: 'convert', label: 'Converting', color: 'var(--s-convert)' },
	{ key: 'travel', label: 'Traveling', color: 'var(--s-travel)' },
	{ key: 'other', label: 'Other tasks', color: 'var(--s-other)' }
];

const store = {
	now: Math.floor(Date.now() / 1000),
	alive: false,
	live: null,
	online: false,
	config: {},
	header: [],
	samples: [],   // {t, s, h, bp, b:{}}
	events: [],    // {t, state, obj}
	lastSample: 0,
	lastEvent: 0,
	anRange: 7,
	grHours: 12,
	page: 'overview'
};

/* ---------- formatting ---------- */
function fmtNum(n, digits = 3) {
	if (n === null || n === undefined || !isFinite(n)) return '–';
	const units = ['', 'K', 'M', 'B', 'T', 'Qd', 'Qi', 'Sx'];
	let i = 0, v = Math.abs(n);
	while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
	const s = v >= 100 ? v.toFixed(0) : v.toPrecision(digits).replace(/\.0+$|(\.\d*?)0+$/, '$1');
	return (n < 0 ? '-' : '') + s + units[i];
}
function fmtDur(sec) {
	sec = Math.max(0, Math.round(sec || 0));
	const d = Math.floor(sec / DAY), h = Math.floor(sec % DAY / 3600), m = Math.floor(sec % 3600 / 60);
	if (d) return `${d}d ${h}h`;
	if (h) return `${h}h ${m}m`;
	if (m) return `${m}m`;
	return `${sec}s`;
}
const pad = (n) => String(n).padStart(2, '0');
function fmtClock(t) { const d = new Date(t * 1000); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function fmtDayClock(t) {
	const d = new Date(t * 1000), today = new Date();
	const day = d.toDateString() === today.toDateString() ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' ';
	return day + `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fmtPct(x) { return isFinite(x) ? `${Math.round(x * 100)}%` : '–'; }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function prettyPlanter(name) {
	return String(name || '').replace(/Planter$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^Heat Treated$/, 'Heat-Treated').trim() || 'Unknown';
}

/* ---------- api ---------- */
async function api(path, opts = {}) {
	const res = await fetch(path, { cache: 'no-store', ...opts, headers: { 'X-Natro': '1', ...(opts.headers || {}) } });
	if (!res.ok) throw new Error(`${res.status}`);
	return res;
}

async function sendAction(action, btn) {
	const msg = $('#ctlMsg');
	try {
		if (btn) btn.disabled = true;
		await api('/api/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
		const words = { start: 'Start sent', pause: 'Pause / resume sent', stop: 'Stop sent', rejoin: 'Rejoin sent', screenshot: 'Taking a screenshot…', update: 'Update started, Natro will restart' };
		toast(words[action] || 'Sent');
		if (action === 'screenshot') loadScreenshot();
		setTimeout(loadLive, 1200);
	} catch (e) {
		toast('Could not reach the macro. Is Natro open?');
	} finally {
		if (btn) setTimeout(() => { btn.disabled = false; renderLive(); }, 1500);
	}
	function toast(text) { if (msg) msg.textContent = `${fmtClock(Date.now() / 1000)}  ${text}`; }
}

function loadScreenshot() {
	let tries = 0;
	const shot = $('#shot');
	const attempt = () => {
		const img = new Image();
		img.alt = 'Screenshot of Roblox';
		img.onload = () => { shot.replaceChildren(img); };
		img.onerror = () => { if (++tries < 4) setTimeout(attempt, 1500); };
		img.src = `/api/screenshot?ts=${Date.now()}`;
	};
	setTimeout(attempt, 1500);
}

async function loadLive() {
	try {
		const data = await (await api('/api/live')).json();
		store.now = data.now;
		store.alive = data.alive;
		store.battery = data.battery || null;
		store.pc = data.pc || null;
		store.live = data.live;
		store.online = true;
	} catch (e) {
		store.online = false;
	}
	renderLive();
}

async function loadConfig() {
	try { store.config = await (await api('/api/config')).json(); } catch (e) { /* keep old */ }
	if (store.page === 'overview') { renderOverviewSlow(); resumeQuestFields(); }
	if (store.page === 'analytics') renderAnalytics();
	if (store.page === 'planters') renderPlanters();
}

async function loadHistory() {
	const now = Math.floor(Date.now() / 1000), oldest = now - KEEP_DAYS * DAY;
	try {
		const [csv, tsv] = await Promise.all([
			api(`/api/samples?since=${store.lastSample ? store.lastSample + 1 : oldest}`).then((r) => r.text()),
			api(`/api/events?since=${store.lastEvent ? store.lastEvent + 1 : oldest}`).then((r) => r.text())
		]);
		parseSamples(csv);
		parseEvents(tsv);
		store.samples = store.samples.filter((s) => s.t >= oldest);
		store.events = store.events.filter((e) => e.t >= oldest);
	} catch (e) { /* offline, keep old */ }
	renderPage();
}

function parseSamples(csv) {
	const lines = csv.split('\n');
	if (!lines.length || !lines[0].startsWith('time,')) return;
	const header = lines[0].trim().split(',');
	store.header = header;
	for (let i = 1; i < lines.length; i++) {
		const c = lines[i].trim().split(',');
		if (c.length < 4) continue;
		const t = +c[0];
		if (!(t > store.lastSample)) continue;
		const b = {};
		for (let j = 4; j < header.length; j++) if (c[j] !== '' && c[j] !== undefined) b[header[j]] = +c[j];
		store.samples.push({ t, s: +c[1], h: c[2] ? +c[2] : null, bp: c[3] !== '' ? +c[3] : null, b });
		store.lastSample = t;
	}
}

function parseEvents(tsv) {
	for (const line of tsv.split('\n')) {
		const c = line.replace(/\r$/, '').split('\t');
		if (c.length < 3) continue;
		const t = +c[0];
		if (!(t >= store.lastEvent) || !t) continue;
		store.events.push({ t, state: c[1], obj: c[2] });
		store.lastEvent = t;
	}
	// the server returns lines with time > lastEvent, equal times can repeat at the boundary
	const seen = new Set();
	store.events = store.events.filter((e) => { const k = `${e.t}|${e.state}|${e.obj}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

/* ---------- derived data ---------- */

// honey gained between valid OCR readings, within one session; misreads are skipped
function honeyGains(from, to) {
	const gains = [], readings = [];
	let session = null, prev = null, pending = null;
	for (const s of store.samples) {
		if (s.s !== session) { session = s.s; prev = null; pending = null; }
		if (s.h === null || !(s.h > 0)) continue;
		let accepted = false;
		if (prev === null) { prev = s.h; accepted = true; }
		else if (s.h >= prev * 0.5 && s.h <= prev * 3) {
			if (s.h > prev && s.t >= from && s.t <= to) gains.push({ t: s.t, d: s.h - prev, s: s.s });
			prev = s.h; pending = null; accepted = true;
		} else if (pending && s.h >= pending.h * 0.8 && s.h <= pending.h * 1.25) {
			// three readings in a row agree: honey really jumped (e.g. honey was spent), not an OCR misread
			if (++pending.n >= 3) { prev = s.h; pending = null; accepted = true; }
		} else pending = { h: s.h, n: 1 };
		if (accepted && s.t >= from && s.t <= to) readings.push([s.t, s.h]);
	}
	return { gains, readings };
}

function samplesIn(from, to) { return store.samples.filter((s) => s.t >= from && s.t <= to); }

function categorize(e) {
	switch (e.state) {
		case 'Gathering': return e.obj.startsWith('Ended') ? 'other' : 'gather';
		case 'Converting': return /Refreshed|Emptied/.test(e.obj) ? 'other' : 'convert';
		case 'Traveling': return 'travel';
		case 'End': case 'Paused': case 'Startup': case 'GUI': case 'Dashboard': return null;
		default: return 'other';
	}
}
function fieldOf(obj) {
	let best = null;
	for (const f of FIELDS) if (obj.includes(f) && (!best || f.length > best.length)) best = f;
	return best;
}

// walks the status log and gives time per activity, per field and per hour
function activity(from, to) {
	const ev = store.events;
	const split = { gather: 0, convert: 0, travel: 0, other: 0 };
	const fields = {};
	const hourFields = {};
	const running = store.live && store.alive && store.live.macroState > 0;
	for (let i = 0; i < ev.length; i++) {
		const e = ev[i];
		const cat = categorize(e);
		if (!cat) continue;
		const next = i + 1 < ev.length ? ev[i + 1].t : (running ? store.now : e.t);
		const a = Math.max(e.t, from), b = Math.min(next, to, e.t + 3 * 3600);
		if (b <= a) continue;
		split[cat] += b - a;
		if (cat === 'gather') {
			const f = fieldOf(e.obj);
			if (f) {
				fields[f] = (fields[f] || 0) + b - a;
				const h = Math.floor(a / 3600) * 3600;
				(hourFields[h] ||= {})[f] = (hourFields[h][f] || 0) + b - a;
			}
		}
	}
	return { split, fields, hourFields };
}

function countEvents(from, to) {
	const out = { planterType: {}, planterField: {}, counts: {} };
	const add = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
	for (const e of store.events) {
		if (e.t < from || e.t > to) continue;
		if (e.state === 'Collecting') {
			const m = /^(\S+Planter|PlanterOfPlenty)\s*\((.+)\)/.exec(e.obj);
			if (m) { add(out.planterType, prettyPlanter(m[1])); add(out.planterField, m[2]); add(out.counts, 'Planter harvests'); }
		} else if (e.state === 'Defeated') add(out.counts, `Defeated: ${e.obj.split(' - ')[0]}`);
		else if (e.state === 'Completed' && /Vicious Bee/.test(e.obj)) add(out.counts, 'Vicious Bees killed');
		else if (e.state === 'You Died') add(out.counts, 'Deaths');
		else if (e.state === 'Disconnected') add(out.counts, 'Disconnects');
		else if (e.state === 'Collected') add(out.counts, 'Items collected');
		else if (e.state === 'Obtained' && /Amulet/.test(e.obj)) add(out.counts, 'Amulets obtained');
	}
	return out;
}

function sessionsIn(from, to) {
	const ids = new Set(), mins = {};
	for (const s of store.samples) if (s.t >= from && s.t <= to) { ids.add(s.s); mins[s.s] = (mins[s.s] || 0) + 1; }
	return { count: ids.size, activeSec: Object.values(mins).reduce((a, b) => a + b, 0) * 60 };
}

function hourly(from, to) {
	const start = Math.floor(from / 3600) * 3600, buckets = [];
	for (let t = start; t < to; t += 3600) buckets.push({ t, v: 0, mins: 0 });
	const idx = (t) => Math.floor((t - start) / 3600);
	for (const g of honeyGains(from, to).gains) { const b = buckets[idx(g.t - 1)]; if (b) b.v += g.d; }
	for (const s of samplesIn(from, to)) { const b = buckets[idx(s.t - 1)]; if (b) b.mins++; }
	return buckets;
}

/* ---------- charts (SVG) ---------- */
const NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs = {}, parent) {
	const el = document.createElementNS(NS, tag);
	for (const k in attrs) el.setAttribute(k, attrs[k]);
	if (parent) parent.appendChild(el);
	return el;
}
const tip = () => $('#tip');
function showTip(evt, html) {
	const t = tip();
	t.innerHTML = html;
	t.hidden = false;
	const r = t.getBoundingClientRect();
	let x = evt.clientX + 14, y = evt.clientY - r.height - 10;
	if (x + r.width > innerWidth - 8) x = evt.clientX - r.width - 14;
	if (y < 8) y = evt.clientY + 16;
	t.style.left = `${x}px`; t.style.top = `${y}px`;
}
function hideTip() { tip().hidden = true; }

function niceTicks(min, max, count = 4) {
	if (max <= min) max = min + 1;
	const step0 = (max - min) / count, mag = Math.pow(10, Math.floor(Math.log10(step0)));
	const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) || step0;
	const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step, ticks = [];
	for (let v = lo; v <= hi + step / 2; v += step) ticks.push(v);
	return ticks;
}
function timeTicks(from, to, width) {
	const span = to - from, want = Math.max(2, Math.floor(width / 90));
	const steps = [300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, DAY, 2 * DAY];
	const step = steps.find((s) => span / s <= want) || 2 * DAY;
	const off = new Date().getTimezoneOffset() * 60;
	const out = [];
	for (let t = Math.ceil((from - off) / step) * step + off; t <= to; t += step) out.push(t);
	return { ticks: out, fmt: step >= DAY ? (t) => new Date(t * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : fmtClock };
}
function empty(el, text) { el.innerHTML = `<div class="empty">${esc(text)}</div>`; }

function frame(el, yMin, yMax, from, to, yFmt) {
	el.innerHTML = '';
	const W = el.clientWidth || 600, H = el.clientHeight || 220, m = { l: 52, r: 14, t: 12, b: 26 };
	const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' }, el);
	const defs = svgEl('defs', {}, svg);
	const ticks = niceTicks(yMin, yMax, H < 180 ? 3 : 4);
	const y0 = ticks[0], y1 = ticks[ticks.length - 1];
	const x = (t) => m.l + (t - from) / (to - from || 1) * (W - m.l - m.r);
	const y = (v) => H - m.b - (v - y0) / (y1 - y0 || 1) * (H - m.t - m.b);
	for (const v of ticks) {
		svgEl('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: v === y0 ? 'baseline' : 'gridline' }, svg);
		svgEl('text', { x: m.l - 8, y: y(v) + 4, 'text-anchor': 'end' }, svg).textContent = yFmt(v);
	}
	const tt = timeTicks(from, to, W - m.l - m.r);
	for (const t of tt.ticks) {
		if (x(t) < m.l + 14 || x(t) > W - m.r - 14) continue;
		svgEl('line', { x1: x(t), x2: x(t), y1: H - m.b, y2: H - m.b + 4, class: 'baseline' }, svg);
		svgEl('text', { x: x(t), y: H - 7, 'text-anchor': 'middle' }, svg).textContent = tt.fmt(t);
	}
	return { svg, defs, W, H, m, x, y, y0, y1 };
}

let gradId = 0;
// vertical fade from the series color to transparent, like the areas in Natro's hourly report
function fadeGradient(defs, color, top = 0.38, bottom = 0.02) {
	const id = `fade${++gradId}`;
	const g = svgEl('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
	svgEl('stop', { offset: '0', style: `stop-color:${color};stop-opacity:${top}` }, g);
	svgEl('stop', { offset: '1', style: `stop-color:${color};stop-opacity:${bottom}` }, g);
	return `url(#${id})`;
}

// smooth curve through the points that never overshoots (monotone cubic), so a flat stretch stays flat
function smoothPath(p, move = true) {
	if (p.length < 3) return p.map((q, i) => `${i || !move ? 'L' : 'M'}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join('');
	const n = p.length, d = [], s = [];
	for (let i = 0; i < n - 1; i++) { const dx = p[i + 1][0] - p[i][0]; d.push(dx); s.push(dx ? (p[i + 1][1] - p[i][1]) / dx : 0); }
	const m = [s[0]];
	for (let i = 1; i < n - 1; i++) m.push(s[i - 1] * s[i] <= 0 ? 0 : 3 * (d[i - 1] + d[i]) / ((2 * d[i] + d[i - 1]) / s[i - 1] + (d[i] + 2 * d[i - 1]) / s[i]));
	m.push(s[n - 2]);
	let out = `${move ? 'M' : 'L'}${p[0][0].toFixed(1)},${p[0][1].toFixed(1)}`;
	for (let i = 0; i < n - 1; i++) {
		const h = d[i] / 3;
		out += `C${(p[i][0] + h).toFixed(1)},${(p[i][1] + m[i] * h).toFixed(1)} ${(p[i + 1][0] - h).toFixed(1)},${(p[i + 1][1] - m[i + 1] * h).toFixed(1)} ${p[i + 1][0].toFixed(1)},${p[i + 1][1].toFixed(1)}`;
	}
	return out;
}

// groups readings into one bucket per few pixels (average, lowest, highest, last) and splits at gaps
function bucketize(points, from, to, n, gap) {
	const size = (to - from) / n, map = new Map();
	// readings that are always far apart (sparse data) still make a line; only a pause much longer than usual breaks it
	const diffs = [];
	for (let i = 1; i < points.length; i++) if (points[i][0] >= from && points[i][0] <= to) diffs.push(points[i][0] - points[i - 1][0]);
	if (diffs.length) { diffs.sort((a, b) => a - b); gap = Math.max(gap, diffs[Math.floor(diffs.length / 2)] * 3); }
	for (const [t, v] of points) {
		if (t < from || t > to) continue;
		const i = Math.min(n - 1, Math.floor((t - from) / size));
		let b = map.get(i);
		if (!b) map.set(i, b = { i, t0: t, t1: t, sum: 0, n: 0, min: v, max: v, last: v });
		b.sum += v; b.n++; b.min = Math.min(b.min, v); b.max = Math.max(b.max, v); b.last = v; b.t1 = t;
	}
	const list = [...map.values()].sort((a, b) => a.i - b.i);
	const segs = [];
	let cur = [];
	for (const b of list) {
		b.avg = b.sum / b.n;
		b.t = (b.t0 + b.t1) / 2;
		if (cur.length && b.t0 - cur[cur.length - 1].t1 > gap) { segs.push(cur); cur = []; }
		cur.push(b);
	}
	if (cur.length) segs.push(cur);
	return segs;
}

// smooth line with a faded area over time; dense data is averaged per few pixels with a light low-high band
function lineChart(el, points, { color = 'var(--line)', area = true, yFmt = fmtNum, from, to, zero = false, max = null, gap = 600, label = '', agg = 'avg', band = false } = {}) {
	if (!points.length) return empty(el, 'No data in this range yet.');
	const W = el.clientWidth || 600;
	const segs = bucketize(points, from, to, Math.max(20, Math.floor((W - 66) / (band ? 8 : 4))), gap);
	if (!segs.length) return empty(el, 'No data in this range yet.');
	const val = (b) => agg === 'last' ? b.last : b.avg;
	const all = segs.flat();
	let lo = Math.min(...all.map((b) => band ? b.min : val(b))), hi = Math.max(...all.map((b) => band ? b.max : val(b)));
	if (zero) lo = 0;
	if (hi === lo) { hi = hi + Math.max(1, Math.abs(hi) * 0.05); lo = zero ? 0 : lo - Math.max(1, Math.abs(lo) * 0.05); }
	else if (max === null) { const pad = (hi - lo) * 0.08; hi += pad; if (!zero) lo -= pad; }
	if (max !== null) hi = Math.max(hi, max);
	const f = frame(el, lo, hi, from, to, yFmt);
	const fill = fadeGradient(f.defs, color);
	const base = f.y(f.y0);
	const sparse = all.length <= 30;
	for (const s of segs) {
		const pts = s.map((b) => [f.x(b.t), f.y(val(b))]);
		if (band && s.length > 1) {
			const top = s.map((b) => [f.x(b.t), f.y(b.max)]), bot = s.map((b) => [f.x(b.t), f.y(b.min)]).reverse();
			svgEl('path', { d: `${smoothPath(top)}${smoothPath(bot, false)}Z`, fill: color, 'fill-opacity': 0.12, stroke: 'none' }, f.svg);
		}
		if (s.length === 1) { svgEl('circle', { cx: pts[0][0], cy: pts[0][1], r: 3.5, fill: color }, f.svg); continue; }
		const d = smoothPath(pts);
		if (area) svgEl('path', { d: `${d}L${pts[pts.length - 1][0].toFixed(1)},${base}L${pts[0][0].toFixed(1)},${base}Z`, fill, stroke: 'none' }, f.svg);
		svgEl('path', { d, fill: 'none', stroke: color, 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, f.svg);
		if (sparse) for (const q of pts) svgEl('circle', { cx: q[0], cy: q[1], r: 3, fill: color, stroke: 'var(--surface)', 'stroke-width': 1.5 }, f.svg);
	}
	// newest value: dot with a halo and its value
	const lastB = all[all.length - 1], lx = f.x(lastB.t), ly = f.y(val(lastB));
	svgEl('circle', { cx: lx, cy: ly, r: 7, fill: color, 'fill-opacity': 0.2 }, f.svg);
	svgEl('circle', { cx: lx, cy: ly, r: 3.5, fill: color, stroke: 'var(--surface)', 'stroke-width': 1.5 }, f.svg);
	const txt = yFmt(val(lastB)), tw = txt.length * 6.6 + 12;
	const bx = Math.min(f.W - f.m.r - tw, Math.max(f.m.l, lx - tw / 2)), by = ly - 30 < f.m.t ? ly + 12 : ly - 30;
	svgEl('rect', { x: bx, y: by, width: tw, height: 18, rx: 5, fill: 'var(--surface-2)', stroke: color, 'stroke-opacity': 0.6 }, f.svg);
	svgEl('text', { x: bx + tw / 2, y: by + 13, 'text-anchor': 'middle', class: 'chart-val' }, f.svg).textContent = txt;
	// hover layer: crosshair + nearest bucket
	const cross = svgEl('line', { y1: f.m.t, y2: f.H - f.m.b, class: 'cross', visibility: 'hidden' }, f.svg);
	const dot = svgEl('circle', { r: 4.5, fill: color, stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden' }, f.svg);
	const hit = svgEl('rect', { x: f.m.l, y: 0, width: f.W - f.m.l - f.m.r, height: f.H, fill: 'transparent' }, f.svg);
	hit.addEventListener('mousemove', (evt) => {
		const r = f.svg.getBoundingClientRect(), px = (evt.clientX - r.left) * f.W / r.width;
		let best = all[0];
		for (const b of all) if (Math.abs(f.x(b.t) - px) < Math.abs(f.x(best.t) - px)) best = b;
		cross.setAttribute('x1', f.x(best.t)); cross.setAttribute('x2', f.x(best.t)); cross.setAttribute('visibility', 'visible');
		dot.setAttribute('cx', f.x(best.t)); dot.setAttribute('cy', f.y(val(best))); dot.setAttribute('visibility', 'visible');
		const range = band && best.n > 1 && best.max !== best.min ? `<br><span class="muted">${esc(yFmt(best.min))} to ${esc(yFmt(best.max))}</span>` : '';
		const when = best.t1 - best.t0 > 90 ? `${fmtClock(best.t0)}–${fmtClock(best.t1)}` : fmtDayClock(best.t1);
		showTip(evt, `${esc(when)}<br><b>${esc(label)} ${esc(yFmt(val(best)))}</b>${range}`);
	});
	hit.addEventListener('mouseleave', () => { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); hideTip(); });
}

// vertical bars per time bucket with a soft gradient and rounded tops; the best one gets its value on top
function barChart(el, buckets, size, { color = 'var(--honey)', yFmt = fmtNum, tipFn } = {}) {
	if (!buckets.length || !buckets.some((b) => b.v > 0)) return empty(el, 'No honey recorded in this range yet.');
	const from = buckets[0].t, to = buckets[buckets.length - 1].t + size;
	const top = Math.max(...buckets.map((b) => b.v));
	const f = frame(el, 0, top * 1.12, from, to, yFmt);
	const g0 = fadeGradient(f.defs, color, 1, 0.55);
	const slot = f.x(from + size) - f.x(from);
	const bw = Math.max(2, Math.min(56, slot * 0.72)), off = (slot - bw) / 2;
	const best = buckets.reduce((a, b) => (b.v > a.v ? b : a), buckets[0]);
	for (const b of buckets) {
		const x0 = f.x(b.t) + off, y0 = f.y(0), y1 = f.y(b.v), h = y0 - y1;
		const g = svgEl('g', {}, f.svg);
		if (h > 0.5) {
			const r = Math.min(6, bw / 2, h);
			svgEl('path', { d: `M${x0},${y0}V${y1 + r}Q${x0},${y1} ${x0 + r},${y1}H${x0 + bw - r}Q${x0 + bw},${y1} ${x0 + bw},${y1 + r}V${y0}Z`, fill: g0, class: 'bar' }, g);
			if (b === best && bw >= 18) svgEl('text', { x: x0 + bw / 2, y: y1 - 6, 'text-anchor': 'middle', class: 'chart-val' }, g).textContent = yFmt(b.v);
		}
		const hit = svgEl('rect', { x: f.x(b.t), y: f.m.t, width: slot, height: f.H - f.m.t - f.m.b, fill: 'transparent' }, g);
		hit.addEventListener('mousemove', (evt) => { g.classList.add('hover'); showTip(evt, tipFn(b)); });
		hit.addEventListener('mouseleave', () => { g.classList.remove('hover'); hideTip(); });
	}
}

// small smooth area for one buff, averaged per few pixels
function miniChart(el, points, from, to, max, color, name) {
	el.innerHTML = '';
	const W = el.clientWidth || 220, H = el.clientHeight || 60;
	const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}` }, el);
	const fill = fadeGradient(svgEl('defs', {}, svg), color, 0.45, 0.04);
	const x = (t) => (t - from) / (to - from || 1) * W, y = (v) => H - 1 - Math.min(v, max) / (max || 1) * (H - 6);
	svgEl('line', { x1: 0, x2: W, y1: H - 0.5, y2: H - 0.5, class: 'baseline' }, svg);
	const segs = bucketize(points, from, to, Math.max(10, Math.floor(W / 5)), 180);
	const all = segs.flat();
	for (const s of segs) {
		const pts = s.map((b) => [x(b.t), y(b.avg)]);
		if (pts.length === 1) pts.push([pts[0][0] + 3, pts[0][1]]);
		const d = smoothPath(pts);
		svgEl('path', { d: `${d}L${pts[pts.length - 1][0].toFixed(1)},${H - 1}L${pts[0][0].toFixed(1)},${H - 1}Z`, fill, stroke: 'none' }, svg);
		svgEl('path', { d, fill: 'none', stroke: color, 'stroke-width': 1.8, 'stroke-linejoin': 'round' }, svg);
	}
	const hit = svgEl('rect', { x: 0, y: 0, width: W, height: H, fill: 'transparent' }, svg);
	hit.addEventListener('mousemove', (evt) => {
		const r = svg.getBoundingClientRect(), px = (evt.clientX - r.left) * W / r.width;
		let best = null;
		for (const b of all) if (!best || Math.abs(x(b.t) - px) < Math.abs(x(best.t) - px)) best = b;
		if (best) showTip(evt, `${fmtDayClock(best.t1)}<br><b>${esc(name)} ${best.avg > 0 ? esc(fmtBuff(name, best.avg)) : 'off'}</b>`);
	});
	hit.addEventListener('mouseleave', hideTip);
}
function fmtBuff(name, v) {
	if (NECTARS.includes(name.toLowerCase()) || name === 'Blessing') return `${Math.round(v)}%`;
	if (name === 'Bloat' || name === 'Tide Blessing') return `x${(+v).toFixed(2)}`;
	return v > 1 ? `x${Math.round(v)}` : 'on';
}

function barList(el, entries, fmt, { limit = 12, color = 'var(--line)' } = {}) {
	entries = entries.filter((e) => e[1] > 0).sort((a, b) => b[1] - a[1]);
	if (!entries.length) return empty(el, 'Nothing recorded in this range yet.');
	const max = entries[0][1];
	const shown = entries.slice(0, limit);
	if (entries.length > limit) shown.push(['Other', entries.slice(limit).reduce((a, e) => a + e[1], 0)]);
	el.innerHTML = `<div class="bars">${shown.map(([k, v]) => `
		<div class="bar-row"><span>${esc(k)}</span><div class="track"><div class="fill" style="width:${Math.max(1, v / max * 100)}%;background:${color}"></div></div><span class="num">${esc(fmt(v))}</span></div>`).join('')}</div>`;
}

const STAT_ICONS = {
	honey: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/>',
	trend: '<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>',
	bolt: '<path d="M13 3L4 14h7l-1 7 9-11h-7z"/>',
	clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
};
// big number with a small breakdown under it; built once, later only the text changes (no flicker),
// and the big number rolls its digits like an odometer
function statCards(el, list) {
	const key = list.map((c) => c.label + '|' + c.rows.map((r) => r[0]).join(',')).join(';');
	if (el.dataset.key !== key) {
		el.dataset.key = key;
		el.innerHTML = list.map((c) => `<div class="stat"><div class="stat-top"><span class="eyebrow">${esc(c.label)}</span><span class="stat-ico"><svg viewBox="0 0 24 24">${STAT_ICONS[c.icon]}</svg></span></div>
			<div class="value"></div><dl>${c.rows.map(([k]) => `<dt>${esc(k)}</dt><dd></dd>`).join('')}</dl></div>`).join('');
	}
	list.forEach((c, i) => {
		const card = el.children[i];
		odometer(card.querySelector('.value'), String(c.value));
		card.querySelectorAll('dd').forEach((dd, j) => { const v = String(c.rows[j][1]); if (dd.textContent !== v) dd.textContent = v; });
	});
}
const DIGIT_STRIP = Array.from({ length: 10 }, (_, d) => `<span>${d}</span>`).join('');
function odometer(el, text) {
	if (el.dataset.v === text) return;
	const shape = text.replace(/\d/g, '0');
	if (el.dataset.shape !== shape) {
		el.dataset.shape = shape;
		el.setAttribute('aria-label', text);
		el.innerHTML = [...text].map((ch) => /\d/.test(ch) ? `<span class="odo" aria-hidden="true"><span class="odo-strip">${DIGIT_STRIP}</span></span>` : `<span aria-hidden="true">${esc(ch)}</span>`).join('');
		el.offsetWidth; // start from 0 so the first value rolls in too
	}
	el.dataset.v = text;
	el.setAttribute('aria-label', text);
	let i = 0;
	for (const ch of text) {
		const node = el.children[i++];
		if (/\d/.test(ch)) node.firstChild.style.transform = `translateY(${-ch * 10}%)`;
	}
}
function tiles(el, list) {
	el.innerHTML = list.map((t) => `<div class="tile"><div class="label">${esc(t.label)}</div><div class="value">${esc(t.value)}</div>${t.sub ? `<div class="sub">${esc(t.sub)}</div>` : ''}</div>`).join('');
}

/* ---------- pages ---------- */
function macroStatus() {
	const live = store.live;
	if (!store.online) return { cls: 'offline', text: 'Dashboard offline' };
	if (!store.alive || !live || store.now - live.time > 15) return { cls: 'offline', text: 'Natro closed' };
	if (live.macroState === 2) return { cls: 'running', text: 'Running' };
	if (live.macroState === 1) return { cls: 'paused', text: 'Paused' };
	return { cls: 'stopped', text: 'Stopped' };
}

function renderLive() {
	const st = macroStatus();
	$('#statePill').className = `state ${st.cls}`;
	$('#stateText').textContent = st.text;
	const recent = (store.live && store.live.recent) || [];
	const last = [...recent].reverse().find((r) => r.state !== 'Dashboard');
	$('#activity').innerHTML = last ? `<b>${esc(last.state)}</b>: ${esc(last.obj ?? last.objective)} <span class="muted">· ${fmtClock(last.time)}</span>` : 'Waiting for the macro…';
	const ok = st.cls !== 'offline';
	for (const b of $$('[data-action]')) {
		const a = b.dataset.action;
		b.disabled = !ok || (a === 'start' && st.cls !== 'stopped') || (a === 'pause' && st.cls === 'stopped');
	}
	renderFeed(recent);
	if (store.page === 'control') { renderUpdate(); renderWinSetup(); }
	renderNow(st, recent);
	renderGreeting(st);
	renderTemps();
	const bt = $('#batPill'), b = store.battery;
	bt.hidden = !b;
	if (b) { bt.className = `state bat ${b.plugged ? 'running' : b.percent <= 20 ? 'offline' : b.percent <= 40 ? 'paused' : ''}`; $('#batText').textContent = `${b.percent}%${b.plugged ? ' ⚡' : ''}`; bt.title = b.plugged ? 'Laptop plugged in' : 'Laptop on battery'; }
	renderStatusTable(st);
	checkAlerts(st, recent);
	document.title = `${st.text} · Natro Dashboard`;
}

// recent activity: oldest at the top, newest at the bottom, follows new lines unless you scrolled up
let feedKey = '';
function renderFeed(recent) {
	const feed = $('#ovFeed');
	if (!feed) return;
	const key = recent.length ? `${recent.length}|${recent[recent.length - 1].time}|${recent[recent.length - 1].objective}` : 'empty';
	if (key === feedKey) return;
	const atBottom = !feedKey || feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 24;
	feedKey = key;
	feed.innerHTML = recent.length ? recent.map((r) => `<li><time>${fmtClock(r.time)}</time><span><b>${esc(r.state)}</b> ${esc(r.objective)}</span></li>`).join('') : '<li class="empty">No activity yet.</li>';
	if (atBottom) feed.scrollTop = feed.scrollHeight;
	$('#feedJump').hidden = atBottom;
}

function renderNow(st, recent) {
	const box = $('#ovNow');
	if (!box) return;
	const list = recent.filter((r) => r.state !== 'Dashboard');
	const last = list[list.length - 1];
	if (!last || st.cls === 'offline') { box.innerHTML = `${esc(st.text)}`; $('#ovNowSince').textContent = ''; }
	else {
		// how long the macro has been in this state (e.g. gathering this field)
		let since = last.time;
		for (let i = list.length - 2; i >= 0 && list[i].state === last.state && list[i].state !== 'Gathering'; i--) since = list[i].time;
		const field = last.state === 'Gathering' ? fieldOf(last.objective) : null;
		box.textContent = field && !last.objective.startsWith('Ended') ? `Gathering in ${field}` : `${last.state}: ${last.objective.split(' - ')[0]}`;
		$('#ovNowSince').textContent = `for ${fmtDur(store.now - since)}`;
	}
	const s = store.samples[store.samples.length - 1];
	const fresh = s && store.now - s.t < 180;
	const bp = fresh && s.bp !== null ? s.bp : null;
	$('#ovBackpack').style.width = `${bp ?? 0}%`;
	$('#ovBackpackTxt').textContent = bp === null ? '–' : `${Math.round(bp)}%`;
	const buffs = fresh ? Object.entries(s.b).filter(([, v]) => v > 0) : [];
	$('#ovBuffs').innerHTML = buffs.length ? buffs.sort((a, b) => b[1] - a[1]).map(([k, v]) => {
		const nm = BUFF_NAMES[k] || k;
		const val = fmtBuff(nm, v);
		return `<span class="chip">${esc(nm)}${val !== 'on' ? ` <b>${esc(val)}</b>` : ''}</span>`;
	}).join('') : '<span class="muted">none detected</span>';
}

/* ---------- desktop alerts ---------- */
const alertCfg = (() => { try { return JSON.parse(localStorage.getItem('natro-alerts') || '{}'); } catch (e) { return {}; } })();
let alertSeen = 0, alertState = null;
function alertKind(r) {
	if (r.state === 'Disconnected') return 'disconnect';
	if (r.state === 'You Died') return 'death';
	if (r.state === 'Error' || r.state === 'Failed') return 'error';
	if (r.state === 'Defeated' || (r.state === 'Completed' && /Vicious Bee/.test(r.objective))) return 'vicious';
	if (r.state === 'Collecting' && /Planter/.test(r.objective)) return 'planter';
	return null;
}
function notify(title, body) {
	if (!alertCfg.on || !('Notification' in window) || Notification.permission !== 'granted') return;
	try { new Notification(title, { body, icon: 'icon.svg', tag: `${title}|${body}` }); } catch (e) { /* not supported */ }
}
function checkAlerts(st, recent) {
	const kinds = alertCfg.kinds || {};
	if (alertSeen) {
		for (const r of recent) {
			if (r.time <= alertSeen) continue;
			const k = alertKind(r);
			if (k && kinds[k] !== false && (kinds[k] || ['disconnect', 'death', 'error'].includes(k))) notify(`Natro: ${r.state}`, r.objective);
		}
		const wasRunning = alertState === 'running' || alertState === 'paused';
		if (wasRunning && (st.cls === 'stopped' || st.cls === 'offline') && kinds.stopped !== false) notify('Natro stopped', st.text);
	}
	if (recent.length) alertSeen = Math.max(alertSeen, recent[recent.length - 1].time);
	else if (!alertSeen) alertSeen = store.now;
	alertState = st.cls;
}
function setupAlerts() {
	const on = $('#alertsOn'), kindsBox = $('#alertKinds');
	alertCfg.kinds ||= {};
	on.checked = !!alertCfg.on && 'Notification' in window && Notification.permission === 'granted';
	for (const c of $$('[data-alert]')) if (alertCfg.kinds[c.dataset.alert] !== undefined) c.checked = alertCfg.kinds[c.dataset.alert];
	const save = () => { try { localStorage.setItem('natro-alerts', JSON.stringify(alertCfg)); } catch (e) { /* private mode */ } kindsBox.classList.toggle('off', !alertCfg.on); };
	if (!('Notification' in window)) { on.disabled = true; $('#alertNote').textContent = 'This browser does not support notifications.'; }
	on.addEventListener('change', async () => {
		alertCfg.on = on.checked;
		if (on.checked && Notification.permission !== 'granted') {
			const p = await Notification.requestPermission();
			if (p !== 'granted') { alertCfg.on = on.checked = false; $('#alertNote').textContent = 'Notifications are blocked for this page. Allow them in the browser\'s site settings.'; }
		}
		save();
		if (alertCfg.on) notify('Natro alerts are on', 'You will get a notification for the selected events.');
	});
	for (const c of $$('[data-alert]')) c.addEventListener('change', () => { alertCfg.kinds[c.dataset.alert] = c.checked; save(); });
	save();
}

function currentSession() {
	const last = store.samples[store.samples.length - 1];
	return last ? last.s : null;
}

function renderOverviewSlow() {
	const now = store.now, from = now - DAY;
	const cfg = store.config.Status || {};
	const sid = currentSession();
	const sess = sid ? store.samples.filter((s) => s.s === sid) : [];
	const sFrom = sess.length ? sess[0].t - 60 : now;
	const { gains } = honeyGains(sFrom, now);
	const earned = gains.reduce((a, g) => a + g.d, 0);
	const sessSec = sess.length * 60;
	const recentReadings = honeyGains(now - 3 * 3600, now).readings;
	const lastHoney = recentReadings.length ? { t: recentReadings[recentReadings.length - 1][0], h: recentReadings[recentReadings.length - 1][1] } : null;
	const lastHourHoney = honeyGains(now - 3600, now).gains.reduce((a, g) => a + g.d, 0);
	const dayHoney = honeyGains(from, now).gains.reduce((a, g) => a + g.d, 0);
	const daySess = sessionsIn(from, now);
	const dayAct = activity(from, now).split;
	const dayTotal = Object.values(dayAct).reduce((a, b) => a + b, 0);
	const dayEv = countEvents(from, now).counts;
	const lastS = store.samples[store.samples.length - 1];
	statCards($('#ovTiles'), [
		{ label: 'Honey', icon: 'honey', value: lastHoney ? fmtNum(lastHoney.h) : '–', rows: [
			['Read at', lastHoney ? fmtClock(lastHoney.t) : 'needs Windows OCR'],
			['Last hour', `+${fmtNum(lastHourHoney)}`],
			['Backpack', lastS && lastS.bp !== null && now - lastS.t < 180 ? `${Math.round(lastS.bp)}%` : '–']] },
		{ label: 'This session', icon: 'trend', value: fmtNum(earned), rows: [
			['Per hour', sessSec >= 600 ? fmtNum(earned * 3600 / sessSec) : '–'],
			['Running for', fmtDur(sessSec)],
			['Started', sess.length ? fmtDayClock(sess[0].t) : 'not yet']] },
		{ label: 'Last 24 hours', icon: 'bolt', value: fmtNum(dayHoney), rows: [
			['Gathering', dayTotal ? fmtPct(dayAct.gather / dayTotal) : '–'],
			['Planters harvested', String(dayEv['Planter harvests'] || 0)],
			['Sessions', String(daySess.count)]] },
		{ label: 'Runtime, 24 h', icon: 'clock', value: fmtDur(daySess.activeSec), rows: [
			['All time', fmtDur(+cfg.TotalRuntime || 0)],
			['Vicious Bees (24 h)', String(dayEv['Vicious Bees killed'] || 0)],
			['Disconnects (24 h)', String(dayEv.Disconnects || 0)]] }
	]);
	const r24 = honeyGains(from, now).readings;
	// zoom to the readings there are, up to 24 hours
	const cFrom = r24.length ? Math.max(from, r24[0][0] - Math.max(300, (now - r24[0][0]) * 0.05)) : from;
	$('#ovHoneyTitle').textContent = `Honey, last ${fmtDur(now - cFrom).replace(/ 0[mh]$/, '')}`;
	$('#ovHoneyNote').textContent = r24.length ? `${r24.length} readings` : '';
	lineChart($('#ovHoneyChart'), r24, { color: 'var(--honey)', from: cFrom, to: now, label: 'Honey', gap: 900, agg: 'last' });

	// planters
	const p = store.config.Planters || {};
	const rows = [];
	for (let i = 1; i <= 3; i++) {
		const name = p[`PlanterName${i}`];
		if (!name || name === 'None') continue;
		const harvest = +p[`PlanterHarvestTime${i}`] || 0, left = harvest - now;
		const nectar = p[`PlanterNectar${i}`], est = +p[`PlanterEstPercent${i}`] || 0;
		rows.push(`<div class="planter"><div><b>${esc(prettyPlanter(name))}</b><div class="meta">${esc(p[`PlanterField${i}`] || '')}${nectar && nectar !== 'None' ? ` · ${esc(nectar)}` : ''}${est ? ` · est. ${Math.round(est)}%` : ''}</div></div>
			<div>${harvest > 2e9 ? '<span class="muted">manual</span>' : left <= 0 ? '<span class="ready">Ready</span>' : `<span title="${esc(fmtDayClock(harvest))}">${fmtDur(left)}</span>`}</div></div>`);
	}
	$('#ovPlanters').innerHTML = rows.length ? rows.join('') : '<div class="empty">No planters placed.</div>';

	// nectars
	const latest = [...store.samples].reverse().find((s) => NECTARS.some((n) => s.b[n] !== undefined));
	if (latest) barList($('#ovNectars'), NECTARS.map((n) => [BUFF_NAMES[n], latest.b[n] || 0.0001]), (v) => `${Math.round(v)}%`, { color: 'var(--s-gather)' });
	else empty($('#ovNectars'), 'No nectar readings yet.');
	if (latest && !NECTARS.some((n) => latest.b[n] > 0)) empty($('#ovNectars'), 'No nectars active.');

	const g = store.config.Gather || {};
	const fields = Object.keys(g).filter((k) => /^FieldName\d$/.test(k)).sort().map((k) => g[k]).filter((f) => f && f !== 'None');
	renderQuests();
	renderTokens();
	$('#ovFields').innerHTML = fields.length ? fields.map((f) => `<li>${esc(f)}</li>`).join('') : '<li class="muted">None set</li>';
}

const QUEST_GIVERS = [['Polar', 'Polar Bear'], ['Honey', 'Honey Bee'], ['Black', 'Black Bear'], ['Brown', 'Brown Bear'], ['Bucko', 'Bucko Bee'], ['Riley', 'Riley Bee']];
// quests read from the quest log by Set fields from quests / the auto quest loop, with what the loop is doing now
async function loadQuestLoop() {
	if (store.page !== 'overview') return;
	try { store.questloop = await (await api('/api/questloop')).json(); } catch (e) { return; }
	renderQuests();
	renderTokens();
}
setInterval(loadQuestLoop, 5000);
loadQuestLoop();

const QUEST_FIELDS = ['Pine Tree', 'Blue Flower', 'Mountain Top', 'Sunflower', 'Dandelion', 'Mushroom', 'Clover', 'Strawberry', 'Spider', 'Bamboo', 'Pineapple', 'Stump', 'Cactus', 'Pumpkin', 'Rose', 'Pepper', 'Coconut'];
function questField(label) {
	const l = label.toLowerCase();
	return QUEST_FIELDS.find((f) => l.includes(f.toLowerCase())) || '';
}
function renderQuestLog(ql) {
	return ql.quests.map((qu) => {
		const items = qu.items || [];
		const done = items.filter((it) => it.done == 1).length;
		const beeName = (n) => `${n} ${/^(Bucko|Riley|Honey)$/.test(n) ? 'Bee' : 'Bear'}`;
		const giver = qu.giver ? beeName(qu.giver) : '';
		const from = qu.from || qu.giver || '';
		const loopOn = (store.config.Quests || {}).AutoQuestLoop === '1';
		let who;
		const routes = (ql.routes || []).map((r) => String(r).toLowerCase());
		if (qu.giver && ql.routes && !routes.includes(qu.giver.toLowerCase())) who = `<span class="from">From <b>${esc(giver)}</b></span><span class="muted small">no walking route yet: record one in Natro, Quests tab &gt; Routes</span>`;
		else if (qu.giver) who = `<span class="from ok">From <b>${esc(giver)}</b></span><span class="muted small">${qu.done == 1 ? (loopOn ? 'Natro hands it in, collects the reward and takes the next quest at the next check' : 'turn on Auto quest loop or press Hand in now') : (loopOn ? 'Natro hands it in when it is done' : '')}</span>`;
		else if (from) who = `<span class="from">From <b>${esc(beeName(from))}</b></span><span class="muted small">Natro can't walk there, hand it in yourself</span>`;
		else who = `<span class="from">From: unknown</span><span class="muted small">${/^ongoing/i.test(qu.title || '') ? 'progress across quests' : 'not handed in automatically'}</span>`;
		const rows = items.map((it) => {
			const field = it.done == 1 ? '' : questField(it.label || '');
			const go = field ? `<button type="button" class="btn xs" data-cmd="goto ${esc(field.toLowerCase())}" data-out="#ovQuestReply" title="Gather ${esc(field)} now">Go</button>` : '';
			const cur = Number(it.cur) || 0, total = Number(it.total) || 0;
			const pct = it.done == 1 ? 100 : total ? Math.min(100, (cur / total) * 100) : 0;
			const amount = total ? `${fmtNum(cur)} / ${fmtNum(total)}` : (it.done == 1 ? 'Done' : '');
			return `<li class="bar ${it.done == 1 ? 'done' : 'todo'}"><div class="row"><span>${esc(it.label || '')}</span><span class="row tight">${go}<span class="tag">${esc(amount)}</span></span></div><div class="track"><i style="width:${pct.toFixed(1)}%"></i></div></li>`;
		});
		return `<div class="quest${qu.done == 1 ? ' ready' : ''}"><div class="quest-head"><b>${esc(qu.title || 'Quest')}</b><span class="muted small">${qu.done == 1 ? (giver ? 'ready to hand in' : 'all done') : `${done}/${items.length}`}</span></div>
			<div class="meta giver">${who}${qu.giver ? ` <button type="button" class="btn xs" data-cmd="goto ${esc(qu.giver.toLowerCase())}" data-out="#ovQuestReply" title="Walk to ${esc(giver)} now to hand in and take the next quest">Hand in now</button>` : ''}</div><ul>${rows.join('')}</ul></div>`;
	}).join('');
}

function renderQuestNow(ql, loopOn) {
	const box = $('#ovQuestNow');
	if (!box) return;
	const running = store.live && store.alive && store.live.macroState === 2;
	if (!ql || !ql.step || !(loopOn || store.now - ql.time < 120)) { box.hidden = true; return; }
	const ago = Math.max(0, Math.round((store.now - ql.time) / 60));
	let next = '';
	if (loopOn && running && ql.next) {
		const m = Math.round((ql.next - store.now) / 60);
		next = m > 0 ? `next quest check in ${m} min` : 'next quest check soon';
	}
	box.hidden = false;
	box.innerHTML = `${loopOn && running ? '<span class="dot"></span>' : ''}<b>${loopOn ? (running ? 'Quest loop' : 'Quest loop (starts with the macro)') : 'Last quest reading'}:</b> <span>${esc(ql.step)}</span><span class="muted small">${ago ? `${ago} min ago` : 'just now'}${next ? ` · ${next}` : ''}</span>`;
}

function renderTokens() {
	const g = store.config.Gather || {};
	const info = store.config.TokenChaseInfo || {};
	const on = $('#ovTokOn');
	if (!on) return;
	if (document.activeElement !== on) on.checked = g.TokenChase === '1';
	const walk = $('#ovTokWalk'), vr = $('#ovTokVar');
	if (document.activeElement !== walk) walk.value = g.TokenChaseWalk || '100';
	if (document.activeElement !== vr) vr.value = g.TokenChaseVariation || '40';
	const want = (g.TokenChaseList || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
	const names = [].concat(info.names || []);
	const counts = (info.stats && info.stats.tokens) || {};
	const box = $('#ovTokList');
	const key = JSON.stringify([names, want, counts]);
	if (box.dataset.key !== key) {
		box.dataset.key = key;
		box.innerHTML = names.length
			? names.map((n) => `<label class="row tight small"><input type="checkbox" data-tok="${esc(n)}"${want.includes(n.toLowerCase()) ? ' checked' : ''}> ${esc(n)}${counts[n] ? ` <span class="muted">· ${counts[n]}x</span>` : ''}</label>`).join('')
			: '<span class="muted small">No token pictures yet.</span>';
	}
	const st = info.stats;
	$('#ovTokMsg').textContent = st && st.total ? `${st.total} chased · last: ${st.last}` : 'walk to valuable tokens while gathering';
}

function renderQuests() {
	const q = store.config.Quests || {};
	const loop = $('#ovQuestLoop');
	if (loop && document.activeElement !== loop) loop.checked = q.AutoQuestLoop === '1';
	const avoid = $('#ovQuestAvoidText');
	if (avoid && document.activeElement !== avoid) avoid.value = q.QuestAvoidFields || '';
	const da = $('#ovQuestDoneAction'), dv = $('#ovQuestDoneValue');
	if (da && document.activeElement !== da && !da.dataset.dirty) da.value = q.QuestDoneAction || 'Keep gathering';
	if (dv && document.activeElement !== dv && !dv.dataset.dirty) dv.value = q.QuestDoneValue || '';
	questDoneHint();
	const ql = store.questloop;
	renderQuestNow(ql, q.AutoQuestLoop === '1');
	if (ql && ql.quests && ql.quests.length && store.now - ql.time < 86400) {
		$('#ovQuests').innerHTML = renderQuestLog(ql);
		return;
	}
	const cards = [];
	for (const [key, name] of QUEST_GIVERS) {
		const on = q[`${key}QuestCheck`] === '1';
		const progress = q[`${key}QuestProgress`] || 'Unknown';
		if (!on && progress === 'Unknown') continue;
		const lines = progress.split('|');
		const title = lines.length > 1 ? lines.shift() : '';
		const steps = lines.map((l) => {
			const state = /: Complete$/.test(l) ? 'done' : /: Incomplete$/.test(l) ? 'todo' : 'unknown';
			const text = l.replace(/: (Complete|Incomplete|Unknown)$/, '');
			const label = { done: 'Done', todo: 'In progress', unknown: 'Unknown' }[state];
			return `<li class="${state}"><span>${esc(text)}</span><span class="tag">${label}</span></li>`;
		});
		const done = lines.filter((l) => /: Complete$/.test(l)).length;
		cards.push(`<div class="quest"><div class="quest-head"><b>${esc(name)}</b>${on ? '' : ' <span class="muted small">(turned off)</span>'}<span class="muted small">${done}/${lines.length}</span></div>
			${title ? `<div class="meta">${esc(title)}</div>` : ''}<ul>${steps.join('')}</ul></div>`);
	}
	$('#ovQuests').innerHTML = cards.length ? cards.join('') : '<div class="empty">No quests to show yet. Press Set fields from quests (with the macro stopped) to read them from the quest log now, or turn on quests in Natro\'s Quests tab so the macro reads them while it runs.</div>';
}

function renderAnalytics() {
	const now = store.now, from = now - store.anRange * DAY;
	const { gains } = honeyGains(from, now);
	const earned = gains.reduce((a, g) => a + g.d, 0);
	const ses = sessionsIn(from, now);
	const act = activity(from, now);
	const ev = countEvents(from, now);
	tiles($('#anTiles'), [
		{ label: 'Honey earned', value: fmtNum(earned) },
		{ label: 'Honey / hour', value: ses.activeSec >= 600 ? fmtNum(earned * 3600 / ses.activeSec) : '–', sub: 'while the macro ran' },
		{ label: 'Active time', value: fmtDur(ses.activeSec) },
		{ label: 'Sessions', value: String(ses.count) },
		{ label: 'Planter harvests', value: String(ev.counts['Planter harvests'] || 0) }
	]);

	// honey per day (local days)
	const d0 = new Date(from * 1000); d0.setHours(0, 0, 0, 0);
	const days = [];
	for (let d = new Date(d0); d.getTime() / 1000 < now; d.setDate(d.getDate() + 1)) days.push({ t: d.getTime() / 1000, v: 0, mins: 0 });
	const dayIdx = (t) => { for (let i = days.length - 1; i >= 0; i--) if (t >= days[i].t) return i; return -1; };
	for (const g of gains) { const i = dayIdx(g.t); if (i >= 0) days[i].v += g.d; }
	for (const s of samplesIn(from, now)) { const i = dayIdx(s.t); if (i >= 0) days[i].mins++; }
	barChart($('#anDaily'), days, DAY, {
		tipFn: (b) => `${new Date(b.t * 1000).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}<br><b>${fmtNum(b.v)} honey</b><br><span class="muted">${fmtDur(b.mins * 60)} active${b.mins >= 30 ? ` · ${fmtNum(b.v * 60 / b.mins)}/h` : ''}</span>`
	});

	// sessions
	const sess = new Map();
	for (const s of samplesIn(from, now)) {
		const x = sess.get(s.s) || { start: s.s, first: s.t, last: s.t, mins: 0, honey: 0 };
		x.last = s.t; x.mins++;
		sess.set(s.s, x);
	}
	for (const g of gains) { const x = sess.get(g.s); if (x) x.honey += g.d; }
	const sRows = [...sess.values()].sort((a, b) => b.start - a.start).slice(0, 30);
	$('#anSessions').innerHTML = sRows.length ? `<tr><th>Started</th><th>Ended</th><th>Active</th><th>Honey</th><th>Honey / hour</th></tr>` + sRows.map((x) =>
		`<tr><td>${esc(fmtDayClock(x.start))}</td><td>${store.now - x.last < 180 ? '<span class="ready">running</span>' : esc(fmtDayClock(x.last))}</td><td>${fmtDur(x.mins * 60)}</td><td>${fmtNum(x.honey)}</td><td>${x.mins >= 10 ? fmtNum(x.honey * 60 / x.mins) : '–'}</td></tr>`).join('')
		: '<tr><td class="empty">No sessions in this range yet.</td></tr>';

	const total = SPLIT.reduce((a, s) => a + act.split[s.key], 0);
	if (total > 0) {
		$('#anSplit').innerHTML = `<div class="split" role="img" aria-label="Time split">${SPLIT.filter((s) => act.split[s.key] > 0).map((s) => `<div style="flex:${act.split[s.key]};background:${s.color}" title="${s.label}: ${fmtDur(act.split[s.key])}"></div>`).join('')}</div>
			<div class="legend">${SPLIT.map((s) => `<span><i style="background:${s.color}"></i>${s.label} <b>${fmtPct(act.split[s.key] / total)}</b> <span class="muted">${fmtDur(act.split[s.key])}</span></span>`).join('')}</div>`;
	} else empty($('#anSplit'), 'No status log in this range yet.');

	barList($('#anFields'), Object.entries(act.fields), fmtDur, { color: 'var(--s-gather)' });

	// honey per hour by field: clock hours with 45+ active minutes where one field had at least 70% of the gather time
	const buckets = hourly(from, now), perField = {};
	for (const b of buckets) {
		const hf = act.hourFields[b.t];
		if (!hf || b.mins < 45) continue;
		const tot = Object.values(hf).reduce((a, v) => a + v, 0);
		const [top, sec] = Object.entries(hf).sort((a, c) => c[1] - a[1])[0];
		if (sec / tot < 0.7) continue;
		(perField[top] ||= []).push(b.v * 60 / b.mins);
	}
	barList($('#anFieldHoney'), Object.entries(perField).map(([k, v]) => [`${k} (${v.length} h)`, v.reduce((a, x) => a + x, 0) / v.length]), fmtNum, { color: 'var(--honey)' });

	barList($('#anPlanterType'), Object.entries(ev.planterType), String);
	barList($('#anPlanterField'), Object.entries(ev.planterField), String);
	const counts = Object.entries(ev.counts).filter(([k]) => k !== 'Planter harvests');
	barList($('#anEvents'), counts, String, { color: 'var(--s-other)' });

	const st = store.config.Status || {};
	const statRows = [['Runtime', 'Runtime', fmtDur], ['Gather time', 'GatherTime', fmtDur], ['Convert time', 'ConvertTime', fmtDur], ['Vicious kills', 'ViciousKills'], ['Boss kills', 'BossKills'], ['Bug kills', 'BugKills'], ['Planters collected', 'PlantersCollected'], ['Quests done', 'QuestsComplete'], ['Disconnects', 'Disconnects']];
	$('#anStats').innerHTML = `<tr><th></th><th>Session</th><th>Total</th></tr>` + statRows.map(([label, key, f = (v) => Number(v || 0).toLocaleString()]) =>
		`<tr><td>${label}</td><td>${esc(f(+st[`Session${key}`] || 0))}</td><td>${esc(f(+st[`Total${key}`] || 0))}</td></tr>`).join('');
}

function renderGraphs() {
	const now = store.now, hrs = store.grHours, from = now - hrs * 3600;
	const barHours = Math.max(hrs, 6);
	const buckets = hourly(now - barHours * 3600, now);
	$('#grHourNote').textContent = `last ${barHours} hours`;
	barChart($('#grHourly'), buckets, 3600, {
		tipFn: (b) => `${fmtDayClock(b.t)}–${fmtClock(b.t + 3600)}<br><b>${fmtNum(b.v)} honey</b><br><span class="muted">${b.mins} min active</span>`
	});
	const { readings } = honeyGains(from, now);
	lineChart($('#grHoney'), readings, { color: 'var(--honey)', from, to: now, label: 'Honey', gap: 900, agg: 'last' });
	const bp = samplesIn(from, now).filter((s) => s.bp !== null).map((s) => [s.t, s.bp]);
	lineChart($('#grBackpack'), bp, { from, to: now, zero: true, max: 100, yFmt: (v) => `${Math.round(v)}%`, label: 'Backpack', area: true, gap: 180, band: true });

	// buffs: one small chart per buff that was active in the range
	const smp = samplesIn(from, now);
	const names = store.header.slice(4);
	const cards = [];
	for (const n of names) {
		const pts = smp.map((s) => [s.t, s.b[n] || 0]);
		const on = pts.filter((p) => p[1] > 0);
		if (!on.length) continue;
		cards.push({ n, pts, up: on.length / pts.length, avg: on.reduce((a, p) => a + p[1], 0) / on.length, max: Math.max(...on.map((p) => p[1])) });
	}
	const box = $('#grBuffs');
	if (!cards.length) return empty(box, 'No buffs recorded in this range yet.');
	cards.sort((a, b) => b.up - a.up);
	box.innerHTML = cards.map((c, i) => `<div class="buff"><div class="bh"><b>${esc(BUFF_NAMES[c.n] || c.n)}</b><span>${fmtPct(c.up)} up${c.max > 1 ? ` · avg ${esc(fmtBuff(BUFF_NAMES[c.n] || c.n, c.avg))}` : ''}</span></div><div class="mini" id="buff${i}"></div></div>`).join('');
	cards.forEach((c, i) => {
		const nm = BUFF_NAMES[c.n] || c.n;
		const max = NECTARS.includes(c.n) || c.n === 'blessing' ? 100 : c.n === 'inspire' ? Math.max(5, c.max) : Math.max(1, c.max);
		miniChart($(`#buff${i}`), c.pts, from, now, max, 'var(--line)', nm);
	});
}

function renderLog() {
	const q = ($('#logFilter').value || '').toLowerCase();
	const rows = [];
	for (let i = store.events.length - 1; i >= 0 && rows.length < 500; i--) {
		const e = store.events[i];
		if (q && !`${e.state} ${e.obj}`.toLowerCase().includes(q)) continue;
		rows.push(`<tr><td>${esc(fmtDayClock(e.t))}</td><td>${esc(e.state)}</td><td>${esc(e.obj)}</td></tr>`);
	}
	$('#logTable').innerHTML = rows.length ? `<tr><th>Time</th><th>State</th><th>Details</th></tr>${rows.join('')}` : '<tr><td class="empty">No matching entries.</td></tr>';
}

/* ---------- live honey picture ---------- */
let honeyBusy = false;
function refreshHoneyShot() {
	if (store.page !== 'overview' || document.hidden || honeyBusy) return;
	const box = $('#ovHoneyShot'), img = $('#ovHoneyImg');
	const running = store.live && store.alive && store.live.macroState > 0;
	if (!running) { box.hidden = true; return; }
	honeyBusy = true;
	const next = new Image();
	next.onload = () => { img.src = next.src; box.hidden = false; honeyBusy = false; };
	next.onerror = () => { honeyBusy = false; };
	next.src = `/api/honey?ts=${Date.now()}`;
}

/* ---------- Windows setup (macro-ready display, keep awake with lid closed) ---------- */
let wsInfo = null, wsBusy = false;
async function loadWinSetup() {
	try { wsInfo = await (await api('/api/winsetup')).json(); } catch (e) { /* offline */ }
	renderWinSetup();
}
function renderWinSetup() {
	const st = macroStatus();
	for (const [key, id] of [['display', 'Display'], ['lid', 'Lid']]) {
		const info = wsInfo && wsInfo[key], badge = $(`#ws${id}State`), btn = $(`#ws${id}Btn`);
		badge.textContent = !info ? '–' : info.on ? 'On' : 'Off';
		badge.className = `badge ${info && info.on ? 'good' : ''}`;
		btn.textContent = info && info.on ? 'Put my settings back' : 'Turn on';
		btn.disabled = wsBusy || !info || st.cls === 'offline' || (key === 'display' && st.cls === 'running');
		btn.title = key === 'display' && st.cls === 'running' ? 'Stop the macro first' : '';
	}
	const saved = wsInfo && wsInfo.display && wsInfo.display.saved;
	$('#wsDisplaySaved').textContent = saved ? `Saved to put back: ${saved}` : '';
}
document.addEventListener('click', (e) => {
	const b = e.target.closest('[data-ws]');
	if (!b || b.disabled || !wsInfo) return;
	const key = b.dataset.ws, on = !(wsInfo[key] && wsInfo[key].on);
	if (key === 'display' && on && !confirm('Switch to 100% scale and 1920x1080? The screen flickers for a moment, Roblox closes and Natro restarts by itself.')) return;
	wsBusy = true;
	renderWinSetup();
	runCmd(`pcsetup ${key} ${on ? 'on' : 'off'}`, '#wsReply', { onDone: () => { wsBusy = false; loadWinSetup(); } });
	setTimeout(() => { if (wsBusy) { wsBusy = false; loadWinSetup(); } }, 30000);
});

/* ---------- update macro ---------- */
let updInfo = null, updating = false;
async function loadUpdate(refresh = false) {
	try { updInfo = await (await api(`/api/update${refresh ? '?refresh=1' : ''}`)).json(); } catch (e) { /* offline */ }
	renderUpdate();
}
function renderUpdate() {
	const st = macroStatus();
	const inst = updInfo && updInfo.installed, latest = updInfo && updInfo.latest;
	const short = (sha) => `<code>${esc(String(sha).slice(0, 7))}</code>`;
	$('#updInstalled').innerHTML = inst ? `${short(inst)} <span class="muted">${esc(updInfo.repo)} · ${esc(updInfo.branch)}</span>` : '<span class="muted">unknown (first start of this download)</span>';
	$('#updLatest').innerHTML = latest ? `${short(latest.sha)} ${esc(latest.message)} <span class="muted">· ${esc(fmtDayClock(Date.parse(latest.date) / 1000))}</span>` : '<span class="muted">could not reach GitHub</span>';
	const available = !!(latest && inst && latest.sha !== inst);
	$('#updDot').hidden = !available;
	const btn = $('#updBtn'), state = $('#updState');
	if (updating) { state.textContent = st.cls === 'offline' ? 'Updating, Natro is restarting…' : 'Update started…'; btn.disabled = true; return; }
	if (!latest) { state.textContent = 'Could not check for updates.'; btn.disabled = true; return; }
	if (!available) { state.textContent = inst ? 'You have the newest version.' : 'Natro records the installed version on its next start.'; btn.disabled = true; return; }
	if (st.cls === 'running' || st.cls === 'paused') { state.textContent = 'Update available. Stop the macro first.'; btn.disabled = true; return; }
	if (st.cls === 'offline') { state.textContent = 'Update available. Open Natro to install it.'; btn.disabled = true; return; }
	state.innerHTML = '<span class="new">Update available</span>';
	btn.disabled = false;
}
$('#updCheck').addEventListener('click', () => loadUpdate(true));
$('#updBtn').addEventListener('click', async () => {
	if (!confirm('Update Natro now? Your settings are kept. Natro closes and starts again.')) return;
	updating = true;
	renderUpdate();
	await sendAction('update');
	// after Natro is back with the new version, stop showing "updating"
	const t0 = Date.now();
	const wait = setInterval(async () => {
		await loadUpdate(true);
		if ((updInfo && updInfo.latest && updInfo.installed === updInfo.latest.sha) || Date.now() - t0 > 300000) { updating = false; clearInterval(wait); renderUpdate(); }
	}, 10000);
});
loadUpdate();
setInterval(loadUpdate, 300000);

/* ---------- hourly reports ---------- */
let reportNames = [], reportSel = null;
function reportLabel(name) {
	const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(name);
	if (!m) return { day: '', text: name };
	const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
	const end = new Date(d.getTime() + 3600000);
	return { day: d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }), text: `${pad(d.getHours())}:00 – ${pad(end.getHours())}:00` };
}
async function loadReports() {
	try { reportNames = (await (await api('/api/reports')).json()).reports || []; } catch (e) { /* keep old */ }
	renderReports();
}
function renderReports() {
	const list = $('#repList');
	if (!reportNames.length) { list.innerHTML = '<li class="empty">None yet</li>'; return; }
	if (!reportSel || !reportNames.includes(reportSel)) reportSel = reportNames[0];
	let day = '', html = '';
	for (const n of reportNames) {
		const l = reportLabel(n);
		if (l.day !== day) { day = l.day; html += `<li class="day">${esc(day)}</li>`; }
		html += `<li><button type="button" data-report="${esc(n)}" class="${n === reportSel ? 'on' : ''}">${esc(l.text)}</button></li>`;
	}
	list.innerHTML = html;
	const l = reportLabel(reportSel), url = `/api/report?name=${encodeURIComponent(reportSel)}`;
	$('#repTitle').textContent = `${l.day}, ${l.text}`;
	const open = $('#repOpen'); open.href = url; open.hidden = false;
	const box = $('#repImg');
	if (box.dataset.name !== reportSel) { box.dataset.name = reportSel; box.innerHTML = `<img src="${url}" alt="Hourly report ${esc(l.day)} ${esc(l.text)}">`; }
}

function renderPage() {
	if (store.page === 'reports') loadReports();
	if (store.page === 'overview') renderOverviewSlow();
	else if (store.page === 'analytics') renderAnalytics();
	else if (store.page === 'graphs') renderGraphs();
	else if (store.page === 'log') renderLog();
	else if (store.page === 'planters') renderPlanters();
	else if (store.page === 'settings') loadSettings();
	else if (store.page === 'presets') loadPresets();
	else if (store.page === 'clips') loadClips();
	else if (store.page === 'control') loadWinSetup();
	renderLive();
}

function route() {
	const page = (location.hash || '#overview').slice(1);
	store.page = $(`#page-${page}`) ? page : 'overview';
	for (const p of $$('.page')) p.classList.toggle('on', p.id === `page-${store.page}`);
	for (const a of $$('nav a')) {
		const on = a.dataset.page === store.page;
		a.classList.toggle('on', on);
		if (on) { $('#crumbGroup').textContent = a.dataset.group; $('#crumbPage').textContent = a.textContent.trim(); }
	}
	$('#side').classList.remove('open');
	hideTip();
	renderPage();
	if (store.page === 'overview') { const f = $('#ovFeed'); f.scrollTop = f.scrollHeight; }
}

/* ---------- greeting, breadcrumbs, status table ---------- */
function renderGreeting(st) {
	const h = new Date().getHours();
	const part = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
	$('#greeting').innerHTML = `${part}, <span>beekeeper</span>`;
	$('#today').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
}
function badge(text, cls) { return `<span class="badge ${cls}">${esc(text)}</span>`; }
function renderStatusTable(st) {
	const live = store.live || {};
	const up = st.cls !== 'offline';
	const macro = { running: 'good', paused: 'warn', stopped: 'plain', offline: 'bad' }[st.cls] || 'plain';
	const rows = [
		['Macro', badge(st.text, macro)],
		['Roblox', !up || live.roblox === undefined ? badge('Unknown', 'plain') : live.roblox ? badge('Open', 'good') : badge('Closed', 'bad')],
		['Discord', !up || !live.discord ? badge('Unknown', 'plain') : live.discord === 'off' ? badge('Off', 'plain') : badge(live.discord === 'bot' ? 'Bot' : 'Webhook', 'good')],
		['Slash commands', !up || live.slash === undefined ? badge('Unknown', 'plain') : live.slash ? badge('Online', 'good') : badge('Off', 'plain')],
		...(store.pc && store.pc.temps && (store.pc.temps.gpu != null || store.pc.temps.cpu != null) ? [['Temperatures', [['GPU', store.pc.temps.gpu], ['CPU', store.pc.temps.cpu]].filter(([, v]) => v != null).map(([k, v]) => badge(`${k} ${v}°C`, v >= 85 ? 'bad' : v >= 75 ? 'warn' : 'good')).join(' ')]] : []),
		...(store.battery ? [['Laptop battery', badge(`${store.battery.percent}%${store.battery.plugged ? ' · plugged in' : ' · on battery'}`, store.battery.plugged ? 'good' : store.battery.percent <= 20 ? 'bad' : store.battery.percent <= 40 ? 'warn' : 'plain')]] : []),
		['Dashboard', store.online ? badge(location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? 'This PC' : 'Over the network', 'good') : badge('Offline', 'bad')],
		['Version', updInfo && updInfo.installed ? `<code>${esc(String(updInfo.installed).slice(0, 7))}</code>${updInfo.latest && updInfo.latest.sha !== updInfo.installed ? ' <a href="#control" class="muted">update available</a>' : ''}` : '<span class="muted">–</span>']
	];
	$('#ovStatus').innerHTML = rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v}</td></tr>`).join('');
}

/* ---------- bot commands from the dashboard ---------- */
// minimal Discord markdown: code blocks, inline code, bold, italics, -# small text; everything else stays plain text
function discordMd(text) {
	const parts = String(text).replace(/\u001b\[[\d;]*m/g, '').split(/```(?:\w*\n)?/);
	return parts.map((p, i) => {
		if (i % 2) return `<pre>${esc(p.replace(/\n$/, ''))}</pre>`;
		return esc(p)
			.replace(/`([^`\n]+)`/g, '<code>$1</code>')
			.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
			.replace(/__([^_]+)__/g, '<u>$1</u>')
			.replace(/(^|\n)-# ([^\n]*)/g, '$1<span class="muted">$2</span>')
			.replace(/&lt;t:(\d+)(?::\w)?&gt;/g, (m, t) => esc(fmtDayClock(+t)))
			.replace(/&lt;@&amp;?\d+&gt;/g, '@you');
	}).join('');
}
function renderReplyItems(items) {
	return items.map((it) => {
		const color = it.color ? `#${(+it.color).toString(16).padStart(6, '0')}` : '';
		const style = color ? ` style="border-left-color:${color}"` : '';
		const url = it.file ? `/api/replyfile?name=${encodeURIComponent(it.file)}` : '';
		if (it.type === 'image') return `<div class="reply"${style}><a href="${url}" target="_blank"><img src="${url}" alt="${esc(it.name || 'image')}"></a></div>`;
		if (it.type === 'video') return `<div class="reply"${style}><video src="${url}" controls preload="metadata" playsinline></video><a class="muted" href="${url}" download="${esc(it.name || 'clip.mp4')}">Download</a></div>`;
		if (it.type === 'file') return `<div class="reply"${style}><a href="${url}" download="${esc(it.name || 'file')}">${esc(it.name || 'file')}</a></div>`;
		return `<div class="reply"${style}>${discordMd(it.text || '')}</div>`;
	}).join('');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// sends "?text" to Natro, waits for the answer and shows it in out; clips keep updating until the video is there
async function runCmd(text, out, { onDone } = {}) {
	text = String(text).trim().replace(/^[?!/.]/, '');
	if (!text) return;
	const box = typeof out === 'string' ? $(out) : out;
	if (box) box.innerHTML = `<div class="reply wait">Running <code>?${esc(text)}</code>…</div>`;
	let id;
	try {
		const res = await api('/api/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'cmd', text }) });
		id = (await res.json()).id;
	} catch (e) {
		if (box) box.innerHTML = '<div class="reply err">Could not reach the macro. Is Natro open?</div>';
		return;
	}
	if (/^questfields?\b/i.test(text)) questFieldsShown = id;
	return pollReply(id, text, box, { onDone });
}

// waits for the replies of a command; t0 is when the command was sent (earlier when picking up a run after a reload)
async function pollReply(id, text, box, { onDone, t0 = Date.now() } = {}) {
	const isClip = /^clip\b/i.test(text);
	const isQuestFields = /^questfields?\b/i.test(text); // answers with a start message, a screenshot and the result
	let shown = 0;
	for (let first = true; first || Date.now() - t0 < (isQuestFields ? 600000 : isClip ? 240000 : 60000); first = false) {
		await sleep(shown ? 3000 : 1000);
		let data;
		try { data = await (await api(`/api/reply?id=${id}`)).json(); } catch (e) { continue; }
		if (data.pending) continue;
		const items = data.items || [];
		if (items.length !== shown) {
			shown = items.length;
			if (box) box.innerHTML = renderReplyItems(items);
			if (onDone) onDone(items);
		}
		if (items.some((it) => it.color === 16711731)) return items;
		if (isQuestFields ? items.some((it) => /Gather fields set to|gather fields were not changed/.test(it.text || '')) : (!isClip || items.some((it) => it.type === 'video'))) return items;
	}
	if (!shown && box) box.innerHTML = '<div class="reply err">No answer from Natro. Is the macro window open?</div>';
}

document.addEventListener('click', (e) => {
	const b = e.target.closest('[data-cmd]');
	if (!b || b.disabled) return;
	if (b.dataset.confirm && !confirm(b.dataset.confirm)) return;
	b.disabled = true;
	setTimeout(() => { b.disabled = false; }, 1500);
	const cmd = b.dataset.cmd;
	runCmd(cmd, b.dataset.out || null, { onDone: (items) => { if (/^clip/.test(cmd) && items.some((it) => it.type === 'video')) loadClips(); if (/^(planter|questfields?)\b/.test(cmd)) setTimeout(loadConfig, 1500); } });
});
$('#ovTokOn')?.addEventListener('change', (e) => {
	runCmd(`set TokenChase ${e.target.checked ? 1 : 0}`, '#ovTokReply', { onDone: () => setTimeout(loadConfig, 1000) });
	e.target.blur();
});
$('#ovTokList')?.addEventListener('change', () => {
	const list = [...document.querySelectorAll('#ovTokList [data-tok]:checked')].map((c) => c.dataset.tok.replace(/[^A-Za-z0-9 ]/g, '')).join(',');
	runCmd(`set TokenChaseList ${list || '<blank>'}`, '#ovTokReply', { onDone: () => setTimeout(loadConfig, 1000) });
});
$('#ovTokTune')?.addEventListener('submit', async (e) => {
	e.preventDefault();
	const w = Math.min(400, Math.max(10, parseInt($('#ovTokWalk').value, 10) || 100));
	const v = Math.min(120, Math.max(0, parseInt($('#ovTokVar').value, 10) || 0));
	runCmd(`set TokenChaseWalk ${w}`, '#ovTokReply');
	setTimeout(() => runCmd(`set TokenChaseVariation ${v}`, '#ovTokReply', { onDone: () => setTimeout(loadConfig, 1000) }), 1200);
});
$('#ovQuestLoop')?.addEventListener('change', (e) => {
	runCmd(`set AutoQuestLoop ${e.target.checked ? 1 : 0}`, '#ovQuestReply', { onDone: () => setTimeout(loadConfig, 1000) });
	e.target.blur();
});
$('#ovQuestAvoid')?.addEventListener('submit', (e) => {
	e.preventDefault();
	const v = $('#ovQuestAvoidText').value.replace(/[^A-Za-z ,]/g, '').trim();
	runCmd(`set QuestAvoidFields ${v || '<blank>'}`, '#ovQuestReply', { onDone: () => setTimeout(loadConfig, 1000) });
	$('#ovQuestAvoidText').blur();
});
$('#ovGoNow')?.addEventListener('submit', (e) => {
	e.preventDefault();
	runCmd(`goto ${$('#ovGoWhere').value}`, '#ovQuestReply');
});
function questDoneHint() {
	const a = $('#ovQuestDoneAction')?.value, v = $('#ovQuestDoneValue');
	if (!v) return;
	v.hidden = !(a === 'Gather fields' || a === 'Load preset');
	v.placeholder = a === 'Load preset' ? 'preset name' : 'fields, e.g. Pine Tree, Rose';
}
$('#ovQuestDoneAction')?.addEventListener('change', (e) => { e.target.dataset.dirty = '1'; questDoneHint(); });
$('#ovQuestDoneValue')?.addEventListener('input', (e) => { e.target.dataset.dirty = '1'; });
$('#ovQuestDone')?.addEventListener('submit', (e) => {
	e.preventDefault();
	const a = $('#ovQuestDoneAction').value;
	const v = $('#ovQuestDoneValue').value.replace(/[^\w ,-]/g, '').trim();
	if (a === 'Load preset' && !v) { $('#ovQuestDoneValue').focus(); return; }
	runCmd(`set QuestDoneAction ${a}`, '#ovQuestReply');
	setTimeout(() => runCmd(`set QuestDoneValue ${v || '<blank>'}`, '#ovQuestReply', { onDone: () => { delete $('#ovQuestDoneAction').dataset.dirty; delete $('#ovQuestDoneValue').dataset.dirty; setTimeout(loadConfig, 1000); } }), 1200);
});
// show the last Set fields from quests run (also when it is still running) after a reload or on another device
let questFieldsShown = '';
async function resumeQuestFields() {
	let last;
	try { last = await (await api('/api/questfields-last')).json(); } catch (e) { return; }
	if (!last || !last.id || last.id === questFieldsShown || (Date.now() / 1000 - last.time) > 86400) return;
	questFieldsShown = last.id;
	pollReply(last.id, 'questfields', $('#ovQuestReply'), { t0: last.time * 1000, onDone: () => setTimeout(loadConfig, 1500) });
}
resumeQuestFields();
// the Quests card shows the saved quest progress itself, so Refresh only reloads it (no duplicate text reply)
$('#ovQuestRefresh')?.addEventListener('click', () => { $('#ovQuestReply').innerHTML = ''; loadConfig(); });

// quests: Natro reads the quest log, then the card refreshes; the bot's text answer is not needed here
$('#ovQuestRead').addEventListener('click', () => {
	const b = $('#ovQuestRead'), msg = $('#ovQuestMsg');
	b.disabled = true;
	msg.textContent = 'Reading the quest log…';
	$('#ovQuestReply').innerHTML = '';
	runCmd('quests', null, { onDone: (items) => {
		const err = items.find((i) => i.color === 16711731);
		msg.textContent = err ? (err.text || '').replace(/[`*]/g, '').split('\n')[0] : `updated ${fmtClock(Date.now() / 1000)}`;
		setTimeout(loadConfig, 1000);
		b.disabled = false;
	} });
	setTimeout(() => { b.disabled = false; }, 60000);
});

// before starting: show what the macro will gather and the quests, then start from the sheet
async function showStartSheet(btn) {
	const sheet = $('#startSheet');
	let g = {};
	try { g = ((await (await api('/api/settings')).json()).values || {}).Gather || {}; } catch (e) { g = (store.config.Gather || {}); }
	const rows = [];
	for (let n = 1; n <= 7; n++) {
		const f = g[`FieldName${n}`];
		if (!f || f === 'None') continue;
		rows.push(`<tr><td>${n}</td><td><b>${esc(f)}</b></td><td>${esc(g[`FieldPattern${n}`] || '–')} ${esc(g[`FieldPatternSize${n}`] || '')}</td><td>${g[`FieldUntilMins${n}`] ? `${esc(g[`FieldUntilMins${n}`])} min` : '–'}</td><td>${g[`FieldUntilPack${n}`] ? `${esc(g[`FieldUntilPack${n}`])}%` : '–'}</td><td>${esc(g[`FieldReturnType${n}`] || '')}</td></tr>`);
	}
	$('#ssFields').innerHTML = rows.length ? `<tr><th>#</th><th>Field</th><th>Pattern</th><th>Time</th><th>Bag</th><th>Return</th></tr>${rows.join('')}` : '<tr><td class="muted">No gather fields set.</td></tr>';
	$('#ssQuests').innerHTML = $('#ovQuests').innerHTML || '';
	sheet.hidden = false;
	requestAnimationFrame(() => sheet.classList.add('open'));
	$('#ssGo').onclick = () => { closeSheet(); btn.dataset.confirmed = '1'; btn.click(); };
}
function closeSheet() { const s = $('#startSheet'); s.classList.remove('open'); setTimeout(() => { s.hidden = true; }, 250); }
$('#ssCancel').addEventListener('click', closeSheet);
$('#startSheet').addEventListener('click', (e) => { if (e.target.id === 'startSheet') closeSheet(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#startSheet').hidden) closeSheet(); });

// close Roblox; a running macro is stopped first, otherwise it would just reconnect
document.addEventListener('click', async (e) => {
	const b = e.target.closest('[data-closeroblox]');
	if (!b || b.disabled) return;
	const st = macroStatus().cls;
	const running = st === 'running' || st === 'paused';
	if (!confirm(running ? 'Stop the macro and close Roblox?' : 'Close Roblox?')) return;
	b.disabled = true;
	if (running) { await sendAction('stop'); await sleep(2500); }
	await runCmd('close Roblox', b.dataset.closeroblox);
	b.disabled = false;
});

// temperatures in the top bar and the cool down card on Remote control
function tempCls(v) { return v == null ? '' : v >= 85 ? 'offline' : v >= 75 ? 'paused' : 'running'; }
function renderTemps() {
	const t = (store.pc && store.pc.temps) || {}, pill = $('#tempPill');
	const parts = [['GPU', t.gpu], ['CPU', t.cpu]].filter(([, v]) => v != null);
	pill.hidden = !parts.length;
	if (parts.length) {
		const hi = Math.max(...parts.map(([, v]) => v));
		pill.className = `state bat ${tempCls(hi)}`;
		$('#tempText').textContent = parts.map(([k, v]) => `${k} ${v}°`).join(' · ');
	}
	const c = store.pc && store.pc.cool, box = $('#coolState');
	if (!box) return;
	$('#coolGo').hidden = !!c; $('#coolCancel').hidden = !c;
	const now = $('#coolNow');
	now.textContent = parts.length ? `Now: ${parts.map(([k, v]) => `${k} ${v}°C`).join(', ')}` : 'No temperatures from this PC (GPU needs an NVIDIA driver).';
	if (!c) { box.textContent = ''; return; }
	const mins = Math.floor((store.now - c.since) / 60);
	box.innerHTML = c.phase === 'closing' ? 'Stopping the macro and closing Roblox…'
		: `<b>Cooling down</b> for ${mins} min. Starts again at GPU ≤ ${c.gpu}°C and CPU ≤ ${c.cpu}°C, or after ${c.maxMin} min.`;
}
$('#coolGo').addEventListener('click', async () => {
	if (!confirm('Stop the macro, close Roblox, and start again when the PC has cooled down?')) return;
	const body = { gpu: +$('#coolGpu').value, cpu: +$('#coolCpu').value, maxMin: +$('#coolMax').value };
	try { localStorage.setItem('natro-cool', JSON.stringify(body)); } catch (e) { /* private mode */ }
	try { await api('/api/cooldown', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch (e) { $('#coolState').textContent = 'Could not reach the dashboard server.'; }
	loadLive();
});
$('#coolCancel').addEventListener('click', async () => {
	try { await api('/api/cooldown', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cancel: true }) }); } catch (e) { /* offline */ }
	loadLive();
});
try { const c = JSON.parse(localStorage.getItem('natro-cool') || 'null'); if (c) { $('#coolGpu').value = c.gpu; $('#coolCpu').value = c.cpu; $('#coolMax').value = c.maxMin; } } catch (e) { /* ignore */ }

/* commands page */
const CMD_CHIPS = ['help', 'planters', 'timers', 'quests', 'report', 'preset list', 'get FieldName1', 'screenshot', 'log'];
const cmdHistory = [];
$('#cmdChips').innerHTML = CMD_CHIPS.map((c) => `<button type="button" class="chip" data-fill="${esc(c)}">?${esc(c)}</button>`).join('');
$('#cmdChips').addEventListener('click', (e) => { const c = e.target.closest('[data-fill]'); if (c) { $('#cmdInput').value = c.dataset.fill; $('#cmdInput').focus(); } });
$('#cmdForm').addEventListener('submit', (e) => {
	e.preventDefault();
	const text = $('#cmdInput').value.trim();
	if (!text) return;
	$('#cmdInput').value = '';
	const hist = $('#cmdHistory');
	if (!cmdHistory.length) hist.innerHTML = '';
	cmdHistory.push(text);
	const card = document.createElement('div');
	card.className = 'hist';
	card.innerHTML = `<div class="hist-head"><code>?${esc(text.replace(/^[?!/.]/, ''))}</code><span class="muted">${fmtClock(Date.now() / 1000)}</span></div><div class="reply-box"></div>`;
	hist.prepend(card);
	runCmd(text, card.querySelector('.reply-box'), { onDone: (items) => { if (/^clip/i.test(text) && items.some((it) => it.type === 'video')) loadClips(); } });
});
$('#cmdInput').addEventListener('keydown', (e) => {
	if (e.key !== 'ArrowUp' || !cmdHistory.length) return;
	e.preventDefault();
	$('#cmdInput').value = cmdHistory[cmdHistory.length - 1];
});

/* ---------- planters page ---------- */
function renderPlanters() {
	const p = store.config.Planters || {}, now = store.now;
	const cards = [];
	for (let i = 1; i <= 3; i++) {
		const name = p[`PlanterName${i}`];
		const has = name && name !== 'None';
		const harvest = +p[`PlanterHarvestTime${i}`] || 0, left = harvest - now;
		const nectar = p[`PlanterNectar${i}`], est = +p[`PlanterEstPercent${i}`] || 0;
		let time = '<span class="muted">empty</span>', pct = 0;
		if (has) {
			if (harvest > 2e9) time = '<span class="muted">manual</span>';
			else if (left <= 0) { time = '<span class="ready">Ready</span>'; pct = 100; }
			else { time = fmtDur(left); pct = est ? Math.min(100, est) : 0; }
		}
		cards.push(`<div class="card pcard">
			<div class="card-head"><span class="eyebrow">Slot ${i}</span>${has ? `<span class="muted" title="${esc(fmtDayClock(harvest))}">${harvest < 2e9 ? `harvest ${esc(fmtDayClock(harvest))}` : ''}</span>` : ''}</div>
			<div class="pname">${has ? esc(prettyPlanter(name)) : 'No planter'}</div>
			<div class="meta">${has ? `${esc(p[`PlanterField${i}`] || '')}${nectar && nectar !== 'None' ? ` · ${esc(nectar)}` : ''}${est ? ` · est. ${Math.round(est)}%` : ''}` : 'Natro places one when it is its turn.'}</div>
			<div class="ptime">${time}</div>
			<div class="progress"><div style="width:${pct}%"></div></div>
			<div class="btn-grid">
				<button type="button" class="btn ok" data-cmd="planter harvest ${i}" data-out="#plReply" ${has ? '' : 'disabled'}>Harvest now</button>
				<button type="button" class="btn" data-cmd="planter screenshot ${i}" data-out="#plReply" ${has ? '' : 'disabled'}>Screenshot</button>
				<button type="button" class="btn" data-cmd="planter smoking ${i}" data-out="#plReply" ${has ? '' : 'disabled'}>Mark smoking</button>
				<button type="button" class="btn danger" data-cmd="planter clear ${i}" data-out="#plReply" data-confirm="Clear slot ${i}? Natro forgets this planter." ${has ? '' : 'disabled'}>Clear slot</button>
			</div>
			<form class="row" data-slot="${i}"><input type="text" value="0:30:00" aria-label="Time h:m:s" ${has ? '' : 'disabled'}>
				<button type="submit" class="btn" data-op="add" ${has ? '' : 'disabled'}>+ time</button><button type="submit" class="btn" data-op="sub" ${has ? '' : 'disabled'}>− time</button></form>
		</div>`);
	}
	const keep = document.activeElement && document.activeElement.closest('#plCards');
	if (!keep) $('#plCards').innerHTML = cards.join('');
}
$('#plCards').addEventListener('submit', (e) => {
	e.preventDefault();
	const f = e.target.closest('form[data-slot]');
	const op = (e.submitter && e.submitter.dataset.op) || 'add';
	const t = f.querySelector('input').value.trim();
	if (!/^\d{1,2}(:\d{1,2}){0,2}$/.test(t)) { $('#plReply').innerHTML = '<div class="reply err">Use h:m:s, for example 0:30:00.</div>'; return; }
	runCmd(`planter ${op} ${t} ${f.dataset.slot}`, '#plReply', { onDone: () => setTimeout(loadConfig, 1500) });
});

/* ---------- fields & settings ---------- */
let settingsData = null, setSection = null;
async function loadSettings() {
	try { settingsData = await (await api('/api/settings')).json(); } catch (e) { return; }
	renderSettings();
}
function settingInput(key, value) {
	const meta = settingsData.settable[key];
	if (!meta) return `<span class="ro">${esc(value)}</span>`;
	if (meta.choices && meta.choices.length) {
		const opts = meta.choices.map((c) => c === '<blank>' ? '' : c);
		if (!opts.some((c) => c.toLowerCase() === String(value).toLowerCase())) opts.unshift(value);
		return `<select data-key="${esc(key)}">${opts.map((c) => `<option value="${esc(c)}"${c.toLowerCase() === String(value).toLowerCase() ? ' selected' : ''}>${esc(c === '' ? '(none)' : c)}</option>`).join('')}</select>`;
	}
	return `<input type="text" data-key="${esc(key)}" value="${esc(value)}">`;
}
function renderSettings() {
	if (!settingsData) return;
	const v = settingsData.values || {};
	const g = v.Gather || {};
	const cols = [['FieldName', 'Field'], ['FieldPattern', 'Pattern'], ['FieldPatternSize', 'Size'], ['FieldUntilMins', 'Minutes'], ['FieldUntilPack', 'Until bag %'], ['FieldReturnType', 'Return'], ['FieldSprinklerLoc', 'Sprinkler']];
	const slots = Object.keys(g).filter((k) => /^FieldName\d+$/.test(k)).map((k) => +k.slice(9)).sort((a, b) => a - b);
	const focus = document.activeElement;
	if (!(focus && focus.closest('#gfTable'))) {
		$('#gfTable').innerHTML = `<tr><th>Slot</th>${cols.map(([, l]) => `<th>${esc(l)}</th>`).join('')}</tr>` + slots.map((n) =>
			`<tr><td>${n}</td>${cols.map(([k]) => `<td>${g[k + n] !== undefined ? settingInput(k + n, g[k + n]) : '<span class="ro">–</span>'}</td>`).join('')}</tr>`).join('');
	}
	const sections = Object.keys(v);
	if (!setSection || !sections.includes(setSection)) setSection = sections.includes('Gather') ? 'Gather' : sections[0];
	const q = $('#setFilter').value.trim().toLowerCase();
	$('#setTabs').innerHTML = sections.map((s) => `<button type="button" data-sec="${esc(s)}" class="${!q && s === setSection ? 'on' : ''}">${esc(s)}</button>`).join('');
	if (focus && focus.closest('#setTable')) return;
	const rows = [];
	for (const s of q ? sections : [setSection]) for (const [k, val] of Object.entries(v[s] || {})) {
		if (q && !k.toLowerCase().includes(q) && !String(val).toLowerCase().includes(q)) continue;
		const can = !!settingsData.settable[k];
		rows.push(`<tr><td>${q ? `<span class="muted">${esc(s)} · </span>` : ''}${esc(k)}</td><td>${settingInput(k, val)}</td><td>${can ? `<button type="button" class="ghost sm" data-save="${esc(k)}">Save</button>` : ''}</td></tr>`);
		if (rows.length > 400) break;
	}
	$('#setTable').innerHTML = rows.join('') || '<tr><td colspan="3" class="muted">Nothing found.</td></tr>';
}
function saveSetting(key, value, msgEl) {
	const v = String(value).trim() === '' ? '<blank>' : String(value).trim();
	if (msgEl) msgEl.textContent = `Saving ${key}…`;
	runCmd(`set ${key} ${v}`, null, { onDone: (items) => {
		const t = items.map((i) => i.text || '').join(' ').replace(/[`*]/g, '');
		if (msgEl) msgEl.textContent = t || 'Saved';
		// a new field also gets that field's saved defaults (pattern, size, time...) in Natro, so read again a bit later
		for (const ms of [1200, 4000]) setTimeout(() => { loadSettings(); loadConfig(); }, ms);
	} });
}
$('#gfTable').addEventListener('change', (e) => {
	const el = e.target.closest('[data-key]');
	if (el) saveSetting(el.dataset.key, el.value, $('#gfMsg'));
});
$('#setTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-sec]'); if (b) { setSection = b.dataset.sec; $('#setFilter').value = ''; renderSettings(); } });
$('#setFilter').addEventListener('input', renderSettings);
$('#setTable').addEventListener('click', (e) => {
	const b = e.target.closest('[data-save]');
	if (!b) return;
	const el = b.closest('tr').querySelector('[data-key]');
	const msg = document.createElement('span');
	msg.className = 'saved';
	b.replaceWith(msg);
	saveSetting(b.dataset.save, el.value, msg);
});
$('#setTable').addEventListener('keydown', (e) => {
	if (e.key === 'Enter' && e.target.matches('input[data-key]')) { const b = e.target.closest('tr').querySelector('[data-save]'); if (b) b.click(); }
});

/* ---------- presets ---------- */
async function loadPresets() {
	let list = [];
	try { list = (await (await api('/api/presets')).json()).presets || []; } catch (e) { /* offline */ }
	$('#presetList').innerHTML = list.length ? list.map((p) => `<li><b>${esc(p.name)}</b><span class="muted">${esc(fmtDayClock(p.time))}</span>
		<button type="button" class="btn" data-cmd="preset load ${esc(p.name)}" data-out="#presetReply" data-confirm="Load preset '${esc(p.name)}'? Natro restarts with these settings.">Load</button>
		<button type="button" class="ghost" data-cmd="preset delete ${esc(p.name)}" data-out="#presetReply" data-confirm="Delete preset '${esc(p.name)}'?">Delete</button></li>`).join('')
		: '<li class="muted">No presets yet.</li>';
}
$('#presetForm').addEventListener('submit', (e) => {
	e.preventDefault();
	const name = $('#presetName').value.trim();
	if (!/^[\w -]{1,32}$/.test(name)) return;
	runCmd(`preset save ${name}`, '#presetReply', { onDone: () => setTimeout(loadPresets, 800) });
});
$('#presetRefresh').addEventListener('click', loadPresets);
$('#presetList').addEventListener('click', (e) => { if (e.target.closest('[data-cmd]')) setTimeout(loadPresets, 3000); });

/* ---------- clips ---------- */
async function loadClips() {
	let list = [];
	try { list = (await (await api('/api/clips')).json()).clips || []; } catch (e) { return; }
	const box = $('#clipList');
	const key = list.map((c) => c.name + c.time).join('|');
	if (box.dataset.key === key) return;
	box.dataset.key = key;
	box.innerHTML = list.length ? list.map((c) => {
		const url = `/api/clipfile?name=${encodeURIComponent(c.name)}`;
		return `<div class="card clip"><video src="${url}" controls preload="metadata" playsinline></video>
			<div class="card-head"><span>${esc(fmtDayClock(c.time))}</span><a class="muted" href="${url}" download="${esc(c.name)}">Download · ${(c.size / 1048576).toFixed(1)} MB</a></div></div>`;
	}).join('') : '<div class="empty">No clips yet. Record one with the buttons above.</div>';
}

/* ---------- logs ---------- */
$('#logTabs').addEventListener('click', (e) => {
	const b = e.target.closest('[data-log]');
	if (!b) return;
	for (const x of $$('#logTabs button')) x.classList.toggle('on', x === b);
	for (const p of $$('.log-pane')) p.hidden = p.dataset.pane !== b.dataset.log;
	if (b.dataset.log === 'debug' && !$('#dbgText').dataset.loaded) loadDebugLog();
});
async function loadDebugLog() {
	const pre = $('#dbgText');
	pre.textContent = 'Loading…';
	try {
		pre.textContent = await (await api(`/api/debuglog?lines=${$('#dbgLines').value}`)).text() || 'The debug log is empty.';
		pre.dataset.loaded = '1';
		pre.scrollTop = pre.scrollHeight;
	} catch (e) { pre.textContent = 'Could not read the debug log.'; }
}
$('#dbgLoad').addEventListener('click', loadDebugLog);

// copy that also works over plain http on a phone, where navigator.clipboard is not available
async function copyText(text, area) {
	try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch (e) { /* fall back */ }
	const ta = area || Object.assign(document.createElement('textarea'), { value: text });
	if (!area) { ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.append(ta); }
	ta.removeAttribute('readonly');
	ta.focus(); ta.select(); ta.setSelectionRange(0, text.length);
	let ok = false;
	try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
	if (area) ta.setAttribute('readonly', ''); else ta.remove();
	return ok;
}
function download(name, blob) {
	const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
	document.body.append(a); a.click(); a.remove();
	setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
$('#helpMake').addEventListener('click', async () => {
	const btn = $('#helpMake'), msg = $('#helpMsg');
	btn.disabled = true;
	msg.textContent = 'Natro is putting the report together…';
	try {
		await api('/api/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'helplog' }) });
		await sleep(2500);
		for (let i = 0; i < 20; i++) {
			const res = await fetch('/api/helplog', { cache: 'no-store', headers: { 'X-Natro': '1' } });
			if (res.ok) {
				$('#helpText').value = await res.text();
				$('#helpCopy').disabled = $('#helpSave').disabled = false;
				msg.textContent = 'Ready. Copy it and paste it in the help channel.';
				return;
			}
			await sleep(1000);
		}
		msg.textContent = 'No report came back. Is the Natro window open?';
	} catch (e) { msg.textContent = 'Could not reach the macro.'; }
	finally { btn.disabled = false; }
});
$('#helpCopy').addEventListener('click', async () => {
	const ok = await copyText($('#helpText').value, $('#helpText'));
	$('#helpMsg').textContent = ok ? 'Copied.' : 'Select the text and copy it by hand.';
});
$('#helpSave').addEventListener('click', () => download('natro-help-log.txt', new Blob([$('#helpText').value], { type: 'text/plain' })));

/* ---------- backup ---------- */
$('#bkExport').addEventListener('click', async () => {
	const btn = $('#bkExport'), msg = $('#bkExportMsg');
	btn.disabled = true;
	msg.textContent = 'Making the backup…';
	const since = Math.floor(Date.now() / 1000) - 5;
	try {
		await api('/api/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'exportsettings' }) });
		await sleep(3000);
		for (let i = 0; i < 40; i++) {
			const info = await (await api('/api/settings-backup?info=1')).json();
			if (info.ready && info.time >= since) {
				msg.innerHTML = `Ready (${(info.size / 1024).toFixed(0)} KB). <a href="/api/settings-backup" download>Download again</a>`;
				location.href = '/api/settings-backup';
				return;
			}
			await sleep(1500);
		}
		msg.textContent = 'No backup came back. Is the Natro window open?';
	} catch (e) { msg.textContent = 'Could not reach the macro.'; }
	finally { btn.disabled = false; }
});
$('#bkFile').addEventListener('change', () => { $('#bkImport').disabled = !$('#bkFile').files.length; });
$('#bkImport').addEventListener('click', async () => {
	const file = $('#bkFile').files[0], msg = $('#bkImportMsg');
	if (!file) return;
	if (file.size > 20 * 1048576) { msg.textContent = 'That file is too big (20 MB at most).'; return; }
	if (macroStatus().cls === 'running' || macroStatus().cls === 'paused') { msg.textContent = 'Stop the macro first.'; return; }
	if (!confirm(`Load the settings from ${file.name}? Natro restarts with them. Your current settings are kept in settings_before_import.`)) return;
	$('#bkImport').disabled = true;
	msg.textContent = 'Uploading…';
	try {
		const res = await fetch('/api/import-settings', { method: 'POST', headers: { 'X-Natro': '1', 'Content-Type': 'application/zip' }, body: file });
		const data = await res.json().catch(() => ({}));
		msg.textContent = res.ok ? 'Uploaded. Natro loads the settings and restarts; watch the activity log.' : `Not loaded: ${data.error || res.status}`;
	} catch (e) { msg.textContent = 'Could not reach the macro.'; }
	finally { $('#bkImport').disabled = false; }
});

/* ---------- wiring ---------- */
document.addEventListener('click', (e) => {
	const b = e.target.closest('[data-action]');
	if (b && !b.disabled) {
		if (b.dataset.action === 'stop' && !confirm('Stop the macro?')) return;
		if (b.dataset.action === 'start' && !b.dataset.confirmed) { showStartSheet(b); return; }
		delete b.dataset.confirmed;
		sendAction(b.dataset.action, b);
	}
});
$('#anRange').addEventListener('click', (e) => {
	const b = e.target.closest('button'); if (!b) return;
	store.anRange = +b.dataset.range;
	for (const x of $$('#anRange button')) x.classList.toggle('on', x === b);
	renderAnalytics();
});
$('#grRange').addEventListener('click', (e) => {
	const b = e.target.closest('button'); if (!b) return;
	store.grHours = +b.dataset.hours;
	for (const x of $$('#grRange button')) x.classList.toggle('on', x === b);
	renderGraphs();
});
$('#logFilter').addEventListener('input', renderLog);
$('#repList').addEventListener('click', (e) => { const b = e.target.closest('[data-report]'); if (b) { reportSel = b.dataset.report; renderReports(); } });
setInterval(refreshHoneyShot, 2000);
// live game stream on the Overview, about 3 pictures a second; only asks while this tab is visible,
// so Status.ahk stops taking pictures within a few seconds of hiding or closing the tab
let gameTimer = 0, gameBusy = false;
function gameWanted() { return store.page === 'overview' && !document.hidden && !!(store.live && store.alive && store.live.roblox); }
function refreshGameShot() {
	clearTimeout(gameTimer);
	const box = $('#ovGameShot'), img = $('#ovGameImg');
	if (!gameWanted()) { if (!(store.live && store.live.roblox)) box.hidden = true; gameTimer = setTimeout(refreshGameShot, 1000); return; }
	if (gameBusy) return;
	gameBusy = true;
	const next = new Image();
	const done = (ok) => { gameBusy = false; gameTimer = setTimeout(refreshGameShot, ok ? 330 : 1000); };
	next.onload = () => { img.src = next.src; box.hidden = false; done(true); };
	next.onerror = () => done(false);
	next.src = `/api/game?ts=${Date.now()}`;
}
document.addEventListener('visibilitychange', refreshGameShot);
setTimeout(refreshGameShot, 1000);
$('#feedJump').addEventListener('click', () => { const f = $('#ovFeed'); f.scrollTop = f.scrollHeight; $('#feedJump').hidden = true; });
$('#ovFeed').addEventListener('scroll', () => { const f = $('#ovFeed'); if (f.scrollTop + f.clientHeight >= f.scrollHeight - 24) $('#feedJump').hidden = true; });
setupAlerts();
$('#themeBtn').addEventListener('click', () => {
	const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
	document.documentElement.dataset.theme = next;
	try { localStorage.setItem('natro-theme', next); } catch (e) { /* private mode */ }
	renderPage();
});
// on a wide screen the button folds the menu away (remembered), on a phone it slides the menu in
$('#menuBtn').addEventListener('click', () => {
	if (matchMedia('(max-width: 860px)').matches) { $('#side').classList.toggle('open'); return; }
	const closed = document.documentElement.classList.toggle('side-closed');
	try { localStorage.setItem('natro-side', closed ? 'closed' : 'open'); } catch (e) { /* private mode */ }
	setTimeout(renderPage, 250);
});
$('#scrim').addEventListener('click', () => $('#side').classList.remove('open'));
let resizeTimer;
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderPage, 200); });
addEventListener('hashchange', route);

route();
loadLive();
loadConfig();
loadHistory();
setInterval(loadLive, 2000);
setInterval(loadConfig, 15000);
setInterval(loadHistory, 60000);
