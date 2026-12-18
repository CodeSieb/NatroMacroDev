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
		store.live = data.live;
		store.online = true;
	} catch (e) {
		store.online = false;
	}
	renderLive();
}

async function loadConfig() {
	try { store.config = await (await api('/api/config')).json(); } catch (e) { /* keep old */ }
	if (store.page === 'overview') renderOverviewSlow();
	if (store.page === 'analytics') renderAnalytics();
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
	const W = el.clientWidth || 600, H = el.clientHeight || 220, m = { l: 48, r: 10, t: 8, b: 22 };
	const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' }, el);
	const ticks = niceTicks(yMin, yMax);
	const y0 = ticks[0], y1 = ticks[ticks.length - 1];
	const x = (t) => m.l + (t - from) / (to - from || 1) * (W - m.l - m.r);
	const y = (v) => H - m.b - (v - y0) / (y1 - y0 || 1) * (H - m.t - m.b);
	for (const v of ticks) {
		svgEl('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: v === y0 ? 'baseline' : 'gridline' }, svg);
		svgEl('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end' }, svg).textContent = yFmt(v);
	}
	const tt = timeTicks(from, to, W - m.l - m.r);
	for (const t of tt.ticks) svgEl('text', { x: x(t), y: H - 6, 'text-anchor': 'middle' }, svg).textContent = tt.fmt(t);
	return { svg, W, H, m, x, y, y0 };
}

// line or area over time; gaps longer than gap seconds break the line
function lineChart(el, points, { color = 'var(--line)', area = true, yFmt = fmtNum, from, to, zero = false, max = null, gap = 600, label = '' } = {}) {
	if (!points.length) return empty(el, 'No data in this range yet.');
	let lo = Math.min(...points.map((p) => p[1])), hi = Math.max(...points.map((p) => p[1]));
	if (zero) lo = 0;
	if (max !== null) hi = Math.max(hi, max);
	if (hi === lo) { hi = hi + Math.max(1, Math.abs(hi) * 0.05); lo = zero ? 0 : lo - Math.max(1, Math.abs(lo) * 0.05); }
	const f = frame(el, lo, hi, from, to, yFmt);
	const segs = [];
	let cur = [];
	for (let i = 0; i < points.length; i++) {
		if (i && points[i][0] - points[i - 1][0] > gap) { segs.push(cur); cur = []; }
		cur.push(points[i]);
	}
	segs.push(cur);
	for (const s of segs) {
		const d = s.map((p, i) => `${i ? 'L' : 'M'}${f.x(p[0]).toFixed(1)},${f.y(p[1]).toFixed(1)}`).join('');
		if (area && s.length > 1) {
			svgEl('path', { d: `${d}L${f.x(s[s.length - 1][0]).toFixed(1)},${f.y(f.y0)}L${f.x(s[0][0]).toFixed(1)},${f.y(f.y0)}Z`, fill: color, 'fill-opacity': 0.14, stroke: 'none' }, f.svg);
		}
		if (s.length === 1) svgEl('circle', { cx: f.x(s[0][0]), cy: f.y(s[0][1]), r: 2.5, fill: color }, f.svg);
		else svgEl('path', { d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, f.svg);
	}
	// hover layer: crosshair + nearest point
	const cross = svgEl('line', { y1: f.m.t, y2: f.H - f.m.b, class: 'cross', visibility: 'hidden' }, f.svg);
	const dot = svgEl('circle', { r: 4, fill: color, stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden' }, f.svg);
	const hit = svgEl('rect', { x: f.m.l, y: 0, width: f.W - f.m.l - f.m.r, height: f.H, fill: 'transparent' }, f.svg);
	hit.addEventListener('mousemove', (evt) => {
		const r = f.svg.getBoundingClientRect(), px = (evt.clientX - r.left) * f.W / r.width;
		const t = from + (px - f.m.l) / (f.W - f.m.l - f.m.r) * (to - from);
		let best = points[0];
		for (const p of points) if (Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p;
		cross.setAttribute('x1', f.x(best[0])); cross.setAttribute('x2', f.x(best[0])); cross.setAttribute('visibility', 'visible');
		dot.setAttribute('cx', f.x(best[0])); dot.setAttribute('cy', f.y(best[1])); dot.setAttribute('visibility', 'visible');
		showTip(evt, `${fmtDayClock(best[0])}<br><b>${esc(label)} ${esc(yFmt(best[1]))}</b>`);
	});
	hit.addEventListener('mouseleave', () => { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); hideTip(); });
}

// vertical bars per time bucket, rounded data end, 2px gap
function barChart(el, buckets, size, { color = 'var(--honey)', yFmt = fmtNum, tipFn } = {}) {
	if (!buckets.length || !buckets.some((b) => b.v > 0)) return empty(el, 'No honey recorded in this range yet.');
	const from = buckets[0].t, to = buckets[buckets.length - 1].t + size;
	const f = frame(el, 0, Math.max(...buckets.map((b) => b.v)), from, to, yFmt);
	const bw = Math.max(2, f.x(from + size) - f.x(from) - 2);
	for (const b of buckets) {
		const x0 = f.x(b.t) + 1, y0 = f.y(0), y1 = f.y(b.v), h = y0 - y1;
		const g = svgEl('g', {}, f.svg);
		if (h > 0.5) {
			const r = Math.min(4, bw / 2, h);
			svgEl('path', { d: `M${x0},${y0}V${y1 + r}Q${x0},${y1} ${x0 + r},${y1}H${x0 + bw - r}Q${x0 + bw},${y1} ${x0 + bw},${y1 + r}V${y0}Z`, fill: color }, g);
		}
		const hit = svgEl('rect', { x: x0 - 1, y: f.m.t, width: bw + 2, height: f.H - f.m.t - f.m.b, fill: 'transparent' }, g);
		hit.addEventListener('mousemove', (evt) => showTip(evt, tipFn(b)));
		hit.addEventListener('mouseleave', hideTip);
	}
}

// small step chart for one buff
function miniChart(el, points, from, to, max, color, name) {
	el.innerHTML = '';
	const W = el.clientWidth || 220, H = el.clientHeight || 60;
	const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}` }, el);
	const x = (t) => (t - from) / (to - from || 1) * W, y = (v) => H - 1 - Math.min(v, max) / (max || 1) * (H - 4);
	svgEl('line', { x1: 0, x2: W, y1: H - 0.5, y2: H - 0.5, class: 'baseline' }, svg);
	let d = '';
	for (let i = 0; i < points.length; i++) {
		const [t, v] = points[i];
		const gap = i && t - points[i - 1][0] > 180;
		d += (i === 0 || gap) ? `M${x(t).toFixed(1)},${y(0)}L${x(t).toFixed(1)},${y(v).toFixed(1)}` : `H${x(t).toFixed(1)}V${y(v).toFixed(1)}`;
		if (i + 1 === points.length || points[i + 1][0] - t > 180) d += `H${x(t + 60).toFixed(1)}V${y(0)}`;
	}
	if (d) svgEl('path', { d, fill: color, 'fill-opacity': 0.25, stroke: color, 'stroke-width': 1.5, 'stroke-linejoin': 'round' }, svg);
	const hit = svgEl('rect', { x: 0, y: 0, width: W, height: H, fill: 'transparent' }, svg);
	hit.addEventListener('mousemove', (evt) => {
		const r = svg.getBoundingClientRect(), t = from + (evt.clientX - r.left) / r.width * (to - from);
		let best = null;
		for (const p of points) if (!best || Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p;
		if (best) showTip(evt, `${fmtDayClock(best[0])}<br><b>${esc(name)} ${best[1] > 0 ? esc(fmtBuff(name, best[1])) : 'off'}</b>`);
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
	if (store.page === 'control') renderUpdate();
	renderNow(st, recent);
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
	if (!last || st.cls === 'offline') box.innerHTML = `${esc(st.text)}`;
	else {
		// how long the macro has been in this state (e.g. gathering this field)
		let since = last.time;
		for (let i = list.length - 2; i >= 0 && list[i].state === last.state && list[i].state !== 'Gathering'; i--) since = list[i].time;
		const field = last.state === 'Gathering' ? fieldOf(last.objective) : null;
		box.innerHTML = `${esc(field && !last.objective.startsWith('Ended') ? `Gathering in ${field}` : `${last.state}: ${last.objective.split(' - ')[0]}`)} <span class="muted">for ${fmtDur(store.now - since)}</span>`;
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
	tiles($('#ovTiles'), [
		{ label: 'Current honey', value: lastHoney ? fmtNum(lastHoney.h) : '–', sub: lastHoney ? `read at ${fmtClock(lastHoney.t)}` : 'needs Windows OCR' },
		{ label: 'Session honey', value: fmtNum(earned), sub: sess.length ? `since ${fmtDayClock(sess[0].t)}` : 'no session yet' },
		{ label: 'Honey / hour', value: sessSec >= 600 ? fmtNum(earned * 3600 / sessSec) : '–', sub: 'this session' },
		{ label: 'Last hour', value: fmtNum(honeyGains(now - 3600, now).gains.reduce((a, g) => a + g.d, 0)), sub: 'honey earned' },
		{ label: 'Session time', value: fmtDur(sessSec), sub: `${new Set(store.samples.filter((s) => s.t >= from).map((s) => s.s)).size} session(s) in 24 h` },
		{ label: 'Total runtime', value: fmtDur(+cfg.TotalRuntime || 0), sub: 'all time, from Natro' }
	]);
	const r24 = honeyGains(from, now).readings;
	// zoom to the readings there are, up to 24 hours
	const cFrom = r24.length ? Math.max(from, r24[0][0] - Math.max(300, (now - r24[0][0]) * 0.05)) : from;
	$('#ovHoneyTitle').textContent = `Honey, last ${fmtDur(now - cFrom).replace(/ 0[mh]$/, '')}`;
	$('#ovHoneyNote').textContent = r24.length ? `${r24.length} readings` : '';
	lineChart($('#ovHoneyChart'), r24, { color: 'var(--honey)', from: cFrom, to: now, label: 'Honey', gap: 900 });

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
	$('#ovFields').innerHTML = fields.length ? fields.map((f) => `<li>${esc(f)}</li>`).join('') : '<li class="muted">None set</li>';
}

const QUEST_GIVERS = [['Polar', 'Polar Bear'], ['Honey', 'Honey Bee'], ['Black', 'Black Bear'], ['Brown', 'Brown Bear'], ['Bucko', 'Bucko Bee'], ['Riley', 'Riley Bee']];
function renderQuests() {
	const q = store.config.Quests || {};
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
	$('#ovQuests').innerHTML = cards.length ? cards.join('') : '<div class="empty">No quests to show. Turn on quests in Natro\'s Quests tab, and the macro reads their progress while it runs.</div>';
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
	lineChart($('#grHoney'), readings, { color: 'var(--honey)', from, to: now, label: 'Honey', gap: 900 });
	const bp = samplesIn(from, now).filter((s) => s.bp !== null).map((s) => [s.t, s.bp]);
	lineChart($('#grBackpack'), bp, { from, to: now, zero: true, max: 100, yFmt: (v) => `${Math.round(v)}%`, label: 'Backpack', area: true, gap: 180 });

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
	renderLive();
}

function route() {
	const page = (location.hash || '#overview').slice(1);
	store.page = $(`#page-${page}`) ? page : 'overview';
	for (const p of $$('.page')) p.classList.toggle('on', p.id === `page-${store.page}`);
	for (const a of $$('nav a')) a.classList.toggle('on', a.dataset.page === store.page);
	$('#side').classList.remove('open');
	hideTip();
	renderPage();
	if (store.page === 'overview') { const f = $('#ovFeed'); f.scrollTop = f.scrollHeight; }
}

/* ---------- wiring ---------- */
document.addEventListener('click', (e) => {
	const b = e.target.closest('[data-action]');
	if (b && !b.disabled) {
		if (b.dataset.action === 'stop' && !confirm('Stop the macro?')) return;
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
$('#feedJump').addEventListener('click', () => { const f = $('#ovFeed'); f.scrollTop = f.scrollHeight; $('#feedJump').hidden = true; });
$('#ovFeed').addEventListener('scroll', () => { const f = $('#ovFeed'); if (f.scrollTop + f.clientHeight >= f.scrollHeight - 24) $('#feedJump').hidden = true; });
setupAlerts();
$('#themeBtn').addEventListener('click', () => {
	const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
	document.documentElement.dataset.theme = next;
	try { localStorage.setItem('natro-theme', next); } catch (e) { /* private mode */ }
	renderPage();
});
$('#menuBtn').addEventListener('click', () => $('#side').classList.toggle('open'));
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
