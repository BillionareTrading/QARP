// app.js — Jaleel Capital QARP dashboard. Renders entirely from the decrypted
// data.json payload. No external dependencies; charts are hand-rolled SVG.

"use strict";

let DATA = null;

// Display names for non-US listings (2026-10-08, his order: "2222.SR — have it named Aramco or remove it").
// The build keeps the exchange symbol (prices/history key on it); the site shows the name everywhere,
// and fetchQuote maps it back so the live feed still asks for the real symbol.
const TICKER_ALIAS = { "2222.SR": "ARAMCO" };
const TICKER_REAL = Object.fromEntries(Object.entries(TICKER_ALIAS).map(([k, v]) => [v, k]));
// 2026-10-28 (owner: "i thought we werent gonna show a strong buy when its not re-read?"): the build's
// stale-print guard only runs when the site is rebuilt, and builds can lag hours (BSX reported before the
// open on 10-28 and the 06:36 ET build still showed STRONG BUY). This repeats the rule in the BROWSER from the
// calendar on every load: once a company's report date has arrived (US Eastern) and the rating has not been
// re-read since, no buy is shown for it, whatever the build says. Calls (the track record) are left alone.
function etToday() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}
let HOLDS = null;   // Website/holds.json — latest material headline per name (published by holds.yml)
let HOLDS_HB = null; // holds.json.heartbeat — the re-read desk's last run / next due (Track A §1c, 2026-10-30)
async function loadHolds() {
  try {
    const r = await fetch("holds.json", { cache: "no-store" });
    if (r.ok) { const j = await r.json(); HOLDS = j.news || {}; HOLDS_HB = j.heartbeat || null; }
  } catch (e) { /* no holds file yet — the build's own guard still applies */ }
}
// 2026-11-03 (owner: a stock that reports after the close keeps its rating until the report is out): a same-day
// report counts only once it is released, the build's own rule (print_dates.last_report): before the open ("bmo")
// all day, after the close ("amc") from 16:00 ET, unknown hour from 4:00 ET.
function printReleased(np, hour, today) {
  if (!np || np > today) return false;
  if (np < today) return true;
  const p = nyParts(); let h = parseInt(p.hour, 10); if (h === 24) h = 0;
  const now = h + parseInt(p.minute, 10) / 60;
  return now >= (hour === "bmo" ? 0 : hour === "amc" ? 16 : 4);
}
function clientStaleGuard(o) {
  if (!o || !Array.isArray(o.universe)) return o;
  const today = etToday();
  const BUY = new Set(["STRONGEST", "STRONG BUY", "BUY"]);
  const held = {};
  let added = 0;
  o.universe.forEach((r) => {
    if (r.stale_print) return;                       // the build already holds it
    const f = r.fresh, rev = f && f.rev, np = r.next_print;
    let why = null, date = null;
    if (np && printReleased(np, r.next_print_hour, today) && !(rev && rev >= np)) {
      why = `the company's report of ${np} is out and the rating has not been re-read since`; date = np;
    } else {
      // 2026-10-28 (owner: "IF ANY NEWS HAPPENS ON A STOCK ... THAT SHOULD TRIGGER AN AUTOMATIC REREAD"):
      // material news newer than the last re-read holds the rating until the re-read is published.
      const nw = HOLDS && HOLDS[r.ticker];
      if (nw && nw.date && !(rev && rev >= nw.date)) {
        why = `news on ${nw.date}${nw.title ? `: “${nw.title}”` : ""}, not yet re-read`; date = nw.date;
      }
    }
    if (!why) return;
    const was = r.verdict, isBuy = BUY.has(was);
    if (isBuy) { r.verdict = "HOLD-QUAL"; held[r.ticker] = was; }
    r.stale_print = { reported: date, reviewed: rev || null, verdict_before: was, held: isBuy, client: true };
    if (f) f.ok = false;
    r.under_review = isBuy ? `Not a buy until re-read: ${why}. It showed ${was} before this hold.` : `Re-read owed: ${why}.`;
    added++;
  });
  // Track A §1c (2026-10-30): the re-read desk writes a heartbeat every run (holds.json.heartbeat). 2026-11-02 (owner
  // ruling): a late desk is only REPORTED in the notice line, it NEVER holds a rating — not for hours, not for days.
  // Stocks with news the desk has not read are still held one by one (the news holds above + the build's guards).
  const hb = HOLDS_HB && HOLDS_HB.next_due ? Date.parse(HOLDS_HB.next_due) : NaN;
  if (!isNaN(hb) && Date.now() > hb + 90 * 60 * 1000 && o.meta && o.meta.stale_guard) {
    o.meta.stale_guard.heartbeat = { ok: false, client: true, last_run: HOLDS_HB.last_run, next_due: HOLDS_HB.next_due };
  }
  const byTk = {};
  o.universe.forEach((r) => { byTk[r.ticker] = r; });
  const fix = (x) => { if (x && held[x.ticker]) { x.verdict = "HOLD-QUAL"; x.under_review = byTk[x.ticker].under_review; } };
  (o.portfolio || []).forEach(fix);
  ((o.estimates && o.estimates.docket) || []).forEach(fix);
  if (added && o.meta && o.meta.stale_guard) {
    const g = o.meta.stale_guard;
    g.print_due = (g.print_due || 0) + added;
    g.held = (g.held || []).concat(Object.keys(held));
  }
  return o;
}
function applyTickerAliases(o) {
  const swap = (str) => { for (const [k, v] of Object.entries(TICKER_ALIAS)) str = str.split(k).join(v); return str; };
  if (Array.isArray(o)) return o.map(applyTickerAliases);
  if (o && typeof o === "object") {
    const out = {};
    for (const [k, v] of Object.entries(o)) out[swap(k)] = applyTickerAliases(v);
    return out;
  }
  return typeof o === "string" ? swap(o) : o;
}

/* ---------- formatting helpers ---------- */
const fmtUSD = (n, dp = 0) =>
  n == null ? "—" : (n < 0 ? "-" : "") + "$" + Math.abs(Number(n)).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
const fmtNum = (n, dp = 2) => (n == null ? "—" : Number(n).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp }));
// Share counts display like the broker app: snap to the integer when the exact
// fractional count is within 0.02 of it (10.9919 -> "11"), else keep 2dp.
const fmtShares = (n) => (n == null ? "—" : Math.abs(n - Math.round(n)) < 0.02 ? Math.round(n).toLocaleString("en-US") : fmtNum(n, 2));
const fmtPct = (n, dp = 1) => (n == null ? "—" : (n >= 0 ? "+" : "") + Number(n).toFixed(dp) + "%");
const signClass = (n) => (n == null ? "" : n > 0 ? "pos" : n < 0 ? "neg" : "muted");

/* ---------- PRIVACY SPLIT: the owner tier (2026-08-09) ----------
   Dollar amounts + share counts are NOT in the payload — they ship separately in
   private.enc, encrypted with the OWNER passcode. Until that blob is unlocked the
   fields are simply absent from DATA and every $ render shows a blurred redaction.
   Percentages (day%, P/L%, weight%), per-share prices, avg_cost and fw_x stay
   public. NEVER render a private field without going through pUSD/pSH or an
   explicit privUnlocked() branch. */
let PRIV = null;                 // decrypted private blob; null = locked
let lastPrivateIv = null;
const privUnlocked = () => !!PRIV;
const lockUSD = () => `<span class="priv-blur" role="button" title="Amounts are owner-locked — click to unlock">$•,•••</span>`;
const lockSH = () => `<span class="priv-blur" role="button" title="Amounts are owner-locked — click to unlock">•• sh</span>`;
const pUSD = (v, dp = 0) => (v == null && !privUnlocked() ? lockUSD() : fmtUSD(v, dp));

function verdictSlug(v) {
  return "v-" + String(v).toLowerCase().replace(/[^a-z]+/g, "");
}
function verdictBadge(v) {
  // Non-compliant / unscored holdings (e.g. V, RKLB) get a neutral outlined badge
  // instead of an empty cell — they're excluded from QARP on Shariah grounds.
  if (!v || v === "NOT SCORED") return `<span class="badge v-noncompliant">NON-COMPLIANT</span>`;
  return `<span class="badge ${verdictSlug(v)}">${v}</span>`;
}
// 2026-10-02 (review): the build ships under_review on a row whose rating is HELD at its earlier
// level (a 35%+ fall from the scoring price, or a one-session price reset) — the site showed a plain
// badge with no sign of it. Small tag under the badge; the full sentence is the hover + the drawer.
// 2026-11-02 (owner: "under review", "price check" ... "should NOT show on the main page ... have a backend or a
// developer mode ... and a control center ... it makes it look like the whole site is under progress and not live"):
// the main pages carry NO process tags. The same flags, with their full sentences, live in the owner-only Control
// Center tab (controlFlag + renderControlCenter). Never re-add a process tag to a public view.
function reviewTag(x) { return ""; }
// The build stamps the thesis note with the desk's process labels. Public views drop the purely procedural ones
// (a proposal not applied, an "under review" hold, "re-score halted") and give dated reviews a plain label.
function publicNote(html) {
  return String(html || "")
    .replace(/\[PROPOSED [^\]]*\]\s*/g, "")
    .replace(/\[UNDER REVIEW:[^\]]*\]\s*/g, "")
    .replace(/\s*RE-SCORE DELIBERATELY HALTED[^.\]]*\.?/g, "")
    .replace(/\[REVIEWED (\d{4}-\d\d-\d\d)[^:\]]*:\s*([^\]]*)\]/g, "<b>Reviewed $1:</b> $2")
    .replace(/\[RE-?SCORED (\d{4}-\d\d-\d\d)[^:\]]*:\s*([^\]]*)\]/g, "<b>Re-scored $1:</b> $2")
    .trim();
}
// 2027-01-01 (owner: "why is it a million words ... who is going to read that?"): the company card shows the
// newest review and the case in a few lines each; every older review sits behind one click, one per line.
function noteCut(t, soft, hard) {
  t = String(t || "").replace(/\s+/g, " ").trim();
  if (t.length <= hard) return t;
  const parts = t.split(/(?<=[a-z0-9%)"'][.!?])\s+(?=[A-Z$"(])/);
  let out = "";
  for (const p of parts) {
    if (out && (out.length + p.length + 1) > hard) break;
    out = out ? out + " " + p : p;
    if (out.length >= soft) break;
  }
  if (out.length > hard) out = out.slice(0, hard).replace(/\s+\S*$/, "") + "…";
  return out;
}
function noteDay(iso) {
  const d = new Date(iso + "T12:00:00Z");
  return isNaN(d) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
function noteCard(html) {
  const raw = String(html || "")
    .replace(/\[PROPOSED [^\]]*\]\s*/g, "")
    .replace(/\[UNDER REVIEW:[^\]]*\]\s*/g, "")
    .replace(/\s*RE-SCORE DELIBERATELY HALTED[^.\]]*\.?/g, "");
  const revs = [];
  const base = raw.replace(/\[(REVIEWED|RE-?SCORED) (\d{4}-\d\d-\d\d)([^:\]]*)(?::\s*([^\]]*))?\]\s*/g, (m, kind, day, tag, body) => {
    if (body && body.trim()) revs.push({ day, moved: /^RE/.test(kind) && kind !== "REVIEWED" && !/held/i.test(tag), body: body.trim() });
    return "";
  }).trim();
  revs.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  const word = (r) => (r.moved ? "Re-scored" : "Reviewed");
  let out = "";
  if (revs.length) out += `<p class="note-p"><b>${word(revs[0])} ${noteDay(revs[0].day)}.</b> ${noteCut(revs[0].body, 200, 330)}</p>`;
  if (base) out += `<p class="note-p"><b>The case.</b> ${noteCut(base, 220, 360)}</p>`;
  const rest = revs.length + (base ? 1 : 0);
  const long = (revs.length && revs[0].body.length > 330) || base.length > 360 || revs.length > 1;
  if (long) {
    out += `<details class="note-more"><summary>Full note${revs.length > 1 ? ` and ${revs.length - 1} earlier review${revs.length > 2 ? "s" : ""}` : ""}</summary>`
      + revs.map((r) => `<p class="note-p"><b>${word(r)} ${noteDay(r.day)}.</b> ${r.body}</p>`).join("")
      + (base ? `<p class="note-p"><b>The case.</b> ${base}</p>` : "") + `</details>`;
  }
  return out || publicNote(html);
}
// Same rule for the company description: two sentences, the rest on a click.
function aboutCard(desc) {
  const full = String(desc || "").replace(/\s+/g, " ").trim();
  const cut = noteCut(full, 150, 300);
  if (cut.length >= full.length) return esc(full);
  return `<p class="note-p">${esc(cut)}</p><details class="note-more"><summary>Full description</summary><p class="note-p">${esc(full)}</p></details>`;
}
function controlFlag(x) {
  // Track A phase 2 (2026-10-30) logic, now for the Control Center only.
  const t = x && x.under_review;
  const sp = (x && x.stale_print) || {};
  if (t && sp.kind === "cooling") return { label: "Cooling off", text: t };
  if (t && /^Data check/.test(t)) return { label: "Data check", text: t };
  if (t && /^Price check/.test(t) && !sp.held) return { label: "Price check", text: t };
  if (t) return { label: sp.held ? "Held until re-read" : "Re-read owed", text: t };
  if (x && x.pending) return { label: "Proposed", text: pendingText(x) };
  if (x && x.reads_split) return { label: "Reads split", text: "The skeptic and the analyst disagreed on the direction of this rating; the stricter read is shown." };
  return null;
}
// ---- Track A phase 2 helpers (2026-10-30): trigger words, pending proposals, "chance this is wrong" chip ----
const TRIG_WORDS = { filing: "a new filing", call: "the earnings call", guidance: "a guidance change", "8k": "an 8-K", regulator: "a regulator decision",
  analyst: "an analyst note", price: "a price move", news: "a headline", weekly: "the weekly check" };
function trigWords(t) {
  if (!t) return "";
  return String(t).split("+").map((k) => TRIG_WORDS[k.trim().toLowerCase()] || k.trim()).join(" and ");
}
const PRIMARY_TRIGS = new Set(["filing", "call", "guidance", "8k", "regulator"]);
function trigIsPrimary(t) {
  if (!t) return false;
  const parts = String(t).toLowerCase().split("+").map((x) => x.trim());
  return parts.some((x) => PRIMARY_TRIGS.has(x)) || (parts.length === 2 && parts[0] !== parts[1]);
}
function pendingText(x) {
  const pd = x && x.pending;
  if (!pd) return "";
  const dir = pd.dir === "cut" ? "a cut to" : pd.dir === "raise" ? "a move up to" : "a change to";
  return `Proposed on ${pd.date || "—"} from ${trigWords(pd.trig) || "a weak input"}: ${dir} ${pd.tier || "another tier"}. It is applied only when a new company filing confirms it` + (pd.expires ? ` (the proposal lapses ${pd.expires}).` : ".");
}
function pendingNote(d) {
  if (!d || !d.pending) return "";
  const pd = d.pending;
  return `<div class="rv-note"><b>Proposed, not applied.</b> ${esc(pendingText(d))}${pd.rs ? ` <span class="muted">${esc(pd.rs)}</span>` : ""}</div>`;
}
function pwChip(d) {
  if (!d || d.p_wrong == null) return "";
  const pct = Math.round(Number(d.p_wrong) * 100);
  return `<span class="chip pw-chip" title="The desk's own stated chance that this rating is wrong: for a buy tier, that the stock fails to beat SPUS over the next 63 trading days; for any other tier, that it does beat it. Graded afterwards in the track record.">${pct}% chance this is wrong</span>`;
}
function trackAKv(d, kv) {
  const f = d && d.fresh;
  if (f && (f.rev || f.rep)) {
    kv.push(["Last re-read", f.rev ? `${f.rev}${f.rep ? ` <span class="muted">· latest report ${f.rep}</span>` : ""}` : "—"]);
  }
  if (f && f.ev && f.ev.date) {
    kv.push(["Newest filing", `${esc(f.ev.form || "filing")} of ${esc(f.ev.date)} <span class="${f.ev.read ? "pos" : "muted"}">· ${f.ev.read ? "read by the desk" : "not yet read"}</span>`]);
  }
  if (d && d.trig) {
    kv.push(["Re-read trigger", `${esc(trigWords(d.trig))}${trigIsPrimary(d.trig) ? "" : ' <span class="muted">(not a company filing: a move up to a buy rating from it waits for a new filing; any other change applies at once)</span>'}${d.reads_split ? ' <span class="muted">· the two reads split; stricter shown</span>' : ""}`]);
  }
}
function fmtHbTime(iso) {
  // Control Center times are the owner's clock (Riyadh, UTC+3, no daylight change), whatever device he reads on.
  if (!iso) return "unknown";
  const dt = new Date(iso);
  return isNaN(dt) ? String(iso) : dt.toLocaleString("en-US", { timeZone: "Asia/Riyadh", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
// ---- Track A §5 (2026-10-30): how often the ratings were right, graded against SPUS ----
function renderCalibration() {
  const c = DATA && DATA.calibration;
  if (!c || !c.ok || !c.graded_windows) return "";
  const H = (c.horizons || [21, 63, 126]).map(String);
  const cell = (o) => (o && o.n ? `<td>${o.n}</td><td><b>${Number(o.hit).toFixed(0)}%</b>${o.n_brier ? ` <span class="muted">· odds error ${Number(o.brier).toFixed(2)}</span>` : ""}</td>` : `<td class="muted">—</td><td class="muted">—</td>`);
  const order = (typeof VERDICT_ORDER !== "undefined" && VERDICT_ORDER) || ["STRONGEST", "STRONG BUY", "BUY", "HOLD-QUAL", "AVOID", "STRONG AVOID"];
  const tiers = order.filter((t) => c.by_tier && c.by_tier[t]);
  const byH = c.by_horizon || {};
  const trigs = Object.keys(c.by_trig || {}).filter((k) => k !== "legacy");
  const rec = (c.recent_90d && c.recent_90d.by_tier) || {};
  const recLine = tiers.map((t) => (rec[t] && rec[t]["21"] && rec[t]["21"].n ? `${t} ${Number(rec[t]["21"].hit).toFixed(0)}% of ${rec[t]["21"].n}` : null)).filter(Boolean).join(" · ");
  return `<div class="card cal-card">
    <h3>How often the ratings are right <span class="fw-sub">every rating graded against SPUS after 21, 63 and 126 trading days</span></h3>
    <p class="dca-intro">A buy-tier rating counts as <b>right</b> when the stock beat SPUS over the window; a HOLD or AVOID counts as right when it did not.
      <b>${c.calls}</b> ratings, <b>${c.graded_windows}</b> windows graded so far (as of ${esc(c.bench_asof || c.asof || "")}); ${c.open_windows || 0} windows are still open.</p>
    <div class="cal-grid">
      <table class="cal-table"><thead><tr><th>Window</th><th>Graded</th><th>Right</th></tr></thead><tbody>
        ${H.map((h) => `<tr><td>${h} days</td>${cell(byH[h])}</tr>`).join("")}</tbody></table>
      <table class="cal-table"><thead><tr><th>Rating</th><th>21d graded</th><th>Right</th><th>63d graded</th><th>Right</th></tr></thead><tbody>
        ${tiers.map((t) => `<tr><td>${esc(t)}</td>${cell(c.by_tier[t]["21"])}${cell(c.by_tier[t]["63"])}</tr>`).join("")}</tbody></table>
    </div>
    ${recLine ? `<p class="cal-note">Last 90 days, 21-day windows: ${esc(recLine)}.</p>` : ""}
  </div>`;
}
// 2026-10-27 (owner: "i need a way to know which are fresh"): every rating row ships
// fresh = {rev: last re-read, rep: last report, ok}. ok = re-read AFTER the latest report.
function freshOf(x) {
  if (!x) return null;
  if (x.fresh !== undefined) return x.fresh;
  const u = x.ticker && DATA && DATA.universe ? DATA.universe.find((r) => r.ticker === x.ticker) : null;
  return u ? u.fresh : null;
}
function freshShort(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
// 2026-10-28 (owner: "I dont like ... that it shows re-read on this date. THE whole point of the site is that
// it should be up to date"): every name is now re-checked at least weekly, so an up-to-date rating shows NO
// tag; only a rating waiting on a new report is flagged ("under review"). One line above each table says how
// much of the universe was checked this week (freshLine). The drawer keeps one plain sentence.
function freshSentence(x) {
  const f = freshOf(x);
  if (!f || !f.ok) return "";
  const u = x && x.ticker && DATA && DATA.universe ? DATA.universe.find((r) => r.ticker === x.ticker) : null;
  const nx = (x && x.next_print) || (u && u.next_print);
  const head = f.week ? "Up to date: checked this week, and no new earnings report since."
                      : "No new earnings report since this was rated; its weekly check is next in line.";
  return head + (nx ? ` Next report ${freshShort(nx)} — re-read within hours of it.` : "");
}
function freshTag(x) {
  return "";
}
function freshLine() {
  return "";   // 2026-11-02 (owner): no status line on the main pages; the Control Center carries it
}
// ---- CONTROL CENTER (owner-only tab, 2026-11-02) ---------------------------------------------------------------
// Everything the desk is working on (ratings held until a re-read and why, price checks, cooling-off proposals, data
// checks, filings not yet read, the re-read desk's schedule) lives here and never on the public pages. The tab shows
// only on a device where the owner passcode is unlocked.
function renderControlCenter() {
  const el = document.getElementById("cc-body");
  if (!el || !DATA || !privUnlocked()) return;
  const m = DATA.meta || {}, g = m.stale_guard || {};
  // the heartbeat in holds.json lands within a minute of each desk run; the payload's copy is as old as the build
  let hb = g.heartbeat || {};
  if (HOLDS_HB && HOLDS_HB.last_run && (!hb.last_run || Date.parse(HOLDS_HB.last_run) > Date.parse(hb.last_run))) hb = HOLDS_HB;
  const due = hb.next_due ? Date.parse(hb.next_due) : NaN;
  const known = !!hb.last_run && !isNaN(due);
  const late = known ? Date.now() > due + 90 * 60 * 1000 : true;
  const lateH = late && !isNaN(due) ? Math.max(1, Math.round((Date.now() - due) / 3600000)) : null;
  const owned = new Set((DATA.portfolio || []).map((x) => x.ticker));
  // Redesign 2026-11-03 (owner: no tiles, no empty space): one flat sheet — a status strip, a two-column ledger of
  // the counts with the names behind each one, the flagged table in its own scroll pane, the grading table.
  const names = (a, cap) => {
    const l = (a || []).map((t) => String(t).split(":")[0]);
    if (!l.length) return `<span class="cc-none">none</span>`;
    const show = cap ? l.slice(0, cap) : l;
    return show.map((t) => `<span class="cc-t${owned.has(t) ? " own" : ""}">${esc(t)}</span>`).join("") +
      (l.length > show.length ? `<span class="cc-more">+${l.length - show.length} more</span>` : "");
  };
  const n = (a) => (Array.isArray(a) ? a.length : 0);
  const rows = [], seen = new Set();
  const add = (x) => {
    if (!x || !x.ticker || seen.has(x.ticker)) return;
    const f = controlFlag(x); if (!f) return;
    seen.add(x.ticker);
    const sp = x.stale_print || {}, fr = x.fresh || {};
    rows.push({ t: x.ticker, n: x.name || x.ticker, v: x.verdict, before: sp.verdict_before, held: !!sp.held, owned: owned.has(x.ticker),
      label: f.label, text: f.text, rev: fr.rev, rep: fr.rep, ev: fr.ev, pw: x.p_wrong, trig: x.trig });
  };
  (DATA.universe || []).forEach(add);
  (DATA.portfolio || []).forEach(add);
  rows.sort((a, b) => (b.held - a.held) || (b.owned - a.owned) || a.label.localeCompare(b.label) || a.t.localeCompare(b.t));
  const asOf = new Date(asOfDate(m.date) + "T12:00:00");
  const oldSh = (DATA.universe || []).filter((u) => u.shariah_asof && (asOf - new Date(u.shariah_asof + "T12:00:00")) / 86400000 > 120).map((u) => u.ticker);
  const df = m.drift && m.drift.flagged, driftN = Array.isArray(df) ? df.length : (Number(df) || 0);
  const c = DATA.calibration || {}, trigs = Object.keys(c.by_trig || {}).filter((k) => k !== "legacy");
  // 1. status strip: is the desk running and on time?
  const strip = [
    ["Desk", !known ? "Unknown" : late ? "Behind schedule" : "On schedule", !known ? "warn" : late ? "warn" : "ok"],
    ["Last run", esc(fmtHbTime(hb.last_run)), ""],
    ["Next due", esc(fmtHbTime(hb.next_due)) + (lateH ? ` · ${lateH} h late` : ""), lateH ? "warn" : ""],
    ["Build", m.built_at ? esc(fmtHbTime(m.built_at)) : "—", ""],
    (() => {
      // 2026-11-06 (owner: the board showed the previous close two hours into the session while this strip said
      // everything was on time): the strip now says which session the payload's prices come from, and turns red
      // when the US session is open and the payload still carries an earlier session or is over 90 minutes old.
      const sess = m.price_session ? String(m.price_session) : "", open = marketOpenNow();
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const ageMin = m.built_at ? Math.round((Date.now() - Date.parse(m.built_at)) / 60000) : NaN;
      // 2026-11-09: the bell bake starts 09:37 ET and lands ~09:45 ET. Until 10:05 ET the earlier close is expected, so
      // say when today's prices are due; past that it is a real miss and turns red.
      const etMin = (() => { const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
        return +p.find((x) => x.type === "hour").value * 60 + +p.find((x) => x.type === "minute").value; })();
      if (open && sess && sess !== today && etMin < 10 * 60 + 5) return ["Prices", `Session open · today's prices due by 10:05 ET`, "warn"];
      if (open && sess && sess !== today) return ["Prices", `Session open · still the ${esc(sess)} close`, "bad"];
      if (open && !isNaN(ageMin) && ageMin > 90) return ["Prices", `Session open · ${ageMin} min old`, "bad"];
      if (open) return ["Prices", `Today's session · ${isNaN(ageMin) ? "age unknown" : ageMin + " min old"}`, "ok"];
      return ["Prices", sess ? `Close of ${esc(sess)}` : "—", ""];
    })(),
    ["Ratings check", g.ok === false ? "Failed" : "Ran", g.ok === false ? "warn" : "ok"],
    ["Data as of", esc(pricesAsOf()), ""],   // 2026-11-06: the prices' session, same as the top bar; never contradicts the Prices line
  ].map(([k, v, cls]) => `<div><div class="cc-l">${k}</div><div class="cc-v${cls ? " " + cls : ""}">${v}</div></div>`).join("");
  // 2. the ledger: what is being held back, and what needs a human. Same eleven counts as before, same flags.
  const vcls = (k, warn) => (k ? (warn ? "warn" : "") : "zero");
  const ledger = [
    ["Checked in 7 days", `${g.checked_7d != null ? g.checked_7d : "—"} of ${g.universe != null ? g.universe : "—"}`, `${g.weekly_due || 0} weekly checks due`, ""],
    ["Waiting on a new report", String(g.print_due || 0), "rated before the company's newest report", vcls(g.print_due, false)],
    ["Fundamentals drift since last read", String(driftN), m.drift && m.drift.date ? `weekly scan of ${esc(m.drift.date)}; the re-read desk clears it` : "", vcls(driftN, false)],
    ["Waiting on a read after a price move", String(n(g.price_due)),
      (g.price_late && g.price_late.length ? `late: ${names(g.price_late)}` : (n(g.price_due) ? `queued for the desk's next run: ${names(g.price_due)}` : "")),
      (g.price_late && g.price_late.length ? "bad" : vcls(n(g.price_due), false))],   // 2026-11-08: the badge disagrees with the live score; red once a full session passed unread
    ["Held until re-read", String(n(g.held)), names(g.held), vcls(n(g.held), true)],
    ["Cooling off", String(n(g.cooling)), names(g.cooling), vcls(n(g.cooling), false)],
    ["New filing not read", String(n(g.by_evidence)), names(g.by_evidence), vcls(n(g.by_evidence), false)],
    ["Data checks", String(n(m.data_check)), names(m.data_check), vcls(n(m.data_check), true)],
    ["Shariah table mismatches", String(n(m.gate1_mismatch)), names(m.gate1_mismatch), vcls(n(m.gate1_mismatch), true)],
    ["Shariah verdicts > 120 days", String(oldSh.length), names(oldSh, 40), vcls(oldSh.length, true)],
  ];
  if (g.ok === false) ledger.unshift(["Freshness check", "Failed", esc(g.error || ""), "warn"]);
  const ledgerHtml = ledger.map(([k, v, d, cls]) => `<div class="cc-row"><div class="cc-l">${k}</div><div class="cc-v${cls ? " " + cls : ""}">${v}</div><div class="cc-d">${d}</div></div>`).join("");
  // 3. every flagged rating with its reason; the count line breaks the total down by flag
  const byFlag = {};
  rows.forEach((r) => { byFlag[r.label] = (byFlag[r.label] || 0) + 1; });
  const flagLine = Object.keys(byFlag).sort((a, b) => byFlag[b] - byFlag[a]).map((k) => `${byFlag[k]} ${esc(k.toLowerCase())}`).join(" · ");
  const strong = (l) => /^(Held|Re-read owed|Data check|Reads split)/.test(l);
  const fil = (ev) => (ev && ev.date ? `${esc(ev.form || "filing")} ${esc(ev.date)} <span class="${ev.read ? "pos" : "cc-dim"}">${ev.read ? "read" : "not read"}</span>` : "—");
  const badge = (v) => verdictBadge(v).replace('class="badge ', 'class="badge sm ');
  const flagged = rows.length ? `<div class="cc-pane"><table class="cc-table"><thead><tr><th>Stock</th><th>Rating shown</th><th>Flag</th><th>Why</th><th class="num">Last re-read</th><th class="num">Latest report</th><th class="num">Newest filing</th><th class="num">Odds wrong</th></tr></thead><tbody>
    ${rows.map((r) => `<tr data-ticker="${esc(r.t)}"><td class="cc-stk"><b>${esc(r.t)}</b>${r.owned ? '<span class="cc-own">owned</span>' : ""}<span class="cc-nm">${esc(r.n)}</span></td>
      <td>${badge(r.v)}${r.before && r.before !== r.v ? `<span class="cc-was">was ${esc(r.before)}</span>` : ""}</td>
      <td><span class="cc-flag${strong(r.label) ? " strong" : ""}">${esc(r.label)}</span>${r.trig ? `<div class="cc-sub">${esc(trigWords(r.trig))}</div>` : ""}</td>
      <td class="cc-why"><div class="cc-clip" title="${esc(r.text)}">${esc(r.text)}</div></td>
      <td class="num">${esc(r.rev || "—")}</td><td class="num">${esc(r.rep || "—")}</td><td class="num">${fil(r.ev)}</td>
      <td class="num">${r.pw != null ? Math.round(Number(r.pw) * 100) + "%" : "—"}</td></tr>`).join("")}
    </tbody></table></div>` : `<div class="cc-empty">Nothing flagged: every rating is up to date.</div>`;
  // 4. how right the re-reads have been, by what triggered them
  const cn = (o) => (o && o.n ? String(o.n) : "—"), ch = (o) => (o && o.n ? `${Number(o.hit).toFixed(0)}%` : "—");
  const grading = trigs.length ? `<div class="cc-pane"><table class="cc-table cc-grade"><thead><tr><th>Trigger</th><th class="num">21 days graded</th><th class="num">Right</th><th class="num">63 days graded</th><th class="num">Right</th></tr></thead><tbody>
      ${trigs.map((t) => { const o = c.by_trig[t] || {}; return `<tr><td>${esc(trigWords(t) || t)}</td><td class="num">${cn(o["21"])}</td><td class="num"><b>${ch(o["21"])}</b></td><td class="num">${cn(o["63"])}</td><td class="num"><b>${ch(o["63"])}</b></td></tr>`; }).join("")}</tbody></table></div>`
    : `<div class="cc-empty">Starts with the ratings opened after October 30, 2026; older ratings carry no stated odds.</div>`;
  // 5. owner's list (2026-12-21, "Build the list"): stocks that would be BUY or better at band 4+ if a fair value were cut
  // only when a business score fell. Rides in private.enc (fair_value_cuts.py); changes no rating shown anywhere.
  const fvc = (PRIV && PRIV.fair_value_cuts) || null, fvRows = (fvc && fvc.rows) || [];
  const uniBy = new Map((DATA.universe || []).map((x) => [x.ticker, x]));
  const isBuy = (v) => /^(BUY|STRONG BUY|STRONGEST)$/.test(v || "");
  const fvTable = fvRows.length ? `<div class="cc-pane"><table class="cc-table" style="min-width:860px"><thead><tr><th>Stock</th><th>Rating shown</th><th class="num">Band</th><th class="num">Price</th><th class="num">Fair value before cuts</th><th class="num">Above price</th><th>Rating without cuts</th><th class="num">Cuts set aside</th></tr></thead><tbody>
    ${fvRows.map((r) => { const u = uniBy.get(r.t) || {}, px = u.price != null ? u.price : r.price, up = px ? (r.fv / px - 1) * 100 : null, v = u.verdict || r.v;
      return `<tr data-ticker="${esc(r.t)}"><td class="cc-stk"><b>${esc(r.t)}</b>${owned.has(r.t) ? '<span class="cc-own">owned</span>' : ""}<span class="cc-nm">${esc(r.n || "")}</span></td>
      <td>${badge(v)}</td><td class="num">${u.dcf != null ? Number(u.dcf).toFixed(1) : Number(r.band).toFixed(1)}</td>
      <td class="num">${fmtNum(px, 2)}</td><td class="num">${fmtNum(r.fv, 2)}<div class="cc-sub">set ${esc(r.set || "")}</div></td>
      <td class="num"><b>${up == null ? "—" : fmtPct(up, 0)}</b></td>
      <td>${badge(r.rv)}<span class="cc-was">band ${esc(String(r.rb))}</span></td>
      <td class="num">${esc(String(r.cuts))}<div class="cc-sub">latest ${esc(r.last || "—")}</div></td></tr>`; }).join("")}
    </tbody></table></div>` : `<div class="cc-empty">${fvc ? "No stock is on this list today." : "This list arrives with the next data update."}</div>`;
  const fvSec = `<div class="cc-sec"><h3>Fair value cut with no change in the business · ${fvRows.length}</h3><span>BUY or better at band 4+ if a fair value were cut only when a business score fell · ${fvRows.filter((r) => isBuy((uniBy.get(r.t) || {}).verdict || r.v)).length} are rated BUY on the site (listed first) · a study list, not picks: the rule has not passed its test (next run after Feb 10, 2027)</span></div>${fvTable}`;
  el.innerHTML = `<div class="cc">
    <div class="cc-kick"><div><b>Control Center</b> · owner view · times in Riyadh</div><div>Nothing here appears on the public pages · tap a row to open the stock</div></div>
    <div class="cc-strip">${strip}</div>
    <div class="cc-ledger">${ledgerHtml}</div>
    <div class="cc-sec"><h3>Flagged ratings · ${rows.length}</h3><span>${flagLine || "none"}</span></div>
    ${flagged}
    ${fvSec}
    <div class="cc-sec"><h3>Grading by re-read trigger</h3><span>every re-read graded against SPUS after 21 and 63 trading days</span></div>
    ${grading}
  </div>`;
  el.querySelectorAll("tr[data-ticker]").forEach((tr) => tr.addEventListener("click", () => openDrawer(tr.dataset.ticker)));
}
function syncControlTab() {
  const btn = document.getElementById("tab-btn-control");
  if (!btn) return;
  const on = privUnlocked();
  btn.hidden = !on;
  if (!on) {
    if (btn.classList.contains("active")) { const d = document.querySelector('.tab[data-tab="daily"]'); if (d) d.click(); }
    return;
  }
  renderControlCenter();
  // 2026-11-06: the Prices line ages with the clock, so the sheet re-renders once a minute while unlocked.
  if (!_ccTick) _ccTick = setInterval(() => { try { if (privUnlocked()) renderControlCenter(); } catch (e) { console.error("control center", e); } }, 60000);
  if (!_ccHashUsed && location.hash === "#control") { _ccHashUsed = true; if (!btn.classList.contains("active")) btn.click(); }
}
let _ccHashUsed = false;
let _ccTick = null;
function paintFreshLines() {
  const h = freshLine();
  ["u-fresh", "p-fresh"].forEach((id) => { const el = document.getElementById(id); if (el) el.innerHTML = h; });
}

/* ---------- header tooltips (tap the ⓘ) ---------- */
const TIPS = {
  ext: { t: "Pre-Mkt / After Hrs", d: "The stock's price OUTSIDE regular trading (pre-market 4:00–9:30 AM ET, after-hours 4:00–8:00 PM ET) and its move vs. the last regular close. Thinner trading than the regular session — treat it as an indication, not a fill price. The Day column always stays the last regular session's move. This column appears only while a fresh extended-session quote exists and disappears when the market opens." },
  qarp: { t: "QARP", d: "Quality At a Reasonable Price — a 0–100 score blending business quality (60%) with value/DCF (40%). Higher is better; 72+ is a Strong Buy. See the Framework tab for the full method." },
  dcf: { t: "DCF score (1–5)", d: "How cheap the stock is vs. an estimate of its fair value. 5 = deep value (>30% upside), 3 = fairly priced, 1 = expensive." },
  sector_pe: { t: "Sector P/E — trailing → forward", d: "The middle (median) price ÷ earnings of the Shariah-compliant stocks on this site in the same sector, on the last 12 months and on next year's estimate. Compare it with the stock's own P/E beside it: a lower number than its sector means the stock is priced below its peers on earnings. Loss-making companies have no P/E and are left out, and so are sectors with fewer than five companies. It covers only the stocks listed here, not the whole market. Not part of the QARP score." },
  peg: { t: "PEG — P/E against earnings growth", d: "The forward P/E divided by the percentage growth in earnings per share that analysts expect for the next fiscal year. Example: a forward P/E of 20 with earnings expected to grow 20% gives 1.0. Below 1 means the price is low against that growth; above 2 means it is high against it. It rests on one year of analyst estimates, so it moves when the estimates move. No figure is shown when earnings are expected to fall, when either year is a loss, when the growth is above 200% (the starting year is too small to compare against) or too small to divide by, or when there are no estimates. Estimates from Yahoo Finance; the ratio is worked out on this site." },
  pe: { t: "P/E — trailing → forward", d: "Price ÷ earnings on the last 12 months (trailing) vs. the next 12 months' estimate (forward). Shown side by side so the trailing-vs-forward gap is visible at a glance. A big drop (e.g. 23 → 7) means earnings are expected to surge — trailing understates how cheap it is; a rise means earnings are expected to fall. ↻ marks a CYCLICAL: for those, the DCF is anchored on forward / through-cycle earnings, not the distorted trailing number. N/A = no positive earnings on that basis (a loss). Not part of the QARP score — a read-through for auditing the valuation." },
  mech: { t: "Quality (out of 105)", d: "The quality half of QARP — the sum of five dimensions: Valuation, Growth, Moat & Returns, Balance Sheet, and Capital Allocation." },
  verdict: { t: "Verdict", d: "The QARP score turned into a call: ≥85 Strongest, ≥72 Strong Buy, ≥66 Buy, ≥60 Hold-Qual, 35–59 Avoid, <35 Strong Avoid." },
  gate: { t: "Momentum gate", d: "Value decides WHAT to buy; the tape decides WHEN. GO = price above its 50-day average (uptrend — a Buy verdict is actionable). TURN = reclaimed the 20-day but still under the 50-day (bottoming attempt, early). WAIT = below both — the knife is still falling; the verdict stands but acting on it means fighting the tape. Kept beside QARP, never mixed into the score." },
  calls: { t: "Calls", d: "Every verdict this name has received, as dated calls. Each call locks its entry price when issued: closed calls (🔒) show the return locked when the verdict changed on a re-score; the open call (→) marks to the live price. Daily price moves never change a call — only deliberate re-scores do." },
  catalyst: { t: "X Pulse & Event", d: "Two real signals, nothing invented. THE BAR: today's X (Twitter) post mix on covered names (holdings + strong buys) — green bullish / gray neutral / red bearish, from actual posts Grok read; a thin gray 'quiet' bar means under 5 substantive posts, which is a finding, not a default. THE DOT: a dated event from the desk's ledger (● date · countdown), frozen when first verified and kept until it passes. Hover = the crowd's theme + freshest headline. Click the row for the full catalyst card. Every name carries a date: brass ● = a verified catalyst from the desk ledger; muted ○ = the next scheduled print (a calendar item, not a catalyst). No data at all = the tap-to-read chip." },
  div: { t: "Dividends", d: "Forward annual dividend per share, with the yield (rate ÷ current price) beneath. N/A = the company pays no dividend. Refreshed in the daily build." },
  div_income: { t: "Dividend income", d: "What the position pays per year: shares × annual dividend rate, before the 30% US tax withheld from a non-US holder. N/A = non-payer. The Dividends box above shows the total for stocks and funds." },
  gain: { t: "Unrealized P/L", d: "Paper profit/loss on positions you still hold (current value minus cost basis). It is NOT money in the bank — it changes with every tick and excludes anything already sold. Realized profits from completed sells will be tracked separately." },
  gain_pct: { t: "Unrealized P/L %", d: "The same unrealized paper profit/loss, as a percent of what you paid for the position." },
  scorecard: { t: "Track record", d: "Each name is grouped by the verdict it FIRST received, then we measure its price change since that date. If the framework works, returns should step down from Strong Buy to Avoid. Alpha = that return minus the S&P over the same window, isolating skill from market drift." },
  ic: { t: "Information Coefficient", d: "Spearman rank correlation between each name's first verdict and its return since. Method: rank all names by verdict, rank them again by return, then correlate the two rank-lists — ρ = cov(rank_verdict, rank_return) / (σ_v · σ_r). With no ties this equals 1 − 6·Σd² / [n(n²−1)], where d is each name's rank difference. Scale −1…+1: +1 = perfect ordering, 0 = no signal, negative = backwards. Real factor ICs are small (+0.05–0.10 is good) — read the trend over many days, not one." },
};
function infoBtn(key) {
  return TIPS[key] ? `<button class="info-btn" type="button" data-tip="${key}" aria-label="What is ${TIPS[key].t}?">i</button>` : "";
}
function initTips() {
  let tip = document.getElementById("tip");
  if (!tip) { tip = document.createElement("div"); tip.id = "tip"; tip.hidden = true; document.body.appendChild(tip); }
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".info-btn");
    if (btn) {
      e.preventDefault(); e.stopPropagation();
      const info = TIPS[btn.dataset.tip];
      if (!info) return;
      tip.innerHTML = `<span class="tip-title">${info.t}</span>${info.d}`;
      const tw = Math.min(250, window.innerWidth - 20);
      tip.style.width = tw + "px";
      tip.hidden = false;
      const r = btn.getBoundingClientRect();
      let left = Math.max(10, Math.min(r.left + r.width / 2 - tw / 2, window.innerWidth - tw - 10));
      tip.style.left = left + "px";
      tip.style.top = (r.bottom + 8) + "px";
      const th = tip.getBoundingClientRect().height;
      if (r.bottom + 8 + th > window.innerHeight - 8) tip.style.top = Math.max(8, r.top - th - 8) + "px";
      return;
    }
    if (!tip.hidden && !e.target.closest("#tip")) tip.hidden = true;
  });
  window.addEventListener("scroll", () => { tip.hidden = true; }, true);
}

const SECTOR_COLORS = [
  "#2563eb", "#0891b2", "#16a34a", "#b45309", "#7c3aed",
  "#db2777", "#ea580c", "#64748b", "#ca8a04", "#e11d48",
  "#0d9488", "#4f46e5",
];
const VERDICT_ORDER = ["STRONGEST", "STRONG BUY", "BUY", "HOLD-QUAL", "AVOID", "STRONG AVOID"];
const VERDICT_COLOR = {
  "STRONGEST": "#0e7a4f", "STRONG BUY": "#16a34a", "BUY": "#0891b2",
  "HOLD-QUAL": "#b45309", "AVOID": "#64748b", "STRONG AVOID": "#be123c",
};
const VERDICT_ABBR = {
  "STRONGEST": "BEST", "STRONG BUY": "S.BUY", "BUY": "BUY",
  "HOLD-QUAL": "HOLD", "AVOID": "AVOID", "STRONG AVOID": "S.AVOID",
};
const vAbbr = (v) => VERDICT_ABBR[v] || v || "?";
// Verdict-trend cell: "held", or "S.BUY → BUY" colored by DIRECTION (upgrade green /
// downgrade amber) with the full dated path on hover. Direction is informational, not
// a value judgment — a downgrade can be a winning call (the Since % column shows outcome).
// Calls column: every deliberate verdict (a "call"), dated, with its return — closed
// calls show the LOCKED return (entry -> re-score price); the open call marks to the
// live price. Built from DATA.calls grouped by ticker (lazy, cached).
let _callsByTk = null;
function callsFor(tk) {
  if (!_callsByTk) {
    _callsByTk = {};
    (DATA.calls || []).forEach((c) => (_callsByTk[c.ticker] = _callsByTk[c.ticker] || []).push(c));
    Object.values(_callsByTk).forEach((l) => l.sort((a, b) => (a.start_date || "").localeCompare(b.start_date || "")));
  }
  return _callsByTk[tk] || [];
}
function openCallReturn(tk, livePx) {
  const open = callsFor(tk).find((c) => c.open);
  if (!open || !open.start_price) return -1e9;
  return ((livePx || open.exit_price) / open.start_price - 1) * 100;
}
function callsCell(tk, livePx) {
  const all = callsFor(tk);
  if (!all.length) return `<span class="muted">—</span>`;
  // 2026-12-03 (owner: too much empty space in the tables): a name with five past calls made its row five
  // lines tall. The row shows the newest call; the earlier ones are counted beside it, listed on hover, and
  // shown in full in the stock's detail view.
  const list = all.slice(-1), older = all.slice(0, -1);
  const olderTip = older.map((c) => `${c.verdict} ${c.start_date} to ${c.end_date || "now"}: ${c.return_pct != null ? fmtPct(c.return_pct, 1) : "n/a"}`).join(" · ");
  const more = older.length ? `<span class="call-more" title="${esc("Earlier calls: " + olderTip)}">+${older.length} earlier</span>` : "";
  return list.map((c) => {
    const ret = c.open && livePx && c.start_price ? (livePx / c.start_price - 1) * 100 : c.return_pct;
    const when = c.open
      ? `${(c.start_date || "").slice(5)} →`
      : `${(c.start_date || "").slice(5)}–${(c.end_date || "").slice(5)}`;
    return `<div class="call-line ${c.open ? "open" : "closed"}" title="${c.verdict} called ${c.start_date} @ $${c.start_price}${c.open ? " — open, marks to current price" : ` — closed ${c.end_date} @ $${c.exit_price} (locked)`}">
      <span class="badge sm ${verdictSlug(c.verdict)}">${vAbbr(c.verdict)}</span>
      <span class="call-when">${when}</span>
      <b class="${signClass(ret)}">${fmtPct(ret, 1)}</b>${c.open ? "" : `<span class="call-lock">🔒</span>`}${more}
    </div>`;
  }).join("");
}
// Every call on a name, oldest first: the stock's detail view shows this list (the table row shows the newest).
function callsFull(tk, livePx) {
  return callsFor(tk).map((c) => {
    const ret = c.open && livePx && c.start_price ? (livePx / c.start_price - 1) * 100 : c.return_pct;
    const when = c.open ? `${c.start_date} → now` : `${c.start_date} to ${c.end_date}`;
    return `<div class="call-line ${c.open ? "open" : "closed"}">
      <span class="badge sm ${verdictSlug(c.verdict)}">${vAbbr(c.verdict)}</span>
      <span class="call-when">${when} · $${c.start_price}${c.open ? "" : ` to $${c.exit_price}`}</span>
      <b class="${signClass(ret)}">${fmtPct(ret, 1)}</b>${c.open ? "" : `<span class="call-lock">🔒</span>`}
    </div>`;
  }).join("");
}
// Momentum gate (overlay — beside QARP, never inside it). Value decides WHAT, the
// tape decides WHEN: GO = above 50DMA, TURN = reclaimed 20DMA, WAIT = knife falling.
// LIVE: state recomputes from the current price against the day's MA levels on every
// price tick (the averages only move once a day, so this is the correct intraday gate).
function gateNow(x) {
  const m = x.mom;
  if (!m) return null;
  if (m.ma50 && m.ma20 && x.price > 0) {
    const state = x.price >= m.ma50 ? "GO" : x.price >= m.ma20 ? "TURN" : "WAIT";
    return { state, vs50: +((x.price / m.ma50 - 1) * 100).toFixed(1) };
  }
  return m; // old payloads without MA levels: fall back to build-time state
}
function momGate(x) {
  const m = gateNow(x);
  if (!m) return `<span class="muted">—</span>`;
  const t = { GO: "tape confirms — actionable", TURN: "bottoming attempt — early", WAIT: "below 20 & 50-day — knife still falling" }[m.state];
  return `<span class="mg mg-${m.state.toLowerCase()}" title="${t} (${m.vs50 >= 0 ? "+" : ""}${m.vs50}% vs 50-day avg — live)">${m.state}</span>`;
}
function patchGateCells(ticker, u) {
  document.querySelectorAll(`#u-table tr[data-ticker="${ticker}"] .mg, #p-table tr[data-ticker="${ticker}"] .mg`)
    .forEach((el) => { el.outerHTML = momGate(u); });
}
// Catalyst tag (PREVIEW / shadow — does not affect QARP yet). Colour by strength; ⚠ = the
// proposed DCF cap would downgrade this name's "cheap" score (cheap with no catalyst = value trap).
// Big-move row lighting (2026-09-09, user GO after preview): tier 1 = |day| 5-10%
// (soft wash), tier 2 = |day| >= 10% (brighter + bold day cell). Hover answers WHY
// with the freshest news/theme line already on the row. Quiet days stay quiet.
function moveRowCls(x) {
  const d = x.day_pct;
  if (d == null) return "";
  const a = Math.abs(d);
  if (a >= 10) return d >= 0 ? "mv2-up" : "mv2-dn";
  if (a >= 5) return d >= 0 ? "mv1-up" : "mv1-dn";
  return "";
}
// 2026-10-02 (review): split into a RAW string (moveRowWhy, for setAttribute in the live patch) and
// the escaped one for innerHTML. The patch used to un-escape by hand with &amp; first, which decoded
// a headline holding a literal entity twice, so the tooltip changed between a render and a patch.
function moveRowWhy(x) {
  if (!moveRowCls(x)) return "";
  const mw = x.mover_why;
  const why = (x.catalyst && x.catalyst.news_72h) || (x.pulse && x.pulse.theme)
           || (mw && mw.h ? `${mw.h}${mw.src ? " — " + mw.src : ""}${mw.t ? ", " + mw.t : ""}` : "");
  return why ? `Why: ${why}` : `Moved ${fmtPct(x.day_pct)} today — no headline found yet (wire re-checks each bake)`;
}
function moveRowTitle(x) { return esc(moveRowWhy(x)); }

// Column cell v3 (2026-09-07, user: "a bar — green/red/neutral (its twitter
// impressions) — and major news"): X-sentiment micro-bar + dated-event line.
// The legacy insider/MA prose is dead server-side; no data = an honest dash.
function openLedgerEvent(tk) {
  return (DATA.docket || []).find((r) => r.ticker === tk && r.status === "open" && r.event_date) || null;
}
function catalystCell(x) {
  const pu = x.pulse, c = x.catalyst || {};
  const ev = openLedgerEvent(x.ticker) ||
    (c.event_date ? { event: c.event, event_date: c.event_date } : null);
  const hoverBits = [];
  if (pu && pu.theme) hoverBits.push(`X: ${pu.theme}`);
  if (c.news_72h) hoverBits.push(`Fresh: ${c.news_72h}`);
  if (ev && ev.event) hoverBits.push(`Event: ${ev.event} (${ev.event_date})`);
  const hover = esc(hoverBits.join(" · "));
  let bar = "";
  if (pu) {
    const b = pu.b || 0, n = pu.n || 0, r = pu.r || 0, t = b + n + r;
    if (!t || pu.buzz === "quiet" || pu.label === "Quiet") {
      bar = `<div class="xp-bar xp-quiet"><span class="xp-n" style="flex:1"></span></div><div class="xp-sub">quiet</div>`;
    } else {
      bar = `<div class="xp-bar">${b ? `<span class="xp-b" style="flex:${b}"></span>` : ""}${n ? `<span class="xp-n" style="flex:${n}"></span>` : ""}${r ? `<span class="xp-r" style="flex:${r}"></span>` : ""}</div>
        <div class="xp-sub">${b}↑ ${n}· ${r}↓${pu.buzz && pu.buzz !== "flat" ? ` · ${esc(pu.buzz)}` : ""}</div>`;
    }
  }
  let evLine = "";
  if (ev) {
    const dt = daysToDate(ev.event_date);
    evLine = `<div class="xp-ev">● ${paperDate(ev.event_date)}${dt != null && dt >= 0 ? ` · ${dt === 0 ? "today" : dt + "d"}` : ""}</div>`;
  } else if (x.next_print) {
    // universal fallback (2026-09-08, user: "have it on all stocks"): no verified
    // catalyst -> the next scheduled print, muted ○ so it never impersonates a brass ●.
    const dt = daysToDate(x.next_print);
    if (dt != null && dt >= 0) {
      evLine = `<div class="xp-ev xp-print" title="Next scheduled earnings — a calendar date, not a verified catalyst">○ ${paperDate(x.next_print)}${` · ${dt === 0 ? "today" : dt + "d"}`}</div>`;
    }
  } else if (x.next_print_est) {
    // Yahoo only confirms dates a few weeks out; the rest get last-print + ~91d,
    // marked "~ est" — an estimate never dresses up as a confirmed date.
    const dt = daysToDate(x.next_print_est);
    if (dt != null && dt >= 0) {
      evLine = `<div class="xp-ev xp-print" title="Estimated from the last report (~91-day cycle) — not yet confirmed by the company">○ ~${paperDate(x.next_print_est)} · est</div>`;
    }
  }
  if (!bar) {
    // No pulse data yet (uncovered name, or the daily pass hasn't reached it):
    // never an empty dash — a click fetches the live X read on demand (same
    // user-initiated, costs-cents pattern as the drawer's Social Pulse).
    bar = `<button class="xp-go" onclick="event.stopPropagation();fetchPulseInline('${esc(x.ticker)}', this)" title="Tap to read the live X pulse for ${esc(x.ticker)} — real posts, right now">
      <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M1 8h3l2-5 4 10 2-5h3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>pulse</button>`;
  }
  return `<div class="xp-cell"${hover ? ` title="${hover}"` : ""}>${bar}${evLine}</div>`;
}

// On-demand X pulse for any name (2026-09-07, user: "the other companies — don't leave
// them empty... a possibility to click on them"). One click = one live worker read,
// attached to the row for the rest of the session.
async function fetchPulseInline(tk, btn) {
  btn.disabled = true;
  btn.innerHTML = "reading…";
  try {
    const row = (DATA.universe || []).find((u) => u.ticker === tk)
             || (DATA.portfolio || []).find((p) => p.ticker === tk) || {};
    const res = await fetch(GROK_PROXY, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ symbol: tk, name: row.name || tk }),
    });
    const j = await res.json();
    const p = j.pulse;
    if (!p || !p.sentiment_label) throw new Error("no pulse");
    row.pulse = { label: p.sentiment_label, score: p.sentiment_score,
                  b: p.bullish_n || 0, n: p.neutral_n || 0, r: p.bearish_n || 0,
                  buzz: p.buzz || "flat", posts: p.posts_24h, theme: p.theme,
                  as_of: "live · just now" };
    renderUniverseTable();
  } catch (e) {
    btn.disabled = false;
    btn.innerHTML = "retry";
    btn.title = "The X read didn't come back — tap to retry";
  }
}

/* ---------- SVG donut ---------- */
function donut(items, size = 132, thickness = 22) {
  const total = items.reduce((s, it) => s + it.value, 0) || 1;
  const r = (size - thickness) / 2;
  const c = size / 2;
  const circ = 2 * Math.PI * r;
  const gap = items.length > 1 ? 2 : 0; // thin white gap so segments never look merged
  let offset = 0;
  const segs = items.map((it, i) => {
    const frac = it.value / total;
    const len = frac * circ;
    const dashLen = Math.max(0.5, len - gap);
    const dash = `${dashLen} ${circ - dashLen}`;
    const seg = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${it.color || SECTOR_COLORS[i % SECTOR_COLORS.length]}"
      stroke-width="${thickness}" stroke-dasharray="${dash}" stroke-dashoffset="${-offset}"
      transform="rotate(-90 ${c} ${c})" />`;
    offset += len;
    return seg;
  }).join("");
  return `<svg class="donut" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${segs}
    <circle cx="${c}" cy="${c}" r="${r - thickness / 2 - 1}" fill="#fff"/></svg>`;
}

function legend(items) {
  return `<div class="legend">${items.map((it, i) => `
    <div class="legend-row">
      <span class="legend-dot" style="background:${it.color || SECTOR_COLORS[i % SECTOR_COLORS.length]}"></span>
      <span class="legend-name">${it.label}</span>
      <span class="legend-val">${it.right}</span>
    </div>`).join("")}</div>`;
}

// Single source of truth for the portfolio's day P&L. EXACT: each holding's day change is today's
// value minus yesterday's (value / (1 + day%/100)) — NOT value*day%, which OVERSTATES when a holding
// has a big % move (RKLB +16% made the front page read +$139 vs the true +$103). Used everywhere.
// THE FUNDS ARE PART OF THE PORTFOLIO (owner order 2026-09-28). Every total, the day's move and
// every weight include them. Before this the browser re-added the account as stocks + cash,
// so the funds vanished from Account Value even when they were priced.
function fundRows() { return DATA.etf_sleeve || []; }
function repriceFund(s) {
  if (s.shares != null && s.price != null) {
    s.value = +(s.shares * s.price).toFixed(2);
    if (s.cost != null) { s.gain = +(s.value - s.cost).toFixed(2); if (s.cost) s.gain_pct = +((s.gain / s.cost) * 100).toFixed(2); }
  } else if (s.avg_cost && s.price != null) {
    s.gain_pct = +((s.price / s.avg_cost - 1) * 100).toFixed(2);
  }
}
function retotalAccount() {
  const t = DATA.meta && DATA.meta.portfolio_totals;
  if (!t || t.cash == null) return;
  const stocks = (DATA.portfolio || []).reduce((a, h) => a + (h.value || 0), 0);
  if (!stocks) return;
  const funds = fundRows().reduce((a, r) => a + (r.value || 0), 0);
  const fundCost = fundRows().reduce((a, r) => a + (r.cost || 0), 0);
  // older payloads carried a stock-only cost; newer ones flag the funds' share as etf_cost
  if (t._costAll == null) t._costAll = (t.etf_cost != null) ? t.cost : +(((t.cost || 0) + fundCost).toFixed(2));
  t.cost = t._costAll;
  t.positions = +stocks.toFixed(2);
  t.etf_value = +funds.toFixed(2);
  t.account = +(stocks + funds + t.cash).toFixed(2);
  if (t.cost) { t.gain = +(stocks + funds - t.cost).toFixed(2); t.gain_pct = +((t.gain / t.cost) * 100).toFixed(2); }
  (DATA.portfolio || []).forEach((h) => { if (h.value != null) h.weight_pct = +(h.value / t.account * 100).toFixed(1); });
  fundRows().forEach((r) => { if (r.value != null) r.weight_pct = +(r.value / t.account * 100).toFixed(1); });
}
// A holding's share of the book at the PREVIOUS close, for the public view (no dollar values there).
// weight_pct and day_pct are read ONCE per payload row, before any live quote overwrites day_pct: a row baked during
// today's session carries today's move, so its previous-close weight is w / (1 + d); a row baked before the open
// carries the prior session's close, and that weight already IS the previous-close weight. 2026-11-23: the old
// code divided the baked weight by the LIVE move, which understated the book's move on a big day (NVDA +30% on a
// weight baked at the prior close counted as 11.5% of the book, not 15%).
function prevWeight(h) {
  if (!h._pw0) h._pw0 = { w: h.weight_pct, d: h.day_pct, sess: dataSession() };
  const o = h._pw0;
  if (typeof o.w !== "number") return 0;
  return (o.sess === lastSessionDate() && typeof o.d === "number") ? o.w / (1 + o.d / 100) : o.w;
}
function portfolioDayPnl() {
  (DATA.portfolio || []).concat(fundRows()).forEach(prevWeight);   // stamp new rows before live quotes land
  if (!privUnlocked()) {
    // Locked: dollar values are absent, but the SAME exact math survives in weight space —
    // prev_i ∝ w_i/(1+d_i), so pct = Σ(wPrev·d)/ΣwPrev is identical to the $ version
    // (the account denominator cancels). The $ figure itself stays owner-only (null).
    let acc = 0, wsum = 0;
    (DATA.portfolio || []).concat(fundRows()).forEach((h) => {
      if (typeof h.day_pct !== "number" || typeof h.weight_pct !== "number") return;
      const wPrev = prevWeight(h);
      acc += wPrev * h.day_pct; wsum += wPrev;
    });
    return { usd: null, pct: wsum ? acc / wsum : 0 };
  }
  let prev = 0, now = 0;
  (DATA.portfolio || []).concat(fundRows()).forEach((h) => {
    if (typeof h.day_pct !== "number" || typeof h.value !== "number") return;
    prev += h.value / (1 + h.day_pct / 100);
    now += h.value;
  });
  const usd = now - prev;
  return { usd, pct: prev ? (usd / prev) * 100 : 0 };
}

/* ---------- render: KPIs ---------- */
function renderKpis() {
  const t = DATA.meta.portfolio_totals;
  const { usd: dayChg, pct: dayPct } = portfolioDayPnl();   // exact, shared with the front page
  // "Today · live" during the session; after the bell the card itself switches to the prior close
  // 2026-10-02 (review): "today" needs either live quotes on the holdings (this session's tick) or
  // a payload whose PRICES are this session's — the payload's calendar stamp alone is not enough.
  const live = holdingsLive();
  const sessionLive = marketOpenNow() && (live || dataSession() === lastSessionDate());
  const todayLabel = sessionLive ? "Today" : `${lastCloseName(live ? lastSessionDate() : dataSession())} close`;
  const todayNote = sessionLive ? "live" : "";
  // Locked view: every $ tile shows a blurred redaction; %s stay live. The delta under
  // Today/Unrealized is a percent, so those cards stay informative for visitors.
  const dayCls = privUnlocked() ? signClass(dayChg) : signClass(dayPct);
  const cards = [
    { label: "Account Value", value: pUSD(t.account, 0), delta: privUnlocked() ? `${fmtUSD(t.cash, 2)} cash` : "owner-locked", dClass: "muted" },
    { label: todayLabel, note: todayNote, value: privUnlocked() ? fmtUSD(dayChg, 0) : fmtPct(dayPct), delta: privUnlocked() ? fmtPct(dayPct) : "book move", dClass: dayCls },
    { label: "Unrealized P/L", note: "open holdings only", value: privUnlocked() ? fmtUSD(t.gain, 0) : fmtPct(t.gain_pct), delta: privUnlocked() ? fmtPct(t.gain_pct) : "on cost", dClass: privUnlocked() ? signClass(t.gain) : signClass(t.gain_pct) },
    { label: "Cost Basis", value: pUSD(t.cost, 0), delta: `${DATA.portfolio.length + fundRows().length} holdings`, dClass: "muted" },
  ];
  if (t.div_income_yr || !privUnlocked()) cards.push({ label: "Dividends", note: "annual", value: pUSD(t.div_income_yr, 0) + "/yr",
    // stocks AND funds (2026-12-31): the yield is on both, and the amount is before the 30% US tax withheld
    delta: privUnlocked() && t.positions ? fmtPct(t.div_income_yr / (t.positions + (t.etf_value || 0)) * 100, 2).replace("+", "") + " yield · " + fmtUSD(t.div_income_yr * 0.7, 0) + " after 30% US tax" : "", dClass: "muted" });
  cards.push({ label: "Zakat", note: "2.5% · yearly", value: pUSD(zakatOnBook(), 0),
    delta: "on book + cash", dClass: "muted" });
  const lockChip = privUnlocked()
    ? `<button type="button" class="kpi kpi-lock unlocked" id="owner-lock-chip" title="Amounts are visible on this device — click to hide them again"><div class="label">Owner</div><div class="value">🔓</div><div class="delta muted">amounts visible · hide</div></button>`
    : `<button type="button" class="kpi kpi-lock" id="owner-lock-chip" title="Dollar amounts and share counts are hidden — the owner passcode reveals them"><div class="label">Owner</div><div class="value">🔒</div><div class="delta muted">amounts hidden · unlock</div></button>`;
  document.getElementById("kpis").innerHTML = cards.map((c) => `
    <div class="kpi">
      <div class="label">${c.label}${c.note ? ` <span class="kpi-note">· ${c.note}</span>` : ""}</div>
      <div class="value">${c.value}</div>
      <div class="delta ${c.dClass}">${c.delta}</div>
    </div>`).join("") + lockChip;
}

function isoOf(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function lastCloseName(iso) {
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(asOfDate(iso) + "T12:00:00").getDay()];
}
function fullDayName(iso) {
  return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(asOfDate(iso) + "T12:00:00").getDay()];
}
// Sidebar qualifier for the front page: "today" while the session is live, else a highlighted
// "as of <Weekday>'s close" so a glance never mistakes the last close for the current day.
// 2026-10-02 (review): the test used to be asOfDate(meta.date) === lastSessionDate(). meta.date is the
// build's CALENDAR date, so a payload baked before the bell is stamped today while its day moves are
// the prior session's — after 9:30 ET the boxes said "today" over yesterday's numbers until the first
// in-session payload landed (9:30–11:32 ET on 10-02). The test is now dataSession(), the session the
// baked PRICES belong to. `live` = this box shows holdings and their live quotes have landed.
function sessionSub(live) {
  // Say "today" only while the session is live AND the numbers shown are actually this session's.
  // Before the post-open cloud rebuild lands, the data is still the prior close — label it honestly.
  const dataIsCurrent = !!live || dataSession() === lastSessionDate();
  return (marketOpenNow() && dataIsCurrent)
    ? `<span class="side-sub">today</span>`
    : `<span class="side-sub closed">as of ${fullDayName(live ? lastSessionDate() : dataSession())}'s close</span>`;
}
// Plain-text version: "today" while live + current, else the prior session's weekday ("Friday").
function sessionWord(live) {
  const dataIsCurrent = !!live || dataSession() === lastSessionDate();
  return (marketOpenNow() && dataIsCurrent) ? "today" : fullDayName(live ? lastSessionDate() : dataSession());
}
// Holdings are re-priced in the browser every 60s (liveTick), so their "today" does not depend on the
// payload. holdingsLiveDay = the ET session whose live quotes have landed on the holdings rows; it is
// cleared when softRefresh swaps a new payload in (the baked numbers are back until the next tick),
// and it stops matching by itself when the next session opens.
let holdingsLiveDay = null;
function holdingsLive() { return holdingsLiveDay === lastSessionDate(); }
// a HELD name's universe row is live-patched by the same tick, so its day move is this session's too
function heldLive(tk) { return holdingsLive() && ((DATA && DATA.portfolio) || []).some((h) => h.ticker === tk); }
// US market holidays (NYSE) — kept in sync with daily_update.sh. A "trading day" is a
// weekday that is NOT one of these, so the price "as of" rolls back over holidays too.
const NYSE_HOLIDAYS = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19",
  "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18",
  "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);
// Half-days: the session closes at 13:00 ET (2026-10-02 review — before this, 13:00–16:00 on these
// dates read as market hours: LIVE pill, "today" labels, "MARKET HOURS EDITION"). They ARE trading
// days, only the closing minute differs. Keep in sync with EARLY_CLOSES in market_session.py;
// extend both lists, with NYSE_HOLIDAYS, for 2028+.
const NYSE_EARLY_CLOSE = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);
const closeMins = (iso) => (NYSE_EARLY_CLOSE.has(iso) ? 780 : 960);   // closing minute of the ET day
// Which part of the trading day an ET date + minute-of-day falls in (pure — no clock read):
// "closed" = weekend / full holiday, else "pre" (< 9:30), "open", "post" (from the close on).
function sessionPhase(etIso, mins) {
  if (isClosedDay(new Date(etIso + "T12:00:00"))) return "closed";
  return mins < 570 ? "pre" : mins < closeMins(etIso) ? "open" : "post";
}
// New York date + minute-of-day of an instant (default: now), from ONE clock read.
function etClock(when) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
    .formatToParts(when || new Date()).reduce((o, p) => ((o[p.type] = p.value), o), {});
  let h = parseInt(f.hour, 10); if (h === 24) h = 0;
  return { iso: `${f.year}-${f.month}-${f.day}`, mins: h * 60 + parseInt(f.minute, 10) };
}
function isClosedDay(d) {
  const dow = d.getDay();
  return dow === 0 || dow === 6 || NYSE_HOLIDAYS.has(isoOf(d));
}
function lastTradingDate(iso) {
  const d = new Date(iso + "T12:00:00");
  while (isClosedDay(d)) d.setDate(d.getDate() - 1);   // roll weekends/holidays back to the prior session
  return isoOf(d);
}
function lastSessionDate() {
  // most recent COMPLETED US session relative to ET now (weekday before 9:30 -> prior trading day)
  const etDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const d = new Date(etDate + "T12:00:00");
  const p = nyParts(); let h = parseInt(p.hour, 10); if (h === 24) h = 0;
  if (h * 60 + parseInt(p.minute, 10) < 570) d.setDate(d.getDate() - 1); // before 9:30 ET -> yesterday's session
  while (isClosedDay(d)) d.setDate(d.getDate() - 1);   // skip weekends + market holidays
  return isoOf(d);
}
function asOfDate(iso) {
  // the data is at most as fresh as its stamp AND as the last real session — show the earlier
  const a = lastTradingDate(iso), b = lastSessionDate();
  return a < b ? a : b;
}
// The trading session the BAKED prices and day moves belong to (2026-10-02 review). meta.date is the
// build's calendar date, which is a day ahead of the prices for any bake made before the bell.
//  1. meta.price_session — the build reads it off the quotes' own timestamps (new payloads).
//  2. Older payloads / unknown (null): the stamp, stepped back one session when the bake was
//     pre-market — rows carry ext.s === "pre" only when the quotes were fetched in the pre-market
//     state, and meta.built_at before 9:30 ET on the stamp day says the same.
// Never later than the last real session (asOfDate caps it), so a wrong clock cannot say "today".
function dataSession() {
  const m = (DATA && DATA.meta) || {};
  if (typeof m.price_session === "string" && /^\d{4}-\d{2}-\d{2}$/.test(m.price_session)) return asOfDate(m.price_session);
  if (!m.date) return lastSessionDate();
  let iso = asOfDate(m.date);
  if (iso !== m.date) return iso;   // weekend/holiday stamp, or already capped to the prior session
  let pre = (DATA.universe || []).some((x) => x.ext && x.ext.s === "pre");
  const b = m.built_at ? new Date(m.built_at) : null;
  if (!pre && b && !isNaN(b)) {
    const c = etClock(b);
    pre = c.iso === iso && c.mins < 570;   // built before the bell on its own stamp day
  }
  if (pre) { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() - 1); iso = lastTradingDate(isoOf(d)); }
  return iso;
}
// 2026-11-06 (owner: two hours into the session the board showed the previous close under a header that read
// "as of 2026-11-06"): the top bar and the Control Center's "Data as of" print the session the PRICES belong to
// (dataSession), never the build's calendar date. While the US session is open and the payload is still an earlier
// close, the stamp says so in the bank-statement word: "2026-11-05 close". It corrects itself at the first refresh
// that pulls an in-session payload. meta.date is untouched elsewhere (publish commit, verify, age checks).
function pricesAsOf() {
  const sess = dataSession();
  const c = etClock();
  const open = sessionPhase(c.iso, c.mins) === "open";
  return (open && sess && sess !== c.iso) ? `${sess} close` : (sess || "—");
}

// Is a cloud-written column/brief recent enough to SHOW (vs the generic data-driven fallback)?
// The cloud feeds (column, briefs, signals) can trail a freshly-priced payload by a session —
// early in a trading day before the cloud has rewritten today's column, or across a weekend.
// A real, dated column from yesterday beats the generic fallback every time, so tolerate up to
// 4 calendar days of lag and label it by its own date; only fall back if it's absent or ancient.
function leadFresh(d) {
  if (!d || !DATA.meta) return false;
  const lag = (new Date(asOfDate(DATA.meta.date) + "T12:00:00") - new Date(d + "T12:00:00")) / 86400000;
  return lag <= 4;   // column at most ~4 days behind the displayed session
}

/* ---------- which index list is showing (US Equities | Global) ---------- */
let uIndex = "All";   // All | US | World  (one stock list; the buttons above the table narrow it)
const isWorld = (x) => !!(x.country && x.country !== "USA" && x.country !== "United States");
const uList = () => DATA.universe.filter((x) => uIndex === "All" || (uIndex === "World") === isWorld(x));
const C_CODE = { "Canada": "CA", "United Kingdom": "UK", "Israel": "IL", "Switzerland": "CH", "Netherlands": "NL", "China": "CN",
  "Denmark": "DK", "Taiwan": "TW", "Bermuda": "BM", "Ireland": "IE", "Uruguay": "UY", "Germany": "DE", "Japan": "JP", "France": "FR",
  "Australia": "AU", "India": "IN", "Indonesia": "ID", "Saudi Arabia": "SA", "South Korea": "KR", "Sweden": "SE", "Brazil": "BR",
  "Singapore": "SG", "Luxembourg": "LU", "Italy": "IT", "Spain": "ES", "Belgium": "BE", "Norway": "NO", "Finland": "FI",
  "South Africa": "ZA", "Mexico": "MX", "Argentina": "AR", "Hong Kong": "HK", "Monaco": "MC", "Greece": "GR", "Vietnam": "VN",
  "United Arab Emirates": "AE", "Ukraine": "UA", "Kazakhstan": "KZ", "Cayman Islands": "KY", "British Virgin Islands": "VG", "UK": "UK", "Jersey": "JE", "Peru": "PE", "Chile": "CL" };
const cTag = (x) => isWorld(x) ? `<span class="ctag" data-c="${esc(x.country === "UK" ? "United Kingdom" : x.country)}" aria-label="${esc(x.country)}">${C_CODE[x.country] || esc(String(x.country).slice(0, 3).toUpperCase())}</span>` : "";

/* ---------- render: Overview ---------- */
/* ---------- Additions desk: where new money could go (event-hooked, never momentum) ---------- */
function renderAdditions() {
  const host = document.getElementById("additions-desk");
  if (!host || !DATA.additions) return;
  const a = DATA.additions;
  const gaps = (a.sector_gaps || []).map((g) =>
    `<span class="gap-chip">${esc(g.macro)} <b>${g.book_pct}%</b></span>`).join("");
  const rows = (a.candidates || []).map((c) => `
    <div class="add-row" data-ticker="${c.ticker}" role="button" tabindex="0">
      <span class="tick">${c.ticker}<span class="name">${esc(c.name || "")}</span></span>
      <span class="add-meta">${verdictBadge(c.verdict)} <span class="qarp-cell">${fmtNum(c.qarp, 1)}</span>
        <span class="add-gate g-${(c.gate || "").toLowerCase()}">${c.gate}</span>
        <span class="add-mac">${esc(c.macro)}</span></span>
      <span class="add-why">${(c.why || []).map(esc).join(" · ")}</span>
    </div>`).join("");
  host.innerHTML = `<div class="card additions-card">
    <h3>Where new money could go <span class="fw-sub">the additions desk</span></h3>
    <p class="add-intro">The book's discipline is to cure concentration by <b>addition</b>, not selling.
      These are unheld <b>BUY-or-better</b> names with the tape actionable (gate GO/TURN) and a live
      <b>event hook</b> — a catalyst, insider buying, a sector signal, or a gap in the book. Max two per
      sector so the list itself diversifies.</p>
    ${gaps ? `<div class="gap-strip"><span class="gap-label">Book gaps</span>${gaps}</div>` : ""}
    ${rows || `<p class="muted">No qualified additions right now — no unheld BUY+ name has both an actionable tape and a live event hook. An empty list is honest; check back after the next build.</p>`}
    <p class="add-foot">Candidates to research — not advice. Event-hooked only, refreshed with every build (${esc((DATA.meta || {}).date || "")}). Tap a name for its full breakdown.</p>
  </div>`;
  host.querySelectorAll(".add-row").forEach((r) =>
    r.addEventListener("click", () => openDrawer(r.dataset.ticker)));
}

/* ---------- Desk discipline: re-score SLA queue + quarterly Shariah re-screen nag ---------- */
function renderDeskDiscipline() {
  const host = document.getElementById("desk-discipline");
  if (!host || !DATA.meta) return;
  // 2026-11-02 (owner): no desk queue on the public pages; the Control Center shows the drift count.
  host.innerHTML = ""; host.hidden = true; return;
  const parts = [];
  const drift = DATA.meta.drift;
  if (drift && drift.flagged && drift.flagged.length) {
    // SLA: flagged names get re-scored within 5 trading days (~7 calendar); older = overdue
    const ageDays = Math.round((new Date(asOfDate(DATA.meta.date) + "T12:00:00") - new Date(drift.date + "T12:00:00")) / 86400000);
    const overdue = ageDays > 7;
    const chips = drift.flagged.slice(0, 12).map((f) =>
      `<button type="button" class="drift-chip${f.weight >= 3 ? " hot" : ""}" data-ticker="${f.ticker}"
        title="${esc((f.reasons || []).join("; "))}">${f.ticker}<span class="dw">${f.weight}</span></button>`).join("");
    const more = drift.flagged.length > 12 ? `<span class="muted">+${drift.flagged.length - 12} more</span>` : "";
    parts.push(`<div class="drift-card${overdue ? " overdue" : ""}">
      <div class="drift-head"><b>Fundamentals drift</b> — ${drift.flagged.length} name${drift.flagged.length > 1 ? "s" : ""} moved since their last read
        (weekly scan, ${drift.date}) <span class="drift-sla">${overdue ? "SLA OVERDUE — re-score within 5 trading days" : "SLA: re-score within 5 trading days"}</span></div>
      <div class="drift-chips">${chips}${more}</div>
      <div class="drift-note">Fundamentals moved since the name was last read (earnings, targets, margins) — the daily price re-rank can't see this; the re-read desk's next dated review clears the name. Tap a name, read "what drifted" on hover.</div>
    </div>`);
  }
  host.innerHTML = parts.join("");
  host.hidden = !parts.length;
  host.querySelectorAll(".drift-chip").forEach((b) =>
    b.addEventListener("click", () => openDrawer(b.dataset.ticker)));
}

function renderVerdictSummary() {
  // verdict distribution — stacked proportion bar + count tiles (top of Shariah-Compliant tab)
  const list = uList();
  const counts = {};
  list.forEach((x) => (counts[x.verdict] = (counts[x.verdict] || 0) + 1));
  const total = list.length || 1;
  const order = VERDICT_ORDER.filter((v) => counts[v]);
  const bar = order.map((v) =>
    `<span style="width:${(counts[v] / total * 100).toFixed(2)}%;background:${VERDICT_COLOR[v]}" title="${v}: ${counts[v]}"></span>`).join("");
  const tiles = order.map((v) => `
    <div class="vstat">
      <div class="vstat-num" style="color:${VERDICT_COLOR[v]}">${counts[v]}</div>
      ${verdictBadge(v)}
    </div>`).join("");
  document.getElementById("verdict-chart").innerHTML =
    `<p class="card-note" style="margin:6px 0 16px">${list.length} ${uIndex === "US" ? "US " : uIndex === "World" ? "non-US " : ""}Shariah-compliant names scored</p>
     <div class="vbar-stack">${bar}</div>
     <div class="vstats">${tiles}</div>`;
}

/* ---------- sector grouping: collapse the ~120 granular industries into a
   handful of macro buckets so the Sector column/filter is usable (a lot of
   names per group). First matching keyword wins; order resolves overlaps
   (Semis before Tech, Beauty before Retail, consumer Internet before generic). */
const MACRO_SECTOR_RULES = [
  [["semi"], "Semiconductors"],
  [["beauty"], "Consumer Staples"],
  [["internet-delivery", "internet-gaming", "internet-mobility", "restaurant", "apparel", "homebuild", "retail", "auto-auction", "consumer-products", "footwear", "luxury"], "Consumer Disc."],
  [["staples", "beverage", "consumer-health", "consumer health"], "Consumer Staples"],
  [["pharma", "biotech", "healthcare", "health-", "life-sciences", "diagnostic", "medtech", "animal-health", "lab-instrument", "medical"], "Healthcare"],
  [["software", "internet", "cyber", "network", "iot", "datactr", "data-ctr", "storage", "tech-hardware", "electronics", "comms-equipment", "it-reseller", "auto-tech", "semis-ip"], "Technology"],
  [["energy", "solar", "fuelcell"], "Energy"],
  [["financial"], "Financials"],
  [["chemical", "steel", "metal", "agricultur", "packaging", "glass", "lithium", "aggregate", "material", "industrial-gas", "timber"], "Materials"],
  [["industrial", "construction", "rail", "logistic", "truck", "waste", "business-services", "electrical", "distribution", "hvac", "infra", "safety", "warehouse", "testing", "certification", "water", "aerospace", "machinery", "elevator", "bearing", "automation", "power", "diversified", "test-measurement", "instruments"], "Industrials"],
  // sweep-up rules (2026-07-08): 28 sectors were leaking their RAW 20-28 char names through
  // the fallback and blowing the column wide (the Sector<->Price white-space complaint).
  [["tech-", "technology", "research-subscription"], "Technology"],
  // 2026-12-20: fourteen one-stock labels (Telecom-Towers, Auto-EV, Technology-EMS ...) were listed raw in the
  // sector filter. Same groups as the Daily Movers page (daily_movers.py _FIRST_WORD).
  [["telecom", "commservices", "communication", "media-"], "Communication"],
  [["auto-ev", "autos-", "education"], "Consumer Disc."],
  [["consumer-education"], "Consumer Disc."],
  [["consumer"], "Consumer Disc."],
  [["reit", "realestate"], "Real Estate"],
];
function sectorGroup(s) {
  const sl = (s || "").toLowerCase();
  for (const [kws, g] of MACRO_SECTOR_RULES) if (kws.some((k) => sl.includes(k))) return g;
  return s || "—"; // fallback: show the raw sector if a future build adds one we don't map yet
}

/* ---------- P/E cell: trailing → forward, with the distortion flagged ---------- */
function peCell(x) {
  const t = x.trailing_pe, f = x.forward_pe;
  if (t == null && f == null) return `<span class="muted">N/A</span>`;
  const tStr = t != null ? fmtNum(t, 1) : "—";
  const fStr = f != null ? fmtNum(f, 1) : "—";
  let cls = "";
  if (t != null && f != null) {
    if (f < t * 0.7) cls = "pe-cheapen";      // forward much cheaper — earnings surge (e.g. MU 23→7)
    else if (f > t * 1.3) cls = "pe-richen";  // forward richer — earnings expected to fall (peak risk)
  }
  const cyc = x.cyclical
    ? ` <span class="pe-cyc" title="Cyclical — DCF anchored on forward, not trailing">↻</span>` : "";
  return `<span class="pe-cell ${cls}">${tStr}<span class="pe-arrow">→</span>${fStr}</span>${cyc}`;
}
/* Sector P/E (2026-12-03, owner: "P/E ratio and then the sector's P/E ratio"): the median trailing and forward
   P/E of the listed stocks in the same sector group (the groups The Map uses). Median, so one extreme multiple
   cannot move it; a company with no positive P/E is left out; under five companies shows no figure. */
let _secPE = null, _secPEFor = null;
// A sector label the page's groups do not know ("Technology-EMS", "Telecom-Towers") is grouped by its first word.
function peGroup(sec) {
  const g = sectorGroup(sec);
  if (g !== sec || !sec || sec.indexOf("-") < 0) return g;
  return sectorGroup(sec.split("-")[0]);
}
function sectorPEMap() {
  if (_secPE && _secPEFor === DATA) return _secPE;
  const acc = {};
  for (const x of (DATA.universe || [])) {
    const g = peGroup(x.sector);
    const a = acc[g] || (acc[g] = { t: [], f: [] });
    if (x.trailing_pe > 0) a.t.push(x.trailing_pe);
    if (x.forward_pe > 0) a.f.push(x.forward_pe);
  }
  const med = (v) => { if (v.length < 5) return null; const s = [...v].sort((p, q) => p - q), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  _secPE = {};
  for (const g in acc) _secPE[g] = { t: med(acc[g].t), f: med(acc[g].f), nt: acc[g].t.length, nf: acc[g].f.length };
  _secPEFor = DATA;
  return _secPE;
}
// A holdings row can carry no sector of its own (LLY, ASML): the listed row for the same ticker has it.
function secOf(x) { if (x.sector) return x.sector; const u = (DATA.universe || []).find((r) => r.ticker === x.ticker); return u ? u.sector : ""; }
function sectorPEOf(x) { return sectorPEMap()[peGroup(secOf(x))] || null; }
function sectorPECell(x) {
  const g = peGroup(secOf(x)), m = sectorPEOf(x);
  if (!m || (m.t == null && m.f == null)) return `<span class="muted" title="${esc((g || "This sector") + ": fewer than five listed companies with a P/E, so no sector figure")}">N/A</span>`;
  const tip = `${g}: median of ${m.nt} listed stocks (last 12 months) and ${m.nf} (next year's estimate)`;
  return `<span class="pe-cell pe-sector" title="${esc(tip)}">${m.t != null ? fmtNum(m.t, 1) : "—"}<span class="pe-arrow">→</span>${m.f != null ? fmtNum(m.f, 1) : "—"}</span>`;
}
function sectorPESort(x) { const m = sectorPEOf(x); return m ? (m.f != null ? m.f : (m.t != null ? m.t : 1e6)) : 1e6; }
const PE_SORT = (x) => (x.forward_pe != null ? x.forward_pe : (x.trailing_pe != null ? x.trailing_pe : 1e6));
/* PEG (2026-12-06, owner: "can i have the peg ratio as well show up on the table"): forward P/E ÷ the % growth in
   earnings per share expected for the next fiscal year. The build works it out (row.peg, row.eps_growth); Yahoo's own
   PEG figure is not used because its basis is not published. No colour: the number is read against 1, not as good/bad. */
function pegWhy(x) {
  const g = x.eps_growth;
  if (g == null) return "No PEG: no analyst estimates for both years, or a loss in one of them";
  if (g <= 0) return `No PEG: earnings per share are expected to ${g < 0 ? "fall " + fmtNum(-g, 1) + "%" : "stay flat"} next fiscal year`;
  if (g > 200) return `No PEG: expected growth of ${fmtNum(g, 0)}% starts from a year too small to compare against`;
  if (x.forward_pe != null) return `No PEG: expected growth of ${fmtNum(g, 1)}% is too small to divide by`;
  return "No PEG: no forward P/E";
}
function pegCell(x) {
  if (x.peg == null) return `<span class="muted" title="${esc(pegWhy(x))}">N/A</span>`;
  const tip = `Forward P/E ${x.forward_pe != null ? fmtNum(x.forward_pe, 1) : "—"} ÷ earnings per share expected to grow ${fmtNum(x.eps_growth, 1)}% next fiscal year`;
  return `<span class="pe-cell pe-sector" title="${esc(tip)}">${fmtNum(x.peg, 2)}</span>`;
}
const PEG_SORT = (x) => (x.peg != null ? x.peg : 1e6);

/* ---------- render: Universe table ---------- */
// Extended-hours quotes (2026-08-11, redesigned 2026-08-12 after user feedback "I don't
// understand it"): the payload bakes row.ext = {s:"pre"|"post", p, dp, t} only while
// Yahoo's session state IS pre/post (server-side wrong-day guard). PRESENTATION RULE:
// one number per cell — when a fresh ext exists the Day/Price cells SHOW the extended
// quote (tagged PRE/AH) and the settled session moves into the tooltip; never both at once.
function extFresh(x) {
  const e = x && x.ext;
  if (!e || !e.p || !e.t) return null;
  if (marketOpenNow()) return null;                    // RTH: live day% owns the cells
  // stale quote: fall back to the close. 2026-11-10: with live polling a thinly traded holding's last pre-market
  // trade can be hours old and is still the latest there is, so a quote from the session we are in now stays up
  // (its hover gives the time); anything from another session keeps the 90-minute rule.
  const age = Date.now() - e.t * 1000;
  let cur = null; try { cur = extSessionNow(); } catch (err) { cur = null; }
  if (age > 90 * 60000 && !(cur && cur === e.s && age < 6.5 * 3600000)) return null;
  return e;
}
function extClock(e) {
  return new Date(e.t * 1000).toLocaleTimeString("en-US",
    { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
}
function extWord(e) { return e.s === "pre" ? "pre-market" : "after-hours"; }
// v3 (2026-08-12, user design): the settled Day column NEVER changes — extended-hours
// quotes get their OWN column that only exists while a fresh ext is on the board.
function extLead() {
  const p = ((typeof DATA !== "undefined" && DATA && DATA.portfolio) || []).find((x) => extFresh(x));
  if (p) return extFresh(p);
  const u = ((typeof DATA !== "undefined" && DATA && DATA.universe) || []).find((x) => extFresh(x));
  return u ? extFresh(u) : null;
}
// Day column header (2026-11-10, owner: "for the day, i want it to show (as of ____) as it is yesterdays. and directly when
// the market opens, the same second, it should take that out and just say Day"). While the market is closed the day
// moves belong to the last session the prices are from, so the header names that session; while it is open it is "Day".
function dayColLabel() {
  if (marketOpenNow()) return "Day";
  let iso = null; try { iso = dataSession(); } catch (e) { iso = null; }
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "Day";
  const d = new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");
  return `Day <span class="day-asof" title="Change on the last session, ${d}">${d}</span>`;
}
// The header follows the bell to the second: a one-second check that repaints only when open/closed actually changes.
let _dayColOpen = null;
setInterval(() => {
  let o; try { o = marketOpenNow(); } catch (e) { return; }
  if (_dayColOpen !== null && o !== _dayColOpen && typeof DATA !== "undefined" && DATA) {
    [renderPortfolioTable, renderUniverseTable, renderEtfs, renderVenture].forEach((f) => { try { f(); } catch (e) { /* that table is not on screen */ } });
  }
  _dayColOpen = o;
}, 1000);
function extColOn() { return !!extLead(); }
function extColLabel() { const e = extLead(); return e && e.s === "post" ? "After Hrs" : "Pre-Mkt"; }
function extCell(x) {
  const e = extFresh(x);
  if (!e) { let ses = null; try { ses = extSessionNow(); } catch (err) { ses = null; }
    return `<span class="muted" title="${ses ? "No " + (ses === "pre" ? "pre-market" : "after-hours") + " trade in this stock yet today" : "No extended-hours quote"}">—</span>`; }
  return `<span class="cell-ext" title="${extWord(e)} quote ${extClock(e)} ET · vs the ${fmtUSD(x.price, 2)} close">${fmtUSD(e.p, 2)} <span class="${signClass(e.dp)}">${fmtPct(e.dp)}</span></span>`;
}
function extSort(x) { const e = extFresh(x); return e ? e.dp : -1e9; }
// small pill form for the chart tickhead + drawer
function extChip(x) {
  const e = extFresh(x);
  if (!e) return "";
  return ` <span class="ext-chip" title="${extWord(e)} quote ${extClock(e)} ET vs the last close">${e.s === "pre" ? "PRE" : "AH"} ${fmtUSD(e.p, 2)} <span class="${signClass(e.dp)}">${fmtPct(e.dp)}</span></span>`;
}

const U_COLS = [
  // 2027-01-01 (owner): the verdict and the score sit beside the name, never a scroll away; sector goes last.
  { key: "rank", label: "#", align: "left", fmt: (x) => `<span class="muted">${x.rank}</span>` },
  { key: "ticker", label: "Name", align: "left", fmt: (x) => `<span class="tick">${x.ticker}${cTag(x)}<span class="name">${x.name}</span></span>` },
  { key: "verdict", label: "Verdict", align: "left", fmt: (x) => verdictBadge(x.verdict) + reviewTag(x), sortVal: (x) => VERDICT_ORDER.indexOf(x.verdict) },
  { key: "qarp", label: "QARP", fmt: (x) => `<span class="qarp-cell">${fmtNum(x.qarp, 1)}</span>` },
  { key: "price", label: "Price", fmt: (x) => `<span class="cell-px">${fmtUSD(x.price, 2)}</span>` },
  { key: "day_pct", label: () => dayColLabel(), fmt: (x) => `<span class="cell-day ${signClass(x.day_pct)}">${fmtPct(x.day_pct)}</span>` },
  { key: "ext", label: () => extColLabel(), when: () => extColOn(), fmt: (x) => extCell(x), sortVal: (x) => extSort(x) },
  { key: "div", label: "Dividends", fmt: (x) => x.div_rate
      ? `<span class="div-rate">${fmtUSD(x.div_rate, 2)}<span class="div-unit">/sh</span></span><span class="div-yld">${x.div_yield != null ? x.div_yield + "%" : ""}</span>`
      : `<span class="muted">N/A</span>`,
    sortVal: (x) => x.div_yield || 0 },
  { key: "dcf", label: "DCF", fmt: (x) => fmtNum(x.dcf, 1) },
  { key: "pe", label: "P/E t→f", align: "left", fmt: (x) => peCell(x),
    sortVal: PE_SORT },
  { key: "sector_pe", label: "Sector P/E", align: "left", fmt: (x) => sectorPECell(x), sortVal: (x) => sectorPESort(x) },
  { key: "peg", label: "PEG", fmt: (x) => pegCell(x), sortVal: PEG_SORT, naLast: (x) => x.peg == null },
  { key: "mech", label: "Q /105", fmt: (x) => x.mech },
  { key: "gate", label: "Gate", fmt: (x) => momGate(x),
    sortVal: (x) => { const m = gateNow(x); return m ? { GO: 2, TURN: 1, WAIT: 0 }[m.state] : -1; } },
  { key: "catalyst", label: "X Pulse", fmt: (x) => catalystCell(x), sortVal: (x) => ((x.catalyst ? x.catalyst.score : 0) * 100) + (x.pulse ? ((x.pulse.b || 0) - (x.pulse.r || 0)) : -1) },
  { key: "calls", label: "Calls", align: "left", fmt: (x) => callsCell(x.ticker, x.price),
    sortVal: (x) => openCallReturn(x.ticker, x.price) },
  { key: "sector", label: "Sector", align: "left", fmt: (x) => `<span class="muted" title="${esc(x.sector || "")}">${sectorGroup(x.sector)}</span>`, sortVal: (x) => sectorGroup(x.sector) },
];
let uSort = { key: "rank", dir: 1 };

function renderUniverseControls() {
  const list = uList();
  // intro copy reflects the active list (US Equities vs Global)
  const intro = document.getElementById("u-intro");
  const nWorld = DATA.universe.filter(isWorld).length, nAll = DATA.universe.length;
  if (intro) intro.innerHTML = `Every Shariah-compliant stock the desk scores, <b>US and world in one ranking</b> (${nAll} names). Companies based outside the US carry a small country tag next to the ticker (${nWorld} of them). Sort, filter, or tap any name for its full breakdown.`;
  document.querySelectorAll("#u-scope button").forEach((b) => {
    const n = b.dataset.scope === "All" ? nAll : b.dataset.scope === "World" ? nWorld : nAll - nWorld;
    b.textContent = `${b.dataset.scope === "All" ? "All" : b.dataset.scope} ${n}`;
    b.classList.toggle("on", b.dataset.scope === uIndex);
    if (!b._wired) { b._wired = true; b.addEventListener("click", () => {
      uIndex = b.dataset.scope; renderVerdictSummary(); renderDeskDiscipline(); renderUniverseControls(); renderUniverseTable(); }); }
  });
  // repopulate filters for THIS list (idempotent — keep each select's first "All" option)
  const verdSel = document.getElementById("u-verdict");
  const secSel = document.getElementById("u-sector");
  verdSel.length = 1; secSel.length = 1;
  document.getElementById("u-search").value = "";
  VERDICT_ORDER.filter((v) => list.some((x) => x.verdict === v))
    .forEach((v) => verdSel.add(new Option(v, v)));
  const secCounts = {};
  list.forEach((x) => { const g = sectorGroup(x.sector); secCounts[g] = (secCounts[g] || 0) + 1; });
  Object.entries(secCounts).sort((a, b) => b[1] - a[1])
    .forEach(([g, n]) => secSel.add(new Option(`${g} (${n})`, g)));
  if (!renderUniverseControls._wired) {
    ["u-search", "u-verdict", "u-sector", "u-pulse"].forEach((id) =>
      document.getElementById(id).addEventListener("input", renderUniverseTable));
    renderUniverseControls._wired = true;
  }
}

// Top horizontal scrollbar for the universe table: a 14px dummy strip above the wrap
// whose inner width mirrors the table's scrollWidth; scrolling either bar moves both.
// (The native bar sits at the BOTTOM of the 396-row table — unreachable mid-scroll.)
let uHScrollWired = false;
function syncUniverseHScroll() {
  const bar = document.getElementById("u-hscroll");
  const inner = document.getElementById("u-hscroll-inner");
  const wrap = document.getElementById("u-wrap");
  const tbl = document.getElementById("u-table");
  if (!bar || !wrap || !tbl) return;
  inner.style.width = tbl.scrollWidth + "px";
  const nav = document.getElementById("u-hnav");
  if (nav) nav.style.display = tbl.scrollWidth > wrap.clientWidth + 2 ? "" : "none";
  if (!uHScrollWired) {
    let lock = false;
    bar.addEventListener("scroll", () => { if (lock) return; lock = true; wrap.scrollLeft = bar.scrollLeft; lock = false; });
    wrap.addEventListener("scroll", () => { if (lock) return; lock = true; bar.scrollLeft = wrap.scrollLeft; lock = false; });
    // mouse-friendly nudge arrows: click = a wide smooth step, hold = fast glide
    const step = (dir, px, behavior) => wrap.scrollBy({ left: dir * px, behavior });
    [["u-harrow-l", -1], ["u-harrow-r", 1]].forEach(([id, dir]) => {
      const b = document.getElementById(id);
      if (!b) return;
      let hold = null;
      b.addEventListener("click", () => step(dir, 480, "smooth"));
      b.addEventListener("mousedown", () => { hold = setInterval(() => step(dir, 190, "auto"), 90); });
      ["mouseup", "mouseleave"].forEach((ev) => b.addEventListener(ev, () => clearInterval(hold)));
    });
    uHScrollWired = true;
  }
}

function renderUniverseTable() {
  const q = document.getElementById("u-search").value.trim().toLowerCase();
  const fv = document.getElementById("u-verdict").value;
  const fs = document.getElementById("u-sector").value;
  const fp = (document.getElementById("u-pulse") || {}).value || "";
  const pulseMatch = (x) => {
    if (!fp) return true;
    if (fp === "event") return !!openLedgerEvent(x.ticker);
    const pu = x.pulse;
    if (!pu) return false;
    const lbl = pu.label || "";
    if (fp === "bull") return lbl === "Bullish" || lbl === "Leaning bullish";
    if (fp === "bear") return lbl === "Bearish" || lbl === "Leaning bearish";
    if (fp === "contested") return lbl === "Contested";
    if (fp === "active") return pu.buzz === "rising" || pu.buzz === "surging";
    return true;
  };
  const list = uList();
  let rows = list.filter((x) =>
    (!q || x.ticker.toLowerCase().includes(q) || (x.name || "").toLowerCase().includes(q)) &&
    (!fv || x.verdict === fv) && (!fs || sectorGroup(x.sector) === fs) && pulseMatch(x));

  const col = U_COLS.find((c) => c.key === uSort.key);
  const val = col.sortVal || ((x) => x[uSort.key]);
  rows.sort((a, b) => {
    const va = val(a), vb = val(b);
    if (col.naLast && col.naLast(a) !== col.naLast(b)) return col.naLast(a) ? 1 : -1;   // no figure sorts last both ways
    if (typeof va === "string") return uSort.dir * va.localeCompare(vb);
    return uSort.dir * (va - vb);
  });
  // 2026-11-06 (owner typed "mu" at 10:56 ET and saw MU, rank 370, still at the previous close: the quote
  // pump walks the universe in rank order, one name per 2.4 s, so a searched or filtered row could wait
  // 15 min). The rows on screen now go to the FRONT of the pump queue, in the order shown; the rest follow.
  try {
    if (Array.isArray(uniQueue) && uniQueue.length) {
      const shown = rows.map((x) => x.ticker), inQ = new Set(uniQueue), first = shown.filter((t) => inQ.has(t));
      if (first.length) { const fs = new Set(first); uniQueue = first.concat(uniQueue.filter((t) => !fs.has(t))); uniIdx = 0; }
    }
  } catch (e) { /* the pump keeps its rank order */ }

  // dynamic columns (2026-08-12): a column with when() renders only while it's on —
  // the Pre-Mkt/After-Hrs column exists only during a fresh extended session
  const uCols = U_COLS.filter((c) => !c.when || c.when());
  document.querySelector("#u-table thead").innerHTML = `<tr>${uCols.map((c) => {
    const arrow = uSort.key === c.key ? `<span class="arrow">${uSort.dir > 0 ? "▲" : "▼"}</span>` : "";
    return `<th class="${c.align === "left" ? "left" : ""}" data-key="${c.key}">${typeof c.label === "function" ? c.label() : c.label}${arrow}${infoBtn(c.key)}</th>`;
  }).join("")}</tr>`;
  document.querySelector("#u-table tbody").innerHTML = rows.map((x) => `
    <tr data-ticker="${x.ticker}" class="${moveRowCls(x)}"${moveRowTitle(x) ? ` title="${moveRowTitle(x)}"` : ""}>${uCols.map((c) =>
      `<td class="${c.align === "left" ? "left" : ""}" data-k="${c.key}">${c.fmt(x)}</td>`).join("")}</tr>`).join("");

  document.getElementById("u-count").textContent = `${rows.length} of ${list.length}`;
  paintFreshLines();
  document.querySelectorAll("#u-table thead th").forEach((th) =>
    th.addEventListener("click", (e) => {
      if (e.target.closest(".info-btn")) return; // tapping the ⓘ shouldn't sort
      const k = th.dataset.key;
      // numeric columns default to descending on first click; rank/text ascending
      if (uSort.key === k) uSort.dir *= -1;
      else uSort = { key: k, dir: ["rank", "ticker", "sector", "peg"].includes(k) ? 1 : -1 };
      renderUniverseTable();
    }));
  document.querySelectorAll("#u-table tbody tr").forEach((tr) =>
    tr.addEventListener("click", () => openDrawer(tr.dataset.ticker)));
  syncUniverseHScroll();
}

/* ---------- render: Portfolio ---------- */
const P_COLS = [
  { key: "ticker", label: "Name", align: "left", fmt: (x) => `<span class="tick">${x.ticker}<span class="name">${x.name}</span></span>` },
  { key: "verdict", label: "Verdict", align: "left", fmt: (x) => verdictBadge(x.verdict) + reviewTag(x), sortVal: (x) => VERDICT_ORDER.indexOf(x.verdict) },
  { key: "qarp", label: "QARP", fmt: (x) => `<span class="qarp-cell">${fmtNum(x.qarp, 1)}</span>` },
  { key: "price", label: "Price", fmt: (x) => `<span class="cell-px">${fmtUSD(x.price, 2)}</span>` },
  // avg cost is PER-SHARE (scale-free) — published as avg_cost so it survives the privacy
  // split; the shares/cost fallback keeps working after the owner unlock merges them in.
  { key: "avgcost", label: "Avg Cost", fmt: (x) => `<span class="muted">${fmtUSD(x.avg_cost != null ? x.avg_cost : (x.shares ? x.cost / x.shares : null), 2)}</span>`, sortVal: (x) => (x.avg_cost != null ? x.avg_cost : (x.shares ? x.cost / x.shares : 0)) },
  { key: "day_pct", label: () => dayColLabel(), fmt: (x) => `<span class="cell-day ${signClass(x.day_pct)}">${fmtPct(x.day_pct)}</span>` },
  { key: "ext", label: () => extColLabel(), when: () => extColOn(), fmt: (x) => extCell(x), sortVal: (x) => extSort(x) },
  { key: "shares", label: "Shares", fmt: (x) => (x.shares == null && !privUnlocked() ? lockSH() : fmtShares(x.shares)), sortVal: (x) => (x.shares != null ? x.shares : x.weight_pct || 0) },
  { key: "value", label: "Value", fmt: (x) => pUSD(x.value, 0), sortVal: (x) => (x.value != null ? x.value : x.weight_pct || 0) },
  { key: "gain", label: "Unrlzd $", fmt: (x) => (x.gain == null && !privUnlocked() ? lockUSD() : `<span class="${signClass(x.gain)}">${fmtUSD(x.gain, 0)}</span>`), sortVal: (x) => (x.gain != null ? x.gain : x.gain_pct || 0) },
  { key: "gain_pct", label: "Unrlzd %", fmt: (x) => `<span class="${signClass(x.gain_pct)}">${fmtPct(x.gain_pct)}</span>` },
  { key: "weight_pct", label: "Weight", fmt: (x) => fmtNum(x.weight_pct, 1) + "%" },
  { key: "div_income", label: "Div /yr", fmt: (x) => x.div_income != null
      ? `<span class="div-rate">${fmtUSD(x.div_income, 2)}</span>`
      : (!privUnlocked() && x.div_rate ? lockUSD() : `<span class="muted">N/A</span>`),
    sortVal: (x) => (x.div_income != null ? x.div_income : x.div_rate || 0) },
  { key: "pe", label: "P/E t→f", align: "left", fmt: (x) => peCell(x), sortVal: PE_SORT },
  { key: "sector_pe", label: "Sector P/E", align: "left", fmt: (x) => sectorPECell(x), sortVal: (x) => sectorPESort(x) },
  { key: "peg", label: "PEG", fmt: (x) => pegCell(x), sortVal: PEG_SORT, naLast: (x) => x.peg == null },
  // Gate + X Pulse joined the holdings table 2026-09-08 (user ask) — same renderers and
  // sort logic as the universe table; portfolio rows already carry mom/catalyst/pulse.
  { key: "gate", label: "Gate", fmt: (x) => momGate(x),
    sortVal: (x) => { const m = gateNow(x); return m ? { GO: 2, TURN: 1, WAIT: 0 }[m.state] : -1; } },
  { key: "catalyst", label: "X Pulse", fmt: (x) => catalystCell(x), sortVal: (x) => ((x.catalyst ? x.catalyst.score : 0) * 100) + (x.pulse ? ((x.pulse.b || 0) - (x.pulse.r || 0)) : -1) },
  { key: "calls", label: "Calls", align: "left", fmt: (x) => callsCell(x.ticker, x.price),
    sortVal: (x) => openCallReturn(x.ticker, x.price) },
];
let pSort = { key: "weight_pct", dir: -1 };   // weight order == value order, works locked or unlocked

function renderTopHoldings() {
  const el = document.getElementById("p-holdings-bars");
  if (!el) return;
  // weight_pct shares the denominator across rows, so ratios match the old value math
  // exactly — and it survives the privacy split (values are owner-tier).
  const holds = [...DATA.portfolio].sort((a, b) => (b.weight_pct || 0) - (a.weight_pct || 0));
  const shown = holds.slice(0, 8);    // eight slim rows since 2026-11-23: the logo cluster under the bars was removed
  // 2026-12-20: the weight as the table prints it (share of the whole account). It used to be re-based to the
  // stocks alone, so NVIDIA read 20.2% in this box and 15.5% in the table under it.
  const ws = shown.map((h) => h.weight_pct || 0);
  const maxW = Math.max(...ws, 1);                 // biggest holding fills the bar; rest scale down
  const bars = shown.map((h, i) =>
    `<div class="hbar-row"><span class="hbar-tk">${esc(h.ticker)}</span><span class="hbar-track"><span class="hbar-fill" style="width:${Math.max(4, ws[i] / maxW * 100).toFixed(1)}%;background:${SECTOR_COLORS[i % SECTOR_COLORS.length]}"></span></span><span class="hbar-pct">${ws[i].toFixed(1)}%</span></div>`
  ).join("");
  el.innerHTML = `<div class="hbar-list">${bars}</div>`;
}

/* ---------- three live boxes at the top of Holdings (2026-11-23, owner): portfolio, S&P 500, Nasdaq ----------
   One number each: the move since the previous close, green when up, red when down. During the US session the
   Worker's /pulse endpoint answers every holding plus both indexes in one call kept 4 seconds, so the boxes follow
   the market every 5 seconds. Without it (an older Worker) they follow the once-a-minute holdings tick and show the
   SPY and QQQ funds in place of the indexes, and the line under the boxes says which. */
const PULSE_MS = 5000;
const PULSE_IDLE_MS = 30000;          // nobody has touched the page for 30 minutes: one call every 30 seconds
const PULSE_FRESH_MS = 20000;         // the fast feed counts as live while its last good answer is this recent
let pulseTimer = null, pulseBusy = false, pulseFails = 0, pulseRetryAt = 0, pulseGoodTs = 0, pulseLastTry = 0, pulseFundTs = 0, pulseSeen = Date.now();
const pulseIx = {};                   // "spx" / "ndq" -> { p, d, dp, t }: the real index quotes from /pulse
const pulseShown = {};                // cell -> the % last painted (a changed quote blinks once, green up, red down)
function pulseFresh() { return Date.now() - pulseGoodTs < PULSE_FRESH_MS; }
["pointerdown", "keydown", "scroll", "pointermove"].forEach((ev) =>
  window.addEventListener(ev, () => { pulseSeen = Date.now(); }, { passive: true, capture: true }));
function etDateOf(tsSec) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(tsSec * 1000));
}
// One live quote onto one holdings row: the same bookkeeping as the once-a-minute tick.
function applyLiveQuote(h, price, dp) {
  const u = (DATA.universe || []).find((x) => x.ticker === h.ticker);
  const okDp = liveDayOk(h, dp) && liveDayOk(u, dp);
  h.price = price;
  if (okDp) h.day_pct = +dp.toFixed(2);
  if (h.shares != null && h.cost) {
    h.value = +(h.shares * price).toFixed(2);
    h.gain = +(h.value - h.cost).toFixed(2);
    h.gain_pct = +((h.gain / h.cost) * 100).toFixed(2);
  } else if (h.avg_cost) {
    h.gain_pct = +((price / h.avg_cost - 1) * 100).toFixed(2);
  }
  if (u) { u.price = price; if (okDp) u.day_pct = +dp.toFixed(2); }
}
/* ---------- the real indexes (2026-12-20) ----------
   The header, the Portfolio boxes and Stay Informed each showed the S&P 500 through the SPY fund, and on the day a
   fund pays its dividend its price move falls short of the index (Dec 18 2026: SPY +1.15%, S&P 500 +1.46%). The build
   now bakes the indexes themselves; a closed session shows those. During the session the fast feed's index wins, and
   the fund is the stand-in only when neither is there. */
const REAL_IX = { SPY: { sym: "^GSPC", pulse: "spx", name: "S&P 500" }, QQQ: { sym: "^IXIC", pulse: "ndq", name: "Nasdaq Composite" }, DIA: { sym: "^DJI", pulse: null, name: "Dow" } };
function realIndexQuote(fund, sess) {
  const r = REAL_IX[fund];
  if (!r) return null;
  const p = r.pulse && typeof pulseIx !== "undefined" ? pulseIx[r.pulse] : null;
  if (p && typeof p.dp === "number" && p.t && etDateOf(p.t) === sess) return { dp: p.dp, c: p.p, d: p.d, t: p.t };
  if (marketOpenNow()) return null;                       // a baked figure is not shown as the live session's
  const b = ((DATA.meta && DATA.meta.index_quotes) || {})[r.sym];
  if (b && typeof b.dp === "number" && (!b.t || etDateOf(b.t) === sess)) return { dp: b.dp, c: b.c, d: b.d, t: b.t };
  return null;
}
function pulseIndex(k, sym) {
  // the real index when the fast feed has it and it belongs to the session the boxes show; else the fund that tracks it
  const sess = marketOpenNow() ? lastSessionDate() : (holdingsLive() ? lastSessionDate() : dataSession());
  const p = pulseIx[k];
  if (p && typeof p.dp === "number" && p.t && etDateOf(p.t) === sess) return { dp: p.dp, level: p.p, d: p.d, real: true };
  const ri = realIndexQuote(sym, sess);
  if (ri) return { dp: ri.dp, level: ri.c, d: ri.d, real: true };
  const baked = (DATA.meta && DATA.meta.index_quotes) || {};
  const q = lastIdxQuote[sym] || baked[sym];
  if (q && typeof q.dp === "number" && (!q.t || etDateOf(q.t) === sess)) return { dp: q.dp, level: q.c, d: q.d, real: false };
  return null;
}
function renderPulse() {
  const el = document.getElementById("p-mkt");
  if (!el || !DATA || !DATA.portfolio) return;
  const open = marketOpenNow();
  const live = holdingsLive();
  const sessionLive = open && (live || dataSession() === lastSessionDate());
  const sessIso = sessionLive || live ? lastSessionDate() : dataSession();
  const port = portfolioDayPnl().pct;
  const spx = pulseIndex("spx", "SPY"), ndq = pulseIndex("ndq", "QQQ");
  const num = (v) => (typeof v === "number" && isFinite(v) ? Math.round(v * 100) / 100 : null);
  const cls = (v) => (v == null || v === 0 ? "" : v > 0 ? "pos" : "neg");
  const signed = (v, dp) => (v > 0 ? "+" : v < 0 ? "−" : "") + fmtNum(Math.abs(v), dp);
  // one quote cell, laid out like a market quote: name and % on the first line, level and change on the second.
  // The portfolio cell has one line only: its gap to the S&P 500 was printed there until the owner pointed out
  // that the S&P 500 is the next cell (2026-11-23).
  const cell = (key, name, v, left, right, rightCls) => {
    const r = num(v);
    const pct = r == null ? "—" : `${r > 0 ? "▲ " : r < 0 ? "▼ " : ""}${Math.abs(r).toFixed(2)}%`;
    const was = pulseShown[key];
    const tick = was != null && r != null && r !== was ? (r > was ? " tick-up" : " tick-dn") : "";   // a changed quote blinks once
    if (r != null) pulseShown[key] = r;
    return `<div class="mkt-cell">
      <div class="mkt-row"><span class="mkt-name">${name}</span><span class="mkt-pct ${cls(r)}${tick}">${pct}</span></div>
      ${left == null ? "" : `<div class="mkt-row"><span class="mkt-level">${left}</span><span class="mkt-chg ${rightCls || ""}">${right}</span></div>`}
    </div>`;
  };
  // 2026-11-23 owner: no "live" tag beside the name (the whole page is live); only a closed session is named
  const when = sessionLive ? "" : `<span class="mkt-when">${lastCloseName(sessIso)} close</span>`;
  const ix = (x, fund) => !x ? ["&nbsp;", "", ""]
    : x.real ? [fmtNum(x.level, 2), signed(x.d, 2), cls(x.d)]
    : [`${fund} ${fmtNum(x.level, 2)}`, signed(x.d, 2), cls(x.d)];
  const s = ix(spx, "SPY"), n = ix(ndq, "QQQ");
  el.innerHTML = cell("me", `Jaleel's portfolio ${when}`, port, null)
    + cell("spx", "S&amp;P 500", spx ? spx.dp : null, s[0], s[1], s[2])
    + cell("ndq", "Nasdaq", ndq ? ndq.dp : null, n[0], n[1], n[2]);
  el.hidden = false;
}
async function pulseTick() {
  const base = DATA && DATA.meta && DATA.meta.quote_proxy;
  const host = document.getElementById("p-mkt");
  if (!base || !host || pulseBusy || document.visibilityState !== "visible") return;
  const now = Date.now(), open = marketOpenNow();
  if (now < pulseRetryAt) {
    // waiting to retry the fast feed: keep the two fund quotes fresh meanwhile (once a minute)
    if (open && now - pulseFundTs > 55000 && now >= throttleUntil) {
      pulseFundTs = now; pulseBusy = true;
      try {
        for (const sym of ["SPY", "QQQ"]) {
          try { const q = await fetchQuote(sym); if (q && typeof q.c === "number" && q.c > 0) lastIdxQuote[sym] = q; } catch (e2) { /* keep the last one */ }
        }
        renderPulse();
      } finally { pulseBusy = false; }
    }
    return;
  }
  // closed market: one call every 5 minutes keeps the two index closes on the boxes; open and idle: every 30 seconds
  const gap = !open ? 300000 : (now - pulseSeen > 30 * 60000 || host.offsetParent === null ? PULSE_IDLE_MS : 0);
  if (gap && now - pulseLastTry < gap) return;
  pulseLastTry = now; pulseBusy = true;
  const _d0 = DATA;
  try {
    const rows = (DATA.portfolio || []).concat(fundRows());
    rows.forEach(prevWeight);
    const real = (t) => TICKER_REAL[t] || t;
    const syms = [...new Set(rows.map((h) => real(h.ticker)))].filter((t) => /^[A-Z0-9.\-]{1,12}$/.test(t));
    const r = await fetch(`${base}/pulse?symbols=${encodeURIComponent(syms.join(","))}`, { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const j = await r.json();
    if (!j || !j.q) throw new Error("no quotes");
    if (DATA !== _d0) return;                       // a new payload was swapped in mid-flight: the next tick patches it
    ["spx", "ndq"].forEach((k) => { if (j.ix && j.ix[k] && j.ix[k].p > 0) pulseIx[k] = j.ix[k]; });
    let ok = 0;
    if (open) {
      const today = lastSessionDate();
      const fresh = (q) => q && q.p > 0 && typeof q.dp === "number" && q.t && etDateOf(q.t) === today;   // traded this session
      (DATA.portfolio || []).forEach((h) => { const q = j.q[real(h.ticker)]; if (fresh(q)) { applyLiveQuote(h, q.p, q.dp); ok++; } });
      fundRows().forEach((f) => { const q = j.q[real(f.ticker)]; if (fresh(q)) { f.price = q.p; f.price_asof = null; f.day_pct = +q.dp.toFixed(2); repriceFund(f); } });
    }
    pulseFails = 0;
    if (ok) {
      pulseGoodTs = Date.now();
      holdingsLiveDay = lastSessionDate();
      lastGoodTs = Date.now(); lastGoodClock = nyClock();
      if (privUnlocked()) { retotalAccount(); flashAccount(DATA.meta.portfolio_totals.account); }
      renderKpis();
      setLivePill("live", `LIVE · ${lastGoodClock}`);
    }
    renderPulse();
  } catch (e) {
    pulseFails++;
    if (pulseFails >= 3) pulseRetryAt = Date.now() + 60000;   // an older Worker (no /pulse) or Yahoo not answering: try once a minute
    // Without the fast feed the two index boxes ride the SPY and QQQ funds. Fetch them here, at most once a minute:
    // the baked quote can be an hour old, and "live" over an hour-old figure would be wrong.
    if (open && Date.now() - pulseFundTs > 55000 && Date.now() >= throttleUntil) {
      pulseFundTs = Date.now();
      for (const sym of ["SPY", "QQQ"]) {
        try { const q = await fetchQuote(sym); if (q && typeof q.c === "number" && q.c > 0) lastIdxQuote[sym] = q; } catch (e2) { /* keep the last one */ }
      }
      renderPulse();
    }
  } finally { pulseBusy = false; }
}
function startPulse() {
  if (pulseTimer) clearInterval(pulseTimer);
  pulseFails = 0; pulseRetryAt = 0; pulseLastTry = 0;
  pulseTick();
  pulseTimer = setInterval(pulseTick, PULSE_MS);
}

function renderPortfolio() {
  renderPulse(); // the three boxes sit first in the Holdings view
  renderKpis(); // KPI strip lives inside this panel now
  renderPerformance();   // earned since 3 Jun — one number, one line (2026-11-04)
  renderTopHoldings();

  // allocation donut by broad sector (from the daily snapshot)
  const secs = DATA.sectors.map((s, i) => ({ ...s, color: SECTOR_COLORS[i % SECTOR_COLORS.length] }));
  document.getElementById("sector-chart").innerHTML =
    donut(secs.map((s) => ({ value: s.weight_pct, color: s.color }))) +   // % shares — sector $ no longer ships
    legend(secs.map((s) => ({ label: s.sector, right: s.weight_pct + "%", color: s.color })));

  renderSectorPerformance();
  renderPortfolioTable();
  renderEtfSleeve();
  renderRealized();
  if (SIGNALS) renderDesk();   // position desk follows live prices and the owner unlock (2026-11-09)
}

// ETF sleeve — satellite positions below the book (user order 2026-09-02): performance
// columns ONLY. No verdict, no gate, no Shariah row — unscored by design, so QARP fields
// never render here. Absolutes (shares/value/P&L $) are owner-tier like everywhere else.
// No "Bought" column (owner 2026-11-13): he adds to these funds now and then, so one date is wrong.
function renderEtfSleeve() {
  const el = document.getElementById("etf-sleeve");
  if (!el) return;
  const rows = DATA.etf_sleeve || [];
  if (!rows.length) { el.hidden = true; return; }
  el.hidden = false;
  const unlocked = privUnlocked();
  const cols = [
    { label: "Company", left: true, fmt: (s) => `<b>${s.ticker}</b> <span class="muted">${esc(s.name || "")}</span>` },
    { label: "Shares", fmt: (s) => (unlocked ? (s.shares == null ? "—" : (s.shares % 1 ? s.shares.toFixed(2) : s.shares)) : lockSH()) },
    { label: "Avg cost", fmt: (s) => (s.avg_cost == null ? "—" : fmtUSD(s.avg_cost, 2)) },
    { label: "Price", fmt: (s) => (s.price == null ? "—" : `<span${s.price_asof ? ` title="last quote ${esc(String(s.price_asof))}"` : ""}>${fmtUSD(s.price, 2)}</span>`) },
    { label: "Day", fmt: (s) => `<span class="cell-day ${signClass(s.day_pct)}">${fmtPct(s.day_pct)}</span>` },
    { label: "Return", fmt: (s) => `<span class="${signClass(s.gain_pct)}">${fmtPct(s.gain_pct)}</span>` },
    { label: "Value", fmt: (s) => (unlocked ? (s.value == null ? "—" : fmtUSD(s.value, 0)) : lockUSD()) },
    { label: "P&L", fmt: (s) => (unlocked ? (s.gain == null ? "—" : `<span class="${signClass(s.gain)}">${fmtUSD(s.gain, 0)}</span>`) : lockUSD()) },
    { label: "Weight", fmt: (s) => (s.weight_pct == null ? "—" : s.weight_pct.toFixed(1) + "%") },
    // Dividends (owner 2026-12-31: "There is no dividends column on my portfolio page for the etfs"). A fund has no
    // declared rate, so this is what it paid per share over the last 365 days; the yearly amount is shares x that.
    { label: "Div /yr", title: "Shares × the dividends the fund paid per share over the last 12 months, before the 30% US tax withheld from a non-US holder; beside it the yield at today's price. N/A = the fund pays no dividend.",
      fmt: (s) => (s.div_rate
        ? `${s.div_income != null ? `<span class="div-rate">${fmtUSD(s.div_income, 2)}</span>` : lockUSD()}<span class="div-yld">${s.div_yield != null ? s.div_yield + "%" : ""}</span>`
        : (s.div_rate === 0 ? `<span class="muted">N/A</span>` : "—")) },
  ];
  document.querySelector("#etf-sleeve-table thead").innerHTML =
    `<tr>${cols.map((c) => `<th class="${c.left ? "left" : ""}"${c.title ? ` title="${esc(c.title)}"` : ""}>${c.label}</th>`).join("")}</tr>`;
  document.querySelector("#etf-sleeve-table tbody").innerHTML = rows.map((s) =>
    `<tr>${cols.map((c) => `<td class="${c.left ? "left" : ""}">${c.fmt(s)}</td>`).join("")}</tr>`).join("");
}

// Realized — closed trades from the Abyan records. Sortable (pSort/uSort pattern),
// with a stats band computed from the rows: total earned, trade count, win rate, best
// trade. Wins render in the site's positive green (user call 2026-07-08: "it's literally
// my earnings, make it look good") — this is the book's trophy case, not a data dump.
let rSort = { key: "date_sold", dir: -1 };
const R_COLS = [
  { key: "ticker", label: "Company", align: "left", sortVal: (r) => r.ticker },
  { key: "date_bought", label: "Bought", sortVal: (r) => r.date_bought || "" },
  { key: "date_sold", label: "Sold", sortVal: (r) => r.date_sold || "" },
  { key: "gain", label: "Gain", sortVal: (r) => (r.gain != null ? r.gain : r.gain_pct || 0) },
  { key: "gain_pct", label: "Return", sortVal: (r) => r.gain_pct == null ? -1e9 : r.gain_pct },
];
function ledgerDispatchesHtml() {
  // The Ledger (2026-09-09): hand-written dispatch per full exit, %-only public text;
  // vitals join the realized row — $ figures stay owner-tier via the existing split.
  const stories = DATA.ledger_stories || [];
  if (!stories.length) return "";
  const unlocked = privUnlocked();
  return `<div class="ledger">
    <div class="ledger-head">The Ledger <span class="ledger-sub">— every exit, on the record</span></div>
    <div class="ledger-stories">
    ${(() => { const _seen = {}; return stories.map((s) => {
      // 2026-11-11: two sales of one stock on one day (Abbott, Oct 30) each have a write-up. The k-th write-up for a
      // ticker and date takes the k-th sale row for that ticker and date; both lists are newest first.
      const _k = s.ticker + "|" + s.exit_date, _c = (DATA.realized || []).filter((x) => x.ticker === s.ticker && x.date_sold === s.exit_date);
      _seen[_k] = (_seen[_k] == null ? -1 : _seen[_k]) + 1;
      const r = _c[_seen[_k]] || _c[0] || {};
      const vit = [];
      if (r.date_bought) vit.push(`<span><b>In</b> ${paperDate(r.date_bought)} · ${fmtUSD(r.buy_px, 2)}</span>`);
      if (r.date_sold) vit.push(`<span><b>Out</b> ${paperDate(r.date_sold)} · ${fmtUSD(r.sell_px, 2)}</span>`);
      vit.push(`<span>${r.shares != null ? fmtShares(r.shares) + " sh" : lockSH()}</span>`);
      vit.push(`<span class="${r.gain_pct < 0 ? "neg" : "pos"}"><b>${fmtPct(r.gain_pct)}</b>${unlocked && r.gain != null ? ` · ${fmtUSD(r.gain, 2)} gross` : ""}</span>`);
      return `<article class="ledger-story">
        <div class="ledger-kicker">${esc(s.kicker || "")}</div>
        <h3 class="ledger-hl">${esc(s.headline || "")}</h3>
        <div class="ledger-vitals">${vit.join("")}</div>
        <p class="ledger-body">${esc(s.story || "")}</p>
        <div class="ledger-lesson">${esc(s.lesson || "")}</div>
      </article>`;
    }); })().join("")}
    </div>
  </div>`;
}

function renderRealized() {
  const el = document.getElementById("realized");
  if (!el) return;
  const all = DATA.realized || [];
  if (!all.length) { el.hidden = true; return; }
  el.hidden = false;
  const oldLedger = el.querySelector(".ledger");
  if (oldLedger) oldLedger.remove();
  el.insertAdjacentHTML("beforeend", ledgerDispatchesHtml());

  // ---- stats band (computed live from the rows, so future sells update it) ----
  // Locked: gain $ is owner-tier, but wins/best are decidable from gain_pct (public).
  const unlocked = privUnlocked();
  const total = unlocked ? all.reduce((s, r) => s + r.gain, 0) : null;
  const wins = all.filter((r) => (unlocked ? r.gain : r.gain_pct || 0) >= 0).length;
  const best = all.reduce((b, r) => ((unlocked ? r.gain > b.gain : (r.gain_pct || -1e9) > (b.gain_pct || -1e9)) ? r : b), all[0]);
  document.getElementById("realized-stats").innerHTML = `
    <div class="rz-hero">
      <span class="rz-total-label">Total realized earnings</span>
      <span class="rz-total">${unlocked ? "+$" + total.toLocaleString("en-US", {minimumFractionDigits: 2}) : lockUSD()}</span>
    </div>
    <div class="rz-chips">
      <span class="rz-chip"><b>${all.length}</b> closed trades</span>
      <span class="rz-chip rz-chip-pos"><b>${wins}</b> profitable · ${Math.round(wins / all.length * 100)}%</span>
      <span class="rz-chip">Best: <b>${best.ticker}</b> ${unlocked ? "+$" + best.gain.toFixed(2) : fmtPct(best.gain_pct)}</span>
      <span class="rz-chip">Zakat on realized · 2.5%: <b>${unlocked ? fmtUSD(Math.max(0, total) * ZAKAT_RATE, 2) : lockUSD()}</b></span>
    </div>`;

  // ---- sortable table ----
  const col = R_COLS.find((c) => c.key === rSort.key) || R_COLS[2];
  const rows = [...all].sort((a, b) => {
    const va = col.sortVal(a), vb = col.sortVal(b);
    if (typeof va === "string") return rSort.dir * va.localeCompare(vb);
    return rSort.dir * (va - vb);
  });
  // 2026-11-03 (owner: "remove the held column, for bought and sold just have the price, I don't need the dates,
  // it looks messy"): the two cells carry the price only; the Bought / Sold headers still sort by date.
  document.querySelector("#realized-table thead").innerHTML = `<tr>${R_COLS.map((c) => {
    const arrow = rSort.key === c.key ? `<span class="arrow">${rSort.dir > 0 ? "▲" : "▼"}</span>` : "";
    return `<th class="${c.align === "left" ? "left" : ""}" data-key="${c.key}">${typeof c.label === "function" ? c.label() : c.label}${arrow}</th>`;
  }).join("")}</tr>`;
  document.querySelector("#realized-table tbody").innerHTML = rows.map((r) => `
    <tr>
      <td class="left"><b>${r.ticker}</b> <span class="realized-name">${r.name}</span>
        <span class="realized-sh">${r.shares == null ? lockSH() : fmtShares(+r.shares) + " sh"}</span></td>
      <td>$${r.buy_px.toFixed(2)}</td>
      <td>$${r.sell_px.toFixed(2)}</td>
      <td>${r.gain == null ? lockUSD() : `<span class="${r.gain >= 0 ? "rz-gain" : "rz-loss"}">${r.gain >= 0 ? "+" : "−"}$${Math.abs(r.gain).toFixed(2)}</span>`}</td>
      <td><span class="${(r.gain != null ? r.gain : r.gain_pct || 0) >= 0 ? "rz-gain" : "rz-loss"}">${r.gain_pct == null ? "—" : (r.gain_pct >= 0 ? "+" : "−") + Math.abs(r.gain_pct).toFixed(1) + "%"}</span></td>
    </tr>`).join("");
  document.querySelectorAll("#realized-table thead th").forEach((th) =>
    th.addEventListener("click", () => {
      const k = th.dataset.key;
      if (rSort.key === k) rSort.dir *= -1;
      else rSort = { key: k, dir: k === "ticker" ? 1 : -1 };
      renderRealized();
    }));
}

// Performance by sector — per-sector gain% bars, best -> worst.
function renderSectorPerformance() {
  const perfEl = document.getElementById("sector-perf");
  if (!perfEl) return;
  const secs = (DATA.sectors || []).filter((s) => s.gain_pct != null);   // sector cost $ no longer ships
  if (!secs.length) { perfEl.innerHTML = `<p class="muted">No sector performance yet.</p>`; return; }
  const perf = [...secs].sort((a, b) => b.gain_pct - a.gain_pct);
  const maxAbs = Math.max(1, ...perf.map((s) => Math.abs(s.gain_pct)));
  perfEl.innerHTML = perf.map((s) => {
    const pos = s.gain_pct >= 0, w = (Math.abs(s.gain_pct) / maxAbs * 100).toFixed(0);
    return `<div class="sp-row"><span class="sp-lbl">${s.sector}</span>`
      + `<span class="sp-track"><span class="sp-fill ${pos ? "pos" : "neg"}" style="width:${w}%"></span></span>`
      + `<span class="sp-val ${signClass(s.gain_pct)}">${fmtPct(s.gain_pct)}</span></div>`;
  }).join("");
}

function renderPortfolioTable() {
  const col = P_COLS.find((c) => c.key === pSort.key);
  const val = col.sortVal || ((x) => x[pSort.key]);
  const rows = [...DATA.portfolio].sort((a, b) => {
    const va = val(a), vb = val(b);
    if (col.naLast && col.naLast(a) !== col.naLast(b)) return col.naLast(a) ? 1 : -1;   // no figure sorts last both ways
    if (typeof va === "string") return pSort.dir * va.localeCompare(vb);
    return pSort.dir * (va - vb);
  });
  const pCols = P_COLS.filter((c) => !c.when || c.when());
  document.querySelector("#p-table thead").innerHTML = `<tr>${pCols.map((c) => {
    const arrow = pSort.key === c.key ? `<span class="arrow">${pSort.dir > 0 ? "▲" : "▼"}</span>` : "";
    return `<th class="${c.align === "left" ? "left" : ""}" data-key="${c.key}">${typeof c.label === "function" ? c.label() : c.label}${arrow}${infoBtn(c.key)}</th>`;
  }).join("")}</tr>`;
  paintFreshLines();
  document.querySelector("#p-table tbody").innerHTML = rows.map((x) => `
    <tr data-ticker="${x.ticker}" class="${moveRowCls(x)}"${moveRowTitle(x) ? ` title="${moveRowTitle(x)}"` : ""}>${pCols.map((c) =>
      `<td class="${c.align === "left" ? "left" : ""}" data-k="${c.key}">${c.fmt(x)}</td>`).join("")}</tr>`).join("");
  document.querySelectorAll("#p-table thead th").forEach((th) =>
    th.addEventListener("click", (e) => {
      if (e.target.closest(".info-btn")) return; // tapping the ⓘ shouldn't sort
      const k = th.dataset.key;
      if (pSort.key === k) pSort.dir *= -1;
      else pSort = { key: k, dir: (k === "ticker" || k === "peg") ? 1 : -1 };
      renderPortfolioTable();
    }));
  document.querySelectorAll("#p-table tbody tr").forEach((tr) =>
    tr.addEventListener("click", () => openDrawer(tr.dataset.ticker)));
}

/* ---------- drawer (detail) ---------- */
function openDrawer(ticker) {
  const x = DATA.universe.find((u) => u.ticker === ticker);
  const p = DATA.portfolio.find((h) => h.ticker === ticker);
  if (!x && !p) return;
  const d = x || {};
  const dims = [
    ["Valuation", d.val, 25], ["Growth", d.grw, 20], ["Moat & Returns", d.qual, 20],
    ["Balance Sheet", d.bs, 20], ["Capital Alloc", d.cap, 20],
  ];
  const has = (v) => v != null && v !== "";
  const kv = [];
  const ab = d.about || (p && p.about) || null;   // sourced company profile (build-time, Yahoo)
  if (ab && has(ab.industry)) kv.push(["Industry", esc(ab.industry)]);
  if (ab && has(ab.emp)) kv.push(["Employees", Number(ab.emp).toLocaleString("en-US")]);
  if (ab && has(ab.web)) kv.push(["Website", `<a href="${safeUrl(ab.web)}" target="_blank" rel="noopener">${esc(String(ab.web).replace(/^https?:\/\//, ""))}</a>`]);
  if (has(d.gf_value)) kv.push(["GF Value", fmtUSD(d.gf_value, 2)]);
  if (has(d.trailing_pe) || has(d.forward_pe)) {
    const t = has(d.trailing_pe) ? fmtNum(d.trailing_pe, 1) : "—";
    const f = has(d.forward_pe) ? fmtNum(d.forward_pe, 1) : "—";
    const tag = d.cyclical ? ` <span class="pe-cyc" title="Cyclical — DCF anchored on forward earnings, not trailing">↻ cyclical</span>` : "";
    kv.push(["P/E (trailing → forward)", `${t} → ${f}${tag}`]);
  }
  if (has(d.peg)) kv.push(["PEG (forward P/E ÷ expected earnings growth)", `${fmtNum(d.peg, 2)} <span class="muted">· earnings per share expected to grow ${fmtNum(d.eps_growth, 1)}% next fiscal year</span>`]);
  if (has(d.mktcap_b)) kv.push(["Market cap", "$" + fmtNum(d.mktcap_b, 1) + "B"]);
  if (has(d.shariah_grade)) {
    // "as of" = the newer of the quarterly screen and the hand verdict; flag if >120d old
    let sh = d.shariah_grade;
    if (has(d.shariah_asof)) {
      const ageDays = Math.round((new Date(asOfDate(DATA.meta.date) + "T12:00:00") - new Date(d.shariah_asof + "T12:00:00")) / 86400000);
      sh += ` <span class="muted">· as of ${d.shariah_asof}</span>`;   // 2026-11-02: the >120-day flag lives in the Control Center
    }
    kv.push(["Shariah (Musaffa)", sh]);
  }
  if (has(d.first_date)) kv.push(["Scored / re-scored", `${d.first_date} <span class="muted">(current call opened)</span>`]);
  // 2026-11-03 (owner, BUY-bar display rule; studies/calibration_buy_tier_2026-11-03): a BUY-band name below the
  // valuation / capital-allocation bar ships verdict HOLD-QUAL + tier_note; the drawer says why. Not a process tag.
  if (has(d.tier_note)) kv.push(["Why HOLD-QUAL", esc(d.tier_note)]);
  // 2026-10-02 (review): a rating held after a 35%+ fall shows the per-share price it was scored at
  // 2026-11-02 (owner): the fall-hold "Scored at" row moved to the Control Center (its reason text).
  if (has(d.confidence)) kv.push(["Confidence", d.confidence]);
  // 2026-11-02 (owner): the desk's working rows (last re-read, newest filing, trigger) moved to the Control Center.
  // catalyst renders as its own card below the dims (2026-09-07) — no kv line any more
  if (has(d.insider)) kv.push(["Insider (6-mo Form 4)", d.insider]);
  if (has(d.buzz)) kv.push(["Buzz", `${d.buzz} — ${d.buzz_signal || ""}`]);
  if (p) {
    kv.push(["Jaleel's position", privUnlocked() ? `${fmtShares(p.shares)} sh · ${fmtUSD(p.value, 0)}` : `${lockSH()} · ${lockUSD()}`]);
    kv.push(["Jaleel's gain", `${privUnlocked() ? fmtUSD(p.gain, 0) : lockUSD()} (${fmtPct(p.gain_pct)})`]);
    kv.push(["Weight", fmtNum(p.weight_pct, 1) + "%"]);
  }

  const verdict = d.verdict || (p && p.verdict);
  // 2026-11-02 (owner): no review sentence in the drawer; the Control Center lists every flag with its reason.
  document.getElementById("drawer-panel").innerHTML = `
    <div class="drawer-head">
      <div>
        <h2>${ticker}</h2>
        <div class="name">${d.name || (p && p.name) || ""}</div>
      </div>
      <button class="drawer-close" aria-label="Close">×</button>
    </div>
    <div class="drawer-tags">
      ${verdict ? verdictBadge(verdict) : ""}
      ${has(d.qarp) ? `<span class="chip">QARP ${fmtNum(d.qarp, 1)}</span>` : ""}
      ${has(d.dcf) ? `<span class="chip">DCF ${fmtNum(d.dcf, 1)}/5</span>` : ""}
      ${has(d.mech) ? `<span class="chip">Quality ${d.mech}/105</span>` : ""}
      ${has(d.sector) ? `<span class="chip">${d.sector}</span>` : ""}
      ${has(d.price) ? `<span class="chip">${fmtUSD(d.price, 2)}${has(d.day_pct) ? ` · <span class="${signClass(d.day_pct)}">${fmtPct(d.day_pct)}</span>` : ""}</span>` : ""}${extChip(d)}
      <span class="chip" style="cursor:pointer;color:var(--brand);font-weight:700" onclick="closeDrawer();openChart('${ticker}')">Open chart →</span>
      ${(DATA.estimates && (DATA.estimates.docket || []).some((x) => x.tk === ticker))
        ? `<span class="chip" style="cursor:pointer;color:var(--brass);font-weight:700" onclick="closeDrawer();openEstimates('${ticker}')">Estimates →</span>` : ""}
    </div>
    ${x ? `<h4>Quality dimensions</h4><div class="dims">${dims.map(([l, v, m]) => `
      <div class="dim"><div class="dl">${l}</div><div class="dv">${has(v) ? v : "—"}<span class="muted" style="font-size:12px;font-weight:500"> /${m}</span></div>
      <div class="dbar"><div class="dfill" style="width:${has(v) ? (v / m * 100).toFixed(0) : 0}%"></div></div></div>`).join("")}</div>` : ""}
    ${catalystCardHtml(d.catalyst || (p && p.catalyst), ticker)}
    ${kv.length ? `<div class="kv">${kv.map(([k, v]) => `<span class="k">${k}</span><span class="vv">${v}</span>`).join("")}</div>` : ""}
    ${d.sec_fin ? `<h4>Latest filed quarter <span class="muted" style="font-weight:400">(SEC · as-reported)</span></h4>
      <div class="drawer-fin">
        ${d.sec_fin.revenue ? `<span class="fin-stat">Revenue <b>${esc(d.sec_fin.revenue.fmt)}</b> ${d.sec_fin.revenue.yoy != null ? `<i class="${d.sec_fin.revenue.yoy >= 0 ? "pos" : "neg"}">${d.sec_fin.revenue.yoy >= 0 ? "+" : ""}${d.sec_fin.revenue.yoy}% YoY</i>` : ""}</span>` : ""}
        ${d.sec_fin.eps ? `<span class="fin-stat">Dil. EPS <b>${d.sec_fin.eps.val < 0 ? "−$" + Math.abs(d.sec_fin.eps.val).toFixed(2) : "$" + d.sec_fin.eps.val.toFixed(2)}</b> ${d.sec_fin.eps.yoy != null ? `<i class="${d.sec_fin.eps.yoy >= 0 ? "pos" : "neg"}">${d.sec_fin.eps.yoy >= 0 ? "+" : ""}${d.sec_fin.eps.yoy}% YoY</i>` : ""}</span>` : ""}
        ${d.sec_fin.net_income ? `<span class="fin-stat">Net income <b>${esc(d.sec_fin.net_income.fmt)}</b>${d.sec_fin.revenue && d.sec_fin.revenue.val ? ` <i class="${d.sec_fin.net_income.val < 0 ? "neg" : "pos"}">${(d.sec_fin.net_income.val / d.sec_fin.revenue.val * 100).toFixed(1)}% margin</i>` : ""}</span>` : ""}
        <span class="fin-src">${d.sec_fin.url ? `<a href="${esc(safeUrl(d.sec_fin.url))}" target="_blank" rel="noopener noreferrer" onclick="openSecDoc(event, this)">${esc(d.sec_fin.form || "")} filed ${esc(d.sec_fin.filed || "")} · EDGAR</a>` : esc(d.sec_fin.period || "")}</span>
        ${d.sec_fin.newer ? `<div class="er-newer">${secNewerNote(d.sec_fin)}</div>` : ""}
      </div>` : ""}
    ${ab && ab.desc ? `<h4>What the company does</h4><div class="dcf-note">${aboutCard(ab.desc)}</div>` : ""}

    ${callsFor(ticker).length ? `<h4>Calls on this stock <span class="muted" style="font-weight:400">(each rating, the dates it stood, and the price move over them)</span></h4><div class="calls-full">${callsFull(ticker, (x || p || {}).price)}</div>` : ""}
    ${has(d.dcf_note) ? `<h4>Thesis</h4><div class="dcf-note">${noteCard(d.dcf_note)}</div>` : ""}
    ${bzHoldingNewsHtml(ticker)}
    <section id="drawer-pulse" class="drawer-pulse"></section>
    <section id="drawer-cread" class="drawer-pulse"></section>`;

  renderDrawerPulse(ticker, d.name || (p && p.name) || ticker);
  renderClaudeRead(ticker);
  const secLink = document.querySelector("#drawer-panel .fin-src a");
  if (secLink) resolveSecHref(secLink);   // rewrite directory -> document before the click
  const drawer = document.getElementById("drawer");
  drawer.hidden = false;
  document.querySelector(".drawer-close").addEventListener("click", closeDrawer);
  document.querySelector(".drawer-bg").addEventListener("click", closeDrawer);
}
// Full Catalyst Desk card for the drawer (2026-09-07, replaces the one-line preview).
// Renders the fields the daily Grok pass already ships: dated event + countdown, the
// mechanism, the kill-case, next print, fresh-72h line, confidence and the X-verified
// stamp. Honest NONE stays one quiet line — no empty card theater.
function catalystCardHtml(c, tk) {
  if (!c || !c.label) return "";
  // Weekend/staleness heal: when the live entry has no event (the Grok read went stale
  // or flapped to NONE) but the persisted ledger still holds an OPEN dated event for
  // this name, render the card from the ledger — same contract as the Docket.
  if (!c.event && tk) {
    const led = (DATA.docket || []).find((r) => r.ticker === tk && r.status === "open" && r.event_date);
    if (led) c = { ...c, label: led.label || c.label, event: led.event, event_date: led.event_date,
                   event_type: led.event_type, why: led.why, risk: led.risk,
                   confidence: led.confidence, as_of: led.first_flagged || c.as_of, _ledger: true };
  }
  const pill = `<span class="cat cat-${String(c.label || "none").toLowerCase()}">${esc(c.label)}</span>`;
  const kvBits = `
      ${c.next_print ? `<span class="k">Next print</span><span class="vv">${esc(c.next_print)}</span>` : ""}
      ${c.news_72h ? `<span class="k">Fresh 72h</span><span class="vv ccd-news">${esc(c.news_72h)}</span>` : ""}
      ${c.as_of ? `<span class="k">As of</span><span class="vv">${esc(String(c.as_of).slice(0, 10))} · ${c._ledger ? "first flagged, event ledger" : "X + web verified"}</span>` : ""}`;
  if (!c.event) {
    return `<h4>Catalyst Desk</h4><div class="ccd">
      <div class="ccd-top">${pill}<span class="ccd-ev muted">No dated catalyst on the tape</span></div>
      <div class="ccd-kv kv">${kvBits}</div></div>`;
  }
  const dt = daysToDate(c.event_date);
  const when = c.event_date
    ? `<span class="ccd-date">${esc(c.event_date)}</span>${dt != null && dt >= 0 ? `<span class="ccd-count">${dt === 0 ? "today" : `in ${dt} day${dt === 1 ? "" : "s"}`}</span>` : ""}`
    : (c.window ? `<span class="ccd-date">${esc(c.window)}</span>` : "");
  return `<h4>Catalyst Desk</h4><div class="ccd">
    <div class="ccd-top">${pill}<span class="ccd-ev">${esc(c.event)}</span></div>
    <div class="ccd-when">${when}${c.confidence ? `<span class="ccd-conf">confidence ${esc(c.confidence)}</span>` : ""}</div>
    ${c.why ? `<div class="ccd-lbl">Why it re-rates</div><div class="ccd-txt">${esc(c.why)}</div>` : ""}
    ${c.risk ? `<div class="ccd-lbl">What kills it</div><div class="ccd-txt ccd-risk">${esc(c.risk)}</div>` : ""}
    <div class="ccd-kv kv">${kvBits}</div></div>`;
}

function closeDrawer() { document.getElementById("drawer").hidden = true; }
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });

/* ---------- Social Pulse — live X read via the Grok Worker, ON-DEMAND in the drawer ----------
   A fetch costs a few cents, so it only runs when YOU press the button — never automatically.
   Results are cached for the browser session, so re-opening the same stock is free.            */
const GROK_PROXY = "https://qarp-grok.murshidjaleel-990.workers.dev";
const PULSE_CACHE = {};
const PULSE_HEAD = `<h4 class="pulse-h">Social pulse<span class="pulse-sub">live · X via Grok</span></h4>`;

function renderDrawerPulse(ticker, name) {
  const el = document.getElementById("drawer-pulse");
  if (!el) return;
  const cached = PULSE_CACHE[ticker];
  const row = (DATA.universe || []).find((x) => x.ticker === ticker)
           || (DATA.portfolio || []).find((x) => x.ticker === ticker) || {};
  const dp = row.pulse;
  if (cached) { el.innerHTML = PULSE_HEAD + pulseBodyHtml(cached.data, cached.ts); }
  else if (dp && dp.label) {
    // the daily pass already paid for this read — show it, live refresh stays one tap away
    el.innerHTML = PULSE_HEAD + pulseBodyHtml({
      sentiment_label: dp.label, sentiment_score: dp.score, bullish_n: dp.b,
      bearish_n: dp.r, neutral_n: dp.n, posts_24h: dp.posts, buzz: dp.buzz,
      theme: dp.theme, bull_case: dp.bull_case, bear_case: dp.bear_case,
    }, null, `From today's pass · as of ${dp.as_of || "—"}`);
  }
  else {
    el.innerHTML = PULSE_HEAD
      + `<button type="button" class="pulse-btn" data-act="get">Get live read from X</button>`
      + `<div class="pulse-note">Reads X right now via Grok · a few cents per read · social signal, not advice</div>`;
  }
  wirePulse(ticker, name);
}

function wirePulse(ticker, name) {
  const el = document.getElementById("drawer-pulse");
  if (el) el.querySelectorAll("[data-act='get']").forEach((b) =>
    b.addEventListener("click", () => fetchPulse(ticker, name)));
}

async function fetchPulse(ticker, name) {
  const el = document.getElementById("drawer-pulse");
  if (!el) return;
  el.innerHTML = PULSE_HEAD + `<div class="pulse-loading"><span class="pulse-spin"></span>Reading X…</div>`;
  const fail = () => { el.innerHTML = PULSE_HEAD + `<div class="pulse-err">Couldn't reach X right now. <button type="button" class="pulse-link" data-act="get">Try again</button></div>`; wirePulse(ticker, name); };
  try {
    const u = (DATA.universe || []).find((x) => x.ticker === ticker) || {};
    const row = u.ticker ? u : ((DATA.portfolio || []).find((x) => x.ticker === ticker) || null);
    const S = (typeof SIGNALS !== "undefined" && SIGNALS) || {};
    const hn = S.holding_news && S.holding_news[ticker];
    // Search strategy rides in context: without it Grok issues 1-2 narrow queries, retrieves
    // ~nothing, and every name reads "quiet" (TSLA came back with 4 posts). With it: 8 queries,
    // 25+ posts, real counted reads. Verified 2026-07-08 on TSLA (62, 11/6) vs FELE (honest quiet).
    const STRATEGY = "REQUIRED: run 4+ x_search queries (cashtag, bare ticker, company name, name+stock; Top AND Latest, last 24h). Collect 25+ candidate posts before judging; conclude quiet ONLY if all searches together yield <5 substantive posts.";
    const context = [
      u.day_pct != null ? `stock ${u.day_pct >= 0 ? "up" : "down"} ${Math.abs(u.day_pct).toFixed(1)}% ${sessionWord(heldLive(ticker))}` : "",
      hn && hn.title ? `headline: ${String(hn.title).slice(0, 80)}` : "",
      STRATEGY,
    ].filter(Boolean).join(" · ").slice(0, 400);
    const res = await fetch(GROK_PROXY, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbol: ticker, name, context }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j || j.error || !j.pulse) return fail();
    PULSE_CACHE[ticker] = { data: j.pulse, ts: Date.now() };
    if (row && j.pulse.sentiment_label) row.pulse = {
      label: j.pulse.sentiment_label, score: j.pulse.sentiment_score,
      b: j.pulse.bullish_n || 0, n: j.pulse.neutral_n || 0, r: j.pulse.bearish_n || 0,
      buzz: j.pulse.buzz || "flat", posts: j.pulse.posts_24h, theme: j.pulse.theme,
      bull_case: j.pulse.bull_case, bear_case: j.pulse.bear_case, as_of: "live · just now" };
    el.innerHTML = PULSE_HEAD + pulseBodyHtml(j.pulse, Date.now());
    wirePulse(ticker, name);
  } catch (e) { fail(); }
}

function pulseCasesHtml(p) {
  // (2026-09-11, user: "can you summarize the 12 bullish, 1 bearish") — the crowd's
  // actual ARGUMENTS, split by side, straight from the pass. Renders only when the
  // worker (v4+) returned them; counts ride the headers.
  const bits = [];
  if (p.bull_case) bits.push(`<div class="pulse-case"><div class="pulse-case-h pos">What the bulls say${p.bullish_n != null ? ` (${p.bullish_n})` : ""}</div><div class="pulse-case-t">${esc(p.bull_case)}</div></div>`);
  if (p.bear_case) bits.push(`<div class="pulse-case"><div class="pulse-case-h neg">What the bears say${p.bearish_n != null ? ` (${p.bearish_n})` : ""}</div><div class="pulse-case-t">${esc(p.bear_case)}</div></div>`);
  return bits.join("");
}
function pulseBodyHtml(p, ts, srcNote) {
  const lbl = p.sentiment_label || "Quiet";
  const quiet = p.sentiment_score == null || /quiet/i.test(lbl);
  const cls = /bull/i.test(lbl) ? "pos" : /bear/i.test(lbl) ? "neg" : "muted";
  const posts = (Array.isArray(p.posts) ? p.posts : []).filter((x) => x && x.handle).slice(0, 3);
  const counts = (p.bullish_n != null && p.bearish_n != null)
    ? `<span class="pulse-counts"><b class="pos">${p.bullish_n}▲</b> / <b class="neg">${p.bearish_n}▼</b>${p.neutral_n ? ` / ${p.neutral_n}·` : ""}</span>` : "";
  const vol = p.posts_24h != null ? ` · ${fmtNum(p.posts_24h, 0)} posts/24h` : "";
  const postsHtml = posts.length
    ? posts.map((x) => `<div class="pulse-post"><span class="pulse-handle">${esc(x.handle)}</span> ${esc(x.text || "")}</div>`).join("")
    : "";
  if (quiet) {
    // A quiet tape is a finding, not a failure — say it plainly instead of a fake Neutral 50.
    return `
      <div class="pulse-top"><span class="pulse-score muted">Quiet on X</span><span class="pulse-buzz">no crowd signal${vol}</span></div>
      <div class="pulse-theme">${esc(p.theme || "No meaningful chatter in the last 24h — normal for a name like this between catalysts; buzz tends to spike around earnings and news.")}</div>
      ${pulseCasesHtml(p)}
    ${postsHtml}
      <div class="pulse-foot">${srcNote ? esc(srcNote) : `${srcNote ? esc(srcNote) : `Fetched ${pulseAgo(ts)}`}`} · social signal, not advice · <button type="button" class="pulse-link" data-act="get">${srcNote ? "refresh live from X" : "refresh"}</button></div>`;
  }
  const score = Math.max(0, Math.min(100, Math.round(p.sentiment_score)));
  return `
    <div class="pulse-top">
      <span class="pulse-score ${cls}">${esc(lbl)} · ${score}</span>
      ${counts}
      <span class="pulse-buzz">${esc(p.buzz || "")}${vol}</span>
    </div>
    <div class="pulse-bar"><div class="pulse-fill ${cls}" style="width:${score}%"></div></div>
    ${p.theme ? `<div class="pulse-theme">${esc(p.theme)}</div>` : ""}
    <div class="pulse-posts">${postsHtml}</div>
    <div class="pulse-foot">${srcNote ? esc(srcNote) : `Fetched ${pulseAgo(ts)}`} · social signal, not advice · <button type="button" class="pulse-link" data-act="get">refresh</button></div>`;
}

function pulseAgo(ts) {
  const m = Math.round((Date.now() - ts) / 60000);
  return m <= 0 ? "just now" : m === 1 ? "1 min ago" : `${m} min ago`;
}

/* ---------- Claude's read — on-demand bull / bear / what-would-change-it in the drawer ----------
   Reuses the qarp-bot Worker (Anthropic). Button-gated, session-cached, grounded ONLY in this
   page's data. If the Grok social pulse was already fetched for this name, it's folded in.        */
const CREAD_CACHE = {};
const CREAD_HEAD = `<h4 class="pulse-h">Claude's read<span class="pulse-sub">bull · bear · what changes it</span></h4>`;

function renderClaudeRead(ticker) {
  const el = document.getElementById("drawer-cread");
  if (!el) return;
  const cached = CREAD_CACHE[ticker];
  if (cached) el.innerHTML = CREAD_HEAD + creadBodyHtml(cached.data, cached.ts);
  else el.innerHTML = CREAD_HEAD
    + `<button type="button" class="pulse-btn cread-btn" data-cact="get">Get Claude's read</button>`
    + `<div class="pulse-note">Bull case · bear case · what would change the call — grounded in this page's data</div>`;
  wireCread(ticker);
}
function wireCread(ticker) {
  const el = document.getElementById("drawer-cread");
  if (el) el.querySelectorAll("[data-cact='get']").forEach((b) => b.addEventListener("click", () => fetchClaudeRead(ticker)));
}
function buildCreadContext(ticker) {
  const u = (DATA.universe || []).find((x) => x.ticker === ticker) || {};
  const p = (DATA.portfolio || []).find((x) => x.ticker === ticker);
  const S = (typeof SIGNALS !== "undefined" && SIGNALS) || {};
  const news = S.holding_news && S.holding_news[ticker];
  const pulse = PULSE_CACHE[ticker] && PULSE_CACHE[ticker].data;
  return [
    `${ticker} — ${u.name || (p && p.name) || ""}${u.sector ? " · " + u.sector : ""}`,
    `QARP ${fmtNum(u.qarp, 1)} (${u.verdict || "n/a"}); Quality ${u.mech || "?"}/105 [Valuation ${u.val}/25 · Growth ${u.grw}/20 · Moat&Returns ${u.qual}/20 · BalanceSheet ${u.bs}/20 · CapitalAlloc ${u.cap}/20]; DCF ${u.dcf}/5 (5=cheap).`,
    u.gf_value != null ? `GuruFocus fair value ${fmtUSD(u.gf_value, 2)} vs price ${fmtUSD(u.price, 2)}${u.day_pct != null ? ` (${fmtPct(u.day_pct)} ${sessionWord(heldLive(ticker))})` : ""}.` : (u.price != null ? `Price ${fmtUSD(u.price, 2)}.` : ""),
    u.dcf_note ? `Valuation/thesis note: ${String(u.dcf_note).replace(/<[^>]+>/g, "")}` : "",
    u.shariah_grade ? `Shariah (Musaffa): ${u.shariah_grade}.` : "",
    u.catalyst ? `Catalyst (shadow factor): ${u.catalyst.label} — ${u.catalyst.note || ""}` : "",
    u.insider ? `Insider activity: ${u.insider}.` : "",
    u.mktcap_b != null ? `Market cap ~$${fmtNum(u.mktcap_b, 1)}B.` : "",
    news && news.title ? `Latest headline (${news.src || "Benzinga"}): ${news.title}` : "",
    p ? (privUnlocked() ? `User OWNS this: ${fmtShares(p.shares)} sh, ${fmtPct(p.gain_pct)} unrealized.`
                        : `User OWNS this: ${fmtPct(p.gain_pct)} unrealized (size owner-private).`) : "Not currently held.",
    pulse ? `Live X social pulse: ${pulse.sentiment_label} ${pulse.sentiment_score}/100, buzz ${pulse.buzz}. ${pulse.theme || ""}` : "",
  ].filter(Boolean).join("\n");
}
async function fetchClaudeRead(ticker) {
  const el = document.getElementById("drawer-cread");
  if (!el) return;
  el.innerHTML = CREAD_HEAD + `<div class="pulse-loading"><span class="pulse-spin"></span>Claude is reading…</div>`;
  const fail = () => { el.innerHTML = CREAD_HEAD + `<div class="pulse-err">Couldn't get the read right now. <button type="button" class="pulse-link" data-cact="get">Try again</button></div>`; wireCread(ticker); };
  if (!BOT_PROXY || BOT_PROXY.includes("YOUR-WORKER")) return fail();
  const system = "You are a sharp, skeptical equity analyst for an informed investor whose rule is to challenge the consensus and triangulate sources. Using ONLY the data provided, write a tight read: a BULL case, a BEAR case, and the SINGLE most important thing that would change the call. 2-3 sentences each, concrete and grounded — NEVER invent a number, fact, or event not in the data. Translate scores into plain investment reasoning; no jargon dumps. Informational only, not advice. Return ONLY a JSON object, no prose or code fences: {\"bull\":\"\",\"bear\":\"\",\"change\":\"\"}.";
  const user = `Write the read for ${ticker}.\n\nDATA:\n${buildCreadContext(ticker)}`;
  try {
    const res = await fetch(BOT_PROXY, { method: "POST", headers: botHeaders(), body: JSON.stringify({ system, messages: [{ role: "user", content: user }] }) });
    if (!res.ok || !res.body) return fail();
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = "", acc = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n"); buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const dts = line.slice(5).trim();
        if (!dts || dts === "[DONE]") continue;
        try { const ev = JSON.parse(dts); if (ev.type === "content_block_delta" && ev.delta && ev.delta.type === "text_delta") acc += ev.delta.text; } catch (e) {}
      }
    }
    const a = acc.indexOf("{"), b = acc.lastIndexOf("}");
    if (a < 0 || b <= a) return fail();
    const data = JSON.parse(acc.slice(a, b + 1));
    if (!data.bull && !data.bear) return fail();
    CREAD_CACHE[ticker] = { data, ts: Date.now() };
    el.innerHTML = CREAD_HEAD + creadBodyHtml(data, Date.now());
    wireCread(ticker);
  } catch (e) { fail(); }
}
function creadBodyHtml(d, ts) {
  const blk = (lbl, txt, cls) => txt ? `<div class="cread-blk ${cls}"><span class="cread-lbl">${lbl}</span><p>${esc(txt)}</p></div>` : "";
  return blk("Bull case", d.bull, "bull") + blk("Bear case", d.bear, "bear") + blk("What would change it", d.change, "chg")
    + `<div class="pulse-foot">Claude · grounded in this page's data · not advice · <button type="button" class="pulse-link" data-cact="get">refresh</button></div>`;
}

/* ---------- Track Record / Verdict Scorecard ---------- */
// IC-over-time sparkline. Shows a placeholder until there are >=3 logged days,
// then auto-draws the line (the daily build appends to scorecard.history).
function renderTrend(hist) {
  const pts = (hist || []).filter((h) => h.ic != null);
  if (pts.length < 3) {
    return `<div class="card sc-trend">
      <div class="sc-trend-h">Signal over time${infoBtn("ic")}</div>
      <div class="sc-trend-empty">The IC line appears here once there are a few days to plot — <b>${pts.length} point${pts.length === 1 ? "" : "s"}</b> so far. It logs one per trading day automatically.</div>
    </div>`;
  }
  const ics = pts.map((p) => p.ic);
  let lo = Math.min(...ics, 0), hi = Math.max(...ics, 0);
  const pad = (hi - lo) * 0.15 || 0.1; lo -= pad; hi += pad;
  const W = 300, H = 70;
  const x = (i) => (i / (pts.length - 1)) * W;
  const y = (v) => H - ((v - lo) / (hi - lo)) * H;
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.ic).toFixed(1)}`).join(" ");
  const dots = pts.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.ic).toFixed(1)}" r="2.5" class="sc-trend-dot"/>`).join("");
  const zero = (lo < 0 && hi > 0) ? `<line x1="0" y1="${y(0).toFixed(1)}" x2="${W}" y2="${y(0).toFixed(1)}" class="sc-trend-zero"/>` : "";
  const last = pts[pts.length - 1];
  return `<div class="card sc-trend">
    <div class="sc-trend-h">Signal over time <span class="sc-trend-cur ${signClass(last.ic)}">IC ${last.ic > 0 ? "+" : ""}${last.ic.toFixed(2)}</span>${infoBtn("ic")}</div>
    <svg class="sc-trend-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${zero}<path d="${line}" class="sc-trend-line"/>${dots}</svg>
    <div class="sc-trend-x"><span>${pts[0].date.slice(5)}</span><span>${last.date.slice(5)}</span></div>
  </div>`;
}

// (The standalone calls-log table was removed — per-name call history now lives in the
// "Calls" column on the Universe and Portfolio tables.)

function renderScorecard() {
  const host = document.getElementById("scorecard");
  if (!host) return;
  const sc = DATA.scorecard;
  if (!sc || !sc.tiers || !sc.tiers.length) {
    host.innerHTML = `<div class="card"><p class="muted">Track record builds as verdicts age — check back soon.</p></div>`;
    return;
  }
  const tiers = sc.tiers;
  const total = tiers.reduce((s, t) => s + t.n, 0);
  const maxAbs = Math.max(...tiers.map((t) => Math.abs(t.avg_since)), 0.1);
  // diverging bar chart: avg return by tier, zero-centered
  const bars = tiers.map((t) => {
    const w = Math.abs(t.avg_since) / maxAbs * 50;
    const pos = t.avg_since >= 0;
    const style = pos ? `left:50%;width:${w}%` : `left:${50 - w}%;width:${w}%`;
    return `<div class="sc-bar-row">
      <div class="sc-bar-label">${vAbbr(t.tier)}</div>
      <div class="sc-bar-track"><div class="sc-bar-zero"></div><div class="sc-bar-fill ${pos ? "pos" : "neg"}" style="${style}"></div></div>
      <div class="sc-bar-val ${signClass(t.avg_since)}">${fmtPct(t.avg_since, 1)}</div>
    </div>`;
  }).join("");
  const cards = tiers.map((t) => {
    const hitLabel = t.tier === "AVOID" ? "% fell" : t.tier === "HOLD-QUAL" ? "% flat (±2%)" : "% rose";
    const oc = t.closed ? `${t.open} open · ${t.closed} closed` : `all open`;
    return `<div class="sc-card">
      <span class="badge ${verdictSlug(t.tier)}">${t.tier}</span>
      <div class="sc-n">${t.n} call${t.n === 1 ? "" : "s"} · ${oc}</div>
      <div class="sc-main ${signClass(t.avg_since)}">${fmtPct(t.avg_since, 2)}</div>
      <div class="sc-main-sub">avg return since called</div>
      <div class="sc-row"><span>vs S&amp;P (alpha)</span><b class="${signClass(t.avg_alpha)}">${t.avg_alpha == null ? "—" : fmtPct(t.avg_alpha, 2)}</b></div>
      <div class="sc-row"><span>${hitLabel}</span><b>${t.hit_rate == null ? "—" : t.hit_rate + "%"}</b></div>
      <div class="sc-row"><span>Best</span><b class="${t.best.since < 0 ? "neg" : "pos"}">${t.best.ticker} ${fmtPct(t.best.since, 0)}</b></div>
      <div class="sc-row"><span>Worst</span><b class="${t.worst.since < 0 ? "neg" : "pos"}">${t.worst.ticker} ${fmtPct(t.worst.since, 0)}</b></div>
    </div>`;
  }).join("");
  const spreadTxt = sc.spread == null ? "" :
    `<div class="sc-spread">Strong&nbsp;Buy beats Avoid by <b class="${signClass(sc.spread)}">${fmtPct(sc.spread, 1).replace("%", " pts")}</b></div>`;
  const icTxt = sc.ic == null ? "" :
    `<span class="sc-ic">Rank signal (IC) <b class="${signClass(sc.ic)}">${sc.ic > 0 ? "+" : ""}${sc.ic.toFixed(2)}</b>${infoBtn("ic")}</span>`;
  // Maturity indicator. `target_days` is the EARLY-READ BAR (~20 trading days ~= 1 month),
  // NOT a finish line — past it the sample stops being "early" and is merely short. This
  // string was unconditional until 2026-07-29 and had been printing the self-contradicting
  // "Day 41 of ~20 — early read" ever since day 21. Landmarks: 21d ~= a month, 63d ~= a
  // quarter, 252d ~= a year.
  const matTxt = sc.days_tracked == null ? "" : (() => {
    const d = sc.days_tracked, bar = sc.target_days || 20;
    const txt = d < bar ? `Day ${d} of ~${bar} — early read`
              : d < 63  ? `Day ${d} — past the ~${bar}-day bar, under a quarter`
              : d < 252 ? `Day ${d} — ${Math.round(d / 21)}-month sample`
                        : `Day ${d} — ${(d / 252).toFixed(1)}-year sample`;
    return `<span class="sc-mat">${txt}</span>`;
  })();
  host.innerHTML = `
    <div class="card sc-headline">
      <div class="sc-q">Does the ranking rank?${infoBtn("scorecard")}</div>
      ${spreadTxt}
      <div class="sc-meta">${icTxt}${matTxt}</div>
      <div class="sc-bars">${bars}</div>
      <div class="sc-note">Each <b>call</b> is a verdict locked at its entry price — it stays put until the name is re-scored (not on daily price moves). Return marks to current price. ${total} calls since ${sc.since || ""}. ${sc.days_tracked != null && sc.days_tracked >= 63 ? "Watch" : "Early sample — watch"} the IC + spread trend as it matures.</div>
    </div>
    ${renderTrend(sc.history)}
    <div class="sc-grid">${cards}</div>
    ${renderDcaSim()}
    ${renderCalibration()}`;
}

/* ---------- the $1,000 test: plain-English proof under the track record ---------- */
function renderDcaSim() {
  const s = DATA.dca_sim;
  if (!s || s.framework == null || s.sp500 == null) return "";
  const fwPct = (s.framework / s.invested - 1) * 100;
  const spPct = (s.sp500 / s.invested - 1) * 100;
  const edge = fwPct - spPct;
  return `<div class="card dca-card">
    <h3>The $1,000 test <span class="fw-sub">same dollars, same days — only the picks differ</span></h3>
    <p class="dca-intro">Take <b>$1,000</b> and split it into equal daily installments over the last
      <b>${s.days} trading sessions</b> (since <b>${esc(s.since)}</b>). Each day, buy that day's <b>STRONG&nbsp;BUY</b> list,
      equal-weight, at the closing price — stop buying a name the day its verdict changes, never sell.
      Then do the identical thing with the <b>S&amp;P&nbsp;500</b>.</p>
    <div class="dca-race">
      <div class="dca-lane">
        <div class="dca-label">QARP STRONG BUYs <span class="muted">(${s.names_bought} names bought)</span></div>
        <div class="dca-value ${signClass(fwPct)}">${fmtUSD(s.framework, 0)}</div>
        <div class="dca-pct ${signClass(fwPct)}">${fmtPct(fwPct, 1)}</div>
      </div>
      <div class="dca-vs">vs</div>
      <div class="dca-lane">
        <div class="dca-label">S&amp;P 500 <span class="muted">(same method)</span></div>
        <div class="dca-value ${signClass(spPct)}">${fmtUSD(s.sp500, 0)}</div>
        <div class="dca-pct ${signClass(spPct)}">${fmtPct(spPct, 1)}</div>
      </div>
    </div>
    <div class="dca-edge">${edge >= 0 ? "The framework is ahead by" : "The framework trails by"}
      <b class="${signClass(edge)}">${fmtPct(Math.abs(edge), 1).replace("+", "")}</b> over this stretch.</div>
    <p class="dca-foot">Simulated at daily adjusted closes (split-safe), no costs or taxes, verdicts from the
      calls ledger exactly as they stood each day. Real NYSE sessions only; both lanes invest on the same
      days. A short window — read the trend, not one snapshot.
      Informational only, not advice.</p>
  </div>`;
}

/* ---------- tabs ---------- */
function initTabs() {
  document.querySelectorAll(".tab").forEach((t) =>
    t.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
      document.querySelectorAll(".tabpanel").forEach((x) => x.classList.remove("active"));
      t.classList.add("active");
      t.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
      document.getElementById("tab-" + t.dataset.tab).classList.add("active");
      if (t.dataset.tab === "informed") enterInformed(); else leaveInformed();
      if (t.dataset.tab === "daily") enterDaily(); else leaveDaily();
      if (t.dataset.tab === "universe") { resumeUniverseCycler(); syncUniverseHScroll(); } else pauseUniverseCycler();
      if (t.dataset.tab === "charts") enterCharts(); else leaveCharts();
      if (t.dataset.tab === "estimates") enterEstimates();
      if (t.dataset.tab === "movers") enterMovers();
    }));
}

function initGuide() {
  const g = document.getElementById("tab-guide");
  if (!g || g._wired) return;
  g._wired = true;
  g.querySelectorAll("[data-goto]").forEach((el) => el.addEventListener("click", () => {
    const b = document.querySelector('.tab[data-tab="' + el.dataset.goto + '"]');
    if (b) { b.click(); window.scrollTo(0, 0); }
  }));
  const tryBtn = g.querySelector("#guide-try-stock");
  if (tryBtn) tryBtn.addEventListener("click", () => {
    // The example MUST be a Shariah-compliant universe name. Picking the largest holding
    // outright opened RKLB — NON-COMPLIANT, so it is not in the ranked universe at all and
    // its drawer has no QARP breakdown and no Shariah grade, i.e. none of the three things
    // this button promises to show. Largest COMPLIANT holding first (a name he actually
    // owns makes the best example), then fall back to the top-ranked universe name.
    const inUniverse = new Set((DATA.universe || []).map((r) => r.ticker));
    const h = [...(DATA.portfolio || [])]
      .filter((p) => inUniverse.has(p.ticker) && p.shariah !== "NON-COMPLIANT")
      .sort((x, y) => (y.weight_pct || 0) - (x.weight_pct || 0))[0] || (DATA.universe || [])[0];
    if (h) openDrawer(h.ticker);
  });
}

/* FG:BEGIN — front-page graphics: The Map + Your Radar (2026-10-02, owner: "the radar and heat map — both;
   make them both fit, clearly and visibly; don't make it overlap; the design spotless").
   They replace The Weather, The Docket, "Across the Market" and the Sector Watch / Movers / Portfolio row:
   every one of those repeated something these two now show. Each graphic lives in its own shadow root, so
   its styles cannot leak into the page or be bent by it. Everything is drawn from the payload (public tier:
   percentages and weights only) — nothing here is hand-written, so nothing can go stale the way The Weather did. */
const FG = (() => {
  const FONT_HEAD = '"Playfair Display",Georgia,serif', FONT_BODY = '"PT Serif",Georgia,serif';
  const FONT_SANS = '-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,system-ui,sans-serif';
  const FONT_MONO = 'ui-monospace,"SF Mono",Menlo,monospace';
  const VARS = `--paper:#fbfbf7;--ink:#15181f;--ink2:#454b57;--mute:#8b8e97;--hair:#e2ddcf;--hair2:#d6cfba;--hair3:#bdb59c;
    --navy:#1a2a55;--brass:#9a6b25;--up:#15803d;--down:#be123c;--wedge:#f3f0e4;
    --head:${FONT_HEAD};--serif:${FONT_BODY};--sans:${FONT_SANS};--mono:${FONT_MONO};`;
  const HEAD_CSS = `
    :host{display:block;${VARS}color:var(--ink);font-family:var(--serif)}
    *{box-sizing:border-box}[hidden]{display:none!important}
    .sec-h{display:flex;align-items:baseline;justify-content:space-between;gap:6px 14px;flex-wrap:wrap;border-bottom:2px solid var(--ink);padding-bottom:6px}
    .sec-h h2{font:800 26px/1.1 var(--head);margin:0;letter-spacing:-.01em}
    .sec-h h2 i{font:italic 400 15px/1 var(--serif);color:var(--ink2);margin-left:8px;letter-spacing:0}
    .asof{font:600 10px/1.3 var(--sans);letter-spacing:.09em;text-transform:uppercase;color:var(--mute)}
    .up{color:var(--up)}.dn{color:var(--down)}.br{color:var(--brass)}
    button:focus-visible{outline:2px solid var(--brass);outline-offset:2px}`;

  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
  // a move that rounds to zero prints "0.0%" in plain ink, never "\u22120.0%" in red (2026-10-05: "Weakest: Financials (\u22120.0%)")
  const sgn = (v, dp) => { const r = Math.abs(v).toFixed(dp == null ? 1 : dp); return (+r === 0 ? "" : v > 0 ? "+" : v < 0 ? "\u2212" : "") + r + "%"; };
  const tone = (v, dp) => (v == null || +Math.abs(v).toFixed(dp == null ? 1 : dp) === 0 ? "" : v > 0 ? "up" : v < 0 ? "dn" : "");
  const etIso = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d || new Date());
  const utc = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null; };
  const isoOfMs = (ms) => new Date(ms).toISOString().slice(0, 10);
  const DAY = 86400000, DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const fd = (ms, noDow) => { const d = new Date(ms); return (noDow ? "" : DOW[d.getUTCDay()] + " ") + d.getUTCDate() + " " + MON[d.getUTCMonth()]; };
  const longDay = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  // one calendar for the whole site: the same holiday set marketOpenNow() uses
  const isSessionMs = (ms) => { const w = new Date(ms).getUTCDay(); return w !== 0 && w !== 6 && !NYSE_HOLIDAYS.has(isoOfMs(ms)); };
  const tdays = (from, to) => { if (to < from || to - from > 500 * DAY) return null; let n = 0; for (let t = from + DAY; t <= to; t += DAY) if (isSessionMs(t)) n++; return n; };
  const riyadh = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleTimeString("en-GB", { timeZone: "Asia/Riyadh", hour: "numeric", minute: "2-digit", hour12: true }).replace(" ", "\u202f"); };
  // the bake's time with its weekday when it was not made today in Riyadh: a Saturday bake read on Monday says "Sat"
  const updated = (iso) => { const d = new Date(iso); if (isNaN(d)) return ""; const day = (x) => x.toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
    return (day(d) !== day(new Date()) ? d.toLocaleDateString("en-GB", { timeZone: "Asia/Riyadh", weekday: "short" }) + " " : "") + riyadh(iso); };
  const keep = (s) => s.replace(/ /g, "\u00a0");   // a stamp wraps as one piece on a phone, never leaving "Riyadh" alone on a line

  /* ---------- one read of the payload for both graphics ---------- */
  function snap() {
    const held = {}; (DATA.portfolio || []).forEach((h) => { held[h.ticker] = h; });
    const sess = (typeof dataSession === "function" ? dataSession() : null) || asOfDate(DATA.meta.date);
    // after the bell liveTick re-prices the holdings before the first in-session bake lands: their moves belong to the live session
    const hsess = (typeof holdingsLive === "function" && typeof lastSessionDate === "function" && holdingsLive()) ? lastSessionDate() : sess;
    const en = (typeof SIGNALS !== "undefined" && SIGNALS && SIGNALS.earnings_next) || {}, nowIso = etIso();
    // one report date per name, the same as the Portfolio tab: the signals map first, then the payload's own
    const nextOf = (t, baked) => (typeof en[t] === "string" && en[t] >= nowIso ? en[t] : null) || baked || null;
    // a wire headline, never the desk's words: whole ones only (the build cuts at 160 characters), with its source
    const headline = (m) => { const h = m && m.h ? String(m.h).trim() : ""; return h && h.length < 150 ? "\u201c" + h + "\u201d" + (m.src ? " \u2014 " + m.src : "") : null; };
    const universe = (DATA.universe || []).map((u) => ({
      t: u.ticker, n: u.name || u.ticker, group: sectorGroup(u.sector), cap: num(u.mktcap_b), day: num(u.day_pct), since: num(u.since_pct),
      qarp: num(u.qarp), verdict: u.verdict || null, vs50: u.mom ? num(u.mom.vs50) : null, gate: u.mom ? u.mom.state : null,
      next: nextOf(u.ticker, u.next_print), held: !!held[u.ticker], weight: held[u.ticker] ? num(held[u.ticker].weight_pct) : null,
      why: headline(u.mover_why), review: !!u.under_review }));
    const uBy = {}; universe.forEach((u) => { uBy[u.t] = u; });
    const holdings = (DATA.portfolio || []).map((h) => { const u = uBy[h.ticker] || {};
      return { t: h.ticker, n: h.name || u.n || h.ticker, w: num(h.weight_pct), day: num(h.day_pct), gain: num(h.gain_pct), verdict: h.verdict && h.verdict !== "NOT SCORED" ? h.verdict : null,
        score: num(h.qarp), gate: h.mom ? h.mom.state : u.gate || null, vs50: h.mom ? num(h.mom.vs50) : u.vs50 != null ? u.vs50 : null,
        group: u.group || h.sector || "Other", next: nextOf(h.ticker, h.next_print || u.next), why: u.why || null, onMap: !!uBy[h.ticker] }; });
    const events = (DATA.docket || []).filter((e) => e && e.ticker && e.event_date && e.status !== "resolved")
      .map((e) => ({ t: e.ticker, title: e.event || "", type: e.event_type || "other", date: e.event_date, risk: e.risk || null, why: e.why || null }));
    const mh = DATA.map_history && Array.isArray(DATA.map_history.dates) && DATA.map_history.d ? DATA.map_history : null;
    const _iq = (DATA.meta && DATA.meta.index_quotes) || {};
    const spy = _iq["^GSPC"] ? num(_iq["^GSPC"].dp) : _iq.SPY ? num(_iq.SPY.dp) : null;
    return { sess, hsess, built: DATA.meta.built_at || null, universe, holdings, events, hist: mh, spy: hsess === sess ? spy : null,
      live: typeof marketOpenNow === "function" && marketOpenNow() && sess === etIso() };
  }

  /* =====================================  THE MAP  ===================================== */
  const MAP_CSS = HEAD_CSS + `
    .deck{font:16px/1.5 var(--serif);margin:10px 0 10px}.deck b{font-weight:700}
    .ctl{display:flex;flex-wrap:wrap;gap:7px 16px;align-items:center;margin:0 0 9px;font:600 10.5px var(--sans);letter-spacing:.9px;text-transform:uppercase;color:var(--mute)}
    .seg{display:inline-flex;border:1px solid var(--ink);border-radius:3px;overflow:hidden;vertical-align:middle;margin-left:5px}
    .seg button{all:unset;cursor:pointer;padding:5px 10px;font:600 11.5px var(--sans);letter-spacing:.2px;text-transform:none;color:var(--ink);border-left:1px solid var(--ink)}
    .seg button:first-child{border-left:0}.seg button.on{background:var(--ink);color:var(--paper)}
    .play{all:unset;cursor:pointer;padding:5px 12px;border:1px solid var(--brass);border-radius:3px;font:700 11.5px var(--sans);color:var(--brass);letter-spacing:.2px;text-transform:none}
    .play.on{background:var(--brass);color:#fff}
    .scrub{flex:1;min-width:120px;accent-color:var(--brass)}
    .map{position:relative;width:100%;overflow:hidden;border:1px solid var(--ink);background:var(--paper)}
    .grp{position:absolute;box-sizing:border-box;font:700 10.5px var(--sans);letter-spacing:.8px;text-transform:uppercase;color:var(--ink);white-space:nowrap;overflow:hidden;padding:2px 4px 0;display:flex;justify-content:space-between;gap:6px;pointer-events:none;transition:left .6s ease,top .6s ease,width .6s ease}
    .grp span{min-width:0;overflow:hidden;text-overflow:ellipsis}
    .grp i{flex:none;font-style:normal;font-family:var(--mono);font-weight:600;letter-spacing:0}
    .tile{position:absolute;overflow:hidden;cursor:default;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;line-height:1.05;
      transition:left .6s ease,top .6s ease,width .6s ease,height .6s ease,background-color .35s linear,opacity .35s linear}
    .tile b{font:700 12px var(--sans);letter-spacing:.1px}.tile span{font:500 10px var(--mono);margin-top:1px;opacity:.92}
    .tile.held{box-shadow:inset 0 0 0 1.5px var(--paper),inset 0 0 0 3.5px var(--ink);z-index:2}
    .tile.held.sm{box-shadow:inset 0 0 0 1.5px var(--ink)}
    .tile.dim{opacity:.16}.tile:hover{filter:brightness(1.08);z-index:3}
    .enter .tile{animation:pop .55s ease both}
    @keyframes pop{from{opacity:0;transform:scale(.86)}to{opacity:1;transform:none}}
    .stamp{position:absolute;right:10px;top:8px;z-index:5;background:rgba(21,24,31,.92);color:#fbfbf7;padding:7px 12px;border-radius:3px;font:700 20px/1.1 var(--head);text-align:right;pointer-events:none}
    .stamp small{display:block;font:500 11.5px var(--sans);opacity:.85;margin-top:3px}
    .legend{display:flex;flex-wrap:wrap;gap:6px 20px;align-items:center;margin-top:9px;font:12.5px var(--sans);color:var(--ink2)}
    .scale{display:inline-flex;align-items:center;gap:7px}.scale .bar{display:inline-flex;height:11px;border:1px solid var(--hair)}.scale .bar i{width:17px;height:100%}
    .key{display:inline-flex;align-items:center;gap:7px}.key .ring{width:17px;height:13px;background:#dcd7c6;box-shadow:inset 0 0 0 1.5px var(--paper),inset 0 0 0 3.5px var(--ink)}
    .mv{display:grid;grid-template-columns:1fr 1fr;gap:0 26px;margin-top:11px;border-top:1px solid var(--hair);padding-top:9px}
    .mv h4{margin:0 0 4px;font:700 9.5px var(--sans);letter-spacing:.12em;text-transform:uppercase;color:var(--mute)}
    .mv ul{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:3px 18px;font:13px var(--sans)}
    .mv li b{font-weight:700;margin-right:5px}.mv li span{font-family:var(--mono);font-size:12.5px}
    .foot{margin-top:8px;font:italic 12.5px var(--serif);color:var(--mute)}
    .tip{position:fixed;z-index:60;pointer-events:none;display:none;background:#15181f;color:#f4f2ea;border-radius:4px;padding:10px 12px;font:12.5px/1.5 var(--sans);max-width:280px;box-shadow:0 6px 22px rgba(0,0,0,.25)}
    .tip h4{margin:0 0 3px;font:700 15px var(--head)}.tip .r{display:flex;justify-content:space-between;gap:14px}.tip .r b{font-family:var(--mono);font-weight:600}
    .tip .why{margin-top:5px;padding-top:5px;border-top:1px solid #3a3f4b;color:#cfccc0}.tip .mine{color:#e9c47c;font-weight:600}
    @media(max-width:640px){.sec-h h2{font-size:22px}.deck{font-size:15px}.mv{grid-template-columns:1fr;gap:9px 0}}
    @media(prefers-reduced-motion:reduce){.tile,.grp{transition:none}.enter .tile{animation:none}}`;
  const MAP_HTML = `
    <header class="sec-h"><h2>The Map <i>every compliant stock, in one picture</i></h2><div class="asof" data-r="asof"></div></header>
    <p class="deck" data-r="deck"></p>
    <div class="ctl">
      <span>Colour<span class="seg" data-r="cseg"><button data-c="day" class="on">Latest day</button><button data-c="since">Since scored</button><button data-c="score">QARP score</button></span></span>
      <span>Size<span class="seg" data-r="sseg"><button data-s="read" class="on">Readable</button><button data-s="true">True size</button></span></span>
      <span class="seg" data-r="hseg" style="margin-left:0"><button data-h="all" class="on">All stocks</button><button data-h="mine">Your holdings</button></span>
      <button class="play" data-r="play"></button><input type="range" class="scrub" data-r="scrub" min="0" value="0" aria-label="Day in the replay">
    </div>
    <div class="map" data-r="map"><div class="stamp" data-r="stamp" hidden></div></div>
    <div class="legend" data-r="legend"></div>
    <div class="mv" data-r="mv"></div>
    <div class="foot" data-r="foot"></div>
    <div class="tip" data-r="tip"></div>`;
  const NEUTRAL = [232, 228, 214], GREEN = [15, 122, 55], RED = [179, 18, 58], NAVY = [26, 42, 85];
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
  function squarify(items, x, y, w, h) {
    const total = items.reduce((a, b) => a + b.v, 0) || 1, k = (w * h) / total, out = [];
    let rx = x, ry = y, rw = w, rh = h, row = [];
    const worst = (r, side) => { const s = r.reduce((a, b) => a + b.a, 0); let mx = 0, mn = Infinity; for (const q of r) { mx = Math.max(mx, q.a); mn = Math.min(mn, q.a); } return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn)); };
    const flush = (r) => { const s = r.reduce((a, b) => a + b.a, 0);
      if (rw >= rh) { const cw = s / rh; let cy = ry; for (const q of r) { const ch = q.a / cw; out.push({ d: q.d, x: rx, y: cy, w: cw, h: ch }); cy += ch; } rx += cw; rw -= cw; }
      else { const ch = s / rw; let cx = rx; for (const q of r) { const cw = q.a / ch; out.push({ d: q.d, x: cx, y: ry, w: cw, h: ch }); cx += cw; } ry += ch; rh -= ch; } };
    for (const d of items) { const n = { d, a: Math.max(d.v * k, 0.01) }, side = Math.min(rw, rh);
      if (row.length && worst(row.concat([n]), side) > worst(row, side)) { flush(row); row = []; }
      row.push(n); }
    if (row.length) flush(row);
    return out;
  }
  function mountMap(host) {
    const sh = host.shadowRoot || host.attachShadow({ mode: "open" });
    sh.innerHTML = `<style>${MAP_CSS}</style>${MAP_HTML}`;
    const R = {}; sh.querySelectorAll("[data-r]").forEach((el) => { R[el.dataset.r] = el; });
    const mapEl = R.map, tip = R.tip;
    const state = { colour: "day", size: "read", who: "all", day: 0, playing: false };
    let S = null, U = [], groups = [], HIST = null, LAST = 0, tiles = {}, heads = {}, timer = null, lastW = 0, sigU = "";
    const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    const replaying = () => HIST && state.day < LAST;
    const value = (x) => (replaying() ? (HIST.d[x.t] ? HIST.d[x.t][state.day] : null) : state.colour === "day" ? x.day : state.colour === "since" ? x.since : x.qarp);
    function paint(v) {
      if (v == null || isNaN(v)) return { bg: "#efece2", fg: "#8b8e97" };
      if (!replaying() && state.colour === "score") { const t = Math.max(0, Math.min(1, (v - 35) / 50)); return { bg: rgb(mix(NEUTRAL, NAVY, Math.pow(t, 0.9))), fg: t > 0.45 ? "#fff" : "#15181f" }; }
      const clamp = !replaying() && state.colour === "since" ? 40 : 4, t = Math.pow(Math.min(1, Math.abs(v) / clamp), 0.75);
      return { bg: rgb(mix(NEUTRAL, v >= 0 ? GREEN : RED, t)), fg: t > 0.5 ? "#fff" : "#15181f" };
    }
    const sizeOf = (x) => (state.size === "true" ? x.cap : Math.max(Math.sqrt(x.cap), x.held ? 12 : 0));
    function build() {
      mapEl.querySelectorAll(".tile,.grp").forEach((el) => el.remove()); tiles = {}; heads = {};
      U.forEach((x) => { const el = document.createElement("div"); el.className = "tile" + (x.held ? " held" : ""); el.innerHTML = "<b></b><span></span>"; el._d = x; mapEl.appendChild(el); tiles[x.t] = el; });
      groups.forEach((g) => { const el = document.createElement("div"); el.className = "grp"; el.innerHTML = "<span></span><i></i>"; mapEl.appendChild(el); heads[g] = el; });
    }
    function layout() {
      const W = mapEl.clientWidth; if (!W) { lastW = 0; return; } lastW = W;
      const H = Math.round(W < 520 ? W * 1.45 : W < 900 ? Math.min(720, W * 0.9) : W * 0.56);
      mapEl.style.height = H + "px";
      const G = groups.map((g) => { const m = U.filter((x) => x.g === g).map((x) => ({ x, v: sizeOf(x) })).sort((a, b) => b.v - a.v); return { g, m, v: m.reduce((a, b) => a + b.v, 0) }; }).sort((a, b) => b.v - a.v);
      squarify(G, 0, 0, W, H).forEach((b) => {
        const hd = b.w > 62 && b.h > 44 ? 15 : 0, he = heads[b.d.g];
        he.style.display = hd ? "flex" : "none"; he.style.left = b.x + "px"; he.style.top = b.y + "px"; he.style.width = b.w + "px"; he.firstChild.textContent = b.d.g; he.lastChild.style.display = b.w < 104 ? "none" : ""; he._m = b.d.m;
        squarify(b.d.m, b.x + 1.5, b.y + hd + 1.5, Math.max(1, b.w - 3), Math.max(1, b.h - hd - 3)).forEach((r) => {
          const el = tiles[r.d.x.t], w = Math.max(0, r.w - 1), h = Math.max(0, r.h - 1), L = r.d.x.t.length, mine = r.d.x.held;
          el.style.left = r.x + "px"; el.style.top = r.y + "px"; el.style.width = w + "px"; el.style.height = h + "px"; el.classList.toggle("sm", w < 30 || h < 16);
          const fs = Math.max(8, Math.min(21, Math.min(w / Math.max(3.4, L * 0.74), h / 2.1)));
          el.firstChild.style.fontSize = (mine && (w < 26 || h < 13) ? Math.max(6, Math.min(w / (L * 0.74), h / 1.5)) : fs) + "px"; el.lastChild.style.fontSize = Math.max(8, fs * 0.72) + "px";
          el.firstChild.style.display = (w >= 26 && h >= 13) || (mine && w >= 14 && h >= 9) ? "" : "none"; el.lastChild.style.display = w >= 34 && h >= 27 ? "" : "none";
        });
      });
      colour();
    }
    function colour() {
      let up = 0, dn = 0; const score = !replaying() && state.colour === "score";
      for (const t in tiles) { const el = tiles[t], x = el._d, v = value(x), p = paint(v);
        el.style.backgroundColor = p.bg; el.style.color = p.fg; el.firstChild.textContent = x.t;
        el.lastChild.textContent = v == null ? "" : score ? Math.round(v) : sgn(v, Math.abs(v) >= 10 ? 0 : 1);
        el.classList.toggle("dim", state.who === "mine" && !x.held);
        if (v > 0) up++; else if (v < 0) dn++; }
      for (const g in heads) { const vals = (heads[g]._m || []).map((q) => value(q.x)).filter((v) => v != null && !isNaN(v));
        const a = vals.length ? vals.reduce((p, c) => p + c, 0) / vals.length : null;
        heads[g].lastChild.textContent = a == null ? "" : score ? "avg " + Math.round(a) : sgn(a);
        heads[g].lastChild.style.color = score || a == null || !tone(a) ? "#454b57" : a > 0 ? "#15803d" : "#be123c"; }
      if (replaying()) { R.stamp.hidden = false; R.stamp.innerHTML = esc(fd(utc(HIST.dates[state.day]))) + `<small>${up} rose \u00b7 ${dn} fell</small>`; } else R.stamp.hidden = true;
      legend();
    }
    function legend() {
      const score = !replaying() && state.colour === "score", since = !replaying() && state.colour === "since";
      const stops = score ? [35, 50, 60, 72, 85] : since ? [-40, -20, 0, 20, 40] : [-4, -2, 0, 2, 4];
      const what = score ? "My score, 35 to 85" : since ? "Move since I first scored it: \u221240% to +40%" : replaying() ? "That day\u2019s move: \u22124% to +4%" : "Move on " + fd(utc(S.sess)) + ": \u22124% to +4%";
      R.legend.innerHTML = `<span class="scale"><span class="bar">${stops.map((v) => `<i style="background:${paint(v).bg}"></i>`).join("")}</span>${what}</span>`
        + `<span class="key"><span class="ring"></span>You own it</span><span>Box size = company value${state.size === "true" ? "" : " (large companies shrunk so small ones stay readable)"}</span>`;
    }
    function words() {
      const withDay = U.filter((x) => x.day != null), up = withDay.filter((x) => x.day > 0).length, dn = withDay.filter((x) => x.day < 0).length;
      const ga = groups.map((g) => { const v = U.filter((x) => x.g === g && x.day != null).map((x) => x.day); return { g, n: v.length, a: v.reduce((p, c) => p + c, 0) / (v.length || 1) }; }).filter((q) => q.n >= 5 && q.g !== "Other").sort((a, b) => b.a - a.a);
      const mine = S.holdings.filter((h) => h.day != null), mu = mine.filter((h) => h.day > 0).length, md = mine.filter((h) => h.day < 0).length;
      const best = mine.slice().sort((a, b) => b.day - a.day)[0], worst = mine.slice().sort((a, b) => a.day - b.day)[0];
      let s = `<b>${esc(longDay(S.sess))}${S.live ? ", so far" : ""}:</b> <b class="up">${up} stocks rose</b> and <b class="dn">${dn} fell</b>.`;
      if (ga.length > 1) s += ` Strongest group: <b>${esc(ga[0].g)}</b> (<span class="${tone(ga[0].a)}">${sgn(ga[0].a)}</span> on average). Weakest: <b>${esc(ga[ga.length - 1].g)}</b> (<span class="${tone(ga[ga.length - 1].a)}">${sgn(ga[ga.length - 1].a)}</span>).`;
      if (mine.length) s += ` ${S.hsess !== S.sess ? `Your holdings, live on ${esc(fd(utc(S.hsess)))}: ` : "Of your holdings, "}${mu} rose and ${md} fell${best && worst && best !== worst ? `; best <b>${esc(best.t)}</b> <span class="${tone(best.day)}">${sgn(best.day)}</span>, worst <b>${esc(worst.t)}</b> <span class="${tone(worst.day)}">${sgn(worst.day)}</span>` : ""}.`;
      R.deck.innerHTML = s;
      R.asof.textContent = "prices from " + fd(utc(S.sess)) + (S.built ? " \u00b7 " + keep("updated " + updated(S.built) + " Riyadh") : "");
      const srt = withDay.slice().sort((a, b) => b.day - a.day), li = (x) => `<li><b>${esc(x.t)}</b><span class="${tone(x.day)}">${sgn(x.day)}</span></li>`;
      R.mv.innerHTML = srt.length >= 8 ? `<div><h4>Biggest rises</h4><ul>${srt.slice(0, 5).map(li).join("")}</ul></div><div><h4>Biggest falls</h4><ul>${srt.slice(-5).reverse().map(li).join("")}</ul></div>` : "";
      const off = S.holdings.filter((h) => !h.onMap).map((h) => h.t);
      R.foot.textContent = `${U.length} Shariah-compliant stocks in ${groups.length} groups.`
        + (HIST ? ` The replay runs ${HIST.dates.length} trading days, ${fd(utc(HIST.dates[0]), 1)} to ${fd(utc(HIST.dates[HIST.dates.length - 1]), 1)}.` : "")
        + (off.length ? ` ${off.join(", ")} ${off.length === 1 ? "is" : "are"} in your book but not on the compliant list, so ${off.length === 1 ? "it has" : "they have"} no box.` : "");
    }
    function stop(toEnd) { state.playing = false; clearInterval(timer); timer = null; R.play.classList.remove("on"); R.play.textContent = "\u25B6 Replay the last " + (HIST ? HIST.dates.length : "") + " trading days"; if (toEnd) { state.day = LAST; R.scrub.value = LAST; } }
    function seg(el, key, attr) { el.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return;
      [...el.children].forEach((c) => c.classList.toggle("on", c === b)); state[key] = b.dataset[attr];
      if (key === "size") layout(); else { if (key === "colour") stop(true); colour(); } }); }
    seg(R.cseg, "colour", "c"); seg(R.sseg, "size", "s"); seg(R.hseg, "who", "h");
    R.play.addEventListener("click", () => {
      if (!HIST) return; if (state.playing) { stop(false); return; }
      state.playing = true; R.play.classList.add("on"); R.play.textContent = "\u275A\u275A Pause"; if (state.day >= LAST) state.day = -1;
      timer = setInterval(() => { state.day++; R.scrub.value = state.day; if (state.day >= LAST) stop(true); colour(); }, 330);
    });
    R.scrub.addEventListener("input", (e) => { stop(false); state.day = +e.target.value; colour(); });
    function showTip(el, ev) {
      const x = el._d, v = replaying() && HIST.d[x.t] ? HIST.d[x.t][state.day] : null, r = (a, b) => (b === "" || b == null ? "" : `<div class="r"><span>${a}</span><b>${b}</b></div>`);
      tip.innerHTML = `<h4>${esc(x.n)} <span style="font:600 12px var(--mono);opacity:.75">${esc(x.t)}</span></h4><div style="opacity:.75;margin-bottom:4px">${esc(x.group)}${x.g !== x.group ? " (drawn under Other)" : ""}</div>`
        + (v != null ? r(esc(fd(utc(HIST.dates[state.day]))), sgn(v)) : "")
        + r("Move on " + esc(fd(utc(x.held ? S.hsess : S.sess))), x.day == null ? "" : sgn(x.day, 2)) + r("Since scored", x.since == null ? "" : sgn(x.since))
        + r("QARP score", x.qarp != null ? `${x.qarp} \u00b7 ${esc(x.verdict || "")}` : "")
        + r("Company value", x.cap >= 1000 ? "$" + (x.cap / 1000).toFixed(2) + " trillion" : "$" + (x.cap >= 10 ? Math.round(x.cap) : x.cap.toFixed(1)) + " billion")
        + r("Against its 50-day average", x.vs50 == null ? "" : sgn(x.vs50)) + r("Next report", x.next ? esc(fd(utc(x.next))) : "")
        + (x.held ? `<div class="r mine"><span>In your book</span><b>${x.weight != null ? x.weight + "% of it" : "yes"}</b></div>` : "")
        + (x.why && !replaying() ? `<div class="why">${esc(x.why)}</div>` : "");
      tip.style.display = "block"; const tw = tip.offsetWidth, th = tip.offsetHeight, px = ev.clientX, py = ev.clientY;
      tip.style.left = Math.max(6, Math.min(innerWidth - tw - 6, px + 14)) + "px"; tip.style.top = Math.max(6, py + 16 + th > innerHeight ? py - th - 12 : py + 16) + "px";
    }
    mapEl.addEventListener("pointermove", (e) => { const el = e.target.closest(".tile"); if (el) showTip(el, e); else tip.style.display = "none"; });
    mapEl.addEventListener("pointerleave", () => { tip.style.display = "none"; });
    mapEl.addEventListener("click", (e) => { const el = e.target.closest(".tile"); if (el) showTip(el, e); });
    window.addEventListener("scroll", () => { tip.style.display = "none"; }, { passive: true });
    document.addEventListener("pointerdown", (e) => { if (!e.composedPath().includes(mapEl)) tip.style.display = "none"; });
    let rz = null;
    if (window.ResizeObserver) new ResizeObserver(() => { const w = mapEl.clientWidth; if (!w || w === lastW) return; clearTimeout(rz); if (!lastW) layout(); else rz = setTimeout(() => { if (mapEl.clientWidth !== lastW) layout(); }, 60); }).observe(mapEl);
    function update(snapshot) {
      S = snapshot;
      const rows = S.universe.filter((x) => x.cap > 0), count = {}; rows.forEach((x) => { count[x.group] = (count[x.group] || 0) + 1; });
      rows.forEach((x) => { x.g = count[x.group] >= 5 ? x.group : "Other"; });
      const sig = rows.map((x) => x.t + (x.held ? "*" : "") + x.g + Math.round(x.cap)).join("|");
      U = rows; groups = [...new Set(U.map((x) => x.g))];
      const hadHist = !!HIST; HIST = S.hist; LAST = HIST ? HIST.dates.length : 0;
      if (HIST && !hadHist) { state.day = LAST; }
      if (!state.playing && state.day > LAST) state.day = LAST;
      R.scrub.max = LAST; if (!state.playing && !replaying()) R.scrub.value = LAST;
      R.play.hidden = R.scrub.hidden = !HIST; if (!state.playing) R.play.textContent = "\u25B6 Replay the last " + LAST + " trading days";
      if (sig !== sigU) { sigU = sig; build(); words(); layout();
        if (!reduce) { mapEl.classList.add("enter"); let i = 0; for (const t in tiles) tiles[t].style.animationDelay = Math.min(900, i++ * 1.6) + "ms"; setTimeout(() => mapEl.classList.remove("enter"), 1700); } }
      else { for (const x of U) if (tiles[x.t]) tiles[x.t]._d = x;
        for (const g in heads) (heads[g]._m || []).forEach((q) => { if (tiles[q.x.t]) q.x = tiles[q.x.t]._d; });
        words(); if (mapEl.clientWidth !== lastW) layout(); else colour(); }
    }
    return { update };
  }

  /* =====================================  YOUR RADAR  ===================================== */
  const RADAR_CSS = HEAD_CSS + `
    .hl{font:700 22px/1.22 var(--head);margin:12px 0 4px}
    .deck{font:italic 14.5px/1.4 var(--serif);color:var(--ink2);margin:0}
    .deck b{font:700 9px var(--sans);font-style:normal;letter-spacing:.11em;text-transform:uppercase;color:var(--brass);margin-right:6px}
    .stats{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);border-top:1px solid var(--hair);border-bottom:1px solid var(--hair);margin:10px 0 14px}
    .st{padding:7px 10px 8px 14px;border-left:1px solid var(--hair);min-width:0}.st:first-child{border-left:0;padding-left:0}
    .st-l{font:700 8.5px/1.3 var(--sans);letter-spacing:.11em;text-transform:uppercase;color:var(--mute)}
    .st-v{font:700 19px/1.2 var(--head);font-variant-numeric:lining-nums tabular-nums;margin-top:2px;white-space:nowrap}
    .st-s{font:400 10.5px/1.3 var(--sans);color:var(--ink2);font-variant-numeric:tabular-nums}
    .main{display:grid;grid-template-columns:minmax(0,1fr) 256px;column-gap:20px;align-items:start}
    .scope{margin:0;min-width:0}
    .svg{display:block;margin:0 auto;overflow:visible;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
    .sbox{position:relative;margin:0 auto}
    .kc{position:absolute;width:108px;font:10px/1.3 var(--sans);color:var(--ink2);pointer-events:none}
    .kc b{color:var(--ink);font-weight:700}.kc svg{display:block;margin-bottom:3px}
    .kc.tl{left:0;top:0}.kc.tr{right:0;top:0;text-align:right}.kc.tr svg{margin-left:auto}.kc.br{right:0;bottom:0;text-align:right}
    .nokc .kc{display:none}
    .cap{font:italic 12px/1.4 var(--serif);color:var(--ink2);margin:8px 0 0}
    .wg{fill:var(--wedge)}.rg{fill:none;stroke:var(--hair2);stroke-width:1}.rg.mo{stroke:var(--hair3)}
    .rim{fill:none;stroke:var(--ink);stroke-width:1.25}.sp{stroke:var(--hair2);stroke-width:1}.sp.cur{stroke:var(--navy)}
    .hit{fill:transparent;cursor:pointer}.hit.cur{fill:rgba(26,42,85,.07)}
    .sa{fill:none;stroke:var(--ink);stroke-width:2}
    .sl{font:700 8.5px var(--sans);letter-spacing:.14em;fill:var(--ink2)}
    .rl{font:italic 400 10px var(--serif);fill:var(--ink2);paint-order:stroke;stroke:var(--paper);stroke-width:3px;stroke-linejoin:round}
    .sw{pointer-events:none}.sw line{stroke:var(--navy);stroke-width:1.5}.sw path{fill:var(--navy);opacity:.05}
    .hb,.ev,.tk{cursor:pointer}
    .dot{stroke:var(--paper);stroke-width:1.25}.dot.nd{fill:var(--paper);stroke:var(--mute);stroke-dasharray:2 2}
    .dot.far{fill-opacity:.55;stroke:var(--mute);stroke-dasharray:2 2}
    .hb.cur .dot{stroke:var(--ink);stroke-dasharray:none}
    .dm{fill:var(--paper);stroke:var(--brass);stroke-width:1.5}.dm.f{fill:var(--brass)}.ev.cur .dm{stroke:var(--ink)}
    .pg{fill:none;stroke-width:1.5;pointer-events:none}.pl{fill:none;stroke:var(--navy);stroke-width:1.25;pointer-events:none}
    .hub{fill:var(--paper);stroke:var(--ink);stroke-width:1.25}
    .hub-a{font:700 7.5px var(--sans);letter-spacing:.14em;fill:var(--mute)}
    .hub-b{font:700 18px var(--head);fill:var(--ink);font-variant-numeric:lining-nums}
    .hub-c{font:600 9px var(--sans);fill:var(--ink2)}
    .tk rect{fill:transparent}.tk text{font:700 10px var(--sans);letter-spacing:.03em;fill:var(--ink2)}
    .tk.cur rect{fill:var(--navy)}.tk.cur text{fill:var(--paper)}
    .sm .tk text{font-size:8.5px}.sm .sl{font-size:7.5px;letter-spacing:.1em}.sm .rl{font-size:9px}
    .first .fly{animation:fly .9s cubic-bezier(.2,.7,.2,1) both}
    @keyframes fly{from{transform:translate(var(--dx),var(--dy));opacity:0}to{transform:translate(0,0);opacity:1}}
    .agenda{min-width:0}
    .agenda h3{font:700 17px/1.2 var(--head);margin:0 0 6px;padding-bottom:5px;border-bottom:1px solid var(--ink)}
    .agenda h3 i{font:italic 400 12.5px var(--serif);color:var(--mute);margin-left:6px;white-space:nowrap}
    .ag-head,.ag-row{display:grid;grid-template-columns:66px 24px minmax(0,1fr) 40px;column-gap:7px;align-items:baseline}
    .ag-head{font:700 8px/1.2 var(--sans);letter-spacing:.1em;text-transform:uppercase;color:var(--mute);padding-bottom:3px;border-bottom:1px solid var(--hair)}
    .ag-head span{white-space:nowrap}.ag-head span:nth-child(2),.ag-head span:nth-child(4){text-align:right}
    .ag-row{position:relative;padding:3px 0 4px;border-bottom:1px solid var(--hair);font:12px/1.35 var(--sans)}
    .ag-row.on{background:rgba(154,107,37,.11)}
    .ag-d{font:600 11.5px/1.35 var(--sans);white-space:nowrap}
    .ag-n{text-align:right;font-variant-numeric:tabular-nums;color:var(--ink2)}
    .ag-w{display:flex;flex-wrap:wrap;gap:1px 8px;min-width:0}
    .ag-p{text-align:right;color:var(--navy);font-weight:700;font-size:10.5px;font-variant-numeric:tabular-nums}
    .ag-bar{position:absolute;left:0;bottom:-1px;height:2px;background:var(--navy)}
    .tkb{all:unset;cursor:pointer;font:700 11px/1.35 var(--sans);letter-spacing:.02em;color:var(--ink);display:inline-block}
    .tkb i{width:7px;height:7px;border-radius:50%;display:inline-block;margin-right:3px}.tkb i.nd{box-shadow:inset 0 0 0 1px var(--mute)}
    .tkb em{font:italic 400 11px var(--serif);color:var(--ink2);letter-spacing:0}
    .tkb.cur{color:var(--navy);text-decoration:underline;text-underline-offset:2px}
    .tkb[data-tip]{position:relative}
    .tkb[data-tip]:hover::after,.tkb[data-tip]:focus-visible::after{content:attr(data-tip);position:absolute;left:0;top:calc(100% + 5px);z-index:40;width:max-content;max-width:250px;white-space:normal;padding:6px 9px;border-radius:6px;background:#0b1120;color:#fff;font:400 11.5px/1.4 var(--sans);letter-spacing:0;text-align:left;text-decoration:none;box-shadow:0 2px 10px rgba(0,0,0,.2);pointer-events:none}
    .ag-row:hover,.ag-row:focus-within{z-index:5}
    .dmh{width:6px;height:6px;border:1.5px solid var(--brass);transform:rotate(45deg);display:inline-block;margin:0 5px 1px 1px}.dmh.f{background:var(--brass)}
    .ev-t{font:400 11px var(--serif);color:var(--ink2);letter-spacing:0}
    .ag-note{font:italic 11.5px/1.4 var(--serif);color:var(--ink2);margin:6px 0 0}
    .ag-foot{font:10.5px/1.35 var(--sans);color:var(--mute);margin:6px 0 0}
    .ro{border-top:2px solid var(--ink);padding:9px 0 0;min-width:0}
    .ro-k{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font:700 8.5px/1.3 var(--sans);letter-spacing:.14em;text-transform:uppercase;color:var(--brass)}
    .ro-k button{all:unset;cursor:pointer;font:700 8.5px/1.3 var(--sans);letter-spacing:.12em;text-transform:uppercase;color:var(--ink);border-bottom:1px solid var(--ink)}
    .ro-k button:hover{color:var(--navy);border-color:var(--navy)}
    .ro-t{font:800 34px/1.05 var(--head);letter-spacing:-.01em;margin-top:2px}
    .ro-n{font:italic 13px/1.25 var(--serif);color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .ro-v{font:700 9.5px/1.3 var(--sans);letter-spacing:.08em;text-transform:uppercase;margin-top:7px;min-height:25px}
    .ro-v span{display:block;color:var(--mute);font-weight:600}
    .ro-facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px 14px;margin:12px 0 0;min-height:132px;align-content:start}
    .ro-facts div{min-width:0}
    .ro-facts dt{font:700 8px/1.3 var(--sans);letter-spacing:.1em;text-transform:uppercase;color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .ro-facts dd{margin:1px 0 0;font:700 16px/1.15 var(--serif);font-variant-numeric:lining-nums tabular-nums}
    .ro-facts dd small{display:block;font:400 10.5px/1.25 var(--sans);color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .ro-more{font:12.5px/1.4 var(--serif);color:var(--ink2);margin-top:10px;min-height:70px}
    .ro-more b{font-weight:700;color:var(--ink)}
    .ro-sp{margin-top:10px;min-height:92px}
    .sp-l{font:700 8px/1.3 var(--sans);letter-spacing:.1em;text-transform:uppercase;color:var(--mute)}
    .ro-sp svg{display:block;width:100%;max-width:260px;height:auto;margin:4px 0 3px;overflow:visible}
    .sp-c{font:400 10.5px/1.3 var(--sans);color:var(--ink2);font-variant-numeric:tabular-nums}.sp-c b{font-weight:700}
    .key{display:none;flex-wrap:wrap;gap:7px 20px;padding-top:10px;font:11px/1.35 var(--sans);color:var(--ink2)}
    .nokc .key{display:flex}
    .key .k{display:inline-flex;align-items:center;gap:7px}.key svg{flex:none}.key b{color:var(--ink);font-weight:700}
    .watch{font:12.5px/1.5 var(--serif);color:var(--ink2);margin:12px 0 0;border-top:1px solid var(--hair);padding-top:9px}
    .watch b{font:700 10.5px var(--sans);letter-spacing:.02em;color:var(--ink)}
    .watch .lab{font:700 8.5px var(--sans);letter-spacing:.11em;text-transform:uppercase;color:var(--mute);margin-right:7px}
    .miss{font:italic 15px var(--serif);color:var(--ink2);padding:24px 0}
    /* widths are set from the box the radar actually has, not the window: wl = three columns, wm = two, ws = one */
    .wl .main{grid-template-columns:520px minmax(0,1fr) 270px;column-gap:28px}
    .wm .ro,.ws .ro{margin-top:14px}.wm .ro{grid-column:1/-1}
    .wm .ro-in{display:grid;grid-template-columns:190px minmax(0,1fr) 220px;column-gap:20px}
    .wm .ro-facts{grid-template-columns:repeat(3,minmax(0,1fr));margin-top:0;min-height:0}.wm .ro-sp{margin-top:0}.wm .ro-more{grid-column:1/-1;min-height:0}
    .ws .sec-h h2{font-size:22px}.ws .hl{font-size:19px}
    .ws .stats{grid-auto-flow:row;grid-auto-columns:auto;grid-template-columns:minmax(0,1fr)}.ws .st{border-left:0;padding-left:0;border-top:1px solid var(--hair)}.ws .st:first-child{border-top:0}
    .ws .main{grid-template-columns:minmax(0,1fr);row-gap:16px}
    .ws .ro-t{font-size:30px}
    @media(prefers-reduced-motion:reduce){.first .fly{animation:none}}`;
  const RADAR_HTML = `
    <section class="radar" data-r="root" aria-label="Your Radar">
      <header class="sec-h"><h2>Your Radar <i>what is coming at your book</i></h2><div class="asof" data-r="asof"></div></header>
      <div data-r="body">
        <p class="hl" data-r="hl"></p><p class="deck" data-r="deck"></p>
        <div class="stats" data-r="stats"></div>
        <div class="main">
          <figure class="scope" data-r="scope">
            <div class="sbox" data-r="sbox"><svg class="svg" data-r="svg" role="img" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"></svg>
              <div class="kc tl" data-r="k1"></div><div class="kc tr" data-r="k2"></div><div class="kc br" data-r="k4"></div></div>
            <figcaption class="cap" data-r="cap"></figcaption>
          </figure>
          <aside class="agenda" data-r="agenda" aria-label="The same dates as a list"></aside>
          <div class="ro" data-r="ro"><div class="ro-k"><span data-r="kick"></span><button type="button" data-r="btn">Pause</button></div>
            <div class="ro-in"><div data-r="roid"></div><div><dl class="ro-facts" data-r="rofacts"></dl></div><div class="ro-sp" data-r="rosp"></div><div class="ro-more" data-r="romore"></div></div></div>
        </div>
        <div class="key" data-r="key"></div>
        <p class="watch" data-r="watch" hidden></p>
      </div>
    </section>`;
  /* dated events: [short plain label, 1 = it has a yes-or-no outcome] */
  const EV_TYPE = { regulatory: ["ruling", 1], "deal-close": ["deal close", 1], clinical: ["clinical date", 0], product: ["event", 0], "investor-day": ["investor day", 0], conference: ["conference", 0], macro: ["policy date", 0], other: ["company date", 0], "earnings-loaded": ["earnings", 0] };
  /* what a dated event IS, in plain words, for the hover (2026-11-10, owner: "what do they mean ... is it news/conference/earnings") */
  const EV_KIND = { ruling: "Ruling or regulatory decision", "deal close": "Deal closing date", "clinical date": "Clinical trial date", event: "Company or product event", "investor day": "Investor day", conference: "Investor conference appearance", "dated event": "Dated event", "policy date": "Policy or economic date", "company date": "Company date", earnings: "Earnings" };
  const dcol = (d) => (d === null ? null : d <= -1.5 ? "#be123c" : d < -0.25 ? "#e58fa0" : d <= 0.25 ? "#cdc7b3" : d < 1.5 ? "#86c09b" : "#15803d");
  const norm = (a) => { a = a % 360; return a < 0 ? a + 360 : a; };
  const strip = (s) => String(s).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

  function mountRadar(host) {
    const sh = host.shadowRoot || host.attachShadow({ mode: "open" });
    sh.innerHTML = `<style>${RADAR_CSS}</style>${RADAR_HTML}`;
    const R = {}; sh.querySelectorAll("[data-r]").forEach((el) => { R[el.dataset.r] = el; });
    const root = R.root, svg = R.svg, fig = R.scope, btn = R.btn;
    const mqReduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
    let reduce = !!mqReduce.matches;
    // everything below is rebuilt by update(); the sweep angle and the pinned name survive it
    let S = null, today = 0, DL = "", ML = "", H = [], byT = {}, N = 0, order = [], seq = [], slot = 0, GAP = 0, LIM = 21, RINGS = [], dlist = [], maxDayW = 0, heavy = null, watch = [], hub = null, hidx = {}, hdates = [], gidx = {};
    let G = { c: 260, R: 222, k: 1, sw: null, ping: {}, br: {}, pulse: [] }, lastSize = 0, firstDraw = true;
    let curT = null, pinned = null, hoverT = null, ang = 0, pings = [], looping = false, gen = 0, inView = true, ready = false;
    const inTd = (td) => (td === 0 ? "today" : td === 1 ? "next trading day" : "in " + td + " trading days");
    const bail = (msg) => { R.body.innerHTML = `<p class="miss">${esc(msg)}</p>`; ready = false; };

    function prepare() {
      today = utc(etIso()); const sess = utc(S.sess) || today;
      if (today < sess) today = sess;
      DL = fd(today); ML = fd(utc(S.hsess) || sess);
      // trading days until a date; a weekend/holiday date counts to the next session after it, so only today itself is ever 0
      const tdTo = (ms) => { if (ms <= today) return 0; let t = ms; while (!isSessionMs(t)) t += DAY; return tdays(today, t); };
      H = []; byT = {};
      S.holdings.forEach((h) => { if (!h || !h.t || byT[h.t]) return;
        const o = { t: String(h.t), n: String(h.n), w: h.w, day: h.day, gain: h.gain, verdict: h.verdict, score: h.score, gate: h.gate, vs50: h.vs50, why: h.why, group: h.group || "Other", marks: [], rep: null, repNote: null };
        o.below = o.vs50 !== null ? o.vs50 < 0 : o.gate ? o.gate !== "GO" : null;
        const np = utc(h.next); if (np !== null && np >= today) { const td = tdTo(np); if (td !== null) o.rep = { date: np, td }; }
        H.push(o); byT[o.t] = o; });
      N = H.length; watch = [];
      S.events.forEach((e) => { const d = utc(e.date); if (d === null || d < today) return; const td = tdTo(d); if (td === null) return;
        const ty = EV_TYPE[e.type] || ["dated event", 0];
        const m = { date: d, td, title: e.title ? strip(e.title) : ty[0], short: ty[0], hard: ty[1], risk: e.risk ? strip(e.risk) : null };
        const h = byT[e.t]; if (!h) { m.t = String(e.t); watch.push(m); return; }
        if (e.type === "earnings-loaded") { if (!h.rep) { h.rep = { date: d, td }; h.repNote = m.title; return; } if (Math.abs(h.rep.date - d) <= 3 * DAY) { h.repNote = m.title; return; } }
        h.marks.push(m); });
      H.forEach((h) => h.marks.sort((a, b) => a.date - b.date)); watch.sort((a, b) => a.date - b.date);
      /* sectors -> wedges; every holding gets its own spoke */
      const secMap = {}, secs = [];
      H.forEach((h) => { let s = secMap[h.group]; if (!s) { s = secMap[h.group] = { name: h.group, list: [], w: 0 }; secs.push(s); } s.list.push(h); s.w += h.w || 0; });
      secs.sort((a, b) => b.list.length - a.list.length || b.w - a.w);
      order = []; let qi = 0, qj = secs.length - 1;
      while (qi <= qj) { order.push(secs[qi++]); if (qi <= qj) order.push(secs[qj--]); }   /* big, small, big, small: keeps rim labels apart */
      const TOP = 16; GAP = order.length > 1 ? 4 : 0; slot = (360 - TOP - GAP * (order.length - 1)) / Math.max(1, N);
      seq = []; let cursor = -90 + TOP / 2;
      order.forEach((s) => { s.list.sort((a, b) => (b.w || 0) - (a.w || 0)); s.a0 = cursor;
        s.list.forEach((h, k) => { h.a = cursor + slot * (k + 0.5); h.i = seq.length; seq.push(h); });
        cursor += slot * s.list.length; s.a1 = cursor; cursor += GAP; });
      let far = 0; H.forEach((h) => { if (h.rep) far = Math.max(far, h.rep.td); h.marks.forEach((m) => { far = Math.max(far, m.td); }); });
      LIM = far <= 21 ? 21 : far <= 42 ? 42 : 63;
      RINGS = [[5, "1 week", "1 wk"], [10, "2 weeks", "2 wk"], [21, "1 month", "1 mo"], [42, "2 months", "2 mo"], [63, "3 months", "3 mo"]].filter((r) => r[0] <= LIM);
      /* dates, grouped for the list and the headline */
      const dmap = {}; dlist = [];
      const dslot = (ms) => { const k = isoOfMs(ms); if (!dmap[k]) { dmap[k] = { date: ms, td: tdTo(ms), reps: [], evs: [], w: 0 }; dlist.push(dmap[k]); } return dmap[k]; };
      H.forEach((h) => { if (h.rep) { const s = dslot(h.rep.date); s.reps.push(h); s.w += h.w || 0; } h.marks.forEach((m) => { dslot(m.date).evs.push({ h, m }); }); });
      dlist.sort((a, b) => a.date - b.date); dlist.forEach((s) => s.reps.sort((a, b) => (b.w || 0) - (a.w || 0)));
      maxDayW = 0; heavy = null; dlist.forEach((s) => { if (s.w > maxDayW) { maxDayW = s.w; heavy = s; } });
      /* price paths from the replay data: each holding and its group, 100 = 61 sessions ago */
      hidx = {}; gidx = {}; hdates = S.hist ? S.hist.dates : [];
      if (S.hist) {
        const path = (row) => { let v = 100; const a = [100]; row.forEach((m) => { if (m != null) v *= 1 + m / 100; a.push(v); }); return a; };
        H.forEach((h) => { if (S.hist.d[h.t]) hidx[h.t] = path(S.hist.d[h.t]); });
        const by = {}; S.universe.forEach((u) => { if (S.hist.d[u.t]) (by[u.group] = by[u.group] || []).push(S.hist.d[u.t]); });
        Object.keys(by).forEach((g) => { if (by[g].length < 5) return; const n = by[g][0].length, avg = [];
          for (let i = 0; i < n; i++) { let s = 0, c = 0; by[g].forEach((r) => { if (r[i] != null) { s += r[i]; c++; } }); avg.push(c ? s / c : null); }
          gidx[g] = path(avg); });
      }
    }
    const joinNames = (a) => (a.length === 1 ? a[0] : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
    function words() {
      // after the bell liveTick re-prices the holdings before the first in-session bake: stamp that tick, not the pre-bell bake
      const liveAt = S.hsess !== S.sess && typeof lastGoodTs === "number" && lastGoodTs ? new Date(lastGoodTs).toISOString() : null;
      R.asof.innerHTML = esc("prices from " + ML + (liveAt ? " \u00b7 " + keep("live " + updated(liveAt) + " Riyadh") : S.built ? " \u00b7 " + keep("updated " + updated(S.built) + " Riyadh") : ""));
      const reps = H.filter((h) => h.rep).sort((a, b) => a.rep.date - b.rep.date || (b.w || 0) - (a.w || 0));
      let hl, f0 = null; const deck = [];
      if (reps.length) { f0 = reps[0].rep; const same = reps.filter((h) => h.rep.date === f0.date);
        const names = same.length <= 5 ? joinNames(same.map((h) => h.t)) : same.length + " of your names", verb = same.length === 1 ? "reports" : "report", when = fd(f0.date);
        hl = f0.td === 0 ? `${names} ${verb} today, ${when}.` : f0.td === 1 ? `${names} ${verb} on the next trading day, ${when}.` : f0.td <= 5 ? `${names} ${verb} in ${f0.td} trading days, on ${when}.` : `No earnings for the next ${f0.td - 1} trading days, then ${names} ${verb} on ${when}.`;
      } else hl = `No earnings dates on the calendar yet for your ${N} ${N === 1 ? "stock" : "stocks"}.`;
      const evAll = []; H.forEach((h) => h.marks.forEach((m) => evAll.push({ h, m }))); evAll.sort((a, b) => a.m.date - b.m.date);
      if (evAll.length && (!f0 || evAll[0].m.date < f0.date)) { const x = evAll[0]; deck.push(`${x.h.t} ${x.m.short} on ${fd(x.m.date)}, ${inTd(x.m.td)}: ${x.m.title}.`); }
      R.hl.textContent = hl;
      if (deck.length) { R.deck.hidden = false; R.deck.innerHTML = "<b>First on the screen</b>" + esc(deck.join(" ")); } else R.deck.hidden = true;
      const cells = []; let rose = 0, fell = 0, flat = 0, wsum = 0, wd = 0;
      H.forEach((h) => { if (h.day === null) return; if (h.day > 0) rose++; else if (h.day < 0) fell++; else flat++; if (h.w) { wsum += h.w; wd += h.w * h.day; } });
      if (rose + fell + flat > 0) { const sub = []; if (typeof portfolioDayPnl === "function") sub.push("whole book " + sgn(portfolioDayPnl().pct, 2)); else if (wsum > 0) sub.push("by weight " + sgn(wd / wsum, 2)); if (S.spy !== null) sub.push("S&P 500 " + sgn(S.spy, 2));
        cells.push(["Your stocks on " + ML, `${rose} rose \u00b7 ${fell} fell${flat ? " \u00b7 " + flat + " flat" : ""}`, sub.join(" \u00b7 ")]); }
      let known = 0, below = 0; H.forEach((h) => { if (h.below !== null) { known++; if (h.below) below++; } });
      if (known) cells.push(["Below their 50-day average", `${below} of ${known}`, `${known - below} above it`]);
      let mW = 0, mN = 0; H.forEach((h) => { if (h.rep && h.rep.td <= 21) { mN++; mW += h.w || 0; } });
      if (reps.length) cells.push(["Reporting within a month", mW > 0 ? Math.round(mW) + "% of your book" : `${mN} of ${N}`, `${mN} of ${N} names${heavy && heavy.w > 0 ? " \u00b7 heaviest " + fd(heavy.date) : ""}`]);
      R.stats.hidden = !cells.length;
      R.stats.innerHTML = cells.map((c) => `<div class="st"><div class="st-l">${esc(c[0])}</div><div class="st-v">${esc(c[1])}</div>${c[2] ? `<div class="st-s">${esc(c[2])}</div>` : ""}</div>`).join("");
      hub = rose + fell + flat > 0 && DL === ML ? [rose, fell] : null;   // the hub shows today's date: only today's tally may sit under it
      /* the approach list */
      const o = ['<h3>The approach list <i>same dates, in order</i></h3>'];
      if (dlist.length) { o.push('<div class="ag-head"><span>Date</span><span>Days</span><span>Who</span><span>% book</span></div>');
        dlist.forEach((s) => { const who = [];
          s.reps.forEach((h) => { const c = dcol(h.day); who.push(`<button type="button" class="tkb" data-t="${esc(h.t)}" data-tip="${esc("Earnings report. " + h.n + " reports its quarter on " + fd(s.date) + "." + (h.repNote ? " " + h.repNote + "." : "") + (typeof h.day === "number" ? " Dot colour is its move on " + ML + ": " + (h.day >= 0 ? "+" : "") + h.day.toFixed(2) + "%." : ""))}"><i${c ? ` style="background:${c}"` : ' class="nd"'}></i>${esc(h.t)}</button>`); });
          s.evs.forEach((x) => { who.push(`<button type="button" class="tkb" data-t="${esc(x.h.t)}" data-tip="${esc((EV_KIND[x.m.short] || "Dated event") + ", not an earnings report" + (x.m.title && x.m.title !== x.m.short ? ": " + x.m.title : "") + "." + (x.m.risk ? " The catch: " + x.m.risk + "." : ""))}"><span class="dmh${x.m.hard ? " f" : ""}"></span>${esc(x.h.t)} <em>${esc(x.m.short)}</em></button>`); });
          o.push(`<div class="ag-row"><div class="ag-d">${fd(s.date)}</div><div class="ag-n">${s.td === 0 ? "now" : s.td}</div><div class="ag-w">${who.join("")}</div><div class="ag-p">${s.w > 0 ? s.w.toFixed(1) + "%" : ""}</div>${s.w > 0 && maxDayW > 0 ? `<span class="ag-bar" style="width:${(s.w / maxDayW * 100).toFixed(1)}%"></span>` : ""}</div>`); }); }
      const undated = H.filter((h) => !h.rep && !h.marks.length);
      if (undated.length) o.push(`<p class="ag-note">No date on the calendar yet: ${undated.map((h) => `<button type="button" class="tkb" data-t="${esc(h.t)}">${esc(h.t)}</button>`).join(", ")}</p>`);
      const beyond = H.filter((h) => h.rep && h.rep.td > LIM).map((h) => h.t);
      if (beyond.length) o.push(`<p class="ag-note">More than three months out, drawn on the outer ring: ${esc(beyond.join(", "))}.</p>`);
      if (dlist.length) o.push(`<p class="ag-foot">Days = trading days from ${DL}. Navy bar = share of your book reporting that day. A round dot is an earnings report; a diamond is another dated event. Hover any name to see what it is.</p>`);
      R.agenda.innerHTML = o.join("");
      /* keys */
      const kSize = '<svg width="38" height="16" viewBox="0 0 38 16"><circle cx="3" cy="8" r="2.5" fill="#cdc7b3"/><circle cx="13" cy="8" r="4.5" fill="#cdc7b3"/><circle cx="28" cy="8" r="7.5" fill="#cdc7b3"/></svg>';
      const kCol = '<svg width="64" height="14" viewBox="0 0 64 14"><circle cx="7" cy="7" r="5.5" fill="#be123c"/><circle cx="19.5" cy="7" r="5.5" fill="#e58fa0"/><circle cx="32" cy="7" r="5.5" fill="#cdc7b3"/><circle cx="44.5" cy="7" r="5.5" fill="#86c09b"/><circle cx="57" cy="7" r="5.5" fill="#15803d"/></svg>';
      R.k1.innerHTML = kSize + "<b>Dot size</b> weight in your book";
      R.k2.innerHTML = kCol + `<b>Colour</b> move on ${esc(ML)}; darkest = 1.5% or more`;
      R.k4.innerHTML = '<span class="dmh f"></span>ruling or deal close<br><span class="dmh"></span>other dated event';
      R.key.innerHTML = `<span class="k">${kSize}<span><b>Dot size</b> weight in your book</span></span><span class="k">${kCol}<span><b>Dot colour</b> move on ${esc(ML)}</span></span>`
        + '<span class="k"><span class="dmh f"></span><span><b>Filled diamond</b> ruling or deal close; open is another dated event</span></span>';
      R.cap.textContent = reduce ? "Each dot sits at its next earnings report; further out is further away. Tap any name, on the radar or in the list, to read it."
        : `Each dot sits at its next earnings report; further out is further away, and the near weeks are stretched. The sweep reads one holding at a time; the ripple it sets off is as wide as that stock\u2019s move on ${ML}. A navy pulse means within a week. Tap a name to hold it.`;
      R.watch.hidden = !watch.length;
      if (watch.length) R.watch.innerHTML = '<span class="lab">Also dated, not in your book</span>' + watch.slice(0, 5).map((m) => `<span><b>${esc(m.t)}</b> ${esc(m.title || m.short)}, ${fd(m.date)}</span>`).join(" \u00b7 ") + (watch.length > 5 ? ` \u00b7 and ${watch.length - 5} more` : "");
    }
    /* ---------- the readout ---------- */
    const fact = (label, value, sub, cls) => `<div><dt>${esc(label)}</dt><dd${cls ? ` class="${cls}"` : ""}>${esc(value)}${sub ? `<small>${esc(sub)}</small>` : ""}</dd></div>`;
    function spark(h) {
      const a = hidx[h.t]; if (!Array.isArray(a) || a.length < 6) return "";
      const W = 240, Ht = 62, px = 4, py = 6, n = a.length - 1; let lo = Infinity, hi = -Infinity;
      a.forEach((x) => { if (x < lo) lo = x; if (x > hi) hi = x; }); if (hi - lo < 0.01) { hi += 1; lo -= 1; }
      const X = (i) => px + (W - 2 * px) * i / n, Y = (x) => py + (Ht - 2 * py) * (1 - (x - lo) / (hi - lo));
      const d = a.map((x, i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(x).toFixed(1)).join(""), chg = (a[n] / a[0] - 1) * 100, col = chg >= 0 ? "#15803d" : "#be123c";
      return `<div class="sp-l">Price path, ${n} trading days</div><svg viewBox="0 0 ${W} ${Ht}" role="img" aria-label="Price path over ${n} trading days"><line x1="${px}" x2="${W - px}" y1="${Y(a[0]).toFixed(1)}" y2="${Y(a[0]).toFixed(1)}" stroke="#bdb59c" stroke-dasharray="2 3"/>`
        + `<path d="${d}" fill="none" stroke="#15181f" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${X(n).toFixed(1)}" cy="${Y(a[n]).toFixed(1)}" r="3" fill="${col}"/></svg>`
        + `<div class="sp-c">${hdates.length ? esc(fd(utc(hdates[0]), 1) + " to " + fd(utc(hdates[hdates.length - 1]), 1)) : "over " + n + " trading days"}: <b class="${tone(chg)}">${sgn(chg)}</b> <span>(dotted = where it started)</span></div>`;
    }
    function renderRO(h) {
      let o = `<div class="ro-t">${esc(h.t)}</div><div class="ro-n">${esc(h.n)}</div>`;
      const vc = h.verdict ? (/AVOID/i.test(h.verdict) ? "dn" : /BUY/i.test(h.verdict) ? "up" : "br") : "";
      o += `<div class="ro-v">${h.verdict ? `<b class="${vc}">${esc(h.verdict)}</b>${h.score !== null ? `<span>score ${Math.round(h.score)} of 100</span>` : ""}` : "<span>not scored: outside the compliant list</span>"}</div>`;
      R.roid.innerHTML = o; o = "";
      if (h.day !== null) o += fact("Move on " + ML, sgn(h.day, 2), "", tone(h.day, 2));
      if (h.gain !== null) o += fact("Since you bought", sgn(h.gain), "", tone(h.gain));
      if (h.w !== null) o += fact("Weight in book", h.w.toFixed(1) + "%", "");
      if (h.rep) o += fact("Earnings report", fd(h.rep.date), inTd(h.rep.td));
      if (h.vs50 !== null) o += fact("50-day average", Math.abs(h.vs50).toFixed(1) + "% " + (h.vs50 < 0 ? "below" : "above"), h.gate === "TURN" ? "back above its 20-day" : h.gate === "WAIT" ? "and below its 20-day" : "", tone(h.vs50));
      else if (h.gate) o += fact("50-day average", h.gate === "GO" ? "Above it" : "Below it", h.gate === "TURN" ? "back above its 20-day" : "", h.gate === "GO" ? "up" : "dn");
      const g = gidx[h.group]; if (g && g.length > 1) { const gc = (g[g.length - 1] / g[0] - 1) * 100; o += fact("Its group, " + (g.length - 1) + " trading days", sgn(gc), h.group, tone(gc)); }
      R.rofacts.innerHTML = o;
      const more = [];
      if (h.repNote) more.push("<b>The report carries</b> " + esc(h.repNote) + ".");
      if (h.marks.length) more.push("<b>Also dated</b> " + h.marks.map((m) => fd(m.date) + " \u2014 " + esc(m.title) + ", " + inTd(m.td)).join(" \u00b7 ") + ".");
      if (h.why) more.push("<b>In the news</b> " + esc(strip(h.why)));
      R.romore.innerHTML = more.length ? more.join(" ") : h.rep ? `<i>Nothing else is dated for ${esc(h.t)} before or after that report.</i>` : `<i>Nothing is dated for ${esc(h.t)} yet.</i>`;
      R.rosp.innerHTML = spark(h);
      setKick();
    }
    /* ---------- the radar itself ---------- */
    function draw() {
      const avail = fig.clientWidth || 506, size = Math.max(280, Math.min(540, Math.floor(avail)));
      lastSize = size;
      const small = size < 420, c = size / 2, Rr = c - 38, r0 = Math.max(34, Math.round(size * 0.104)), k = size / 520;
      const f = (n) => n.toFixed(1), P = (r, a) => { const t = a * Math.PI / 180; return [c + r * Math.cos(t), c + r * Math.sin(t)]; };
      const rad = (td) => r0 + (Rr - r0) * Math.sqrt(Math.min(td, LIM) / LIM);
      const arc = (r, a0, a1, sw) => { const p = P(r, a0), q = P(r, a1), lg = Math.abs(a1 - a0) > 180 ? 1 : 0; return `M${f(p[0])} ${f(p[1])}A${f(r)} ${f(r)} 0 ${lg} ${sw} ${f(q[0])} ${f(q[1])}`; };
      const sector = (rA, rB, a0, a1) => { const a = P(rA, a0), b = P(rB, a0), d = P(rB, a1), e = P(rA, a1), lg = a1 - a0 > 180 ? 1 : 0;
        return `M${f(a[0])} ${f(a[1])}L${f(b[0])} ${f(b[1])}A${f(rB)} ${f(rB)} 0 ${lg} 1 ${f(d[0])} ${f(d[1])}L${f(e[0])} ${f(e[1])}A${f(rA)} ${f(rA)} 0 ${lg} 0 ${f(a[0])} ${f(a[1])}Z`; };
      const o = [];
      order.forEach((s) => { o.push(`<path class="wg" d="${sector(r0, Rr, s.a0, s.a1)}"/>`); });
      RINGS.forEach((r) => { if (r[0] < LIM) o.push(`<circle class="rg${r[0] >= 21 ? " mo" : ""}" cx="${c}" cy="${c}" r="${f(rad(r[0]))}"/>`); });
      seq.forEach((h) => { const a = P(r0, h.a), b = P(Rr, h.a);
        o.push(`<path class="hit" data-t="${esc(h.t)}" d="${sector(r0, Rr, h.a - slot / 2, h.a + slot / 2)}"/>`);
        o.push(`<line class="sp" data-t="${esc(h.t)}" x1="${f(a[0])}" y1="${f(a[1])}" x2="${f(b[0])}" y2="${f(b[1])}"/>`); });
      o.push(`<circle class="rim" cx="${c}" cy="${c}" r="${f(Rr)}"/>`);
      order.forEach((s, si) => { const pad = Math.min(0.6, (s.a1 - s.a0) / 4);
        o.push(`<path class="sa" d="${arc(Rr + 23, s.a0 + pad, s.a1 - pad, 1)}"/>`);
        const mid = (s.a0 + s.a1) / 2, bottom = Math.sin(mid * Math.PI / 180) > 0, id = "fgr-sl" + si;
        o.push(`<path id="${id}" fill="none" d="${bottom ? arc(Rr + 35.5, mid + 75, mid - 75, 0) : arc(Rr + 28, mid - 75, mid + 75, 1)}"/>`);
        const room = (s.a1 - s.a0 + GAP) * Math.PI / 180 * (Rr + 31), cw = small ? 5.5 : 6.5; let nm = String(s.name); const cut = nm.split(/[\/(]/)[0].trim();
        if (nm.length * cw > room && cut && cut.length < nm.length) nm = cut;
        if (nm.length * cw > room) nm = nm.slice(0, Math.max(3, Math.floor(room / cw) - 1)) + ".";
        o.push(`<text class="sl" text-anchor="middle"><textPath href="#${id}" xlink:href="#${id}" startOffset="50%">${esc(nm.toUpperCase())}</textPath><title>${esc(s.name)}</title></text>`); });
      o.push(`<g class="sw" data-sw="1" transform="rotate(${ang.toFixed(2)} ${c} ${c})"><path d="${sector(r0, Rr, -30, 0)}"/><path d="${sector(r0, Rr, -12, 0)}"/><line x1="${f(c + r0)}" y1="${c}" x2="${f(c + Rr)}" y2="${c}"/></g>`);
      RINGS.forEach((r) => { o.push(`<text class="rl" x="${c}" y="${f(c - rad(r[0]))}" dy=".32em" text-anchor="middle">${small ? r[2] : r[1]}</text>`); });
      const pulseDefs = [], marks = [];
      seq.forEach((h) => {
        if (h.rep) { const br = Math.max(3, Math.sqrt(h.w !== null ? h.w : 0.5) * 4.2 * k), p = P(Math.min(rad(h.rep.td), Rr - br - 2.5), h.a); G.br[h.t] = br;
          o.push(`<circle class="pg" data-p="${esc(h.t)}" cx="${f(p[0])}" cy="${f(p[1])}" r="0" opacity="0"/>`);
          if (h.rep.td <= 5) pulseDefs.push([p, br]);
          marks.push({ z: br, h, p, br, far: h.rep.td > LIM }); }
        h.marks.forEach((m) => { if (m.td > LIM) return; const s = small ? 3.3 : 4.1, r = rad(m.td); let ang = h.a;
          if (h.rep) { const need = G.br[h.t] + s * 1.42 + 2; if (Math.abs(r - Math.min(rad(h.rep.td), Rr - G.br[h.t] - 2.5)) < need) ang += Math.min(slot * 0.42, Math.asin(Math.min(1, need / r)) * 180 / Math.PI); }
          const p = P(r, ang); if (m.td <= 5) pulseDefs.push([p, s + 2]); marks.push({ z: 0, h, p, m, s }); });
      });
      pulseDefs.forEach((q) => { o.push(`<circle class="pl" data-b="${f(q[1])}" cx="${f(q[0][0])}" cy="${f(q[0][1])}" r="${f(q[1] + 5)}" opacity=".45"/>`); });
      marks.sort((a, b) => b.z - a.z);
      marks.forEach((q) => { const h = q.h, rimP = P(Rr, h.a), fly = `<g class="fly" style="--dx:${f(rimP[0] - q.p[0])}px;--dy:${f(rimP[1] - q.p[1])}px;animation-delay:${h.i * 30}ms">`;
        if (q.m) o.push(`<g class="ev" data-t="${esc(h.t)}" transform="translate(${f(q.p[0])} ${f(q.p[1])})">${fly}<rect class="dm${q.m.hard ? " f" : ""}" x="${f(-q.s)}" y="${f(-q.s)}" width="${f(q.s * 2)}" height="${f(q.s * 2)}" transform="rotate(45)"/></g></g>`);
        else { const col = dcol(h.day); o.push(`<g class="hb" data-t="${esc(h.t)}" transform="translate(${f(q.p[0])} ${f(q.p[1])})">${fly}${col ? `<circle class="dot${q.far ? " far" : ""}" r="${f(q.br)}" fill="${col}"/>` : `<circle class="dot nd" r="${f(q.br)}"/>`}</g></g>`); } });
      o.push(`<circle class="hub" cx="${c}" cy="${c}" r="${r0}"/>`);
      const hubFs = (mx) => Math.min(mx, (2 * r0 - 10) / (DL.length * 0.54)).toFixed(1);
      if (small) { o.push(`<text class="hub-b" style="font-size:${hubFs(14)}px" x="${c}" y="${f(c + (hub ? 0 : 5))}" text-anchor="middle">${esc(DL)}</text>`);
        if (hub) o.push(`<text class="hub-c" style="font-size:7.5px" x="${c}" y="${f(c + 13)}" text-anchor="middle">${hub[0]} rose \u00b7 ${hub[1]} fell</text>`); }
      else { o.push(`<text class="hub-a" x="${c}" y="${f(c - 16)}" text-anchor="middle">COUNTED FROM</text><text class="hub-b" style="font-size:${hubFs(18)}px" x="${c}" y="${f(c + 5)}" text-anchor="middle">${esc(DL)}</text>`);
        if (hub) o.push(`<text class="hub-c" x="${c}" y="${f(c + 21)}" text-anchor="middle">${hub[0]} rose \u00b7 ${hub[1]} fell</text>`); }
      seq.forEach((h) => { const lp = P(Rr + 11.5, h.a), bottom = Math.sin(h.a * Math.PI / 180) > 0, rot = bottom ? h.a - 90 : h.a + 90, wd = h.t.length * (small ? 5.7 : 6.6) + 7, hh = small ? 11 : 13;
        o.push(`<g class="tk" data-t="${esc(h.t)}" transform="translate(${f(lp[0])} ${f(lp[1])}) rotate(${f(rot)})"><rect x="${f(-wd / 2)}" y="${f(-hh / 2)}" width="${f(wd)}" height="${hh}" rx="2"/><text text-anchor="middle" dy=".35em">${esc(h.t)}</text></g>`); });
      svg.setAttribute("width", size); svg.setAttribute("height", size); svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
      R.sbox.style.width = size + "px";
      root.classList.toggle("nokc", size < 470);
      svg.setAttribute("class", "svg " + (small ? "sm " : "") + (firstDraw && !reduce ? "first" : ""));
      svg.setAttribute("aria-label", `Radar of your ${N} holdings. Distance from the centre is trading days from ${DL} to each next earnings report. The list beside it gives the same dates in order.`);
      svg.innerHTML = o.join("");
      G.c = c; G.R = Rr; G.k = k; G.sw = svg.querySelector("[data-sw]"); G.ping = {}; G.pulse = []; pings = [];
      svg.querySelectorAll(".pg").forEach((el) => { G.ping[el.getAttribute("data-p")] = el; });
      svg.querySelectorAll(".pl").forEach((el) => { G.pulse.push({ el, b: parseFloat(el.getAttribute("data-b")) }); });
      if (firstDraw) { firstDraw = false; setTimeout(() => svg.classList.remove("first"), 2400); }
      if (curT) mark(curT, true);
    }
    const qs = (t) => root.querySelectorAll('[data-t="' + String(t).replace(/["\\]/g, "") + '"]');
    function mark(t, on) { qs(t).forEach((el) => { el.classList.toggle("cur", on); const row = el.closest ? el.closest(".ag-row") : null; if (row) row.classList.toggle("on", on); }); }
    const placeSweep = () => { if (G.sw) G.sw.setAttribute("transform", `rotate(${ang.toFixed(2)} ${G.c} ${G.c})`); };
    function firePing(h) { const el = G.ping[h.t]; if (reduce || !el || h.day === null) return;
      el.setAttribute("stroke", h.day >= 0 ? "#15803d" : "#be123c");
      for (let i = 0; i < pings.length; i++) if (pings[i].el === el) { pings.splice(i, 1); break; }
      const a = G.br[h.t] || 4; pings.push({ el, t0: 0, a, b: a + 4 + Math.min(Math.abs(h.day), 6) * 7 * G.k }); }
    function select(t, ping) { const h = byT[t]; if (!h) return;
      if (curT !== t) { if (curT) mark(curT, false); curT = t; mark(t, true); renderRO(h); }
      if (ping) firePing(h);
      if (reduce || !looping) { ang = norm(h.a); placeSweep(); } }
    function setKick() { R.kick.textContent = (pinned && pinned === curT) || (hoverT && hoverT === curT) ? "Held" : reduce ? "Selected" : "On the sweep"; btn.textContent = pinned ? "Resume sweep" : "Pause"; }
    /* one turn in 150 seconds: about seven seconds on each holding, long enough to read the panel */
    const SPEED = 360 / 150000;
    function startLoop() {
      if (reduce || looping || !inView || !ready) return;
      looping = true; const g = ++gen; let last = 0;
      const frame = (ts) => { if (g !== gen) return;
        const dt = last ? Math.min(64, ts - last) : 16; last = ts; const lock = hoverT || pinned;
        if (lock && byT[lock]) { const diff = ((norm(byT[lock].a) - ang + 540) % 360) - 180; ang = norm(ang + diff * Math.min(1, dt * 0.012)); }
        else { const prev = ang, adv = dt * SPEED; ang = norm(ang + adv);
          for (const h of seq) { let rel = norm(h.a - slot / 2 - prev); if (rel > 0 && rel <= adv) select(h.t, false); rel = norm(h.a - prev); if (rel > 0 && rel <= adv) firePing(h); } }
        placeSweep();
        for (let i = pings.length - 1; i >= 0; i--) { const p = pings[i]; if (!p.t0) p.t0 = ts; const u = (ts - p.t0) / 1500;
          if (u >= 1) { p.el.setAttribute("opacity", "0"); pings.splice(i, 1); } else { const e = 1 - (1 - u) * (1 - u); p.el.setAttribute("r", (p.a + (p.b - p.a) * e).toFixed(1)); p.el.setAttribute("opacity", ((1 - u) * 0.9).toFixed(2)); } }
        if (G.pulse.length) { const ph = (ts % 2600) / 2600; for (const q of G.pulse) { q.el.setAttribute("r", (q.b + 1 + ph * 12 * G.k).toFixed(1)); q.el.setAttribute("opacity", ((1 - ph) * 0.8).toFixed(2)); } }
        requestAnimationFrame(frame); };
      requestAnimationFrame(frame);
    }
    const stopLoop = () => { looping = false; gen++; };
    root.addEventListener("pointerover", (e) => { if (e.pointerType && e.pointerType !== "mouse") return;
      const el = e.target.closest ? e.target.closest("[data-t]") : null, t = el ? el.getAttribute("data-t") : null;
      if (t === hoverT) return; hoverT = t; if (t) select(t, true); else if (pinned) select(pinned, false); setKick(); });
    root.addEventListener("pointerleave", () => { if (hoverT) { hoverT = null; if (pinned) select(pinned, false); setKick(); } });
    root.addEventListener("click", (e) => { if (e.target === btn) { pinned = pinned ? null : curT; setKick(); return; }
      const el = e.target.closest ? e.target.closest("[data-t]") : null; if (!el) return;
      const t = el.getAttribute("data-t"); pinned = pinned === t ? null : t; if (pinned) select(t, true); setKick(); });
    root.addEventListener("focusin", (e) => { const el = e.target.closest ? e.target.closest(".tkb") : null; if (el && !pinned) { hoverT = el.getAttribute("data-t"); select(hoverT, false); } });
    root.addEventListener("focusout", (e) => { const el = e.target.closest ? e.target.closest(".tkb") : null; if (el && hoverT === el.getAttribute("data-t")) hoverT = null; });
    if ("IntersectionObserver" in window) new IntersectionObserver((en) => { inView = en[en.length - 1].isIntersecting; if (inView) startLoop(); else stopLoop(); }, { threshold: 0.05 }).observe(fig);
    /* layout follows the box the radar has: three columns from 1090px, two from 700, one below */
    let rz = null, lastHostW = 0;
    const fit = () => { const w = host.clientWidth; if (!w) return; const cls = w >= 1090 ? "wl" : w >= 700 ? "wm" : "ws";
      if (!root.classList.contains(cls)) { root.classList.remove("wl", "wm", "ws"); root.classList.add(cls); }
      const size = Math.max(280, Math.min(540, Math.floor(fig.clientWidth || 506)));
      if (ready && (size !== lastSize || w !== lastHostW)) { lastHostW = w; draw(); placeSweep(); } };
    if (window.ResizeObserver) new ResizeObserver(() => { clearTimeout(rz); if (!lastHostW) fit(); else rz = setTimeout(fit, 80); }).observe(host);
    const onMotion = () => { reduce = !!mqReduce.matches; if (reduce) { stopLoop(); btn.hidden = true; if (ready) { draw(); if (curT) { ang = norm(byT[curT].a); placeSweep(); } } } else { btn.hidden = false; startLoop(); } if (ready) setKick(); };
    if (mqReduce.addEventListener) mqReduce.addEventListener("change", onMotion); else if (mqReduce.addListener) mqReduce.addListener(onMotion);

    function update(snapshot) {
      S = snapshot;
      if (!S.holdings.length) { bail("No holdings came through in the data, so the radar has nothing to show."); return; }
      const keep = curT; curT = null;
      prepare(); ready = true;
      const w = host.clientWidth; root.classList.remove("wl", "wm", "ws"); root.classList.add(w >= 1090 ? "wl" : w >= 700 || !w ? "wm" : "ws"); lastHostW = w;
      words(); draw();
      btn.hidden = reduce;
      if (pinned && !byT[pinned]) pinned = null;
      const start = (keep && byT[keep]) ? keep : (() => { let soon = null; H.forEach((h) => { let t = h.rep ? h.rep.td : Infinity; h.marks.forEach((m) => { if (m.td < t) t = m.td; }); if (soon === null || t < soon[1]) soon = [h, t]; }); return (soon ? soon[0] : seq[0]).t; })();
      if (!keep) ang = norm(byT[start].a - slot / 2 + 0.01);
      select(start, false); placeSweep(); startLoop();
    }
    return { update };
  }

  /* ---------- wiring ---------- */
  let map = null, radar = null;
  function render() {
    const mh = document.getElementById("paper-map"), rh = document.getElementById("paper-radar");
    if (!mh || !rh || !DATA || !DATA.universe) return;
    let S; try { S = snap(); } catch (e) { console.error("front graphics: snapshot failed", e); return; }
    try { mh.hidden = false; if (!map) map = mountMap(mh); map.update(S); } catch (e) { console.error("front graphics: map failed", e); mh.hidden = true; map = null; }
    try { rh.hidden = false; if (!radar) radar = mountRadar(rh); radar.update(S); } catch (e) { console.error("front graphics: radar failed", e); rh.hidden = true; radar = null; }
  }
  return { render };
})();
/* FG:END */

// 2026-10-02 (owner: "I want the design to be spotless"): keep the two front-page columns the same length.
// The lead column's length is set by the article and the Earnings Slate; the rail trims its Sector Signals
// to match (a button under the cards opens the rest in place), so neither column ends in blank paper.
let _sigOpen = false;   // he asked for the rest of the cards: stop trimming
function balanceFront() {
  const main = document.querySelector(".paper-main"), lead = document.querySelector(".paper-leadcol"), rail = document.querySelector(".paper-rail"), sig = document.getElementById("paper-signals");
  if (!main || !lead || !rail || !sig) return;
  const cards = [...sig.querySelectorAll(".ssig-card")];
  const old = sig.querySelector(".ssig-more"); if (old) old.remove();
  cards.forEach((c) => { c.hidden = false; c.classList.remove("ssig-brief"); });
  if (_sigOpen || cards.length < 4 || getComputedStyle(main).gridTemplateColumns.split(" ").length < 2) return;   // opened by him, or one column (phone): show everything
  rail.style.justifyContent = "flex-start";   // measure the rail packed; the stylesheet's space-between returns at the end
  const bottom = (col) => { const top = col.getBoundingClientRect().top; let b = 0;
    for (const c of col.children) { if (c.hidden || !c.offsetHeight) continue; b = Math.max(b, c.getBoundingClientRect().bottom - top); } return b; };
  const target = bottom(lead); if (target < 300) { rail.style.justifyContent = ""; return; }   // the lead has not painted yet
  const what = sig.querySelector(".smove") ? "sector" : "sector signal";   // the rows are plain sector moves when the news feed has no cards
  const more = document.createElement("button"); more.type = "button"; more.className = "ssig-more";
  more.addEventListener("click", () => { _sigOpen = true; balanceFront(); });
  let shown = cards.length;
  while (shown > 3 && bottom(rail) > target + 44) {
    shown--; cards[shown].hidden = true;
    const cut = cards.length - shown; more.textContent = "Show " + cut + " more " + what + (cut === 1 ? "" : "s") + " \u2193";
    if (!more.isConnected) { const grid = sig.querySelector(".ssig-grid"); if (grid) grid.after(more); }
  }
  // a whole card too many, but room to spare: bring the next one back as a one-line brief
  if (shown < cards.length && target - bottom(rail) > 64) {
    const c = cards[shown]; c.hidden = false; c.classList.add("ssig-brief");
    if (bottom(rail) > target + 44) { c.hidden = true; c.classList.remove("ssig-brief"); }
    else { const cut = cards.length - shown - 1; if (cut) more.textContent = "Show " + cut + " more " + what + (cut === 1 ? "" : "s") + " \u2193"; else more.remove(); }
  }
  rail.style.justifyContent = "";
}
let _balTimer = null, _balObs = null;
function scheduleBalance() {
  clearTimeout(_balTimer); _balTimer = setTimeout(balanceFront, 80);
  if (!_balObs && window.ResizeObserver) { const l = document.getElementById("paper-lead"), m = document.getElementById("paper-lead-more");
    if (l && m) { _balObs = new ResizeObserver(() => { clearTimeout(_balTimer); _balTimer = setTimeout(balanceFront, 120); }); _balObs.observe(l); _balObs.observe(m); } }
}

/* ---------- Daily: newspaper-style market front page (data-driven v1) ---------- */
let dailyTimer = null;
function enterDaily() {
  renderDaily();
  if (dailyTimer) clearInterval(dailyTimer);
  // refresh ticker + re-pull the brief + signals. 2026-10-02 (review): the folio line is repainted on
  // every tick too, and an open/close/date flip repaints the whole page (renderDaily already runs the
  // ticker + the brief, so nothing is fetched twice) — it used to keep "PRE-MARKET EDITION" after the bell.
  dailyTimer = setInterval(() => {
    if (!repaintOnSessionFlip()) { paintFolio(); renderDailyTicker(); loadDailyBrief(); }
    loadSignals();
  }, 5 * 60000);
}
function leaveDaily() { if (dailyTimer) { clearInterval(dailyTimer); dailyTimer = null; } }

// The edition word for an ET date + minute-of-day (pure; 13:00 close on half-days via sessionPhase).
function editionFor(etIso, mins) {
  return { closed: "MARKET CLOSED", pre: "PRE-MARKET EDITION", open: "MARKET HOURS EDITION", post: "AFTER THE CLOSE" }[sessionPhase(etIso, mins)];
}
// The folio line under the masthead. Its own function (2026-10-02 review) so the Daily timer and a
// session flip can repaint it — it was set once per renderDaily and went stale in an open tab.
function paintFolio() {
  const fEl = document.getElementById("paper-folio-meta");
  if (!fEl) return false;
  const now = new Date();
  const fullDate = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(now).toUpperCase();
  const doy = Math.ceil((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
  // The edition line follows the New York clock (2026-10-02: it said "LATE MARKET EDITION" at 11 a.m.).
  const _et = etClock(now);
  fEl.textContent = `VOL. I · No. ${doy} · NEW YORK, ${fullDate} (ET) · ${editionFor(_et.iso, _et.mins)}`;
  return true;
}

function renderDaily() {
  if (!paintFolio()) return;

  const uni = (DATA.universe || []).filter((x) => x.day_pct != null);
  const port = (DATA.portfolio || []).filter((h) => h.day_pct != null);
  const secMoves = () => {
    const by = {};
    uni.forEach((x) => { const s = sectorGroup(x.sector); (by[s] = by[s] || []).push(x.day_pct); });
    return Object.entries(by).map(([s, a]) => ({ s, avg: a.reduce((p, q) => p + q, 0) / a.length })).sort((a, b) => b.avg - a.avg);
  };

  // Lead — The Market Today. On reload, paint the last cached column INSTANTLY (no fallback flash);
  // loadDailyBrief refreshes it below. Only show the data-driven fallback when there's no fresh cache.
  // 2026-10-02 (review): the cache holds the column's FIELDS, not finished HTML, so the kicker is
  // re-decided at paint time (a cached "After the Bell" used to repaint over the next day's session).
  // An old {date, html} entry has no .b: it takes the fallback for one paint and is then overwritten.
  let _cl = null;
  try { _cl = JSON.parse(sessionStorage.getItem("jc_lead") || "null"); } catch (e) {}
  if (_cl && _cl.b && _cl.b.body_html && leadFresh(_cl.b.date)) {
    document.getElementById("paper-lead").innerHTML = leadHtml(_cl.b);
  } else if (uni.length) {
    const ups = uni.filter((x) => x.day_pct > 0).length, downs = uni.filter((x) => x.day_pct < 0).length;
    const sorted = [...uni].sort((a, b) => b.day_pct - a.day_pct), g = sorted[0], l = sorted[sorted.length - 1];
    const sm = secMoves(), best = sm[0], worst = sm[sm.length - 1];
    const tone = ups > downs * 1.3 ? "broadly higher" : downs > ups * 1.3 ? "broadly lower" : "mixed";
    const _sw = sessionWord(), _when = _sw === "today" ? "today" : "on " + _sw;   // 2026-10-02: same session test as the side boxes
    document.getElementById("paper-lead").innerHTML =
      `<div class="lead-kicker">The Market Today</div>`
      + `<h2 class="lead-head">Shariah universe trades ${tone}; ${esc(best.s)} leads, ${esc(worst.s)} lags</h2>`
      + `<div class="lead-byline">By The Market Desk · live data</div>`
      + `<p class="lead-body">The ${uni.length}-name Shariah-compliant universe traded <b>${tone}</b> ${_when} — <b class="pos">${ups} advancing</b>, <b class="neg">${downs} declining</b>. <b>${esc(best.s)}</b> was the strongest sector on average (<span class="${signClass(best.avg)}">${fmtPct(best.avg)}</span>), while <b>${esc(worst.s)}</b> was the weakest (<span class="${signClass(worst.avg)}">${fmtPct(worst.avg)}</span>). ${esc(g.name || g.ticker)} (${esc(g.ticker)}) led all names at <span class="pos">${fmtPct(g.day_pct)}</span>; ${esc(l.name || l.ticker)} (${esc(l.ticker)}) fell <span class="neg">${fmtPct(l.day_pct)}</span>. QARP rankings re-rate on these price moves; the hand-scored verdicts change only on a fundamentals re-score.</p>`;
  }
  // 2026-10-02: the Sector Watch / Movers / Portfolio row is gone — The Map (group averages, biggest
  // rises and falls) and Your Radar (your stocks today) show all of it once, without repeating it.
  // Number of the Day — NYT-style boxed stat pulled from live data
  const ndEl = document.getElementById("paper-numday");
  if (ndEl && uni.length) {
    const sorted = [...uni].sort((a, b) => b.day_pct - a.day_pct);
    const g = sorted[0];
    ndEl.innerHTML = `<div class="numday-label">Number of the Day ${sessionSub()}</div>`
      + `<div class="numday-fig ${signClass(g.day_pct)}">${fmtPct(g.day_pct)}</div>`
      + `<div class="numday-cap">${esc(g.name || g.ticker)} (${esc(g.ticker)}) led all ${uni.length} stocks on the list.</div>`;
  }
  renderDailyTicker();
  loadDailyBrief();    // original lead column + briefs from daily_brief.json (NO external links)
  renderSectorSignals(); // sector-level event-driven signals (uses cached SIGNALS)
  renderLeadMore();    // fills the space under the lead with more market news (catalysts + risk)
  FG.render();         // The Map + Your Radar (replaced The Weather, The Docket and Across the Market, 2026-10-02)
  balanceFront(); scheduleBalance();   // the rail trims to the lead column's length (now, and again once late layout settles)
}

// The Weather — regime report (2026-09-10, user placement: left column under Across
// the Market). Desk-written weekly call + live needles; a missing number renders as a
// dash, never a stale value dressed as live. Oil self-promotes to a needle when armed.
// Needle school (2026-09-10, user: "a hover or clickable feature... what each thing
// means"): click any Weather tile -> the full explainer. Static education ships with
// the code; the dynamic line on top reads the live needle.
const WX_SCHOOL = {
  growth: { name: "Growth — ISM new orders",
    what: "A monthly survey of purchasing managers at US manufacturers; the new-orders sub-index counts whether order books are growing. Above 50 = expansion, below 50 = contraction.",
    why: "Orders placed today become revenues one to two quarters out — it is the cleanest early read on the earnings cycle that every QARP score ultimately leans on.",
    read: "EXPANDING = above 50 and rising. MIXED = straddling 50 or diverging across industries. COOLING = below 50 for consecutive months — earnings estimates usually follow it down.",
    src: "ISM's monthly print, read by the desk on the Saturday pass.",
    flips: "A sustained cross of the 50 line, in either direction." },
  stress: { name: "Stress — yield curve + credit spreads",
    what: "Two gauges in one needle. The 2s10s curve: the 10-year Treasury yield minus the 2-year — when it goes negative (inverts), short money pays more than long money. High-yield OAS: the extra yield junk-rated borrowers pay over Treasuries.",
    why: "The inverted curve has preceded essentially every US recession since the 1950s — the single best-documented macro warning there is. Credit spreads are the market's smoke detector: equities rarely crash while spreads are calm, and spreads usually smell trouble first.",
    read: "QUIET = curve positive, spreads under ~4%. STRESSED = spreads pushing 4.5%+ — credit is smelling smoke. INVERTED = the curve has flipped negative; the clock some recessions run on has started before.",
    src: "FRED (St. Louis Fed official data), series T10Y2Y and BAMLH0A0HYM2 — daily closes, 1-2 day official lag.",
    flips: "Curve crossing zero, or HY spreads through 4.5%." },
  rates: { name: "Rates — the 10-year yield",
    what: "The yield on the 10-year US Treasury — the risk-free rate that every stock valuation on this site discounts against.",
    why: "It is the gravity in every DCF: when it falls, multiples get room to expand; when it is high and pinned, returns must come from the earnings themselves — the desk's valuation leg does the lifting, not re-rating hope.",
    read: "PINNED = markets price no policy change. SPLIT = pricing is contested across sources (the honest state when futures and forecasters disagree). EASING/RISING when a path is actually priced.",
    src: "Live from the same quote feed as your stock prices, cross-checked against FRED's official series. The written path-read is weekly and must be verified same-day or say 'contested'.",
    flips: "An FOMC decision or a decisive repricing in futures." },
  dollar: { name: "Dollar — DXY",
    what: "The dollar index: the dollar's value against a basket of major currencies (euro-heavy).",
    why: "A third of this book earns in euros, francs and pounds — SAP, AZN, NVS. A strengthening dollar mechanically shrinks those earnings in dollar terms and pressures the ADRs regardless of the business; a softening dollar is a tailwind for exactly those names.",
    read: "EASING = dollar softening (tailwind for the ADRs). FIRMING = strengthening (headwind).",
    src: "Live quote feed, every bake.",
    flips: "Trend, not ticks — the weekly read judges whether a move is regime or noise." },
  ai_capex: { name: "AI capex — the hyperscaler cycle",
    what: "What Microsoft, Google, Amazon and Meta are spending on data centers — disclosed in their quarterly guides and prints.",
    why: "It is the single demand firehose behind NVDA and AVGO and, one step removed, SNPS and the semis complex — the largest concentration in this book. Their revenue IS this line item.",
    read: "HEAVY = spending accelerating, order books full — great for revenue now, but hot cycles end in 'digestion' quarters where the same stocks derate hard on a mere pause. HEAVY reads as: enjoy it, do not extrapolate it. COOLING = guides flattening — respect it fast.",
    src: "Hyperscaler earnings guides, read by the desk weekly.",
    flips: "One hyperscaler guiding capex flat is a warning; two is a regime change." },
  oil: { name: "Oil → CPI loop",
    what: "A conditional transmission chain: oil above ~$100 feeds headline inflation within a couple of months, which pushes rate-cut expectations out, which compresses every multiple on the board.",
    why: "Dormant, it is just a sector story (good for EXE and EQT, which hedge this book). Armed, it attacks every valuation here at once — that is why it earns a tile only when live.",
    read: "Dormant = WTI below the trigger; footer only. ARMED = WTI through $100 — the loop is live and the regime call must reckon with it.",
    src: "WTI live on the quote feed; the $100 trigger comes from the desk's July 2026 regime study.",
    flips: "WTI crossing $100, either direction." },
};
function wxPop(ev, key) {
  ev.stopPropagation();
  document.querySelectorAll(".peer-pop").forEach((p) => p.remove());
  const s = WX_SCHOOL[key];
  if (!s) return;
  const rg = DATA.regime || {}, n = (rg.needles || {})[key === "oil" ? "oil" : key] || {};
  const nowBits = [];
  if (n.state) nowBits.push(`state ${n.state}`);
  if (n.y10 != null) nowBits.push(`10Y ${fmtNum(n.y10, 2)}%`);
  if (n.curve_bp != null) nowBits.push(`2s10s ${n.curve_bp >= 0 ? "+" : ""}${n.curve_bp}bp`);
  if (n.hy_oas != null) nowBits.push(`HY ${n.hy_oas}%`);
  if (n.dxy != null) nowBits.push(`DXY ${fmtNum(n.dxy, 1)}`);
  if (n.wti != null) nowBits.push(`WTI $${fmtNum(n.wti, 0)}`);
  const pop = document.createElement("div");
  pop.className = "peer-pop wx-school";
  pop.innerHTML = `<div class="peer-pop-h">${esc(s.name)}${nowBits.length ? ` <span class="muted">· now: ${esc(nowBits.join(" · "))}</span>` : ""}</div>
    <div class="wxs-b"><b>What it is.</b> ${esc(s.what)}</div>
    <div class="wxs-b"><b>Why it matters to this book.</b> ${esc(s.why)}</div>
    <div class="wxs-b"><b>Reading the states.</b> ${esc(s.read)}</div>
    <div class="wxs-b"><b>Source & cadence.</b> ${esc(s.src)}</div>
    <div class="wxs-b"><b>What flips it.</b> ${esc(s.flips)}</div>`;
  document.body.appendChild(pop);
  const r = ev.currentTarget.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 12)) + "px";
  pop.style.top = (r.bottom + window.scrollY + 6) + "px";
  setTimeout(() => document.addEventListener("click", function _c() {
    pop.remove(); document.removeEventListener("click", _c);
  }), 0);
}

function renderWeather() {
  const el = document.getElementById("paper-weather");
  if (!el) return;
  const rg = DATA.regime;
  if (!rg || !rg.call) { el.hidden = true; return; }
  el.hidden = false;
  const n = rg.needles || {};
  const st = n.stress || {}, rt = n.rates || {}, dl = n.dollar || {}, oil = n.oil || {};
  const chip = (state, tone) => state
    ? `<span class="wx-state wx-${tone || "flat"}">${esc(state)}</span>` : `<span class="wx-state">—</span>`;
  const toneFor = (s) => ({ QUIET: "good", EASING: "good", CALM: "good",
                            INVERTED: "bad", STRESSED: "bad", HEAVY: "bad", COOLING: "bad",
                            FIRMING: "flat", PINNED: "flat", MIXED: "flat" })[s] || "flat";
  const tiles = [
    { key: "growth", name: "Growth", state: (n.growth || {}).state, note: (n.growth || {}).note || "" },
    { key: "stress", name: "Stress", state: st.state,
      note: `${st.curve_bp != null ? "2s10s " + (st.curve_bp >= 0 ? "+" : "") + st.curve_bp + "bp" : "curve —"} · ${st.hy_oas != null ? "HY " + st.hy_oas + "%" : "credit —"}` },
    { key: "rates", name: "Rates", state: rt.state,
      note: `${rt.y10 != null ? "10Y " + fmtNum(rt.y10, 2) + "%" : "10Y —"}${rt.note ? " · " + rt.note : ""}` },
    { key: "dollar", name: "Dollar", state: dl.state,
      note: `${dl.dxy != null ? "DXY " + fmtNum(dl.dxy, 1) : "DXY —"}${dl.note ? " · " + dl.note : ""}` },
    { key: "ai_capex", name: "AI capex", state: (n.ai_capex || {}).state, note: (n.ai_capex || {}).note || "" },
  ];
  if (oil.armed) tiles.push({ key: "oil", name: "Oil→CPI", state: "ARMED",
    note: `WTI $${fmtNum(oil.wti, 0)} — above the $${rg.oil_trigger || 100} trigger, loop live` });
  el.innerHTML = `<div class="lm-rule"></div>
    <div class="lm-head">The Weather <span class="side-sub">— regime report</span></div>
    <div class="wx-call">${esc(rg.call)}</div>
    <div class="wx-strip">${tiles.map((t) => `
      <div class="wx-tile" data-wx="${esc(t.key)}" title="Tap for what ${esc(t.name)} means and why the desk watches it">
        <div class="wx-top"><span class="wx-name">${esc(t.name)}</span>${chip(t.state, toneFor(t.state))}</div>
        <div class="wx-note">${esc(t.note)}</div>
      </div>`).join("")}</div>
    <div class="wx-foot">desk read as of ${esc(rg.asof || "—")} · needles live${!oil.armed && oil.wti != null ? ` · <span class="wx-oillink" data-wx="oil" title="Tap for the oil→CPI loop explainer">oil loop dormant (WTI $${fmtNum(oil.wti, 0)})</span>` : ""} · tap any needle to learn it</div>`;
  el.querySelectorAll("[data-wx]").forEach((tl) =>
    tl.addEventListener("click", (e) => wxPop({ stopPropagation: () => e.stopPropagation(), currentTarget: tl }, tl.dataset.wx)));
}

// The Docket — dated catalysts ahead, from the persisted event ledger (DATA.docket).
// Events are frozen at first sighting and survive Grok's day-to-day SET/NONE flapping;
// a row leaves only when its date passes (then shows struck-through for a few days).
// Whole calendar days from today's New York date. 2026-12-21: noon-of-target minus local midnight came to N+0.5 and
// rounded up, so the holdings table said "Jan 13 · 24d" while Key Dates (and the calendar) said 23 days.
function daysToDate(iso) {
  if (!iso) return null;
  const t = Date.parse(String(iso).slice(0, 10) + "T00:00:00Z"), n = Date.parse(etToday() + "T00:00:00Z");
  return isNaN(t) ? null : Math.round((t - n) / 86400000);
}
function paperDate(iso) {
  if (!iso) return "";
  return new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
function renderPaperDocket() {
  const el = document.getElementById("paper-docket");
  if (!el) return;
  const rows = DATA.docket || [];
  const open = rows.filter((r) => r.status === "open" && r.event_date).slice(0, 6);
  const done = rows.filter((r) => r.status !== "open").slice(-2);
  if (!open.length && !done.length) { el.hidden = true; return; }
  el.hidden = false;
  const tag = (r) => (r.event_type === "macro" ? "MACRO" : (r.label || "SET"));
  el.innerHTML = `<div class="side-head">The Docket <span class="side-sub">— dated catalysts ahead</span></div>`
    + open.map((r) => {
      const dt = daysToDate(r.event_date);
      return `<div class="pd-row" data-ticker="${esc(r.ticker)}">
        <div class="pd-top"><span class="pd-name">${esc(r.ticker)} · ${esc(r.event || "")}</span><span class="pd-tag">${tag(r)}</span></div>
        <div class="pd-date">${paperDate(r.event_date)}${dt != null && dt >= 0 ? ` <i>— ${dt === 0 ? "today" : `in ${dt} day${dt === 1 ? "" : "s"}`}</i>` : ""}</div>
        ${r.why ? `<div class="pd-why">${esc(r.why)}</div>` : ""}
      </div>`;
    }).join("")
    + done.map((r) => `<div class="pd-row">
        <div class="pd-top"><span class="pd-name pd-done">${esc(r.ticker)} · ${esc(r.event || "")}</span><span class="pd-tag">RESOLVED</span></div>
        <div class="pd-date"><i>${paperDate(r.event_date)} — passed${r.move_since_flag_pct != null ? `, ${r.move_since_flag_pct >= 0 ? "+" : ""}${r.move_since_flag_pct}% since flag` : ""}</i></div>
      </div>`).join("");
  el.querySelectorAll(".pd-row[data-ticker]").forEach((rw) =>
    rw.addEventListener("click", () => openDrawer(rw.dataset.ticker)));
}

// "The Earnings Slate" + "Across the Market" (elevated 2026-08-12, user: the template
// "guidance is the catalyst" entries were "very weak... useless"). Upcoming prints now
// render from the Estimates Desk docket — the print date, the Street's number and the setup label
// the desk computes in the bake (revisions over 30 days against the 60-session high). 2026-11-03: the
// house calls and the take no longer ship, so the slate carries setup, not a prediction.
function esSlateItem(d) {
  const dts = new Date(d.print_date + "T00:00:00Z")
    .toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const eps = d.eps && d.eps.avg != null ? `$${fmtNum(d.eps.avg, 2)} EPS` : "";
  const yy = d.rev && d.rev.growth != null ? ` (${d.rev.growth >= 0 ? "+" : ""}${Math.round(d.rev.growth * 100)}% y/y)` : "";
  const rev = d.rev && d.rev.avg ? `${edMoney(d.rev.avg, d.rev_ccy)} rev${yy}` : "";
  const street = (eps || rev) ? `Street: ${[eps, rev].filter(Boolean).join(" · ")}` : "";
  const rv = d.revisions || {};
  const bits = [
    d.setup ? `<span class="es-call">SETUP <b>${esc(d.setup)}</b></span>` : "",
    d.at_highs ? `<span class="es-call"><b>AT HIGHS</b></span>` : "",
    (rv.up30 || rv.dn30) ? `<span class="es-call">REVISIONS 30D <b>${rv.up30 || 0} ↑ ${rv.dn30 || 0} ↓</b></span>` : "",
    d.dd60 != null ? `<span class="es-call">VS 60D HIGH <b>${fmtPct(d.dd60)}</b></span>` : "",
  ].filter(Boolean).join("");
  const run = d.runup && d.runup.d5 != null ? `${d.runup.d5 >= 0 ? "+" : ""}${d.runup.d5}% into the print` : "";
  const re0 = d.reactions && d.reactions.rows && d.reactions.rows[0];
  const tape = [run, re0 ? `last reaction ${fmtPct(re0.close)}` : ""].filter(Boolean).join(" · ");
  const meta = [dts + (d.hour ? " " + d.hour.toUpperCase() : ""), tape, d.verdict].filter(Boolean).join("  ·  ");
  const when = d.days_to_print === 0
    ? (d.hour === "bmo" ? "printed this morning" : "prints tonight" + (d.hour ? " " + d.hour.toUpperCase() : ""))
    : `prints ${dts}${d.hour ? " " + d.hour.toUpperCase() : ""}`;
  return `<article class="lm-item es-item" data-goto-est="${esc(d.tk)}">
    <h3 class="lm-h">${esc(d.tk)} — ${when}</h3>
    ${bits ? `<div class="es-calls">${bits}</div>` : ""}
    ${street ? `<div class="es-street">${esc(street)}</div>` : ""}
    <div class="lm-meta">${esc(meta)}</div></article>`;
}
function renderLeadMore() {
  const el = document.getElementById("paper-lead-more");
  if (!el) return;
  const S = (typeof SIGNALS !== "undefined" && SIGNALS) || null;
  const strip = (s) => String(s || "").replace(/<[^>]+>/g, "");
  // the slate: upcoming docket prints, nearest first
  const est = (typeof DATA !== "undefined" && DATA && DATA.estimates) || null;
  const slate = ((est && est.docket) || [])
    .filter((d) => d.print_date && d.days_to_print != null && d.days_to_print >= 0 && d.setup)
    .sort((a, b) => (a.print_date < b.print_date ? -1 : 1))
    .slice(0, 6);
  const slateTks = new Set(slate.map((d) => d.tk));
  const items = [];
  ((S && S.catalysts) || []).forEach((c) => {
    // an earnings catalyst for a name the slate already covers would just repeat it, worse
    if (slateTks.has(c.affects) && /earnings/i.test(String(c.what || ""))) return;
    let body = strip(c.why);
    // far-out earnings entries: the old "guidance is the catalyst" template is filler —
    // say what actually happens: the name joins the desk docket and its calls freeze there
    if (/earnings/i.test(String(c.what || "")) && /guidance is the catalyst/i.test(body)) {
      body = `On the calendar${c.when ? " for " + c.when : ""} — outside the desk’s 21-day window for now; it joins the Estimates docket closer in, where the calls freeze and get graded.`;
    }
    items.push({ h: c.what, b: body, meta: [c.when, c.affects].filter(Boolean).join(" · ") });
  });
  ((S && S.risk) || []).forEach((r) => items.push({ h: `${r.ticker} — ${r.tag}`, b: strip(r.detail), meta: r.next ? "Next: " + r.next : "" }));
  const list = items.filter((x) => x.h && x.b).slice(0, 8);
  if (!slate.length) { el.innerHTML = ""; return; }
  el.innerHTML =
    (slate.length ? `<div class="lm-rule"></div><div class="lm-head">The Earnings Slate <span class="es-note">consensus and setup, from the Estimates tab</span></div><div class="lm-grid">`
      + slate.map(esSlateItem).join("") + `</div>` : "")
    ;   // 2026-10-02: 'Across the Market' removed - Your Radar carries the dated items
  // a slate card opens the Estimates tab (the full dossier lives there)
  el.querySelectorAll("[data-goto-est]").forEach((a) => a.addEventListener("click", () => {
    const b = document.querySelector('.tab[data-tab="estimates"]');
    if (b) { b.click(); window.scrollTo(0, 0); }
  }));
}

// The Daily page's written content comes from daily_brief.json — an original market column plus
// short original briefs. Everything is readable on the page; there are no links to click out to.
// (Non-sensitive market commentary — no holdings or dollar figures.)
// Is a kept column trailing the live session? "" when it is current; otherwise WHAT it is, by the
// edition that was actually kept: "Thursday’s close" for an After the Bell / Week Ahead file,
// "Thursday’s Midday report" for an intraday or pre-market one (2026-10-02 review: every lagging file
// was headed "<Day>’s close", so intraday copy could be presented as the close).
function leadLagLabel(b) {
  if (!b || !b.date) return "";
  // a real column, but trailing the live session: behind the payload's date, OR written for an
  // earlier day while today's market is open (2026-10-02: Thursday's "After the Bell" led Friday's session)
  const laggy = (DATA.meta && b.date < asOfDate(DATA.meta.date)) || (marketOpenNow() && b.date < etClock().iso);
  if (!laggy) return "";
  const day = fullDayName(b.date), ed = String(b.kicker || "").trim();
  return /After the Bell|Week Ahead/i.test(ed) ? `${day}’s close` : ed ? `${day}’s ${ed} report` : `${day}’s report`;
}
// The lead column's markup, built from the column's fields at PAINT time — one builder for the fresh
// fetch and the cached repaint (2026-10-02 review), so the kicker can never be frozen at cache time.
// After the bell, a column written DURING that session (Midday, Before the Bell) says so until the closing
// report replaces it — about half an hour after the close since the watchdog's evening gate (2026-10-06,
// owner: "the market's been closed for almost an hour and a half and it still shows midday").
function leadClosedLabel(b) {
  if (!b || !b.date || /After the Bell|Week Ahead/i.test(String(b.kicker || ""))) return "";
  const c = etClock();
  // same ET day only: on a weekend / the next morning no closing report is "following shortly"
  if (b.date !== c.iso || sessionPhase(c.iso, c.mins) !== "post") return "";
  return `${fullDayName(b.date)}’s ${String(b.kicker || "").trim() || "market"} report · the closing report follows shortly`;
}
function leadHtml(b) {
  const lag = leadLagLabel(b), closed = lag ? "" : leadClosedLabel(b);
  const kicker = lag ? `${lag} · today’s report is not written yet` : closed || (b.kicker || "The Market Today");
  return `<div class="lead-kicker">${esc(kicker)}</div>`
    + `<h2 class="lead-head">${esc(b.headline || "")}</h2>`
    + `<div class="lead-byline">By The Market Desk${lag ? ` · ${/close$/.test(lag) ? "as of" : "from"} ${esc(lag)}` : (b.generated_at ? " · " + esc(b.generated_at) : "")}</div>`
    + `<div class="lead-body">${b.body_html}</div>`;
}
async function loadDailyBrief() {
  let b = null;
  try {
    const res = await fetch(`daily_brief.json?cb=${Date.now()}`, { cache: "no-store" });
    if (res.ok) b = await res.json();
  } catch (e) { /* fall back gracefully */ }
  const fresh = !!(b && b.date && b.body_html && leadFresh(b.date));
  if (fresh) {
    const el = document.getElementById("paper-lead");
    if (el) {
      el.innerHTML = leadHtml(b);
      try { sessionStorage.setItem("jc_lead", JSON.stringify({ b: { date: b.date, kicker: b.kicker, headline: b.headline, generated_at: b.generated_at, body_html: b.body_html } })); } catch (e) {}
    }
  }
  // 2026-10-02 (review): the briefs come from the same file as the lead — when it lags, say so on
  // their header too (they sat under a plain "Market Briefs" while only the lead was labelled).
  renderBriefs(fresh && Array.isArray(b.briefs) ? b.briefs : null, fresh ? leadLagLabel(b) : "");
}

// Always-fresh briefs built from live data (sector signals + universe risers-and-fallers/movers + catalysts),
// used whenever the routine-written briefs aren't current — so the section is NEVER empty/stale.
function autoBriefs() {
  const strip = (s) => (s || "").replace(/<[^>]+>/g, "");
  const out = [];
  const S = (typeof SIGNALS !== "undefined" && SIGNALS) ? SIGNALS : null;
  if (S && Array.isArray(S.sectors)) {
    S.sectors.slice(0, 3).forEach((s) => {
      const tone = s.dir === "up" ? "trading higher" : s.dir === "down" ? "trading lower" : "mixed";
      out.push({ headline: `${s.sector} ${tone}`, body: strip(s.note) || strip(s.driver) });
    });
  }
  const uni = (DATA.universe || []).filter((x) => x.day_pct != null);
  if (uni.length) {
    const ups = uni.filter((x) => x.day_pct > 0).length, downs = uni.filter((x) => x.day_pct < 0).length;
    const by = {};
    uni.forEach((x) => { const g = sectorGroup(x.sector); (by[g] = by[g] || []).push(x.day_pct); });
    const sm = Object.entries(by).map(([s, a]) => ({ s, avg: a.reduce((p, q) => p + q, 0) / a.length })).sort((a, b) => b.avg - a.avg);
    if (sm.length) out.push({ headline: `${ups} stocks up, ${downs} down`, body: `Across the ${uni.length}-name Shariah universe, ${sm[0].s} led on average (${fmtPct(sm[0].avg)}) while ${sm[sm.length - 1].s} lagged (${fmtPct(sm[sm.length - 1].avg)}).` });
    const sorted = [...uni].sort((a, b) => b.day_pct - a.day_pct), g = sorted[0], l = sorted[sorted.length - 1];
    out.push({ headline: `${g.ticker} ${fmtPct(g.day_pct)} · ${l.ticker} ${fmtPct(l.day_pct)}`, body: `${g.name || g.ticker} led the board; ${l.name || l.ticker} was the weakest name on the day.` });
  }
  if (S && Array.isArray(S.catalysts) && S.catalysts.length) {
    const c = S.catalysts[0];
    out.push({ headline: `On the radar: ${c.what}`, body: strip(c.why) });
  }
  return out.filter((b) => b.headline && b.body);
}

// Briefs: routine-written when fresh, else auto-built from live data (never the stale placeholder).
function renderBriefs(briefs, lagLabel) {
  const el = document.getElementById("paper-wire");
  if (!el) return;
  let auto = false;
  if (!Array.isArray(briefs) || !briefs.length) { briefs = autoBriefs(); auto = true; }
  if (!briefs.length) { el.innerHTML = `<div class="wire-head">Market Briefs</div><p class="muted">Live market briefs update through the session.</p>`; return; }
  el.innerHTML = `<div class="wire-head">Market Briefs${auto ? ` <span class="wire-auto">live data</span>` : (lagLabel ? ` <span class="side-sub closed">from ${esc(lagLabel)}</span>` : "")}</div><div class="wire-grid">` + briefs.map((br) =>
    `<article class="wire-item"><h4 class="wire-h">${esc(br.headline || "")}</h4><p class="wire-sum">${esc(br.body || "")}</p></article>`).join("") + `</div>`;
}

/* ---------- Signals — event-driven (news / geopolitics), no price triggers ---------- */
// Content comes from signals.json (fetched plaintext, like daily_brief.json). Every signal
// is justified by a real news event or geopolitical factor — the WHEN is when the event lands,
// the WHY is the event itself. No price levels, no buy/sell instructions. Portfolio tab gets
// macro + per-holding risk + upcoming catalysts; the Daily page gets the sector signals.
let SIGNALS = null;
const SEV_LABEL = { elevated: "Elevated", watch: "Watch", policy: "Policy", mild: "Mild" };
const DIR_ICON = { up: "ti-trending-up", down: "ti-trending-down", "two-sided": "ti-arrows-up-down", mixed: "ti-arrows-up-down" };
const DIR_LABEL = { up: "Tailwind", down: "Headwind", "two-sided": "Two-sided", mixed: "Mixed" };

// 2026-10-30 (privacy): feeds that name holdings are published ENCRYPTED with the site password
// (signals.enc), like the payload. Tries the .enc first and falls back to the plain .json only while
// the build still publishes it.
async function fetchFeed(name) {
  const pw = sessionStorage.getItem("jc_pw");
  if (pw) {
    try {
      const r = await fetch(`${name}.enc?cb=${Date.now()}`, { cache: "no-store" });
      if (r.ok) {
        const env = await r.json();
        if (env && env.ct && env.salt) return await decryptPayload(env, pw);
      }
    } catch (e) { /* fall through to the plain file */ }
  }
  const r2 = await fetch(`${name}.json?cb=${Date.now()}`, { cache: "no-store" });
  if (!r2.ok) throw new Error(`${name}: ${r2.status}`);
  return await r2.json();
}
async function loadSignals() {
  try {
    SIGNALS = await fetchFeed("signals");
  } catch (e) { /* fall back gracefully */ }
  renderSignals();
  renderDesk();
  renderSectorSignals();
  renderRatings();
  renderBriefing();
  renderEarnings();
  renderCalls();
  renderLeadMore();
  if (dailyTimer && typeof FG !== "undefined") FG.render();   // the Radar's report dates come from signals.json first: repaint when it lands
}

function renderSignals() {
  const el = document.getElementById("signals-card");
  if (!el) return;
  if (!SIGNALS) { el.innerHTML = `<div class="muted sig-empty">Signals load with the Portfolio tab — check back shortly.</div>`; return; }
  const s = SIGNALS;
  const riskRows = (s.risk || []).map(sigRiskRow).join("");
  const catRows = (s.catalysts || []).map(sigCatalystRow).join("");
  el.innerHTML = `
    <div class="sig-head">
      <div class="sig-kicker">Signals</div>
      <div class="sig-asof">${esc(s.generated_at || asOfDate(s.date))} · news-driven</div>
    </div>
    <div class="sig-title">What's moving Jaleel's book — and the events that decide it</div>
    ${s.macro ? `<div class="sig-macro"><i class="ti ti-broadcast" aria-hidden="true"></i><div><b>Macro:</b> ${s.macro.body || esc(s.macro.headline || "")}</div></div>` : ""}
    <div class="sig-sec-label"><i class="ti ti-alert-triangle" aria-hidden="true"></i> Risk radar — Jaleel's holdings</div>
    <div class="sig-rows">${riskRows || `<div class="muted sig-empty">No risk flags.</div>`}</div>
    <div class="sig-sec-label up"><i class="ti ti-calendar-event" aria-hidden="true"></i> Catalysts ahead — the news that could move it</div>
    <div class="sig-rows">${catRows || `<div class="muted sig-empty">No catalysts queued.</div>`}</div>
    <div class="sig-foot"><i class="ti ti-info-circle" aria-hidden="true"></i> Every signal is tied to a real news event or geopolitical factor — informational, not predictions or advice. No price targets.${s.sources ? ` <span class="sig-src">Sources: ${esc(s.sources)}.</span>` : ""}</div>`;
}

/* ---------- Position desk (Signals subtab, owner 2026-11-09) ----------
   One screen: the book, every holding against its rating / price / cost / weight / news / next
   event, where the next dollar goes by the owner's own rules, company news, catalysts, and the
   US / China / policy backdrop. Rules here are code (no model): Shariah, rating live and not on
   hold, no unread news, no report within 5 sessions, below full weight (sizing doctrine v2).
   The 'WAIT' tape gate is NOT a rule here: studies/signals_desk_2026-11-09 found it worked
   backwards. Dollars and share counts render only when the owner blob is unlocked. */
const DESK_BUY = new Set(["STRONGEST", "STRONG BUY", "BUY"]);
function deskD() { return (SIGNALS && SIGNALS.desk) || {}; }
function deskDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso + "T12:00:00");
  return isNaN(d) ? esc(iso) : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
function deskEtToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
// trading sessions from today (ET) to iso: 0 = today, 1 = next session ...
function deskSessionsTo(iso) {
  if (!iso) return null;
  const a = new Date(deskEtToday() + "T12:00:00"), b = new Date(iso + "T12:00:00");
  if (isNaN(b) || b < a) return null;
  let n = 0;
  while (a < b) { a.setDate(a.getDate() + 1); if (!isClosedDay(a)) n++; }
  return n;
}
function deskFw(h) {
  if (privUnlocked() && typeof h.value === "number") return h.value / fullWeightUsd(h.verdict);
  return typeof h.fw_x === "number" ? h.fw_x : null;
}
function deskUni(tk) { return (DATA.universe || []).find((x) => x.ticker === tk) || null; }
function deskHalal(h) { return h.shariah ? h.shariah === "SHARIAH-COMPLIANT" : !!deskUni(h.ticker); }
function deskAvg(h) { return h.avg_cost != null ? h.avg_cost : (h.shares ? h.cost / h.shares : null); }

// Owner rule (2026-12-12, "Yes, change it"): a holding is sold only when the BUSINESS has weakened, not because its
// price ran. Before this, any holding rated AVOID and above its cost read "selling into strength is allowed"; on the
// desk's record 23 of 24 such AVOID ratings came from price, not from the business (studies/hold_rule_2026-11-29).
// The test is the one that study fixed in advance: the business has weakened when the quality score or the balance
// sheet score is more than 2 points below what it was on the day the stock was first rated BUY or better in its
// current unbroken run of ratings above AVOID (if that run has no BUY, the first rating of the run). The quality
// score is the one the site labels "Moat & Returns" (qual); the text uses the site's own label.
// `calls` = that ticker's rating calls, oldest first, ending with the current one; q, b = today's two scores.
// Owner 2026-12-13 ("Sell even at loss"): when the business has weakened the holding is a sale even below his cost.
// "No sale below cost" now stands only for a holding that is off the Shariah list.
const BIZ_SLACK = 2;
const deskIsAvoid = (v) => v === "AVOID" || v === "STRONG AVOID";
function deskBizFrom(calls, q, b) {
  let i = calls.length - 1;
  while (i >= 0 && deskIsAvoid(calls[i].verdict)) i--;            // step over the AVOID rating(s) at the end
  let base = null, first = null;
  for (; i >= 0 && !deskIsAvoid(calls[i].verdict); i--) {        // back through the run of better ratings
    const a = calls[i].at_call || {};
    if (typeof a.qual !== "number" || typeof a.bs !== "number") continue;
    first = calls[i];
    if (DESK_BUY.has(calls[i].verdict)) base = calls[i];
  }
  base = base || first;
  if (!base || typeof q !== "number" || typeof b !== "number") return { known: false, fell: false };
  const q0 = base.at_call.qual, b0 = base.at_call.bs;
  const fell = q < q0 - BIZ_SLACK || b < b0 - BIZ_SLACK;
  const since = `since it was rated ${base.verdict} on ${deskDate(base.start_date)}`;
  const parts = [];
  if (q < q0 - BIZ_SLACK) parts.push(`Moat & Returns score ${q0} to ${q}`);
  if (b < b0 - BIZ_SLACK) parts.push(`Balance Sheet score ${b0} to ${b}`);
  return { known: true, fell, q0, b0, q, b, since, why: `${parts.join(", ")} ${since}` };
}
function deskBusiness(tk) {
  const u = deskUni(tk) || {};
  const calls = ((DATA && DATA.calls) || []).filter((c) => c.ticker === tk && c.start_date)
    .sort((x, y) => (x.start_date < y.start_date ? -1 : x.start_date > y.start_date ? 1 : 0));
  return deskBizFrom(calls, u.qual, u.bs);
}

// The rule line for one holding + the gate it hits. Order = what needs attention first.
function deskLine(h) {
  const u = deskUni(h.ticker) || {};
  const v = h.verdict || u.verdict || "";
  const sp = h.stale_print || u.stale_print;
  const fw = deskFw(h);
  const avg = deskAvg(h);
  const inProfit = avg != null && h.price != null && h.price >= avg;
  const nxt = h.next_print || u.next_print;
  const s = deskSessionsTo(nxt);
  const soon = s != null && s <= 5;
  const fwTxt = fw != null ? `${fmtNum(fw, 2)}× full weight` : "weight not known";
  if (!deskHalal(h)) return inProfit
    ? { rank: 4, cls: "trim", gate: "shariah", text: "Not on the Shariah list, above your cost: selling into strength is allowed" }
    : { rank: 4, cls: "hold", gate: "shariah", text: "Not on the Shariah list: no adds, and no sale below your cost" };
  if (sp && (sp.client || sp.held)) {
    const was = sp.verdict_before && sp.verdict_before !== v ? ` It showed ${sp.verdict_before} before the hold.` : "";
    if (sp.kind === "cooling") {   // a proposed cut from a price move, waiting on a primary-source re-read
      const ur = h.under_review || u.under_review || "";
      return { rank: 0, cls: "hold", gate: "hold", text: `Hold: ${ur ? ur.replace(/^Cooling off:\s*/i, "") : "a proposed cut is waiting on a re-read."}${was}` };
    }
    const why = sp.client && (HOLDS || {})[h.ticker] ? `news on ${deskDate(sp.reported)}` : `the report of ${deskDate(sp.reported)}`;
    return { rank: 0, cls: "hold", gate: "hold", text: `Hold: ${why} not yet re-read.${was}` };
  }
  if (DESK_BUY.has(v)) {
    if (soon) return { rank: 1, cls: "hold", gate: "report", text: `Hold: report ${s === 0 ? "today" : `on ${deskDate(nxt)}`}, adds wait until it clears` };
    if (fw != null && fw >= 1) return { rank: 5, cls: "hold", gate: "full", text: `At full weight (${fwTxt}): hold` };
    return { rank: 2, cls: "add", gate: null, text: `Add window open: ${fwTxt}, ${v}, no report within 5 sessions` };
  }
  if (deskIsAvoid(v)) {
    const z = deskBusiness(h.ticker);
    if (z.fell) return { rank: 3, cls: "trim", gate: "avoid",
      text: `${v} and the business has weakened (${z.why}): selling is allowed${inProfit ? "" : ", even below your cost"}` };
    return { rank: 6, cls: "hold", gate: "avoid", text: z.known
      ? `${v} on price, not on the business (Moat & Returns and Balance Sheet scores have held ${z.since}): hold, no adds`
      : `${v}: hold, no adds (no earlier rating on record to compare the business against)` };
  }
  return { rank: 7, cls: "hold", gate: "rating", text: `${v || "Unrated"}: hold, no adds (adds need BUY or better)` };
}

// Where the next dollar goes: holdings first (gap to full weight), then unheld names.
// 2026-11-09 (owner's main KPI: beat the S&P 500; then "Yes, do both"): every BUY-or-better name, band 4+ ranked first,
// then the model's odds, then score. Band is no longer a filter: on LIVE calls only (sp_record.py excludes the 387
// rebuilt Jun-Jul calls whose band was filled in later) band 4 has not yet shown a clear edge over band 3.
const DESK_MIN_BAND = 3.5;
const deskBandOf = (tk) => { const u = deskUni(tk); return u && u.dcf != null ? Number(u.dcf) : null; };
const deskOdds = (u) => (u && u.p_wrong != null ? 1 - u.p_wrong : 0.5);
const deskSpRank = (a, b) => (deskBandOf(b.h.ticker) || 0) - (deskBandOf(a.h.ticker) || 0)
  || deskOdds(deskUni(b.h.ticker)) - deskOdds(deskUni(a.h.ticker)) || b.score - a.score;
function deskCandidates() {
  const held = new Set((DATA.portfolio || []).map((h) => h.ticker));
  const book = privUnlocked() ? bookValueUsd() : null;
  const out = [], blocked = [];
  (DATA.portfolio || []).forEach((h) => {
    const L = deskLine(h); const v = h.verdict || "";
    if (!DESK_BUY.has(v) && L.gate !== "hold") return;
    if (L.gate) { blocked.push({ h, why: L.text, score: h.qarp || 0 }); return; }
    const fw = deskFw(h) || 0;
    const usd = privUnlocked() ? Math.max(0, fullWeightUsd(v) - (h.value || 0)) : null;
    const pctBook = (1 - fw) * ((v === "STRONG BUY" || v === "STRONGEST") ? 8 : 6);
    out.push({ h, held: true, fw, usd, pctBook, sh: usd != null && h.price ? Math.floor(usd / h.price) : null, score: h.qarp || 0 });
  });
  out.sort(deskSpRank);
  const fresh = [], waiting = [];
  (DATA.universe || []).forEach((u) => {
    if (held.has(u.ticker) || !DESK_BUY.has(u.verdict)) return;
    // 2026-11-09 (owner: "shouldn't it just adjust to have all buys/strong buys with that criteria?"): every
    // qualifying name is shown; one that only waits on timing is listed with the reason instead of hidden.
    const s = deskSessionsTo(u.next_print);
    const why = (u.stale_print || u.under_review) ? "waiting on a re-read after news or a report"
      : (s != null && s <= 5) ? `reports in ${s} session${s === 1 ? "" : "s"}${u.next_print ? ` (${deskDate(u.next_print)})` : ""}`
      : (u.fresh && u.fresh.ok === false) ? "its last review is out of date" : null;
    if (why) { waiting.push({ h: u, why, score: u.qarp || 0 }); return; }
    const usd = privUnlocked() ? fullWeightUsd(u.verdict) : null;
    fresh.push({ h: u, held: false, fw: 0, usd, pctBook: (u.verdict === "STRONG BUY" || u.verdict === "STRONGEST") ? 8 : 6,
      sh: usd != null && u.price ? Math.floor(usd / u.price) : null, score: u.qarp || 0 });
  });
  fresh.sort(deskSpRank);
  waiting.sort(deskSpRank);
  // watch only: HOLD-QUAL at band 4+ (beat the S&P 500 on a small record; not bought until the record is larger)
  const watch = (DATA.universe || []).filter((u) => u.verdict === "HOLD-QUAL" && u.dcf != null && Number(u.dcf) >= DESK_MIN_BAND
    && !u.stale_print && !u.under_review).sort((a, b) => Number(b.dcf) - Number(a.dcf) || (b.qarp || 0) - (a.qarp || 0));
  return { held: out, fresh, waiting, blocked: blocked.sort((a, b) => b.score - a.score), book, watch };
}

// 2026-12-30 (site review): a payload baked during the session carries that moment's prices, not the close. With no
// live quotes on the page the desk printed "Wednesday Dec 30 close" at 11:00 ET. Returns the ET time of the bake
// ("10:37") when it fell inside the trading hours of the session the prices belong to, else null.
function bakedMidSession() {
  const b = DATA && DATA.meta && DATA.meta.built_at ? new Date(DATA.meta.built_at) : null;
  if (!b || isNaN(b)) return null;
  const c = etClock(b), sess = dataSession();
  if (c.iso !== sess || c.mins < 570 || c.mins >= closeMins(sess)) return null;
  return `${Math.floor(c.mins / 60)}:${String(c.mins % 60).padStart(2, "0")}`;
}
function deskHeader() {
  const D = deskD();
  const sess = dataSession(), last = lastSessionDate();
  const live = holdingsLive() && marketOpenNow();
  const stale = !live && sess !== last;
  const built = DATA.meta && DATA.meta.built_at ? new Date(DATA.meta.built_at) : null;
  const age = built && !isNaN(built) ? Math.max(0, Math.round((Date.now() - built) / 60000)) : null;
  const ageTxt = age == null ? "" : age < 90 ? `${age} min ago` : `${Math.round(age / 60)} h ago`;
  const mid = live ? null : bakedMidSession();
  const priceTxt = live ? `live, ${deskDate(last)} session` : mid ? `${fullDayName(sess)} ${deskDate(sess)} at ${mid} ET, not the close`
    : `${fullDayName(sess)} ${deskDate(sess)} close`;
  return `<div class="pd-head">
    <div class="pd-kicker">Position desk</div>
    <div class="pd-stamps">
      <span class="pd-stamp ${stale ? "bad" : ""}">Prices: ${priceTxt}${stale ? " (an earlier session)" : ""}${ageTxt ? ` · baked ${ageTxt}` : ""}</span>
      <span class="pd-stamp">News: ${esc(D.news_at || "not yet run")}</span>
      <span class="pd-stamp">Updates before the open, with the session's prices, and after the close</span>
    </div>
  </div>`;
}

function deskBook() {
  const t = DATA.meta.portfolio_totals || {};
  const { pct: dayPct } = portfolioDayPnl();
  const sleeve = fundRows().reduce((a, r) => a + (r.weight_pct || 0), 0);
  const cells = [
    ["Account", pUSD(t.account, 0)],
    [holdingsLive() && marketOpenNow() ? "Today" : bakedMidSession() ? `${lastCloseName(dataSession())} at ${bakedMidSession()} ET` : `${lastCloseName(dataSession())} close`, `<span class="${signClass(dayPct)}">${fmtPct(dayPct, 2)}</span>`],
    ["On your cost", `<span class="${signClass(t.gain_pct)}">${fmtPct(t.gain_pct, 1)}</span>`],
    ["Cash", pUSD(t.cash, 0)],
    ["Funds (ETF sleeve)", `${fmtNum(sleeve, 1)}% of the account`],
  ];
  return `<div class="pd-book">${cells.map(([l, v]) => `<div class="pd-bk"><div class="pd-l">${l}</div><div class="pd-v">${v}</div></div>`).join("")}</div>`;
}

function deskHoldings() {
  const D = deskD();
  const rows = (DATA.portfolio || []).map((h) => ({ h, L: deskLine(h) }))
    .sort((a, b) => a.L.rank - b.L.rank || (b.h.weight_pct || 0) - (a.h.weight_pct || 0));
  const body = rows.map(({ h, L }) => {
    const u = deskUni(h.ticker) || {};
    const avg = deskAvg(h);
    const fw = deskFw(h);
    const rev = (u.fresh && u.fresh.rev) || (h.fresh && h.fresh.rev);
    const cat = (D.catalysts || []).find((c) => c.tickers.includes(h.ticker));
    const nxt = cat ? `${deskDate(cat.date)} · ${esc(cat.kind === "report" ? "report" : cat.kind)}` : (h.next_print ? `${deskDate(h.next_print)} · report` : "—");
    const gainUsd = privUnlocked() && typeof h.gain === "number" ? `<span class="${signClass(h.gain)}">${fmtUSD(h.gain, 0)}</span> ` : "";
    return `<tr class="pd-r ${L.cls}" data-ticker="${esc(h.ticker)}">
      <td class="pd-tk"><b>${esc(h.ticker)}</b><span>${esc(h.name || "")}</span></td>
      <td data-l="Rating">${verdictBadge(h.verdict)}</td>
      <td class="num" data-l="Score">${h.qarp != null ? fmtNum(h.qarp, 1) : "—"}</td>
      <td class="num" data-l="Price · day">${fmtUSD(h.price, 2)}<br><span class="${signClass(h.day_pct)}">${fmtPct(h.day_pct, 2)}</span></td>
      <td class="num" data-l="Shares">${privUnlocked() && h.shares != null ? fmtShares(h.shares) : lockSH()}</td>
      <td class="num" data-l="Avg cost">${avg != null ? fmtUSD(avg, 2) : "—"}</td>
      <td class="num" data-l="Gain / loss">${gainUsd}<span class="${signClass(h.gain_pct)}">${fmtPct(h.gain_pct, 1)}</span></td>
      <td class="num" data-l="Weight · × full">${fmtNum(h.weight_pct, 1)}%<br><span class="muted">${fw != null ? fmtNum(fw, 2) + "×" : "—"}</span></td>
      <td class="num" data-l="Valuation">${u.dcf != null ? `${fmtNum(u.dcf, 1)} / 5` : "—"}</td>
      <td data-l="Last read">${rev ? deskDate(rev) : "—"}</td>
      <td data-l="Next event">${nxt}</td>
      <td class="pd-line"><span class="pd-dot ${L.cls}"></span>${esc(L.text)}</td>
    </tr>`;
  }).join("");
  return `<h3 class="pd-h">Holdings <span class="pd-sub">sorted by what needs attention first</span></h3>
    <div class="table-wrap pd-wrap"><table class="pd-table">
      <thead><tr><th>Ticker</th><th>Rating</th><th class="num">Score</th><th class="num">Price · day</th><th class="num">Shares</th>
        <th class="num">Avg cost</th><th class="num">Gain / loss</th><th class="num">Weight · × full</th><th class="num">Valuation</th>
        <th>Last read</th><th>Next event</th><th>Desk line (your rules)</th></tr></thead>
      <tbody>${body}</tbody></table></div>
    <p class="pd-foot">Full weight: 8% of the account for STRONG BUY, 6% for BUY and below, at least $1,000. Valuation is the DCF band (5 = cheapest against fair value).
      Average cost and gain/loss are for information only; being below cost is not by itself a reason to add.</p>`;
}

// Plain-word reason for a rating, built from the five scores and the price against fair value (2026-11-10).
function plainReason(u, offList) {
  const DIMS = [["val", 25, "valuation"], ["grw", 20, "growth"], ["qual", 20, "competitive strength and returns on capital"],
                ["bs", 20, "balance sheet"], ["cap", 20, "capital allocation"]];
  const priceLine = (d) => d == null ? "" : d >= 4.5 ? "The share price is more than 30% below our estimate of fair value."
    : d >= 3.5 ? "The share price is roughly 15% to 30% below our estimate of fair value."
    : d >= 2.5 ? "The share price is close to our estimate of fair value."
    : d >= 1.5 ? "The share price is roughly 10% to 30% above our estimate of fair value."
    : "The share price is more than 30% above our estimate of fair value.";
    const parts = [];
    const ds = DIMS.filter(([k]) => typeof u[k] === "number").map(([k, max, name]) => ({ name, v: u[k], max, r: u[k] / max })).sort((x, y) => y.r - x.r);
    if (ds.length === DIMS.length) {
      const say = (x) => `${x.name} (${x.v} out of ${x.max})`;
      parts.push(`Strongest on ${say(ds[0])} and ${say(ds[1])}; weakest on ${say(ds[ds.length - 1])}.`);
    }
    const p = priceLine(u.dcf != null ? Number(u.dcf) : null);
    if (p) parts.push(p);
    if (offList) parts.push("It is not on the Shariah-compliant list.");
    const rev = u.fresh && u.fresh.rev;
    if (rev) parts.push(`<span class="muted">Last reviewed ${deskDate(rev)}.</span>`);
    return parts.join(" ") || `<span class="muted">The scores behind this rating are not published for this stock.</span>`;
  }

function deskNextDollar() {
  // 2026-11-10 (owner: "just the verdict, the rationale behind it"; the site is public, so every line must explain
  // itself to a reader who has never seen the desk). No position sizes, share counts, cash, ranks or desk shorthand.
  // The reason is written here from the five scores and the price against fair value, in plain words.
  const row = (x, u, offList) => `<div class="pd-nd pd-nd2" data-ticker="${esc(x.ticker)}">
      <span class="pd-ndt"><b>${esc(x.ticker)}</b> ${verdictBadge(x.verdict)}<br><span class="muted">${esc(x.name || "")}${x.qarp != null ? ` · score ${fmtNum(x.qarp, 1)} out of 100` : ""}</span></span>
      <span class="pd-ndw">${plainReason(u, offList)}</span>
    </div>`;
  const byScore = (a, b) => (b.qarp || 0) - (a.qarp || 0);
  const heldSet = new Set((DATA.portfolio || []).map((h) => h.ticker));
  const held = (DATA.portfolio || []).filter((h) => DESK_BUY.has(h.verdict)).sort(byScore);
  const fresh = (DATA.universe || []).filter((u) => DESK_BUY.has(u.verdict) && !heldSet.has(u.ticker)).sort(byScore);
  let html = `<h3 class="pd-h">Stocks rated BUY or STRONG BUY <span class="pd-sub">the rating and the reason for it</span></h3>
    <p class="pd-cash">Every stock gets a score from 0 to 100. The score combines how strong the business is with how the share price compares
      with our estimate of fair value. A score of 66 or higher is a BUY; 72 or higher is a STRONG BUY.</p>`;
  html += `<div class="pd-ndg">In the portfolio</div>` + (held.length
    ? held.map((h) => row(h, deskUni(h.ticker) || h, !deskHalal(h))).join("")
    : `<p class="pd-none">No stock in the portfolio is rated BUY or STRONG BUY today.</p>`);
  html += `<div class="pd-ndg">Not in the portfolio</div>` + (fresh.length
    ? fresh.map((u) => row(u, u, false)).join("")
    : `<p class="pd-none">No stock outside the portfolio is rated BUY or STRONG BUY today.</p>`);
  return html;
}

function deskNews() {
  const D = deskD();
  const news = D.news || {}, mat = D.material || {};
  const order = (DATA.portfolio || []).map((h) => h.ticker).filter((t) => (news[t] || []).length || mat[t]);
  if (!order.length) return "";
  return `<h3 class="pd-h">Company news <span class="pd-sub">last 5 sessions</span></h3>` + order.map((t) => {
    const m = mat[t];
    const items = (news[t] || []).map((n) => `<li class="${n.kind}"><span class="pd-nwd">${deskDate(n.date)}</span>
      ${n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a>` : esc(n.title)}
      <span class="pd-src">${esc(n.source || "")}${n.kind === "commentary" ? " · commentary" : ""}</span></li>`).join("");
    return `<div class="pd-nw"><div class="pd-nwt"><b>${esc(t)}</b>${m ? ` <span class="pd-mat">Material: ${deskDate(m.date)}, ${esc(m.title)}${m.reread ? ` · re-read in ${esc(m.reread.replace("sweep_reports/", ""))}` : " · re-read pending"}</span>` : ""}</div>
      <ul>${items || "<li class='muted'>No company news in the last 5 sessions.</li>"}</ul></div>`;
  }).join("");
}

function deskCatalysts() {
  const cats = deskD().catalysts || [];
  if (!cats.length) return "";
  return `<h3 class="pd-h">Catalysts ahead <span class="pd-sub">next 30 days</span></h3>
    <div class="pd-cats">${cats.map((c) => `<div class="pd-cat"><span class="pd-cd">${deskDate(c.date)}</span>
      <span class="pd-cw">${esc(c.what)}<span class="pd-cx">${esc(c.detail || "")}</span></span>
      <span class="pd-src">${esc(c.source || "")}</span></div>`).join("")}</div>`;
}

function deskBackdrop() {
  const B = deskD().backdrop;
  if (!B || !(B.items || []).length) return `<h3 class="pd-h">US, China and policy</h3><p class="pd-none">The backdrop has not been written yet; it runs once a day before the open.</p>`;
  const items = B.items.map((it) => `<div class="pd-bd ${it.status}">
      <span class="pd-cd">${deskDate(it.date)}${it.status === "scheduled" ? "<br><span class='pd-sch'>scheduled</span>" : ""}</span>
      <span class="pd-bda">${esc(it.area || "")}</span>
      <span class="pd-cw">${esc(it.what)} <a class="pd-src" href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.source || "source")}</a>
        ${(it.reaches || []).length ? `<span class="pd-reach">${it.reaches.map((r) => `<b>${esc(r.ticker)}</b> ${esc(r.basis)}`).join(" · ")}</span>` : ""}</span>
    </div>`).join("");
  return `<h3 class="pd-h">US, China and policy <span class="pd-sub">written ${esc(B.generated_at || B.date)}</span></h3>
    ${B.summary ? `<p class="pd-sum">${esc(B.summary)}</p>` : ""}<div class="pd-bds">${items}</div>
    <p class="pd-foot">Each item comes from a search of ${esc((B.outlets || []).slice(0, 6).join(", "))} and others; an item is kept only if its link is one the search returned and its date is in range${B.dropped ? ` (${B.dropped} dropped today)` : ""}. A holding is named only where a stated link exists.</p>`;
}

function renderDesk() {
  const el = document.getElementById("pdesk");
  if (!el || !DATA) return;
  if (!SIGNALS) { el.innerHTML = `${deskHeader()}<div class="muted pd-none">The desk loads with the Signals feed; check back shortly.</div>`; return; }
  const D = deskD();
  el.innerHTML = deskHeader() + deskBook() + deskHoldings() + deskNextDollar() + deskNews() + deskCatalysts() + deskBackdrop() +
    `<p class="pd-foot pd-last">Sources: prices and ratings from the QARP payload (${esc(D.price_session || dataSession())}); news from Finnhub's company feeds and the desk's re-read log; catalysts from the Estimates Desk, Benzinga's dividend calendar and the QARP catalyst log; the backdrop from named outlets via web search. Rules output from your sizing and Shariah rules; every order is placed by you in the Abyan app.</p>`;
}

function sigRiskRow(r) {
  const held = DATA.portfolio.find((h) => h.ticker === r.ticker);
  const sub = held ? (held.shares != null ? `${fmtShares(held.shares)} sh` : `${fmtNum(held.weight_pct, 1)}% wt`) : (r.sub || "cluster");
  return `<div class="sig-row sev-${r.sev}">
    <div class="sig-tk"><span class="tk">${esc(r.ticker)}</span><span class="sig-sh">${esc(sub)}</span></div>
    <div class="sig-mid">
      <div class="sig-l1"><span class="sig-tag t-${r.sev}">${SEV_LABEL[r.sev] || r.sev}</span><span class="sig-flag">${esc(r.tag || "")}</span></div>
      <div class="sig-detail">${r.detail || ""}</div>
    </div>
    <div class="sig-next"><span class="nlbl">Next</span><span class="nval">${esc(r.next || "—")}</span></div>
  </div>`;
}

// A catalyst = a dated/identified news or geopolitical event + its read-through. No price levels.
function sigCatalystRow(c) {
  const dir = c.dir || "two-sided";
  return `<div class="sig-row cat dir-${dir}">
    <div class="sig-when"><i class="ti ${DIR_ICON[dir] || "ti-arrows-up-down"}" aria-hidden="true"></i><span class="cat-when">${esc(c.when || "")}</span></div>
    <div class="sig-mid">
      <div class="sig-l1"><span class="cat-what">${esc(c.what || "")}</span>${c.affects ? `<span class="cat-affects">${esc(c.affects)}</span>` : ""}<span class="cat-dir d-${dir}">${DIR_LABEL[dir] || dir}</span></div>
      <div class="sig-detail">${esc(c.why || "")}</div>
    </div>
  </div>`;
}

// 2026-11-24 (owner: "WHY THE FUCK IS THE RIGHT SIDE LIKE THAT"): the news feed behind Sector Signals was
// refused on Nov 23 2026 (Benzinga 401), the build wrote no cards, and the rail was blank paper with a lone
// ornament. With no cards from the feed the rail shows the day's sector moves from the site's own prices:
// same groups as The Map (sectorGroup), so the two always agree. Rows carry .ssig-card so balanceFront trims them.
function renderSectorMoves(el) {
  const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
  const cls = (v) => (v == null || v === 0 ? "" : v > 0 ? "pos" : "neg");
  const by = {};
  for (const u of (DATA && DATA.universe) || []) {
    const d = num(u.day_pct); if (d == null) continue;
    const g = sectorGroup(u.sector);
    (by[g] = by[g] || []).push({ n: String(u.name || u.ticker).replace(/,?\s+(Inc\.?|Corp\.?|Corporation|Ltd\.?|Limited|plc|Holdings)$/i, ""), d });
  }
  const rows = Object.keys(by).filter((g) => by[g].length >= 5 && g !== "Other" && g !== "—").map((g) => {
    const v = by[g], a = v.reduce((p, c) => p + c.d, 0) / v.length;
    const lead = v.slice().sort((x, y) => (a < 0 ? x.d - y.d : y.d - x.d)).slice(0, 2);
    return { g, a, n: v.length, up: v.filter((x) => x.d > 0).length, dn: v.filter((x) => x.d < 0).length, lead };
  }).sort((x, y) => y.a - x.a);
  const dk = document.querySelector(".rail-dinkus");
  if (dk) dk.hidden = !rows.length;
  if (!rows.length) { el.innerHTML = ""; return; }
  const pct = (d, dp) => `${d > 0 ? "+" : d < 0 ? "−" : ""}${Math.abs(d).toFixed(dp)}%`;
  const cards = rows.map((r) => `<article class="ssig-card smove">
      <div class="smove-top"><span class="smove-name">${esc(r.g)}</span><span class="smove-pct ${cls(r.a)}">${r.a > 0 ? "▲ " : r.a < 0 ? "▼ " : ""}${Math.abs(r.a).toFixed(2)}%</span></div>
      <div class="smove-sub">${r.up} rose \u00b7 ${r.dn} fell</div>
      <div class="smove-lead">${r.lead.map((x) => `${esc(x.n)} <b class="${cls(x.d)}">${pct(x.d, 1)}</b>`).join(" \u00b7 ")}</div>
    </article>`).join("");
  el.innerHTML = `<div class="side-head">Sectors ${sessionSub()}</div>`
    + `<div class="ssig-grid smove-grid">${cards}</div>`
    + `<div class="ssig-foot">Average move of the stocks on this site in each sector, with its two largest moves.</div>`;
  balanceFront(); scheduleBalance();
}

// Daily page: sector-level signals, each driven by a news / geopolitical factor.
function renderSectorSignals() {
  const el = document.getElementById("paper-signals");
  if (!el) return;
  const secs = (SIGNALS && SIGNALS.sectors) || [];
  if (!secs.length) { renderSectorMoves(el); return; }
  // 2026-10-02: when the driver is only a cut-off copy of the note, print the note once (it read as the same sentence twice).
  const flat = (x) => String(x || "").toLowerCase().replace(/^amid\s+/, "").replace(/(\.\.\.|\u2026)\s*$/, "").replace(/\s+/g, " ").trim();
  const cards = secs.map((s) => {
    const dir = s.dir || "mixed";
    const dv = flat(s.driver), at = flat(s.note).indexOf(dv.slice(0, 48)), same = dv.length < 3 || (dv.length > 20 && at >= 0 && at <= 16);   // the note may open with any lead word (Amid / After / Following ...)
    return `<article class="ssig-card dir-${dir}">
      <div class="ssig-top"><i class="ti ${DIR_ICON[dir] || "ti-arrows-up-down"}" aria-hidden="true"></i><span class="ssig-name">${esc(s.sector || "")}</span><span class="ssig-dir d-${dir}">${DIR_LABEL[dir] || dir}</span></div>
      ${same ? "" : `<div class="ssig-driver">${esc(s.driver || "")}</div>`}
      <p class="ssig-note">${esc(s.note || "")}</p>
      ${s.src ? `<div class="ssig-src"><i class="ti ti-circle-check" aria-hidden="true"></i>${esc(s.src)}</div>` : ""}
    </article>`;
  }).join("");
  const src = (SIGNALS && SIGNALS.sources) ? `<div class="ssig-foot">${esc(SIGNALS.sources)}</div>` : "";
  { const dk = document.querySelector(".rail-dinkus"); if (dk) dk.hidden = false; }
  el.innerHTML = `<div class="side-head">Sector Signals <span class="side-sub">why, not just how much</span></div>`
    + `<div class="ssig-grid">${cards}</div>${src}`;
  balanceFront(); scheduleBalance();   // trim in the same task as the repaint, so no frame shows the full list
}

// Drawer: latest Benzinga "why is it moving" / news for a held name (server-baked, fresh only).
function bzHoldingNewsHtml(ticker) {
  const hn = SIGNALS && SIGNALS.holding_news && SIGNALS.holding_news[ticker];
  if (!hn || !hn.title) return "";
  return `<h4>Latest headline <span class="bz-tag">${esc(hn.src || "Benzinga")}</span></h4>`
    + `<a class="bz-news" href="${esc(safeUrl(hn.url))}" target="_blank" rel="noopener noreferrer">`
    + `${hn.wiim ? `<span class="bz-wiim">Why it's moving</span> ` : ""}${esc(hn.title)} `
    + `<span class="bz-time">${relTime(hn.ts)}</span></a>`;
}

// Benzinga news (server-baked) mapped into the shared news-feed shape, for multi-source merge.
function bzFeed({ tickers = null, relOnly = false } = {}) {
  const arr = (SIGNALS && SIGNALS.bz_news) || [];
  const held = new Set((typeof DATA !== "undefined" && DATA.portfolio) ? DATA.portfolio.map((h) => h.ticker) : []);
  return arr
    .filter((n) => n.title && n.url && (!relOnly || n.rel) && (!tickers || (n.tickers || []).some((t) => tickers.has(t))))
    .map((n) => ({ headline: n.title, url: n.url, source: n.source || "Benzinga", datetime: n.ts, image: "",
                   _rel: typeof n.relevance === "number" ? n.relevance : null,   // embedding relevance score
                   _hold: !!n.rel,                                               // mentions a holding/universe name
                   _tk: tickers ? (n.tickers || []).find((t) => tickers.has(t))
                                : ((n.tickers || []).find((t) => held.has(t)) || null) }));
}
function mergeNews(primary, extra, sortBy) {
  const seen = new Set();
  const all = [...primary, ...extra].filter((it) => it && it.url && !seen.has(it.url) && seen.add(it.url));
  if (sortBy === "relevance") {
    const rk = (x) => (x._rel == null ? -1 : x._rel);   // unscored (Finnhub) items sink below scored ones
    all.sort((a, b) => (rk(b) - rk(a)) || ((b.datetime || 0) - (a.datetime || 0)));
  } else {
    all.sort((a, b) => (b.datetime || 0) - (a.datetime || 0));
  }
  return all;
}

// Caption + Latest/Most-relevant toggle — makes the embedding dedup + scoring visible & usable.
function renderNewsSort() {
  const el = document.getElementById("news-sort");
  if (!el) return;
  const opt = (v, label) => `<button type="button" class="news-sort-btn ${newsSort === v ? "active" : ""}" data-sort="${v}">${label}</button>`;
  el.innerHTML = `<span class="news-sort-cap">Finance-only &middot; duplicates removed &middot; scored for relevance</span>`
    + `<span class="news-sort-btns">${opt("latest", "Latest")}${opt("relevance", "Most relevant")}</span>`;
  el.querySelectorAll(".news-sort-btn").forEach((b) => b.addEventListener("click", () => {
    if (newsSort !== b.dataset.sort) { newsSort = b.dataset.sort; loadNews(); }
  }));
}

// Analyst-Ratings feed (Stay Informed subtab) — Benzinga, your holdings/universe flagged.
// Per-holding Briefing: analyst consensus (Finnhub) + SEC filings (EDGAR) + news (Benzinga) + QARP.
function consClass(label) {
  const l = (label || "").toLowerCase();
  return l.includes("sell") ? "bear" : l.includes("buy") ? "bull" : "neutral";
}
function renderBriefing() {
  const el = document.getElementById("briefing-list");
  if (!el) return;
  const pb = (SIGNALS && SIGNALS.portfolio_brief) || {};
  if (!Object.keys(pb).length) { el.innerHTML = `<p class="muted">The briefing loads with the daily signals run — check back shortly.</p>`; return; }
  const holds = [...DATA.portfolio].sort((a, b) => (b.value || 0) - (a.value || 0));
  const filLink = (x, label) => x ? `<a href="${esc(safeUrl(x.url))}" target="_blank" rel="noopener noreferrer" class="bf-fil">${esc(label)} <span class="bf-fdate">${esc(x.date)}</span></a>` : "";
  el.innerHTML = holds.map((h) => {
    const b = pb[h.ticker];
    if (!b) return "";
    const c = b.consensus, f = b.filings;
    let bar = "";
    if (c && c.total) {
      const w = (n) => (n / c.total * 100).toFixed(1);
      bar = `<div class="bf-bar" title="${c.bullish} bullish · ${c.hold} hold · ${c.bearish} bearish">
        ${c.bullish ? `<span class="bf-b" style="width:${w(c.bullish)}%"></span>` : ""}
        ${c.hold ? `<span class="bf-h" style="width:${w(c.hold)}%"></span>` : ""}
        ${c.bearish ? `<span class="bf-n" style="width:${w(c.bearish)}%"></span>` : ""}</div>`;
    }
    const news = b.news && b.news.title
      ? `<a class="bf-news" href="${esc(safeUrl(b.news.url))}" target="_blank" rel="noopener noreferrer">${b.news.wiim ? `<span class="bz-wiim">Why it's moving</span> ` : ""}${esc(b.news.title)} <span class="bz-time">${relTime(b.news.ts)}</span></a>`
      : "";
    const hasFil = f && (f.periodic || f.latest8k || f.insider30d);
    return `<article class="bf-card">
      <div class="bf-head">
        <span class="bf-tk">${esc(h.ticker)}</span>
        <span class="bf-name">${esc(b.name || "")}</span>
        ${b.qarp ? verdictBadge(b.qarp) : ""}
        <span class="bf-day ${signClass(h.day_pct)}">${fmtPct(h.day_pct)}</span>
      </div>
      ${c ? `<div class="bf-cons">
        <div class="bf-cons-top"><span class="bf-clabel ${consClass(c.label)}">Analysts: ${esc(c.label)}</span>
        <span class="bf-ccount"><b class="pos">${c.bullish}</b> bullish · ${c.hold} hold · <b class="neg">${c.bearish}</b> bearish <span class="muted">of ${c.total}</span></span></div>
        ${bar}</div>` : `<div class="bf-cons muted">No analyst-consensus data.</div>`}
      ${hasFil ? `<div class="bf-sec"><span class="bf-sec-l"><i class="ti ti-file-text" aria-hidden="true"></i> SEC filings</span>
        ${filLink(f.periodic, f.periodic ? f.periodic.form : "")}${filLink(f.latest8k, "8-K")}
        ${f.insider30d ? `<span class="bf-insider" title="Form 4 insider transactions, last 30 days">${f.insider30d} insider filings (30d)</span>` : ""}</div>` : ""}
      ${news ? `<div class="bf-newswrap">${news}</div>` : ""}
      ${b.explain ? `<p class="bf-explain">${b.explain}</p>` : ""}
    </article>`;
  }).join("");
}

// (Smart Money 13F subtab REMOVED 2026-08-05 — owner: "useless and of no value".
//  gurus.py + the daily.yml refresh step went with it.)

// ---- Daily call: Add / Hold / Trim per holding (transparent rule, not opinion) ----
// Combines three independent inputs already on the site: QARP verdict + analyst consensus
// (Finnhub) + any news risk flag. Scored, thresholded — every input is shown in the reason.
function riskSevFor(tk) {
  for (const r of ((SIGNALS && SIGNALS.risk) || [])) {
    const tks = (r.ticker || "").split("·").map((x) => x.trim());
    const subTks = (r.sub || "").match(/[A-Z]{2,5}/g) || [];
    if (tks.includes(tk) || subTks.includes(tk)) return r.sev;
  }
  return null;
}
// v2 (2026-08-05, owner-directed after RKLB said TRIM from $150 to $55 and through the
// bounce): the old rule was verdict arithmetic — an AVOID holding scored -2 and could never
// escape TRIM (best analyst reading lands exactly on the threshold), with price, cost,
// momentum and catalysts not inputs at all. New shape: the verdict sets the long-term stance,
// but the DAILY call is forward-looking — catalysts + the Street + the tape + cost basis.
// TRIM only ever fires INTO STRENGTH (in profit, uptrend, catalysts exhausted) — never at a
// loss below cost (standing rule: concentration is cured by addition, weakness is for DCA).
// Sizing doctrine v2 (user-approved 2026-08-07): a FULL position scales with the
// live book instead of a static dollar line (the old $1,050 was ~5% of a $21k book
// and drifted as the book grew). Conviction buys a bigger allowance, inside a band:
//   BUY and below .... 6% of book     STRONG BUY / STRONGEST .... 8% of book
// floor $1,000. Keep in sync with earnings_desk.py full_weight_usd().
const FULL_WEIGHT_FLOOR = 1000;
function bookValueUsd() {
  return ((DATA && DATA.portfolio) || []).reduce((s, h) => s + (h.value || 0), 0);
}
function fullWeightUsd(verdict) {
  const pct = (verdict === "STRONG BUY" || verdict === "STRONGEST") ? 0.08 : 0.06;
  return Math.max(FULL_WEIGHT_FLOOR, bookValueUsd() * pct);
}
// METHOD SWITCH — OFF (2026-10-02 review, finding 15). true = a holding whose rating is under review
// never gets an ADD call (it reads HOLD until the company is re-scored). This changes what the daily
// call says by rule, so it stays false until the owner approves it; flip this one constant to enable.
const UNDER_REVIEW_BLOCKS_ADD = false;
function holdingCall(tk) {
  const pb = (SIGNALS && SIGNALS.portfolio_brief && SIGNALS.portfolio_brief[tk]) || {};
  const h = DATA.portfolio.find((x) => x.ticker === tk) || {};
  const row = (DATA.universe || []).find((x) => x.ticker === tk) || h;   // non-compliant: portfolio row carries mom/catalyst
  const qarp = pb.qarp || h.verdict || "";
  const cons = pb.consensus || null;
  const sev = riskSevFor(tk);
  const gate = (gateNow(Object.assign({}, row, { price: h.price })) || {}).state || null;
  const avgCost = h.avg_cost != null ? h.avg_cost : (h.shares ? h.cost / h.shares : null);
  const inProfit = avgCost != null && h.price >= avgCost;
  // at-full check: live dollars when the owner blob is unlocked; otherwise the build-baked
  // fw_x multiple (same doctrine, refreshed every cloud publish). Without this branch the
  // locked engine read (0 >= $1,000) and could never call a position full.
  const full = privUnlocked() ? (h.value || 0) >= fullWeightUsd(qarp) : (h.fw_x || 0) >= 1;
  const chip = row.catalyst || null;
  const chipHook = !!(chip && (chip.label === "SET" || chip.label === "WATCH"));
  // a near-unanimous bullish panel is a standing forward signal even between news cycles
  const panelHook = !!(cons && cons.label === "Strong Buy" && !cons.bearish && cons.total >= 8 && cons.bullish / cons.total >= 0.7);
  const hooks = [];
  if (chipHook) hooks.push(`catalyst ${chip.label}`);
  if (panelHook) hooks.push(`Street ${cons.bullish}/${cons.total} bullish, 0 bearish`);
  const en = (SIGNALS && SIGNALS.earnings_next && SIGNALS.earnings_next[tk]) || null;
  const daysToPrint = en ? Math.round((new Date(en) - Date.now()) / 86400000) : null;
  const eventRisk = daysToPrint != null && daysToPrint >= 0 && daysToPrint <= 5;
  const Q = { STRONGEST: 2, "STRONG BUY": 2, BUY: 1, "HOLD-QUAL": 0, AVOID: -2, "STRONG AVOID": -3 };
  const bits = [];
  if (qarp) bits.push(`QARP ${qarp}`);
  if (cons && cons.label) bits.push(`analysts ${cons.label}`);
  if (gate) bits.push(`gate ${gate}`);
  if (avgCost != null) bits.push(`${inProfit ? "above" : "below"} avg cost ${fmtUSD(avgCost, 2)}`);
  if (hooks.length) bits.push(hooks.join(" + "));
  if (sev) bits.push(`${sev} risk flag`);
  if (eventRisk) bits.push(`earnings ${en} = event risk`);
  const underReview = !!(h.under_review || row.under_review);
  if (underReview && UNDER_REVIEW_BLOCKS_ADD) bits.push("rating under review");
  let call = "HOLD", dca = false, extra = "";
  const qpts = Q[qarp] ?? 0;
  if (qpts >= 1) {
    // BUY+ holdings: accumulate when the tape and calendar allow, position not yet full
    if (!full && gate !== "WAIT" && sev !== "elevated" && !eventRisk) { call = "ADD"; }
    else { extra = full ? " At full weight — adds go to underweight names." :
           eventRisk ? " Print this week caps it at Hold." :
           sev === "elevated" ? " News flag caps it at Hold." :
           " Knife gate (below 20DMA) caps it at Hold."; }
  } else if (qpts <= -2) {
    // AVOID-class holding. Owner rule 2026-12-12: sold only when the business has weakened (deskBusiness), never
    // because the price ran; an AVOID never gets an add. Before this the exit stood on the rating alone.
    const z = deskBusiness(tk);
    if (!z.fell) {
      extra = z.known ? ` The rating fell on price, not on the business: Moat & Returns and Balance Sheet scores have held ${z.since}. Held, no adds.`
                      : " Held, no adds.";
    } else {
      // Owner 2026-12-13: a weakened business is a sale even below his cost. The trend only times the exit.
      const cost = inProfit ? "in profit" : `even below your cost${avgCost != null ? ` of ${fmtUSD(avgCost, 2)}` : ""}`;
      if ((gate === "GO" || gate === "TURN") && (!hooks.length || sev === "elevated")) {
        call = "TRIM"; extra = ` The business has weakened (${z.why}): exit into strength, in an uptrend, ${cost}.`;
      } else {
        extra = ` The business has weakened (${z.why}): selling is allowed, ${cost}. ${hooks.length ? "Catalysts pending" : "Not in an uptrend"}: the exit waits for strength.`;
      }
    }
  }
  // HOLD-QUAL (qpts 0): always HOLD — flags and catalysts annotate, never flip the badge alone
  // 2026-11-03 (owner: "I know both are non-compliant - but I won't sell at a loss"): a holding off the Shariah list
  // keeps its score's rating, but the call never adds to it and never sells it below cost. Above cost the exit
  // goes into strength (the UBER precedent, Aug 2026).
  if (h.shariah === "NON-COMPLIANT" || h.shariah === "DOUBTFUL") {
    dca = false;
    if (inProfit) { call = "TRIM"; extra = " Not on the Shariah list and above your cost: exit into strength."; }
    else { call = "HOLD"; extra = " Not on the Shariah list: no adds, and no sale below your cost."; }
  }
  // 2026-10-02 (review): a holding whose rating is UNDER REVIEW (held at its earlier level after a
  // 35%+ fall or a one-session price reset) could still print ADD off that held rating. Turning the
  // ADD into a HOLD changes the daily-call METHOD, so it ships switched OFF (see the constant) until
  // the owner says go. The reason line names the flag either way — that is a fact, not a new rule.
  if (underReview && UNDER_REVIEW_BLOCKS_ADD && call === "ADD") {
    call = "HOLD"; dca = false;
    extra = " No adds until the company is re-scored.";
  }
  return { call, dca, reason: bits.join(" · ") + "." + extra, qarp, sev };
}
function renderCalls() {
  const el = document.getElementById("calls-list");
  if (!el) return;
  const pb = (SIGNALS && SIGNALS.portfolio_brief) || {};
  const holds = [...DATA.portfolio].sort((a, b) => (b.weight_pct || 0) - (a.weight_pct || 0));
  el.innerHTML = holds.map((h) => {
    const c = holdingCall(h.ticker);
    const name = (pb[h.ticker] || {}).name || h.name || h.ticker;
    const cl = c.call.toLowerCase();
    return `<div class="call-row ${cl}">
      <div class="call-tk"><span class="ctk">${esc(h.ticker)}</span><span class="cnm">${esc(name)}</span></div>
      <span class="call-badge ${cl}">${c.call}${c.dca ? " · DCA" : ""}</span>
      <div class="call-reason">${esc(c.reason)}</div>
    </div>`;
  }).join("");
}

// Per-holding latest reported financials (SEC EDGAR XBRL — official as-filed GAAP numbers).
// A row whose company has filed a newer 10-Q / 10-K than the quarter shown (the SEC's figures feed can lag its own
// filing list). The reader is told, in words, that the figures are the quarter before. 2026-12-13.
function secNewerNote(f) {
  const n = f && f.newer;
  if (!n) return "";
  const dd = (d) => { try { return new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); } catch (e) { return d; } };
  return `A newer report is on file: ${esc(n.form)} filed ${esc(dd(n.filed))} for the quarter ended ${esc(dd(n.end))}. The SEC's data feed does not carry its figures yet, so the figures here are from the quarter before.`;
}
function renderEarnings() {
  const el = document.getElementById("earnings-list");
  if (!el) return;
  // SOURCE (changed 2026-07-31): each holding's own sec_fin, from sec_financials.py — the same
  // primary-source pipeline the Filings subtab and the drawer use. It was reading
  // SIGNALS.financials, a SECOND XBRL fetcher that treats any failed EDGAR request as "this
  // company doesn't use this tag" and so silently fell back to discontinued legacy revenue
  // tags: ABT showed FY2017, SPGI Q3 FY2018, EXE FY2020, and KO was missing altogether.
  // Those ancient filings carry no matching EPS/net-income points, which is why the panel
  // rendered a lone Revenue line. sec_fin drops non-recent points instead of degrading.
  const pb = (SIGNALS && SIGNALS.portfolio_brief) || {};
  const holds = [...DATA.portfolio].sort((a, b) => (b.value || 0) - (a.value || 0));
  const yoy = (y) => (y == null ? "" : `<span class="er-yoy ${y >= 0 ? "pos" : "neg"}">${y >= 0 ? "+" : ""}${y}% YoY</span>`);
  const stat = (label, val, y) => `<div class="er-stat"><div class="er-l">${label}</div><div class="er-v">${val} ${yoy(y)}</div></div>`;
  // Net margin vs compliant peers (2026-09-08, grill-session spec): median of the
  // same-group names, tooltip carries the provenance, delta colored like YoY.
  const statMargin = (f) => {
    const pm = f.peer_margin;
    if (!pm || pm.med == null) return stat("Net margin", f.margin + "%", null);
    const d = Math.round((f.margin - pm.med) * 10) / 10;
    const click = pm.gkey ? ` onclick="peerPop(event,'${esc(pm.gkey)}')" role="button"` : "";
    return `<div class="er-stat"><div class="er-l">Net margin</div><div class="er-v">${f.margin}% <span class="er-peer"${click} title="Median of ${pm.n} compliant ${esc(pm.group)} names, latest filed quarters — click for the list">· peers ${pm.med}%</span> <i class="${d >= 0 ? "pos" : "neg"}">${d >= 0 ? "+" : "−"}${Math.abs(d)}pp</i></div></div>`;
  };
  const fdate = (d) => { try { return new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); } catch (e) { return d; } };
  el.innerHTML = holds.map((h) => {
    const f = h.sec_fin;
    const name = (pb[h.ticker] || {}).name || h.name || h.ticker;
    if (!f) {
      // Say only what we KNOW (2026-08-12, the ABT lesson: a US 10-Q filer briefly lost
      // its data to an EDGAR hiccup and this line blamed "foreign filer" — never assert a
      // reason the data doesn't establish). Foreign wording only for actual non-US rows.
      const uRow = (DATA.universe || []).find((x) => x.ticker === h.ticker);
      const isForeign = !!(uRow && (uRow.index === "Global" || (uRow.country && uRow.country !== "USA")));
      const why = isForeign
        ? "Files with the SEC as a foreign issuer (20-F/6-K) — quarterly XBRL isn't published the same way."
        : "SEC filing data didn't load this build — EDGAR hiccup; it retries automatically on coming builds.";
      return `<article class="er-row na"><div class="er-head"><span class="er-tk">${esc(h.ticker)}</span><span class="er-name">${esc(name)}</span></div><div class="er-na">${why}</div></article>`;
    }
    const link = f.url
      ? `<a href="${esc(safeUrl(f.url))}" target="_blank" rel="noopener noreferrer" class="er-link">${esc(f.form)} · filed ${esc(fdate(f.filed))} <i class="ti ti-external-link" aria-hidden="true"></i></a>`
      : `<span class="er-link plain">${esc(f.form)} · filed ${esc(fdate(f.filed))}</span>`;
    return `<article class="er-row">
      <div class="er-head"><span class="er-tk">${esc(h.ticker)}</span><span class="er-name">${esc(name)}</span><span class="er-period">${esc(f.period)}</span><span class="er-filed">${link}</span></div>
      <div class="er-stats">
        ${f.revenue ? stat("Revenue", esc(f.revenue.fmt), f.revenue.yoy) : ""}
        ${f.eps ? stat("Diluted EPS", (f.eps.val < 0 ? "−$" + Math.abs(f.eps.val).toFixed(2) : "$" + f.eps.val.toFixed(2)), f.eps.yoy) : ""}
        ${f.net_income ? stat("Net income", esc(f.net_income.fmt), null) : ""}
        ${f.margin != null ? statMargin(f) : ""}
      </div>
      ${f.newer ? `<div class="er-newer">${secNewerNote(f)}</div>` : ""}
      <div class="er-note">As reported (GAAP) — may differ from the “adjusted” figures quoted in headlines.${f.q4 ? " Fourth quarter: the full year less the first nine months, from the annual report (10-K)." : ""}</div>
    </article>`;
  }).join("");
}

// Peer-group popover (2026-09-08, user: "when we hover on peers or click on them, show
// me who we are comparing to"): click the peers figure -> the actual comparison list,
// each member with its own latest-quarter margin, sorted, tap-through to its drawer.
function peerPop(ev, gkey) {
  ev.stopPropagation();
  document.querySelectorAll(".peer-pop").forEach((p) => p.remove());
  const members = ((DATA.peer_groups || {})[gkey] || []);
  if (!members.length) return;
  const rows = members
    .map((tk) => {
      const u = (DATA.universe || []).find((x) => x.ticker === tk) || {};
      return { tk, name: u.name || tk, m: ((u.sec_fin || {}).margin != null) ? u.sec_fin.margin : null };
    })
    .sort((a, b) => (b.m == null ? -1e9 : b.m) - (a.m == null ? -1e9 : a.m));
  const pop = document.createElement("div");
  pop.className = "peer-pop";
  pop.innerHTML = `<div class="peer-pop-h">Comparing against ${rows.length} compliant names <span class="muted">· net margin, latest filed Q</span></div>`
    + rows.map((r) => `<div class="peer-pop-row" data-ticker="${esc(r.tk)}"><b>${esc(r.tk)}</b><span class="peer-pop-nm">${esc(r.name)}</span><span class="peer-pop-m ${r.m != null && r.m < 0 ? "neg" : ""}">${r.m != null ? r.m + "%" : "—"}</span></div>`).join("");
  document.body.appendChild(pop);
  const r = ev.target.getBoundingClientRect();
  pop.style.left = Math.min(r.left, window.innerWidth - pop.offsetWidth - 12) + "px";
  pop.style.top = (r.bottom + window.scrollY + 6) + "px";
  pop.querySelectorAll(".peer-pop-row").forEach((row) =>
    row.addEventListener("click", (e) => { e.stopPropagation(); pop.remove(); openDrawer(row.dataset.ticker); }));
  setTimeout(() => document.addEventListener("click", function _c() {
    pop.remove(); document.removeEventListener("click", _c);
  }), 0);
}

const STANCE_TXT = { bullish: "Bullish", neutral: "Neutral", bearish: "Bearish" };
function renderRatings() {
  const el = document.getElementById("ratings-list");
  if (!el) return;
  const rows = (SIGNALS && SIGNALS.ratings) || [];
  // 2026-12-21: the paid ratings feed ended on 17 Dec 2026; the rows now come from Yahoo, which can be weeks behind.
  // The page says which source it is and the date of its newest row, so an old table is never read as current.
  const fd = (SIGNALS && SIGNALS.feeds) || {};
  const nice = (d) => { try { return new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); } catch (e) { return d; } };
  const srcNote = fd.analyst_rows === "Yahoo"
    ? `Source: Yahoo Finance analyst actions, last three weeks.${fd.analyst_newest ? ` Newest action Yahoo has given this site: <b>${esc(nice(fd.analyst_newest))}</b>.` : ""} Yahoo's table can run days or weeks behind, so a recent rating change may be missing here.`
    : "";
  if (!rows.length) {
    el.innerHTML = `<p class="muted">No analyst rating changes on record for the stocks listed on this site${fd.analyst_rows === "Yahoo" ? " in the last three weeks" : ""}.</p>`
      + (srcNote ? `<p class="muted">${srcNote}</p>` : "");
    return;
  }
  const fmtDate = (d) => { try { const x = new Date(d + "T12:00:00"); return ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][x.getMonth()] + " " + x.getDate(); } catch (e) { return d; } };
  el.innerHTML = (srcNote ? `<p class="muted rt-src">${srcNote}</p>` : "") + rows.map((r) => {
    const up = r.upside;
    const sign = up == null ? "flat" : up > 3 ? "pos" : up < -3 ? "neg" : "flat";
    const upTxt = up == null ? "no price target" : `sees ${up >= 0 ? "+" : ""}${up}% from here`;
    const own = r.held ? `<span class="rt-own held">YOU OWN</span>` : r.uni ? `<span class="rt-own uni">universe</span>` : "";
    const pt = r.pt ? `target ${esc(r.pt)} vs ${fmtUSD(r.price, 0)} ${sessionWord()}` : "";
    return `<div class="rt-row sign-${sign}">
      <div class="rt-head"><span class="rt-tk">${esc(r.ticker)}</span>${own}<span class="rt-date">${fmtDate(r.date)} · ${esc(r.firm || "")} ${esc((r.action || "").toLowerCase())}</span></div>
      <div class="rt-read">
        <span class="rt-stance s-${r.stance}">${STANCE_TXT[r.stance] || r.stance}</span>
        <span class="rt-up ${sign}">${upTxt}</span>
        ${pt ? `<span class="rt-ptline">${pt}</span>` : ""}
      </div>
      ${r.qarp ? `<div class="rt-ours"><span class="rt-ours-l">This site's own view:</span> ${verdictBadge(r.qarp)}</div>` : ""}
    </div>`;
  }).join("");
}

async function renderDailyTicker() {
  const el = document.getElementById("paper-ticker");
  if (!el || !(DATA.meta && DATA.meta.quote_proxy)) return;
  const syms = [{ l: "S&P 500", s: "SPY" }, { l: "Nasdaq", s: "QQQ" }, { l: "Dow", s: "DIA" }];
  const cards = await Promise.all(syms.map(async (ix) => {
    try {
      const q = realIndexQuote(ix.s, marketOpenNow() ? lastSessionDate() : dataSession()) || await fetchQuote(ix.s);
      if (!q || typeof q.dp !== "number") throw 0;
      const up = (q.d || 0) >= 0;
      return `<span class="pt-item"><b>${esc(ix.l)}</b> <span class="${up ? "pos" : "neg"}">${up ? "▲" : "▼"} ${Math.abs(q.dp).toFixed(2)}%</span></span>`;
    } catch (e) { return `<span class="pt-item"><b>${esc(ix.l)}</b> <span class="muted">—</span></span>`; }
  }));
  // Two-line as-of box (2026-08-12, user design): line 1 = the settled close the values
  // sit at; line 2 (smaller, with a session dot) = the live extended session, when fresh.
  const _eh = extLead();
  const asof = marketOpenNow() ? "" : `<span class="pt-item pt-asof">
    <span>as of ${fullDayName(DATA.meta.date)}'s close</span>
    ${_eh ? `<span class="pt-ext"><span class="ext-dot ${_eh.s}"></span>${extWord(_eh)} · quotes ${extClock(_eh)} ET</span>` : ""}</span>`;
  el.innerHTML = cards.join("") + asof;
}


/* ---------- live prices (Finnhub, browser-side) ---------- */
const LIVE_INTERVAL_MS = 60000;  // holdings refresh ~every 60s (≈17 calls/min)
const UNIVERSE_PUMP_MS = 2400;   // 1 universe name per 2.4s (≈25/min; was 1.2s but cycler+holdings
                                 // ≈67/min blew the 60/min Finnhub quota and starved the holdings
                                 // tick — 2026-07-27 stuck-"connecting" incident); rank order, so
                                 // the top names you're looking at go live first (~4min full pass)
// Live quotes go through our Cloudflare Worker (DATA.meta.quote_proxy) — it holds the
// Finnhub key server-side and caches/dedupes, so the key never reaches the browser.
const THROTTLE_MS = 45000;       // on a 429, pause all polling this long (free tier = 60 calls/min)
// Combined budget ≈ 17 + 12 = 29 calls/min — comfortable headroom under the free 60/min cap.
let liveTimer = null;
let uniTimer = null;
let uniQueue = [];
let uniIdx = 0;
let lastAccount = null;
let lastGoodTs = 0;
let lastGoodClock = "";
let throttleUntil = 0;           // when >now, we're backing off after a rate-limit (429)

function nyParts() {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", weekday: "short",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).formatToParts(new Date()).reduce((o, p) => ((o[p.type] = p.value), o), {});
}
function marketOpenNow() {
  const p = nyParts();
  if (p.weekday === "Sat" || p.weekday === "Sun") return false;
  // NYSE holiday (full close) — reuse the same set that rolls the "as of" date back. Without
  // this, a WEEKDAY holiday during market hours (e.g. Fri Jul 3 2026, observed Independence Day)
  // reads as "live". Compute today's ET date and check it against the holiday calendar.
  const etIso = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York",
    year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  if (NYSE_HOLIDAYS.has(etIso)) return false;
  let h = parseInt(p.hour, 10); if (h === 24) h = 0;
  const mins = h * 60 + parseInt(p.minute, 10);
  return mins >= 570 && mins < closeMins(etIso); // 9:30 .. 16:00 ET (13:00 on half-days, 2026-10-02)
}
// Session-flip repaint (2026-10-02 review). Labels that depend on the clock — the edition line, the
// "today" qualifiers, the KPI card's "Today · live" — were painted once and never followed the open,
// the close or the ET date roll in a tab left open (softRefresh stops at the close, and the closed
// branch of liveTick returns before any render). One repaint per flip; the first call only records.
let _phaseKey = null;
function sessionPhaseKey() { const c = etClock(); return c.iso + "|" + sessionPhase(c.iso, c.mins); }
function repaintOnSessionFlip() {
  const k = sessionPhaseKey();
  const flipped = _phaseKey !== null && _phaseKey !== k;
  _phaseKey = k;
  if (!flipped) return false;
  // 2026-11-03: the close is when an after-the-close report comes out; re-run the guard so a tab left open
  // stops showing that buy without waiting for the next build.
  try {
    const g0 = DATA && DATA.meta && DATA.meta.stale_guard, before = g0 ? (g0.held || []).length : 0;
    clientStaleGuard(DATA);
    const g1 = DATA && DATA.meta && DATA.meta.stale_guard;
    if (g1 && (g1.held || []).length !== before) { rerenderFromData(); return true; }
  } catch (e) { console.error("session-flip guard", e); }
  const asof = document.getElementById("asof-date");
  if (asof) asof.textContent = pricesAsOf();   // same statement as rerenderFromData (2026-11-06: the prices' session)
  renderPortfolio();                  // KPI card label
  if (dailyTimer) renderDaily();      // Daily tab open: folio line + sidebars + lead kicker
  return true;
}
function nyClock() {
  const p = nyParts(); let h = parseInt(p.hour, 10); if (h === 24) h = 0;
  const ap = h >= 12 ? "PM" : "AM"; const h12 = ((h + 11) % 12) + 1;
  return `${h12}:${p.minute}:${p.second} ${ap} ET`;
}
function setLivePill(state, text) {
  const pill = document.getElementById("live-pill");
  if (!pill) return;
  pill.hidden = false;
  pill.classList.remove("closed", "stale", "delayed");
  if (state === "closed") pill.classList.add("closed");
  if (state === "stale") pill.classList.add("stale");
  if (state === "delayed") pill.classList.add("delayed");
  document.getElementById("live-text").textContent = text;
}
async function fetchQuote(ticker) {
  const base = DATA.meta && DATA.meta.quote_proxy;
  ticker = TICKER_REAL[ticker] || ticker;
  const res = await fetch(`${base}/quote?symbol=${encodeURIComponent(ticker)}`, { cache: "no-store" });
  if (res.status === 429) { throttleUntil = Date.now() + THROTTLE_MS; throw new Error("429"); } // rate-limited -> back off
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json(); // { c, d, dp, h, l, o, pc, t }  (Worker passes Finnhub's shape through)
}
async function liveTick() {
  const key = DATA.meta && DATA.meta.quote_proxy;
  if (!key) return;
  repaintOnSessionFlip();   // must sit above the closed-market return, or the close/overnight flips are never seen
  if (!marketOpenNow()) {
    // extended-hours honesty (2026-08-11): when the payload carries a fresh pre/post quote,
    // the pill says which session the numbers are from instead of a bare "closed"
    // 2026-11-03 (owner: "it shows 7:54 when it is 8:54"): the pill used to print the FIRST holding's quote
    // time — a thin name's last pre-market trade (BSX, 7:54) while others were stamped 8:23. Use the NEWEST
    // extended-hours quote across the holdings and the universe, and say "as of" so it reads as a quote
    // time, not a clock. The quotes themselves come from the bake; the page does not refresh them live.
    let _e = null;
    for (const x of [].concat(DATA.portfolio || [], DATA.universe || [])) {
      if (x.ext && x.ext.t && Date.now() - x.ext.t * 1000 <= 90 * 60000 && (!_e || x.ext.t > _e.t)) _e = x.ext;
    }
    if (_e) {
      const _clk = new Date(_e.t * 1000).toLocaleTimeString("en-US",
        { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
      setLivePill("closed", `${_e.s === "pre" ? "Pre-market" : "After hours"} · quotes as of ${_clk} ET`);
    } else setLivePill("closed", "Market closed");
    return;
  }
  // Backing off after a 429 (throttleUntil was SET but never READ before 2026-07-27 —
  // the dead throttle let ticks keep burning quota mid-rate-limit, so the holdings
  // tick could stay starved forever, pinning the pill on "connecting…").
  if (Date.now() < throttleUntil) {
    if (lastGoodTs) setLivePill("live", `LIVE · ${lastGoodClock} · delayed`);
    return;
  }

  if (pulseFresh()) {
    // 2026-11-23: the 5-second feed already put this session's quotes on the holdings — repaint the table from
    // them. One source for the boxes, the KPI strip and the table, and no Finnhub calls spent on the holdings.
    lastGoodClock = nyClock();
    renderPortfolio();
    if (dailyTimer) FG.render();
    patchLivePrices();
    setLivePill("live", `LIVE · ${lastGoodClock}`);
    return;
  }

  let ok = 0, fail = 0;
  const _d0 = DATA;   // the payload these quotes are patched into (softRefresh can swap DATA mid-await)
  await Promise.all(DATA.portfolio.map(async (h) => {
    try {
      const q = await fetchQuote(h.ticker, key);
      if (q && typeof q.c === "number" && q.c > 0) {
        const u = DATA.universe.find((x) => x.ticker === h.ticker); // keep universe consistent (silent)
        const okDp = liveDayOk(h, q.dp) && liveDayOk(u, q.dp);     // corp-action day: keep the build's blank
        h.price = q.c;
        if (okDp) h.day_pct = +q.dp.toFixed(2);
        if (h.shares != null) {   // owner tier merged: full dollar recompute
          h.value = +(h.shares * q.c).toFixed(2);
          h.gain = +(h.value - h.cost).toFixed(2);
          h.gain_pct = +((h.gain / h.cost) * 100).toFixed(2);
        } else if (h.avg_cost) {  // locked: gain% still tracks live off the public avg cost
          h.gain_pct = +((q.c / h.avg_cost - 1) * 100).toFixed(2);
        }
        if (u) {
          u.price = q.c; if (okDp) u.day_pct = +q.dp.toFixed(2);
          if (u.mom) patchGateCells(h.ticker, u);   // gate re-evaluates on the live price
        }
        // Chart Room open on this holding: the SAME quote feeds the live candle, so the
        // Desk Plan / Trader's Read / RSI re-price each tick at zero extra quota
        // (2026-08-10 reactivity fix — the chart's own fetch used to lose the 429 race).
        if (CR.timer && CR.tkr === h.ticker) crApplyQuote(q);
        ok++;
      } else fail++;
    } catch (e) { fail++; }
  }));

  // the funds ride the same live feed as the stocks — a blank fund row heals on the next tick
  await Promise.all(fundRows().map(async (r) => {
    try {
      const q = await fetchQuote(r.ticker, key);
      if (q && typeof q.c === "number" && q.c > 0) {
        r.price = q.c; r.price_asof = null;
        if (typeof q.dp === "number") r.day_pct = +q.dp.toFixed(2);
        repriceFund(r);
      }
    } catch (e) { /* keep the last good fund quote */ }
  }));

  if (ok > 0) {
    // 2026-10-02 (review): live quotes are on the holdings — set BEFORE the render so the KPI card reads
    // "Today · live" on this very tick. Not when a new payload was swapped in while the quotes were in
    // flight: they patched the OLD rows, and the rows now on screen are baked until the next tick.
    if (DATA === _d0) holdingsLiveDay = lastSessionDate();
    // the tick's time is set BEFORE the renders too (2026-10-04 review): the Radar's stamp reads it in FG.render below
    lastGoodTs = Date.now();
    lastGoodClock = nyClock();
    if (privUnlocked()) {   // dollar totals only exist on the owner tier
      retotalAccount();
      flashAccount(DATA.meta.portfolio_totals.account);
    }
    renderPortfolio();      // re-renders the KPI strip (inside this panel) + donut + table
    if (dailyTimer) FG.render();   // front page open: the Map and the Radar follow the live prices
    patchLivePrices();      // reflect holdings' live price/day in the Universe + Overview tabs
    setLivePill("live", `LIVE · ${lastGoodClock}`);
  } else if (lastGoodTs) {
    // Couldn't refresh this tick — just keep showing the last good time. The timestamp is
    // the honesty signal (it stops advancing if data stalls). Only after a long gap add a
    // quiet "· delayed"; NEVER flip to an alarming "Reconnecting" state.
    const stale = Date.now() - lastGoodTs > 300000; // 5 min
    setLivePill("live", `LIVE · ${lastGoodClock}${stale ? " · delayed" : ""}`);
  } else {
    setLivePill("live", "LIVE · connecting…");
  }
}
// Corporate-action guard for LIVE quotes (2026-10-02 review). The build blanks the day move of a name
// whose price reset 35%+ in one session (spin-off / split / collapse: the quote's change is measured
// against the pre-event close). The live feed put that bogus move straight back — Day cell, bright-red
// row, top of Decliners and, for a held name, the book's day move. Same rule as the build: a row that
// carries corp_action keeps its blank while the quote's move is -35% or worse.
const liveDayOk = (row, dp) => typeof dp === "number" && !(row && row.corp_action && dp <= -35);
function patchTickerCells(ticker, price, dp) {
  // Update a single ticker's price/day cells in the Universe table + Overview list,
  // in place (no re-render → sort/scroll/filter preserved).
  document.querySelectorAll(
    `#u-table tr[data-ticker="${ticker}"] .cell-px, #top-names tr[data-ticker="${ticker}"] .cell-px`
  ).forEach((el) => { el.textContent = fmtUSD(price, 2); });
  // The open call "marks to current price" — keep it on the SAME price as the cell beside it
  // (2026-10-02 review: it stayed at the render-time price until the next full re-render).
  // #p-table needs nothing: renderPortfolio() rebuilds it every tick.
  const oc = callsFor(ticker).find((c) => c.open);
  if (oc && oc.start_price && price > 0) {
    const r = (price / oc.start_price - 1) * 100;
    document.querySelectorAll(`#u-table tr[data-ticker="${ticker}"] .call-line.open b`).forEach((el) => {
      el.textContent = fmtPct(r, 1);
      el.className = signClass(r);
    });
  }
  if (typeof dp === "number") {
    document.querySelectorAll(`#u-table tr[data-ticker="${ticker}"] .cell-day`).forEach((el) => {
      el.textContent = fmtPct(dp);
      el.className = "cell-day " + signClass(dp);
    });
    // The row's big-move colour must follow the SAME number the cell now shows (2026-10-02:
    // a row stayed red from the bake's day move while the live cell read +2.4%).
    const u = (DATA.universe || []).find((x) => x.ticker === ticker) || { ticker };
    const live = Object.assign({}, u, { day_pct: dp });
    document.querySelectorAll(`#u-table tr[data-ticker="${ticker}"]`).forEach((tr) => {
      tr.classList.remove("mv1-up", "mv1-dn", "mv2-up", "mv2-dn");
      const cls = moveRowCls(live);
      if (cls) { tr.classList.add(cls); tr.setAttribute("title", moveRowWhy(live)); }   // raw text: setAttribute does not parse HTML
      else tr.removeAttribute("title");
    });
  }
}
function patchLivePrices() {
  // reflect each holding's live price/day in the Universe + Overview tabs
  DATA.portfolio.forEach((h) => patchTickerCells(h.ticker, h.price, h.day_pct));
}
function universeTick() {
  // Cycler: quote ONE non-held universe name per pump, patch its cells. A rate-limited name
  // just fails silently and we move on next pump — no global pause, so updates keep flowing.
  if (!(DATA.meta && DATA.meta.quote_proxy) || !uniQueue.length) return;
  if (!marketOpenNow()) return; // pill state is owned by the holdings tick
  if (Date.now() < throttleUntil) return; // honor the 429 backoff — holdings tick gets the quota first
  const ticker = uniQueue[uniIdx % uniQueue.length];
  uniIdx++;
  fetchQuote(ticker, DATA.meta.quote_proxy).then((q) => {
    if (q && typeof q.c === "number" && q.c > 0) {
      const u = DATA.universe.find((x) => x.ticker === ticker);
      const okDp = liveDayOk(u, q.dp);          // corp-action day: keep the build's blank (2026-10-02)
      if (u) {
        u.price = q.c; if (okDp) u.day_pct = +q.dp.toFixed(2);
        if (u.mom) patchGateCells(ticker, u);   // live gate re-check on every sweep
      }
      patchTickerCells(ticker, q.c, okDp ? q.dp : null);
      lastGoodTs = Date.now();
    }
  }).catch(() => {});
}

function flashAccount(account) {
  if (lastAccount != null && account !== lastAccount) {
    const el = document.querySelector("#kpis .kpi .value");
    if (el) { el.classList.remove("flash-up", "flash-down"); void el.offsetWidth;
      el.classList.add(account > lastAccount ? "flash-up" : "flash-down"); }
  }
  lastAccount = account;
}
function startLive() {
  if (liveTimer) clearInterval(liveTimer);
  pauseUniverseCycler();
  if (!(DATA.meta && DATA.meta.quote_proxy)) return; // no proxy -> stay on daily snapshot
  lastAccount = DATA.meta.portfolio_totals.account;
  // Holdings poll every 60s; the universe cycler streams the rest one-by-one (runs only while
  // the Shariah-Compliant tab is open). On a rate-limit, individual fetches just skip — the
  // pill never alarms — so live updates keep flowing as fast as the free key allows.
  const held = new Set(DATA.portfolio.map((h) => h.ticker));
  uniQueue = DATA.universe.map((x) => x.ticker).filter((t) => !held.has(t));
  uniIdx = 0;
  liveTick();
  liveTimer = setInterval(liveTick, LIVE_INTERVAL_MS);
  startPulse();
  startExtPolling();
}
/* ---------- live pre-market / after-hours quotes (2026-11-10) ----------
   Owner: the Pre-Mkt / After Hrs column "is not showing". It only ever had the extended quotes a bake captured, hidden
   once 90 minutes old, and since the clocks changed the morning bake runs before pre-market trading starts. The page
   now asks the quote Worker's /ext endpoint itself while the US market is in its pre-market (4:00-9:30 ET) or
   after-hours (close-8:00 pm ET) session: every holding and every stock in the list, about every two minutes. Each answer is written to the row's `ext`, which the existing column, chips and pill read. */
const EXT_POLL_MS = 120000, EXT_GAP_MS = 350, EXT_CHUNK = 170;
let extTimer = null, extBusy = false, extBackoffUntil = 0;
function extSessionNow() {
  const c = etClock();
  if (isClosedDay(new Date(c.iso + "T12:00:00"))) return null;
  if (c.mins >= 240 && c.mins < 570) return "pre";
  const cl = closeMins(c.iso);
  return c.mins >= cl && c.mins < 1200 ? "post" : null;
}
async function extPoll() {
  const base = DATA && DATA.meta && DATA.meta.quote_proxy;
  if (!base || extBusy || document.hidden || Date.now() < extBackoffUntil || !extSessionNow()) return;
  extBusy = true;
  try {
    const rows = {};
    [].concat(DATA.portfolio || [], DATA.universe || []).forEach((x) => { (rows[x.ticker] = rows[x.ticker] || []).push(x); });
    const held = (DATA.portfolio || []).map((x) => x.ticker);
    // 2026-11-10b (owner: "pre mkt only shows for a handful of stocks -- and the universe -- literally none"): every
    // holding AND every stock in the list, in bulk: /extall answers ~170 names per call, so the whole list is 4 calls.
    const all = [...new Set(held.concat((DATA.universe || []).map((x) => x.ticker)))].filter(Boolean);
    let changed = false, bulk = true;
    const take = (t, q) => {
      if (q && (q.s === "pre" || q.s === "post") && typeof q.p === "number" && q.t) {
        (rows[t] || []).forEach((x) => { x.ext = { s: q.s, p: q.p, dp: q.dp, t: q.t }; });
        return true;
      }
      return false;
    };
    for (let i = 0; i < all.length && bulk; i += EXT_CHUNK) {
      try {
        const r = await fetch(`${base}/extall?symbols=${encodeURIComponent(all.slice(i, i + EXT_CHUNK).join(","))}`, { cache: "no-store" });
        if (r.status === 429 || r.status >= 500) { extBackoffUntil = Date.now() + 5 * 60000; break; }   // the source is refusing: rest 5 min
        const j = await r.json();
        if (!j || !j.q) { bulk = false; break; }           // an older Worker without /extall: fall back below
        let got = false;
        Object.keys(j.q).forEach((t) => { if (take(t, j.q[t])) got = true; });
        if (got && i === 0) { try { renderPortfolioTable(); } catch (e) { /* not on screen */ } }   // holdings ride the first call
        changed = changed || got;
      } catch (e) { /* one chunk failing never stops the rest */ }
    }
    if (!bulk) {                                           // older Worker: holdings one at a time
      for (const t of held) {
        try {
          const r = await fetch(`${base}/ext?symbol=${encodeURIComponent(t)}`, { cache: "no-store" });
          if (r.status === 429 || r.status >= 500) { extBackoffUntil = Date.now() + 5 * 60000; break; }
          if (take(t, await r.json())) changed = true;
        } catch (e) { /* skip this name */ }
        await new Promise((res) => setTimeout(res, EXT_GAP_MS));
      }
    }
    if (changed) {
      try { renderPortfolioTable(); } catch (e) { /* portfolio not on screen */ }
      try { renderUniverseTable(); } catch (e) { /* table not on screen */ }   // always: the tab may be opened later
    }
  } finally { extBusy = false; }
}
function startExtPolling() {
  if (!extTimer) extTimer = setInterval(extPoll, EXT_POLL_MS);
  setTimeout(extPoll, 300);
}
function pauseUniverseCycler() { if (uniTimer) { clearInterval(uniTimer); uniTimer = null; } }
function resumeUniverseCycler() {
  if (!uniTimer && DATA && DATA.meta && DATA.meta.quote_proxy && uniQueue.length) {
    uniTimer = setInterval(universeTick, UNIVERSE_PUMP_MS);
  }
}

/* ---------- Stay Informed: market snapshot + news ---------- */
const INDEXES = [
  { label: "S&P 500", sub: "via SPY", sym: "SPY" },
  { label: "Nasdaq 100", sub: "via QQQ", sym: "QQQ" },
];
const NEWS_FILTERS = [
  { name: "Top Stories", cat: "general" },
  { name: "Technology", sym: "MSFT" },
  { name: "Semiconductors", sym: "NVDA" },
  { name: "Healthcare", sym: "LLY" },
  { name: "Financials", sym: "JPM" },
  { name: "Energy", sym: "XOM" },
  { name: "Consumer", sym: "AMZN" },
  { name: "Industrials", sym: "CAT" },
];
let newsFilter = "Top Stories";
let newsSort = "latest";   // "latest" (chronological) | "relevance" (embedding score)
let informedTimer = null;
let informedLoaded = false;

// external/news content is DATA — always escape it before inserting as HTML
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function safeUrl(u) { return /^https?:\/\//i.test(u || "") ? u : "#"; }
function relTime(sec) {
  const diff = Math.max(0, Date.now() / 1000 - sec);
  if (diff < 3600) return Math.max(1, Math.floor(diff / 60)) + "m ago";
  if (diff < 86400) return Math.floor(diff / 3600) + "h ago";
  return Math.floor(diff / 86400) + "d ago";
}

function asOfLabel(tsSec) {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(tsSec * 1000)) + " ET";
  } catch (e) { return ""; }
}
const lastIdxQuote = {};   // sym -> last good quote; a rate-limited refresh must never blank a card
async function renderIndexes() {
  const key = DATA.meta && DATA.meta.quote_proxy;
  const row = document.getElementById("idx-row");
  if (!row) return;
  if (!key) { row.innerHTML = `<div class="idx-card"><span class="muted">Live market data needs the API key.</span></div>`; return; }
  let latestT = 0;
  // 2026-07-28 (user saw an empty S&P card + a day-old stamp): honor the 429 backoff like the
  // other loops, and on any fetch failure fall back to the last good quote — the honest "as of"
  // stamp below (driven by q.t) is what signals staleness, never a blank card.
  // 2026-08-04 (user: "always not working"): the two index fetches starve behind the holdings
  // burst on the shared 60/min key, so a fresh session could sit on "—" forever. Seed the
  // fallback from the BUILD-TIME quote baked into the payload (meta.index_quotes) — the as-of
  // stamp stays honest; a live fetch overwrites the bake the moment one gets through.
  const baked = (DATA.meta && DATA.meta.index_quotes) || {};
  for (const ix of INDEXES) {
    if (!lastIdxQuote[ix.sym] && baked[ix.sym] && baked[ix.sym].c) {
      lastIdxQuote[ix.sym] = Object.assign({ _baked: true }, baked[ix.sym]);
    }
  }
  const throttled = Date.now() < throttleUntil;
  const cards = await Promise.all(INDEXES.map(async (ix) => {
    let q = null;
    if (!throttled) {
      try {
        q = await fetchQuote(ix.sym, key);
        if (!q || typeof q.c !== "number" || !q.c) q = null;
        else lastIdxQuote[ix.sym] = q;
      } catch (e) { q = null; }
    }
    if (!q) q = lastIdxQuote[ix.sym] || null;
    const ri = realIndexQuote(ix.sym, marketOpenNow() ? lastSessionDate() : dataSession());
    if (ri) {
      if (ri.t && ri.t > latestT) latestT = ri.t;
      const upR = (ri.d || 0) >= 0;
      return `<div class="idx-card ${upR ? "up" : "down"}">
      <div class="idx-name">${esc(REAL_IX[ix.sym].name)}</div>
      <div class="idx-pct ${upR ? "pos" : "neg"}">${upR ? "▲" : "▼"} ${Math.abs(ri.dp).toFixed(2)}%</div>
      <div class="idx-price">${fmtNum(ri.c, 2)} <span class="${upR ? "pos" : "neg"}">${ri.d >= 0 ? "+" : "−"}${fmtNum(Math.abs(ri.d), 2)}</span></div>
    </div>`;
    }
    if (!q) return `<div class="idx-card"><div class="idx-top"><span class="idx-name">${esc(ix.label)}</span></div><div class="idx-level muted">—</div></div>`;
    if (q.t && q.t > latestT) latestT = q.t;
    const up = (q.d || 0) >= 0;
    return `<div class="idx-card ${up ? "up" : "down"}">
      <div class="idx-name">${esc(ix.label)} <span class="idx-tick">· ${esc(ix.sym)} ETF</span></div>
      <div class="idx-pct ${up ? "pos" : "neg"}">${up ? "▲" : "▼"} ${Math.abs(q.dp).toFixed(2)}%</div>
      <div class="idx-price">$${fmtNum(q.c, 2)} <span class="${up ? "pos" : "neg"}">${q.d >= 0 ? "+" : "−"}$${fmtNum(Math.abs(q.d), 2)}</span></div>
    </div>`;
  }));
  row.innerHTML = cards.join("");
  const asof = document.getElementById("idx-asof");
  if (asof) asof.textContent = latestT ? "as of " + asOfLabel(latestT) : "";
  // One retry per cycle: the 60s holdings burst usually empties the minute's quota right
  // before this runs — a lone re-attempt a few seconds later routinely sneaks through.
  // 2026-08-04: time the retry to land AFTER the 429 backoff expires (the old fixed 4.5s
  // fired mid-throttle and wasted itself), and keep retrying while a card is missing or
  // still showing the build-time bake.
  if (INDEXES.some((ix) => !lastIdxQuote[ix.sym] || lastIdxQuote[ix.sym]._baked) && !renderIndexes._retry) {
    renderIndexes._retry = true;
    const wait = Math.max(4500, (throttleUntil || 0) - Date.now() + 1500);
    setTimeout(async () => { await renderIndexes(); renderIndexes._retry = false; }, wait);
  }
}

function renderNewsFilters() {
  const el = document.getElementById("news-filters");
  if (!el) return;
  el.innerHTML = NEWS_FILTERS.map((f, i) => {
    const chip = `<button class="news-chip ${f.name === newsFilter ? "active" : ""}" type="button" data-news="${esc(f.name)}">${esc(f.name)}</button>`;
    // divider after the overall feed, before the sector chips
    const div = (f.cat && NEWS_FILTERS[i + 1] && !NEWS_FILTERS[i + 1].cat) ? `<span class="news-div"></span>` : "";
    return chip + div;
  }).join("");
  el.querySelectorAll(".news-chip").forEach((c) =>
    c.addEventListener("click", () => loadNews(c.dataset.news)));
}

// stories WITH a real photo -> image card
function photoCardHtml(it) {
  const url = safeUrl(it.url), img = safeUrl(it.image);
  return `<a class="news-card" href="${esc(url)}" target="_blank" rel="noopener noreferrer">
    <div class="news-card-media"><img class="news-cover" src="${esc(img)}" alt="" loading="lazy" onerror="this.style.display='none'"></div>
    <div class="news-card-body">
      <div class="news-card-title">${esc(it.headline)}</div>
      <div class="news-card-foot"><span class="news-foot-l">${it._tk ? `<span class="news-tk">${esc(it._tk)}</span>` : ""}<span class="news-src">${esc(it.source || "—")}</span></span><span class="news-time">${relTime(it.datetime)}</span></div>
    </div>
  </a>`;
}
// stories WITHOUT a photo -> slim headline row (agency name + time, no image box)
function newsRowHtml(it) {
  const url = safeUrl(it.url);
  const lead = it._tk ? `<span class="news-tk">${esc(it._tk)}</span>` : `<span class="news-row-dot${it._relHi ? " hi" : ""}"></span>`;
  return `<a class="news-row" href="${esc(url)}" target="_blank" rel="noopener noreferrer">
    ${lead}
    <span class="news-row-title">${esc(it.headline)}</span>
    <span class="news-row-right"><span class="news-src">${esc(it.source || "—")}</span><span class="news-time">${relTime(it.datetime)}</span></span>
  </a>`;
}
// Only surface news from trusted, freely-accessible financial sources — no paywalls / sign-up walls
// (Bloomberg, WSJ, FT, Barron's, Seeking Alpha are excluded; they gate articles behind a login).
// Two checks because Finnhub gives DIRECT urls for general news but finnhub.io REDIRECTS for
// company news (real publisher only in the `source` field) — so we match domain OR source name.
const TRUSTED_NEWS_DOMAINS = [
  "reuters.com", "apnews.com", "cnbc.com", "yahoo.com", "marketwatch.com", "fool.com",
  "investing.com", "benzinga.com", "forbes.com", "nasdaq.com", "zacks.com", "kiplinger.com",
  "thestreet.com", "barchart.com", "prnewswire.com", "globenewswire.com", "businesswire.com",
];
const TRUSTED_NEWS_SOURCES = [
  "reuters", "associated press", "cnbc", "yahoo", "marketwatch", "motley fool", "fool",
  "investing.com", "benzinga", "forbes", "nasdaq", "zacks", "kiplinger", "thestreet",
  "barchart", "chartmill", "pr newswire", "prnewswire", "globenewswire", "business wire", "businesswire",
];
function newsDomain(u) {
  try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch (e) { return ""; }
}
function isTrustedSource(it) {
  const d = newsDomain(it.url);
  if (TRUSTED_NEWS_DOMAINS.some((t) => d === t || d.endsWith("." + t))) return true;
  const s = (it.source || "").toLowerCase();
  return TRUSTED_NEWS_SOURCES.some((t) => s.includes(t));
}

// RELEVANCE gate for the broad "general" feed (it mixes in lifestyle/culture stories that have
// nothing to do with markets). Keep ONLY items that carry a real market/finance/economics signal,
// and hard-drop a few unambiguous non-finance topics. Company-news (per-ticker) skips this — it's
// already relevant by definition.
const NEWS_OFFTOPIC = /\b(romance novel|gay romance|love stor|horoscope|astrology|zodiac|recipe|celebrity|kardashian|royal wedding|dating app|skincare|makeup|fashion week|red carpet|box office|gift guide)\b/i;
const NEWS_FINANCE = /(\bstocks?\b|\bshares?\b|\bmarket|nasdaq|dow jones|s&p|\bindex(es)?\b|earnings|revenue|profit|guidance|dividend|\bipo\b|merger|acquisition|buyout|federal reserve|\bfed\b|interest rate|rate (cut|hike)|inflation|\bcpi\b|\bppi\b|\bgdp\b|jobs report|payrolls?|unemployment|tariff|crude|oil price|\bbond|\byield|treasury|\bdollar\b|\bcrypto|bitcoin|analyst|upgrade|downgrade|price target|quarterly|sec filing|buyback|layoffs?|valuation|hedge fund|\betf\b|wall street|econom(y|ic|ics)|recession|stimulus|deficit|billion|trillion|\$[0-9][0-9.,]* ?(million|bn\b|m\b)|\b[0-9]+%)/i;
// 2026-12-21: careers and lifestyle pieces were passing as finance ("The mail carrier earning $44K a year who wants
// to be a TikTok star" matched "$4"; "feel weird about a friend's big work win" matched "shares" in "expert shares
// her advice"). Three changes: a bare dollar figure no longer counts (only millions and up), "shares" used as a verb
// does not count, and the publishers' careers, lifestyle and shopping sections are dropped by their link.
const NEWS_OFFTOPIC_URL = /cnbc\.com\/(make-it|select)\/|\/(lifestyle|personal-finance\/careers|careers|travel|style|entertainment|sports|wellness|horoscopes?)\//i;
const NEWS_SHARES_VERB = /\bshares? (her|his|their|its|the|a|an|how|why|what|some|one|\d+) (best |top )?(advice|tips?|story|stories|secrets?|thoughts?|lessons?|habits?|ways?|rules?|routine)/gi;
function isMarketRelevant(it) {
  if (NEWS_OFFTOPIC_URL.test(it.url || "")) return false;
  const t = ((it.headline || "") + " " + (it.summary || "")).toLowerCase().replace(NEWS_SHARES_VERB, " ");
  if (NEWS_OFFTOPIC.test(t)) return false;
  return NEWS_FINANCE.test(t);
}

// split items into photo cards + headline rows (shared by Stay Informed and Portfolio news)
function renderNewsFeed(container, items, emptyLabel, sortBy) {
  items = items.filter((it) => it && it.headline && it.url && isTrustedSource(it));
  if (!items.length) { container.innerHTML = `<p class="muted">${esc(emptyLabel || "No recent headlines.")}</p>`; return; }
  // mark the top tercile of scored stories so the embedding relevance is visible at a glance
  const scored = items.map((it) => it._rel).filter((r) => typeof r === "number").sort((x, y) => y - x);
  const relHi = scored.length >= 4 ? scored[Math.floor(scored.length / 3)] : Infinity;
  items.forEach((it) => { it._relHi = typeof it._rel === "number" && it._rel >= relHi; });
  if (sortBy === "relevance") {   // ranked list: most-relevant first, no photo-cards-on-top split
    container.innerHTML = `<div class="news-rows">${items.map(newsRowHtml).join("")}</div>`;
    return;
  }
  const freq = {};
  items.forEach((it) => { const im = safeUrl(it.image); if (im !== "#") freq[im] = (freq[im] || 0) + 1; });
  const isRealPhoto = (it) => { const im = safeUrl(it.image); return im !== "#" && !/logo/i.test(im) && (freq[im] || 0) <= 2; };
  const photos = items.filter(isRealPhoto);
  const rows = items.filter((it) => !isRealPhoto(it));
  container.innerHTML =
    (photos.length ? `<div class="news-grid">${photos.map(photoCardHtml).join("")}</div>` : "") +
    (rows.length ? `<div class="news-rows">${rows.map(newsRowHtml).join("")}</div>` : "");
}

async function loadNews(filterName) {
  newsFilter = filterName || newsFilter;
  renderNewsFilters();
  renderNewsSort();
  const list = document.getElementById("news-list");
  if (!list) return;
  list.innerHTML = `<p class="news-loading">Loading headlines…</p>`;
  const f = NEWS_FILTERS.find((x) => x.name === newsFilter) || NEWS_FILTERS[0];

  // BACKBONE: Benzinga is finance-only and server-baked — no key, never blanks the feed.
  const bz = f.sym ? bzFeed({ tickers: new Set([f.sym]) }) : bzFeed({}).slice(0, 50);

  // BREADTH (best-effort): Finnhub adds Reuters/AP/etc. General/sector feeds are relevance-gated;
  // company-news is already on-ticker. A Finnhub failure must NOT hide the Benzinga backbone.
  let items = [];
  const key = DATA.meta && DATA.meta.finnhub_key;
  if (key) {
    let url;
    if (f.cat) url = `https://finnhub.io/api/v1/news?category=${f.cat}&token=${key}`;
    else {
      const now = new Date(), to = now.toISOString().slice(0, 10);
      const from = new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10);
      url = `https://finnhub.io/api/v1/company-news?symbol=${f.sym}&from=${from}&to=${to}&token=${key}`;
    }
    try {
      const raw = await fetch(url, { cache: "no-store" }).then((r) => r.json());
      if (Array.isArray(raw)) {
        items = raw.filter((it) => it && it.headline && it.url);
        if (f.cat) items = items.filter(isMarketRelevant);   // drop the general feed's lifestyle noise
        items = items.slice(0, 30);
      }
    } catch (e) { /* keep the Benzinga backbone */ }
  }
  renderNewsFeed(list, mergeNews(bz, items, newsSort), `No recent headlines for ${newsFilter}.`, newsSort);
}

function enterInformed() {
  if (!informedLoaded) { renderNewsFilters(); loadNews("Top Stories"); informedLoaded = true; }
  renderIndexes();
  if (informedTimer) clearInterval(informedTimer);
  informedTimer = setInterval(renderIndexes, 65000); // 65s: deliberately de-synced from the 60s holdings burst
}
function leaveInformed() {
  if (informedTimer) { clearInterval(informedTimer); informedTimer = null; }
}
function initInformed() {
  renderNewsFilters();
  const rb = document.getElementById("news-refresh");
  if (rb) rb.addEventListener("click", () => { renderIndexes(); loadNews(newsFilter); });
  document.querySelectorAll("#i-subtabs .subtab").forEach((b) =>
    b.addEventListener("click", () => {
      document.querySelectorAll("#i-subtabs .subtab").forEach((x) => x.classList.remove("active"));
      document.querySelectorAll("#tab-informed .isub").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      document.getElementById("isub-" + b.dataset.isub).classList.add("active");
      if (b.dataset.isub === "ratings") renderRatings();
    }));
}

/* ---------- Portfolio sub-tabs: News + Key Dates ---------- */
let pNewsLoaded = false, pDatesLoaded = false;

async function loadPortfolioNews() {
  const key = DATA.meta && DATA.meta.finnhub_key;   // company-news calls Finnhub directly
  const list = document.getElementById("pnews-list");
  if (!list) return;
  if (!key) { list.innerHTML = `<p class="muted">Live news needs the API key.</p>`; return; }
  list.innerHTML = `<p class="news-loading">Loading Jaleel's holdings' news…</p>`;
  const now = new Date();
  const to = now.toISOString().slice(0, 10);
  const from = new Date(now.getTime() - 10 * 86400000).toISOString().slice(0, 10);
  const results = await Promise.all(DATA.portfolio.map(async (h) => {
    try {
      const res = await fetch(`https://finnhub.io/api/v1/company-news?symbol=${h.ticker}&from=${from}&to=${to}&token=${key}`, { cache: "no-store" });
      const arr = await res.json();
      return Array.isArray(arr) ? arr.slice(0, 4).map((it) => ({ ...it, _tk: h.ticker })) : [];
    } catch (e) { return []; }
  }));
  const seen = new Set();
  let merged = results.flat().filter((it) => { if (!it || !it.url || seen.has(it.url)) return false; seen.add(it.url); return true; });
  // multi-source: blend in Benzinga items tagged to a holding
  const bz = bzFeed({ tickers: new Set(DATA.portfolio.map((h) => h.ticker)) });
  merged = mergeNews(merged, bz);
  renderNewsFeed(list, merged.slice(0, 48), "No recent news for Jaleel's holdings.");
}

function pDateRowHtml(e) {
  const d = new Date(e.date + "T12:00:00");
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
  const daysOut = daysToDate(e.date);
  const hour = e.hour === "bmo" ? "before open" : e.hour === "amc" ? "after close" : "";
  return `<div class="date-row">
    <div class="date-when"><span class="date-day">${mon} ${d.getDate()}</span><span class="date-wd">${wd}${daysOut >= 0 ? ` · ${daysOut}d` : ""}</span></div>
    <div class="date-main"><span class="news-tk">${esc(e.tk)}</span> <span class="date-label">Earnings${hour ? ` · ${hour}` : ""}</span></div>
    ${e.epsEst != null ? `<span class="date-extra">est. EPS ${fmtNum(e.epsEst, 2)}</span>` : ""}
  </div>`;
}

async function loadPortfolioDates() {
  const el = document.getElementById("pdates-list");
  if (!el) return;
  el.innerHTML = `<p class="news-loading">Loading earnings dates…</p>`;
  const now = new Date();
  const from = now.toISOString().slice(0, 10);
  const to = new Date(now.getTime() + 130 * 86400000).toISOString().slice(0, 10);
  // PRIMARY: the server-computed map (Benzinga ∪ Finnhub, refreshed every signals run) —
  // the old all-at-once browser fetch tripped rate limits (silent gaps) and took Finnhub's
  // first row instead of the NEAREST date (wrong quarter when two were in the window).
  const srv = (typeof SIGNALS !== "undefined" && SIGNALS && SIGNALS.earnings_next) || {};
  // Estimates Desk enrichment (2026-08-07): the dormant hour/est-EPS row slots
  // light up for names the desk covers (payload-carried, no extra fetches)
  const edm = {};
  ((DATA.estimates && DATA.estimates.docket) || []).forEach((x) => { edm[x.tk] = x; });
  const events = [];
  const missing = [];
  for (const h of (DATA.portfolio || [])) {
    const d = srv[h.ticker];
    const x = edm[h.ticker];
    if (d && d >= from) events.push({ tk: h.ticker, date: d, src: "srv",
      hour: x && x.print_date === d ? x.hour : undefined,
      epsEst: x && x.print_date === d && x.eps ? x.eps.avg : undefined });
    else missing.push(h.ticker);
  }
  // FALLBACK: live Finnhub for names the server map lacks — SEQUENTIAL + paced (no burst),
  // and always the MINIMUM future date, never [0]
  const key = DATA.meta && DATA.meta.finnhub_key;
  if (key) {
    for (const tk of missing) {
      try {
        const res = await fetch(`https://finnhub.io/api/v1/calendar/earnings?from=${from}&to=${to}&symbol=${tk}&token=${key}`, { cache: "no-store" });
        const j = await res.json();
        const ds = (j.earningsCalendar || []).map((e) => e.date).filter((d) => d && d >= from).sort();
        if (ds.length) events.push({ tk, date: ds[0], src: "live" });
        await new Promise((r) => setTimeout(r, 250));
      } catch (e) { /* leave missing */ }
    }
  }
  events.sort((a, b) => a.date.localeCompare(b.date));
  const still = (DATA.portfolio || []).map((h) => h.ticker).filter((t) => !events.some((e) => e.tk === t));
  el.innerHTML = events.length
    ? `<div class="dates-card"><h4 class="dates-h">Upcoming earnings</h4><div class="dates-rows">${events.map(pDateRowHtml).join("")}</div>
       ${still.length ? `<p class="muted" style="font-size:11.5px;margin:8px 0 0">No confirmed date yet: ${still.join(", ")} (calendars fill in as companies announce).</p>` : ""}</div>`
    : `<p class="muted">No upcoming earnings dates found.</p>`;
}

function initPortfolioSubtabs() {
  document.querySelectorAll("#p-subtabs .subtab").forEach((b) =>
    b.addEventListener("click", () => {
      document.querySelectorAll("#p-subtabs .subtab").forEach((x) => x.classList.remove("active"));
      document.querySelectorAll("#tab-portfolio .psub").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      document.getElementById("psub-" + b.dataset.psub).classList.add("active");
      if (b.dataset.psub === "signals") { renderCalls(); renderSignals(); renderDesk(); renderAdditions(); }
      if (b.dataset.psub === "briefing") renderBriefing();
      if (b.dataset.psub === "earnings") renderEarnings();
      if (b.dataset.psub === "news" && !pNewsLoaded) { pNewsLoaded = true; loadPortfolioNews(); }
      if (b.dataset.psub === "dates") loadPortfolioDates();
    }));
}

/* ---------- Zakat, integrated into the Portfolio (user pref 2026-07-27: no separate
   tab, no per-holding list — just the numbers, where the money is shown).
   Book: Zoya-style per-holding age — held <12mo = 100% of market value zakatable,
   >=12mo = 30% liquid-assets proxy. Ages come from the desk's earliest record of the
   name (can only UNDERSTATE true age -> stricter 100% -> the safe direction); unknown
   = 100%. Cash is fully zakatable. Realized: 2.5% of net realized gains (all closed
   trades so far are <12mo holds). Scholars differ on method — the Method note in the
   old subtab was retired with it; the user owns the ruling, we own the arithmetic. */
const ZAKAT_RATE = 0.025, ZAKAT_PROXY = 0.30, ZAKAT_LT_DAYS = 365;
function zakatAcquired(ticker) {
  let first = null;
  (DATA.calls || []).forEach((c) => {
    if (c.ticker === ticker && c.start_date && (!first || c.start_date < first)) first = c.start_date;
  });
  return first;
}
function zakatHeldDays(ticker) {
  const d = zakatAcquired(ticker);
  return d ? Math.floor((Date.now() - new Date(d + "T00:00:00Z")) / 86400000) : null;
}
function zakatOnBook() {
  if (!privUnlocked()) return null;   // computed purely from owner-tier values
  const cash = (DATA.meta.portfolio_totals && DATA.meta.portfolio_totals.cash) || 0;
  const base = DATA.portfolio.reduce((s, h) => {
    const days = zakatHeldDays(h.ticker);
    const f = (days !== null && days >= ZAKAT_LT_DAYS) ? ZAKAT_PROXY : 1;
    return s + (h.value || 0) * f;
  }, 0) + cash;
  return base * ZAKAT_RATE;
}

// Secondary views shown ONLY under S&P 500: Universe table vs Track Record scorecard.
function setSpView(view) {
  document.querySelectorAll("#sp-views .subtab").forEach((x) =>
    x.classList.toggle("active", x.dataset.spview === view));
  document.getElementById("usub-universe").classList.toggle("active", view === "universe");
  document.getElementById("usub-record").classList.toggle("active", view === "record");
  document.getElementById("usub-filings").classList.toggle("active", view === "filings");
  if (view === "record") {
    renderScorecard();
    pauseUniverseCycler();
  } else if (view === "filings") {
    renderFilings();
    pauseUniverseCycler();
  } else {
    renderVerdictSummary(); renderDeskDiscipline();
    renderUniverseControls();
    renderUniverseTable();
    resumeUniverseCycler();
  }
}

/* ---------- Filings: latest SEC-filed quarter for every scored name ---------- */
// The build can only link the accession DIRECTORY (sec_financials.py works from XBRL
// company-facts, which carry the accession number but no document name — the raw file
// listing the reader used to land on). The document name lives in EDGAR's submissions API,
// which is CORS-open, so resolve it AT CLICK TIME: open the directory immediately (popup
// blockers require a synchronous open; it doubles as the honest fallback), then redirect
// that tab to the primary document once the accession matches. Holdings' Briefing chips
// already get the resolved URL from the cloud (benzinga_signals.py) — this brings the
// other 500+ names to the same reading experience without a universe-wide EDGAR crawl.
const SEC_SUBS = new Map();   // cik10 -> Promise<filings.recent>; one fetch per company per session
function secRecent(cik10) {
  if (!SEC_SUBS.has(cik10)) {
    SEC_SUBS.set(cik10, fetch("https://data.sec.gov/submissions/CIK" + cik10 + ".json")
      .then((r) => r.json()).then((d) => d.filings.recent)
      .catch((e) => { SEC_SUBS.delete(cik10); throw e; }));   // failed fetches don't poison the memo
  }
  return SEC_SUBS.get(cik10);
}
function secParse(url) { return (url || "").match(/edgar\/data\/(\d+)\/(\d+)\/?$/); }
function secDocUrl(f, cik, accn) {
  for (let i = 0; i < f.accessionNumber.length; i++) {
    if (f.accessionNumber[i].replace(/-/g, "") === accn && f.primaryDocument[i]) {
      return "https://www.sec.gov/Archives/edgar/data/" + Number(cik) + "/" + accn + "/" + f.primaryDocument[i];
    }
  }
  return null;
}
// Preferred path: rewrite the anchor IN PLACE as soon as it renders (drawer open) — by the
// time the reader clicks, it is a plain link straight to the document; no window.open, no
// popup-blocker or Safari cross-origin-redirect concerns, and cmd/middle-click work too.
async function resolveSecHref(a) {
  const m = secParse(a.getAttribute("href"));
  if (!m) return;
  try {
    const doc = secDocUrl(await secRecent(m[1].padStart(10, "0")), m[1], m[2]);
    if (doc) { a.href = doc; a.removeAttribute("onclick"); }
  } catch (_) { /* keep the directory href + the click-time fallback below */ }
}
// Click-time fallback (Filings' 500 rows aren't prefetched; a slow prefetch may not have
// landed): open the directory synchronously (popup blockers need the user gesture; it is
// also the honest fallback), then redirect that tab once the document name resolves.
async function openSecDoc(ev, a) {
  ev.stopPropagation();                       // Filings rows also open the drawer on click
  const url = a.href;
  const m = secParse(url);
  const w = m ? window.open(url, "_blank") : null;
  if (!w) return;                             // popup blocked or already a document link — default nav
  ev.preventDefault();
  try {
    const doc = secDocUrl(await secRecent(m[1].padStart(10, "0")), m[1], m[2]);
    if (doc) { a.href = doc; a.removeAttribute("onclick"); w.location = doc; }
  } catch (_) { /* the directory tab is already open — the honest fallback */ }
}
let filingsSort = { key: "filed", dir: -1 };
function renderFilings() {
  const host = document.getElementById("filings-table");
  if (!host) return;
  const rows = (DATA.universe || []).filter((r) => r.sec_fin);
  const naRows = (DATA.universe || []).filter((r) => !r.sec_fin);
  const sv = (r) => {
    const f = r.sec_fin;
    switch (filingsSort.key) {
      case "ticker": return r.ticker;
      case "revyoy": return (f.revenue && f.revenue.yoy != null) ? f.revenue.yoy : -1e9;
      case "epsyoy": return (f.eps && f.eps.yoy != null) ? f.eps.yoy : -1e9;
      case "ni": return (f.net_income && f.net_income.val != null) ? f.net_income.val : -1e18;
      case "nm": return (f.net_income && f.revenue && f.revenue.val) ? f.net_income.val / f.revenue.val : -1e9;
      case "qarp": return r.qarp || 0;
      default: return f.filed || "";
    }
  };
  rows.sort((a, b) => (sv(a) > sv(b) ? 1 : sv(a) < sv(b) ? -1 : 0) * filingsSort.dir);
  const yoy = (y) => y == null ? '<span class="muted">—</span>'
    : `<span class="${y >= 0 ? "pos" : "neg"}">${y >= 0 ? "+" : ""}${y}%</span>`;
  const arrow = (k) => filingsSort.key === k ? (filingsSort.dir === 1 ? " ↑" : " ↓") : "";
  host.innerHTML = `<div class="table-wrap"><table class="u-table"><thead><tr>
      <th class="left" data-fk="ticker">Name${arrow("ticker")}</th>
      <th class="left">Quarter</th>
      <th data-fk="qarp">QARP${arrow("qarp")}</th>
      <th>Revenue</th><th data-fk="revyoy">Rev YoY${arrow("revyoy")}</th>
      <th>Dil. EPS</th><th data-fk="epsyoy">EPS YoY${arrow("epsyoy")}</th>
      <th data-fk="ni">Net income${arrow("ni")}</th>
      <th data-fk="nm">Net margin${arrow("nm")}</th>
      <th class="left" data-fk="filed">Filing${arrow("filed")}</th></tr></thead><tbody>
    ${rows.map((r) => { const f = r.sec_fin; return `<tr data-ticker="${r.ticker}">
      <td class="left"><span class="tick">${r.ticker}<span class="name">${esc(r.name || "")}</span></span></td>
      <td class="left"><span class="muted"${f.q4 ? ' title="Fourth quarter: the full year less the first nine months, from the annual report (10-K)"' : ""}>${esc((f.period || "").replace("Q ended ", ""))}</span>${f.newer ? ` <span class="fin-newer" title="${secNewerNote(f)}">newer report filed</span>` : ""}</td>
      <td><span class="qarp-cell">${fmtNum(r.qarp, 1)}</span></td>
      <td>${f.revenue ? esc(f.revenue.fmt) : '<span class="muted">—</span>'}</td>
      <td>${yoy(f.revenue && f.revenue.yoy)}</td>
      <td>${f.eps ? (f.eps.val < 0 ? "−$" + Math.abs(f.eps.val).toFixed(2) : "$" + f.eps.val.toFixed(2)) : '<span class="muted">—</span>'}</td>
      <td>${yoy(f.eps && f.eps.yoy)}</td>
      <td>${f.net_income ? `<span class="${f.net_income.val < 0 ? "neg" : ""}">${esc(f.net_income.fmt)}</span>` : '<span class="muted">—</span>'}</td>
      <td>${(f.net_income && f.revenue && f.revenue.val) ? `<span class="${f.net_income.val < 0 ? "neg" : "pos"}">${(f.net_income.val / f.revenue.val * 100).toFixed(1)}%</span>` : '<span class="muted">—</span>'}</td>
      <td class="left">${f.url ? `<a class="er-link" href="${esc(safeUrl(f.url))}" target="_blank" rel="noopener noreferrer" onclick="openSecDoc(event, this)">${esc(f.form || "")} · ${esc(f.filed || "")}</a>` : esc(f.filed || "")}</td>
    </tr>`; }).join("")}
  </tbody></table></div>
  ${naRows.length ? `<p class="muted" style="margin-top:10px;font-size:12px">${naRows.length} name${naRows.length > 1 ? "s" : ""} without SEC XBRL quarters (foreign issuers, or a data gap that retries): ${naRows.map((r) => r.ticker).join(", ")}.</p>` : ""}`;
  host.querySelectorAll("th[data-fk]").forEach((th) => th.addEventListener("click", () => {
    const k = th.dataset.fk;
    if (filingsSort.key === k) filingsSort.dir *= -1;
    else filingsSort = { key: k, dir: k === "ticker" ? 1 : -1 };
    renderFilings();
  }));
  host.querySelectorAll("tbody tr").forEach((tr) => tr.addEventListener("click", () => openDrawer(tr.dataset.ticker)));
}

function initUniverseSubtabs() {
  const spViews = document.getElementById("sp-views");
  document.querySelectorAll("#u-subtabs .subtab").forEach((b) =>
    b.addEventListener("click", () => {
      const u = b.dataset.usub;
      document.querySelectorAll("#u-subtabs .subtab").forEach((x) => x.classList.remove("active"));
      document.querySelectorAll("#tab-universe .usub").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      spViews.hidden = (u !== "sp500");   // the Universe/Track-Record row belongs to S&P 500 only
      if (u === "etfs") {
        document.getElementById("usub-etfs").classList.add("active");
        renderEtfs();
        pauseUniverseCycler();
      } else if (u === "venture") {
        document.getElementById("usub-venture").classList.add("active");
        renderVenture();
        pauseUniverseCycler();
      } else if (u === "global") {
        uIndex = "Global";
        document.getElementById("usub-universe").classList.add("active");
        renderVerdictSummary(); renderDeskDiscipline();
        renderUniverseControls();
        renderUniverseTable();
        resumeUniverseCycler();
      } else {                            // sp500 -> show the secondary nav, default to Universe
        setSpView("universe");
      }
    }));
  document.querySelectorAll("#sp-views .subtab").forEach((b) =>
    b.addEventListener("click", () => setSpView(b.dataset.spview)));
}

/* ---------- boot ---------- */
/* ---------- render: Shariah-compliant ETF directory (baskets, not QARP-scored) ---------- */
const fmtAUM = (v) => v == null ? "—" : (v >= 1e9 ? "$" + (v / 1e9).toFixed(2) + "B" : "$" + Math.round(v / 1e6) + "M");
const ETF_COLS = [
  { key: "ticker", label: "Fund", align: "left", fmt: (x) => `<span class="tick">${x.ticker}<span class="name">${x.name}</span></span>` },
  { key: "issuer", label: "Issuer", align: "left", fmt: (x) => `<span class="muted">${x.issuer}</span>` },
  { key: "asset_class", label: "Class", align: "left", fmt: (x) => `<span class="muted">${x.asset_class}</span>` },
  { key: "methodology", label: "Methodology", align: "left", fmt: (x) => `<span class="muted" style="font-size:12px">${x.methodology}</span>` },
  { key: "expense", label: "Expense", fmt: (x) => x.expense != null ? x.expense.toFixed(2) + "%" : "—" },
  { key: "aum", label: "AUM", fmt: (x) => fmtAUM(x.aum) },
  { key: "price", label: "Price", fmt: (x) => `<span class="cell-px">${fmtUSD(x.price, 2)}</span>` },
  { key: "day_pct", label: () => dayColLabel(), fmt: (x) => `<span class="cell-day ${signClass(x.day_pct)}">${fmtPct(x.day_pct)}</span>` },
  { key: "yield", label: "Yield", fmt: (x) => x.yield != null ? x.yield.toFixed(2) + "%" : "—", sortVal: (x) => x.yield ?? -1 },
  { key: "ytd", label: "YTD", fmt: (x) => `<span class="${signClass(x.ytd)}">${x.ytd != null ? (x.ytd > 0 ? "+" : "") + x.ytd.toFixed(1) + "%" : "—"}</span>`, sortVal: (x) => x.ytd ?? -999 },
];
let etfSort = { key: "aum", dir: -1 };  // default: biggest funds first

function renderEtfs() {
  const data = DATA.etfs || [];
  const sel = document.getElementById("etf-class");
  if (sel && sel.length <= 1) [...new Set(data.map((x) => x.asset_class))].forEach((c) => sel.add(new Option(c, c)));
  if (!renderEtfs._wired) {
    ["etf-search", "etf-class"].forEach((id) => document.getElementById(id).addEventListener("input", renderEtfs));
    renderEtfs._wired = true;
  }
  const q = document.getElementById("etf-search").value.trim().toLowerCase();
  const fc = document.getElementById("etf-class").value;
  let rows = data.filter((x) =>
    (!q || x.ticker.toLowerCase().includes(q) || (x.name || "").toLowerCase().includes(q)) && (!fc || x.asset_class === fc));
  const col = ETF_COLS.find((c) => c.key === etfSort.key);
  const val = col.sortVal || ((x) => x[etfSort.key]);
  rows.sort((a, b) => {
    const va = val(a), vb = val(b);
    if (typeof va === "string") return etfSort.dir * va.localeCompare(vb);
    return etfSort.dir * ((va ?? 0) - (vb ?? 0));
  });
  document.querySelector("#etf-table thead").innerHTML = `<tr>${ETF_COLS.map((c) => {
    const arrow = etfSort.key === c.key ? `<span class="arrow">${etfSort.dir > 0 ? "▲" : "▼"}</span>` : "";
    return `<th class="${c.align === "left" ? "left" : ""}" data-key="${c.key}">${typeof c.label === "function" ? c.label() : c.label}${arrow}</th>`;
  }).join("")}</tr>`;
  document.querySelector("#etf-table tbody").innerHTML = rows.map((x) =>
    `<tr>${ETF_COLS.map((c) => `<td class="${c.align === "left" ? "left" : ""}">${c.fmt(x)}</td>`).join("")}</tr>`).join("");
  document.getElementById("etf-count").textContent = `${rows.length} ETF${rows.length === 1 ? "" : "s"}`;
  document.querySelectorAll("#etf-table thead th").forEach((th) =>
    th.addEventListener("click", () => {
      const k = th.dataset.key;
      if (etfSort.key === k) etfSort.dir *= -1;
      else etfSort = { key: k, dir: ["ticker", "issuer", "asset_class", "methodology"].includes(k) ? 1 : -1 };
      renderEtfs();
    }));
}

/* ---------- render: High-risk stocks (replaces the Venture list, 2026-11-10). A watchlist, not picks: the most
   volatile fifth of the Shariah-compliant list under $10B. Rows come from DATA.high_risk (built by the bake) joined
   to the main list for the rating. One block per stock: who it is, five figures with their labels, one sentence on
   the rating. Every label is written for a reader who has never seen the site. ---------- */
const hrPct = (v, sign) => v == null ? "—" : `${sign && v > 0 ? "+" : ""}${Math.round(v)}%`;
const HR_SORTS = [
  ["qarp", "Highest score first", (x) => x.qarp ?? 0],
  ["tgt_pct", "Highest analysts' target first", (x) => x.tgt_pct ?? -999],
  ["vol", "Biggest price swings first", (x) => x.vol ?? 0],
  ["chg_12m", "Best past 12 months first", (x) => x.chg_12m ?? -999],
  ["off_high", "Furthest below 12-month high first", (x) => -(x.off_high ?? 0)],
  ["mktcap_b", "Largest company first", (x) => x.mktcap_b ?? 0],
];
function renderVenture() {
  const HR = DATA.high_risk || {};
  const uniBy = {}; (DATA.universe || []).forEach((u) => { uniBy[u.ticker] = u; });
  const data = (HR.rows || []).filter((r) => uniBy[r.ticker]).map((r) => Object.assign({}, uniBy[r.ticker], r));
  const head = document.getElementById("hr-head"), list = document.getElementById("hr-list");
  const search = document.getElementById("ven-search"), sortEl = document.getElementById("hr-sort");
  if (!head || !list) return;
  if (!renderVenture._wired) {
    sortEl.innerHTML = HR_SORTS.map(([k, label]) => `<option value="${k}">${label}</option>`).join("");
    search.addEventListener("input", renderVenture);
    sortEl.addEventListener("change", renderVenture);
    list.addEventListener("click", (e) => { const r = e.target.closest("[data-ticker]"); if (r && typeof openDrawer === "function") openDrawer(r.dataset.ticker); });
    renderVenture._wired = true;
  }
  const withT = data.filter((x) => x.tgt_pct != null);
  const above = withT.length ? Math.round(withT.filter((x) => x.tgt_pct > 0).length / withT.length * 100) : null;
  head.innerHTML = `
    <h2 class="hr-title">High-risk stocks</h2>
    <p class="hr-lead">The stocks on our Shariah-compliant list whose prices move the most: the most volatile fifth of the list,
      with a company value under $10 billion. <b>This is a list to watch, not a list of recommendations.</b></p>
    <div class="hr-panel">
      <div class="hr-panel-h">What happened to stocks like these <span>2022 to early 2026, over the six months after they met the same test</span></div>
      <div class="hr-facts">
        <div class="hr-fact"><b class="neg">7 points behind</b><span>the S&amp;P 500, typically</span></div>
        <div class="hr-fact"><b>42%</b><span>did better than the S&amp;P 500</span></div>
        <div class="hr-fact"><b class="pos">1 in 9</b><span>rose 50% or more</span></div>
        <div class="hr-fact"><b class="neg">1 in 7</b><span>fell 30% or more</span></div>
      </div>
      <p class="hr-note">We tested 17 ways of choosing among them. None did reliably better.</p>
    </div>`;
  const q = search.value.trim().toLowerCase();
  const sortBy = HR_SORTS.find(([k]) => k === sortEl.value) || HR_SORTS[0];
  const rows = data.filter((x) => !q || x.ticker.toLowerCase().includes(q) || (x.name || "").toLowerCase().includes(q))
    .sort((a, b) => sortBy[2](b) - sortBy[2](a));
  const TIP = {
    "Price swings in a year": `How far the price typically moves up or down over a year.${HR.sp500_vol ? ` For the S&P 500 it is about ±${Math.round(HR.sp500_vol)}%.` : ""}`,
    "Analysts' price target": `The average price the analysts covering the stock expect in about a year, against today's price. Their opinion, not ours, and not tested here.${above != null ? ` It is above today's price for ${above}% of these stocks.` : ""}`,
  };
  const stat = (label, value, sub) => `<div class="hr-stat"><span class="hr-l${TIP[label] ? " hr-tip" : ""}"${TIP[label] ? ` data-tip="${esc(TIP[label])}"` : ""}>${label}</span><span class="hr-v">${value}</span>${sub ? `<span class="hr-s">${sub}</span>` : ""}</div>`;
  list.innerHTML = rows.map((x) => `<article class="hr-row" data-ticker="${esc(x.ticker)}">
      <div class="hr-id">
        <div class="hr-tk">${esc(x.ticker)} ${verdictBadge(x.verdict)}</div>
        <div class="hr-name">${esc(x.name || "")}</div>
        <div class="hr-score">Score ${x.qarp != null ? fmtNum(x.qarp, 1) : "—"} out of 100</div>
      </div>
      <div class="hr-body">
        <div class="hr-stats">
          ${stat("Company value", x.mktcap_b != null ? "$" + x.mktcap_b.toFixed(1) + "B" : "—")}
          ${stat("Price swings in a year", x.vol != null ? `±${Math.round(x.vol)}%` : "—")}
          ${stat("Below 12-month high", x.off_high == null ? "—" : x.off_high >= -0.5 ? "At the high" : `${Math.round(-x.off_high)}%`)}
          ${stat("Past 12 months", `<span class="${signClass(x.chg_12m)}">${hrPct(x.chg_12m, true)}</span>`)}
          ${stat("Analysts' price target", x.tgt_pct == null ? "—" : `<span class="${signClass(x.tgt_pct)}">${hrPct(x.tgt_pct, true)}</span>`,
            x.tgt_pct == null ? "" : `${x.tgt_n} analyst${x.tgt_n === 1 ? "" : "s"}${x.tgt_lo != null && x.tgt_hi != null ? ` · ${hrPct(x.tgt_lo, true)} to ${hrPct(x.tgt_hi, true)}` : ""}`)}
        </div>
        <p class="hr-why">${plainReason(x, false)}</p>
      </div>
    </article>`).join("") || `<p class="muted" style="padding:18px 0">No stock matches.</p>`;
  document.getElementById("ven-count").textContent = `${rows.length} stock${rows.length === 1 ? "" : "s"}`;
}

/* ---------- "Your book" daily read + "Needs your attention" digest (Claude, cloud-written) ---------- */
async function loadBookBrief() {
  const el = document.getElementById("book-brief");
  if (!el) return;
  try {
    const res = await fetch(`book_brief.json?cb=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) { el.hidden = true; return; }
    renderBookBrief(el, await res.json());
  } catch (e) { el.hidden = true; }
}
function renderBookBrief(el, b) {
  // DISABLED 2026-07-01 per user: the book brief was persistently inaccurate. Kept hidden.
  // To re-enable, delete the next line.
  el.hidden = true; return;
  // The book read is a POST-CLOSE reflection — irrelevant during the live session, so show it
  // only when the market is closed (after the close, overnight, pre-open, weekends/holidays).
  if (marketOpenNow()) { el.hidden = true; return; }
  if (!b || !b.your_book) { el.hidden = true; return; }
  const att = (b.attention || []).filter((a) => a && a.ticker);
  const SEV = { act: "Act", watch: "Watch", note: "Note" };
  const attHtml = att.length ? `<div class="book-att"><div class="book-att-h">Needs attention</div>`
    + att.map((a) => {
      const s = (a.severity || "note").toLowerCase();
      return `<button type="button" class="book-att-row" data-tk="${esc(a.ticker)}">`
        + `<span class="book-sev ${SEV[s] ? s : "note"}">${SEV[s] || "Note"}</span>`
        + `<span class="book-att-tk">${esc(a.ticker)}</span>`
        + `<span class="book-att-txt"><b>${esc(a.headline || "")}</b> ${esc(a.note || "")}</span></button>`;
    }).join("") + `</div>` : "";
  // The book read is a POST-CLOSE reflection of the session b.date — label it by ITS OWN date,
  // not the live price payload, so during the next session it stays "as of <that day>'s close"
  // instead of mislabeling the prior-close write-up as "today".
  const asOf = b.date ? `<span class="side-sub closed">as of ${fullDayName(b.date)}'s close</span>` : sessionSub();
  el.innerHTML = `<div class="book-head"><h3>Jaleel's book ${asOf}</h3><span class="book-when">${esc(b.generated_at || "")}</span></div>`
    + `<div class="book-body">${b.your_book}</div>${attHtml}`
    + `<div class="book-foot">Written by Claude &middot; informational only, not advice</div>`;
  el.hidden = false;
  el.querySelectorAll(".book-att-row").forEach((r) => r.addEventListener("click", () => openDrawer(r.dataset.tk)));
}

function renderAll() {
  document.getElementById("asof-date").textContent = pricesAsOf();   // 2026-11-06: the prices' session, not the build date
  renderVerdictSummary(); renderDeskDiscipline();
  renderUniverseControls();
  renderUniverseTable();
  renderScorecard();
  renderEtfs();
  renderVenture();
  renderPortfolio();
  loadSignals();         // fetch signals.json + live trigger prices, then render the Signals card
  // loadBookBrief() removed 2026-10-30: the feature was disabled 2026-07-01 and the plain file named holdings.
  enterDaily();          // Daily is the landing tab — render it + start its refresh
  initTabs();
  try { syncControlTab(); } catch (e) { console.error("control center", e); }   // owner-only (2026-11-02)
  initGuide();
  startLive();
  startAutoRefresh();
}

let refreshTimer = null, lastPayloadIv = null;
const REFRESH_INTERVAL_MS = 7 * 60000;   // mid-session full pull (payload iv compare + holds) — the fallback since 2026-11-06
// 2026-11-06 (owner: the board showed the previous close two hours into the session): a fresh payload reached an
// open tab only at the next 7-minute tick, and a backgrounded tab's timer may not fire at all. GitHub Pages purges
// its edge when a deploy lands and Last-Modified is the deploy time, so a cheap HEAD on payload.enc (no body) sees
// a new build within a minute; the body is pulled only when Last-Modified moved. No Last-Modified -> inert (the
// 7-minute pull still runs). Returning to a backgrounded tab probes at once.
const PROBE_INTERVAL_MS = 60000;
let probeTimer = null, lastPayloadLm = NaN, _probeWired = false;
function notePayloadLm(r) { const lm = Date.parse((r && r.headers && r.headers.get("last-modified")) || ""); if (isFinite(lm)) lastPayloadLm = lm; }
// 2026-12-10 (owner, on a Thursday: the Day column read "as of Tue 8 Dec"): the probe and the pull both stopped
// outside US market hours, so a tab opened before Wednesday's session and looked at again after its close kept
// Tuesday's prices until the next opening bell, however many builds had been published since. Both now run at
// every hour. dataBehind() = the prices on this tab are older than the last finished session.
function dataBehind() { try { return dataSession() < lastSessionDate(); } catch (e) { return false; } }
async function probeFresh() {
  if (!sessionStorage.getItem("jc_pw")) return;
  try {
    const r = await fetch("payload.enc", { method: "HEAD", cache: "no-store" });
    const lm = Date.parse((r && r.headers && r.headers.get("last-modified")) || "");
    if (isFinite(lm) && isFinite(lastPayloadLm) && lm > lastPayloadLm + 2000) await softRefresh(true);
    else if (isFinite(lm) && !isFinite(lastPayloadLm)) await softRefresh(true);   // no baseline yet: pull once, which sets it
  } catch (e) { /* offline or blocked: the 7-minute pull still runs */ }
}
function startAutoRefresh() {
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = setInterval(softRefresh, REFRESH_INTERVAL_MS);
  if (probeTimer) clearInterval(probeTimer);
  probeTimer = setInterval(probeFresh, PROBE_INTERVAL_MS);
  if (!_probeWired) {
    _probeWired = true;
    const back = () => { (dataBehind() ? softRefresh(true) : probeFresh()); try { liveTick(); } catch (e) {} };
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") back(); });
    window.addEventListener("pageshow", (e) => { if (e.persisted) back(); });   // a phone bringing the page back from memory
    window.addEventListener("online", back);
  }
}
// Re-render every payload-driven view from the current DATA, WITHOUT re-binding tab/guide handlers
// or restarting the live ticker — those are wired once at unlock.
function rerenderFromData() {
  document.getElementById("asof-date").textContent = pricesAsOf();   // 2026-11-06: the prices' session, not the build date
  renderVerdictSummary(); renderDeskDiscipline();
  renderUniverseControls();
  renderUniverseTable();
  renderScorecard();
  renderEtfs();
  renderVenture();
  renderPortfolio();
  loadSignals();
  loadBookBrief();
  enterDaily();   // re-renders the front page (sidebars + the as-of label) and resets its own timer
  try { syncControlTab(); } catch (e) { console.error("control center", e); }   // owner-only (2026-11-02)
}
// Re-pull payload.enc; if the cloud has published a newer build (new IV), swap it in and re-render so an
// already-open tab updates within minutes — no manual reload needed. The 7-minute timer pulls while the market is
// open; outside those hours the one-minute probe does the watching (a HEAD, no body), and the timer pulls only when
// the probe cannot work (no Last-Modified) or the prices on this tab are behind the last finished session.
async function softRefresh(force) {
  if (force !== true && !marketOpenNow() && isFinite(lastPayloadLm) && !dataBehind()) return;
  const pw = sessionStorage.getItem("jc_pw");
  if (!pw) return;
  try {
    const r0 = await fetch("payload.enc", { cache: "no-store" });
    notePayloadLm(r0);   // 2026-11-06: the probe compares against the copy this tab last pulled
    const p = await r0.json();
    const hBefore = JSON.stringify(HOLDS);
    await loadHolds();
    if (p && p.iv && p.iv === lastPayloadIv) {          // identical ciphertext -> no new build ...
      if (DATA && JSON.stringify(HOLDS) !== hBefore) { clientStaleGuard(DATA); rerenderFromData(); }   // ... but new news holds
      return;
    }
    const fresh = clientStaleGuard(applyTickerAliases(await decryptPayload(p, pw)));
    // 2026-10-02 (review): two caches die with the old payload — the Calls grouping (it kept the first
    // payload's call list, so a re-scored name showed its old open call against the new price) and the
    // holdings-live flag (the baked numbers are back until the next live tick).
    DATA = fresh; _callsByTk = null; holdingsLiveDay = null; lastPayloadIv = p.iv;
    await refreshPrivateIntoData();   // a fresh DATA wiped the merged owner fields — re-merge BEFORE rendering
    rerenderFromData();
  } catch (e) { /* transient (offline / mid-publish) — keep showing the current data */ }
}

/* ---------- PRIVACY SPLIT: owner unlock machinery ---------- */
// Merge the decrypted private blob back into DATA (the reverse of the build-side split),
// then recompute dollars against whatever live prices have arrived since the build.
function mergePrivate(priv) {
  if (!priv || !DATA) return;
  PRIV = priv;
  (DATA.portfolio || []).forEach((h) => {
    const m = priv.portfolio && priv.portfolio[h.ticker];
    if (m) Object.assign(h, m);
  });
  (DATA.etf_sleeve || []).forEach((s) => {
    const m = priv.etf_sleeve && priv.etf_sleeve[s.ticker];
    if (m) Object.assign(s, m);
  });
  if (priv.totals && DATA.meta && DATA.meta.portfolio_totals) Object.assign(DATA.meta.portfolio_totals, priv.totals);
  const R = DATA.realized || [], PR = priv.realized || [];
  R.forEach((r, i) => {
    const key = `${r.ticker}|${r.date_sold || ""}`;
    const pr = (PR[i] && PR[i].k === key) ? PR[i] : PR.find((x) => x.k === key);   // index first, key on skew
    if (pr) { r.shares = pr.shares; r.gain = pr.gain; }
  });
  // live prices may have moved since this blob was built — recompute value/gain/totals
  const t = (DATA.meta && DATA.meta.portfolio_totals) || {};
  let positions = 0;
  (DATA.portfolio || []).forEach((h) => {
    if (h.shares != null && h.price != null) {
      h.value = +(h.shares * h.price).toFixed(2);
      if (h.cost != null) { h.gain = +(h.value - h.cost).toFixed(2); if (h.cost) h.gain_pct = +((h.gain / h.cost) * 100).toFixed(2); }
    }
    positions += h.value || 0;
  });
  fundRows().forEach(repriceFund);
  if (positions && t.cash != null) retotalAccount();
}
// Fetch + decrypt private.enc with the remembered owner passcode and merge it in.
// Wrong stored passcode (rotated) -> forget it and stay locked; network trouble -> keep
// the last good blob so an open tab never loses the owner view mid-session.
async function refreshPrivateIntoData() {
  const opw = localStorage.getItem("jc_owner_pw");
  if (!opw) return false;
  let p = null;
  try { p = await (await fetch("private.enc", { cache: "no-store" })).json(); }
  catch (e) { if (PRIV) mergePrivate(PRIV); return !!PRIV; }
  try {
    if (p && p.iv && p.iv === lastPrivateIv && PRIV) { mergePrivate(PRIV); return true; }
    const priv = applyTickerAliases(await decryptPayload(p, opw));
    lastPrivateIv = p.iv;
    mergePrivate(priv);
    return true;
  } catch (e) {   // fetched fine but wouldn't decrypt = passcode changed
    localStorage.removeItem("jc_owner_pw");
    if (PRIV) mergePrivate(PRIV);
    return !!PRIV;
  }
}
// The small owner-gate modal (built on demand; newsprint tokens in styles.css .og-*).
function openOwnerGate() {
  if (privUnlocked()) return;
  if (document.getElementById("owner-gate")) return;
  const wrap = document.createElement("div");
  wrap.id = "owner-gate";
  wrap.innerHTML = `
    <div class="og-bg"></div>
    <form class="og-card">
      <h3>Owner unlock</h3>
      <p class="og-note">Dollar amounts and share counts are hidden on shared views. Enter the owner passcode to reveal them on this device.</p>
      <input type="password" id="og-pw" autocomplete="current-password" placeholder="Owner passcode" aria-label="Owner passcode">
      <div class="og-row"><button type="submit" class="og-btn">Unlock</button><button type="button" class="og-cancel">Cancel</button></div>
      <p class="og-err" hidden>Wrong passcode.</p>
    </form>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector(".og-bg").addEventListener("click", close);
  wrap.querySelector(".og-cancel").addEventListener("click", close);
  wrap.querySelector("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const pw = document.getElementById("og-pw").value;
    if (!pw) return;
    const btn = wrap.querySelector(".og-btn");
    btn.disabled = true; btn.textContent = "Unlocking…";
    try {
      const p = await (await fetch("private.enc", { cache: "no-store" })).json();
      const priv = applyTickerAliases(await decryptPayload(p, pw));
      lastPrivateIv = p.iv;
      localStorage.setItem("jc_owner_pw", pw);   // per-device: enter once, stays unlocked
      mergePrivate(priv);
      close();
      rerenderFromData();
    } catch (err) {
      btn.disabled = false; btn.textContent = "Unlock";
      const el = wrap.querySelector(".og-err"); el.hidden = false;
      document.getElementById("og-pw").select();
    }
  });
  document.getElementById("og-pw").focus();
}
function ownerRelock() {
  localStorage.removeItem("jc_owner_pw");
  location.reload();   // cleanest way to purge merged dollars from every render
}
// One delegated listener: the KPI lock chip + every blurred redaction opens the gate.
document.addEventListener("click", (e) => {
  if (e.target.closest("#owner-lock-chip")) { privUnlocked() ? ownerRelock() : openOwnerGate(); return; }
  if (e.target.closest(".priv-blur")) openOwnerGate();
});

async function boot() {
  const gate = document.getElementById("gate"), app = document.getElementById("app");
  const form = document.getElementById("gate-form"), btn = document.getElementById("gate-btn");
  const pwEl = document.getElementById("gate-pw");

  // Kick off the (large, ~0.4MB) encrypted-data download as a PROMISE — but do NOT block wiring
  // up the form on it. Previously the submit handler was attached only after this await, so a
  // password typed during the ~2s cold download triggered the form's DEFAULT submit and reloaded
  // the page (looping "stuck, won't open"). Now the form is wired immediately and unlock() waits.
  let payload = null, payloadErr = null, payloadAt = 0;
  const pullPayload = () => fetch("payload.enc", { cache: "no-store" })
    .then((r) => { notePayloadLm(r); return r.json(); })   // 2026-12-10: the probe's baseline is the copy this tab loaded
    .then((p) => { payload = p; payloadErr = null; payloadAt = Date.now(); if (p && p.date) document.getElementById("gate-date").textContent = asOfDate(p.date); })
    .catch((e) => { payloadErr = e; });
  let payloadReady = pullPayload();

  async function unlock(pw, fromSaved) {
    if (!pw) return;
    btn.disabled = true; btn.textContent = "Unlocking…"; hideErr();
    await payloadReady;                      // wait for the data if it's still downloading
    // 2026-12-10 (owner: reloaded, typed the password, the Day column still read Tuesday on a Thursday): the password
    // screen downloads the data when the page opens and unlocked with THAT copy however long the screen had been
    // sitting there, so a page opened on Wednesday morning and unlocked on Thursday showed Tuesday's close. A copy
    // older than two minutes, or one that failed to download, is fetched again before it is unlocked; if that fetch
    // fails, the copy already held is used.
    if (payloadErr || !payload || Date.now() - payloadAt > 120000) {
      const held = payload;
      payloadReady = pullPayload(); await payloadReady;
      if (payloadErr && held) { payload = held; payloadErr = null; }
    }
    if (payloadErr || !payload) {
      showErr("Couldn't load data — check your connection and try again.");
      btn.disabled = false; btn.textContent = "Unlock"; return;
    }
    try {
      await loadHolds();
      DATA = clientStaleGuard(applyTickerAliases(await decryptPayload(payload, pw))); _callsByTk = null;   // same reset as softRefresh (2026-10-02)
      lastPayloadIv = payload.iv;
      gate.hidden = true; app.hidden = false;
      sessionStorage.setItem("jc_pw", pw);   // remember within this tab session only
      // owner tier: silently restore the amounts on a remembered device BEFORE first paint
      await refreshPrivateIntoData();
      renderAll();
    } catch (err) {
      if (fromSaved) { sessionStorage.removeItem("jc_pw"); btn.disabled = false; btn.textContent = "Unlock"; }
      else { showErr("Wrong password."); btn.disabled = false; btn.textContent = "Unlock"; pwEl.select(); }
    }
  }

  // Wire the form IMMEDIATELY so an early Enter/click can never reload the page mid-download.
  form.addEventListener("submit", (e) => { e.preventDefault(); unlock(pwEl.value, false); });
  document.getElementById("lock-btn").addEventListener("click", () => { sessionStorage.removeItem("jc_pw"); location.reload(); });

  // auto-unlock within the same tab session (also waits for the payload via unlock())
  const saved = sessionStorage.getItem("jc_pw");
  if (saved) unlock(saved, true);
}

function showErr(msg) { const e = document.getElementById("gate-err"); e.textContent = msg; e.hidden = false; }
function hideErr() { document.getElementById("gate-err").hidden = true; }

/* ---------- Framework: interactive QARP calculator ---------- */
function verdictForScore(q) {
  return q >= 85 ? "STRONGEST" : q >= 72 ? "STRONG BUY" : q >= 66 ? "BUY"
    : q >= 60 ? "HOLD-QUAL" : q >= 35 ? "AVOID" : "STRONG AVOID";
}
function initFrameworkCalc() {
  const size = document.getElementById("c-size");
  const qual = document.getElementById("c-qual");
  const dcf = document.getElementById("c-dcf");
  if (!qual || !dcf) return;
  const qv = document.getElementById("c-qv"), dv = document.getElementById("c-dv");
  const out = document.getElementById("c-out"), vb = document.getElementById("c-vb");
  // verdict bands with their live badge colours (match the site's verdict palette)
  const BANDS = [[85, "STRONGEST", "#0e7a4f"], [72, "STRONG BUY", "#16a34a"], [66, "BUY", "#0891b2"],
                 [60, "HOLD-QUAL", "#b45309"], [35, "AVOID", "#64748b"], [0, "STRONG AVOID", "#be123c"]];
  const update = () => {
    const Q = +qual.value, D = +dcf.value, w = size ? +size.value : 0.6;  // cap-conditional blend
    qv.textContent = Q; dv.textContent = D.toFixed(1);
    const qarp = w * (Q / 105 * 100) + (1 - w) * (D / 5 * 100);
    out.textContent = qarp.toFixed(1);
    const b = BANDS.find((x) => qarp >= x[0]) || BANDS[BANDS.length - 1];
    vb.textContent = b[1]; vb.style.background = b[2];
  };
  qual.addEventListener("input", update);
  dcf.addEventListener("input", update);
  if (size) size.addEventListener("change", update);
  update();

  // Scroll-reveal for the report sections. IntersectionObserver handles the on-scroll
  // stagger; a tab-open fallback force-reveals everything so the panel can NEVER render
  // blank if the observer misses (e.g. elements were display:none while the tab was hidden).
  const els = document.querySelectorAll(".qm .reveal");
  const revealAll = () => els.forEach((el) => el.classList.add("in"));
  if ("IntersectionObserver" in window && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } });
    }, { threshold: 0.1 });
    els.forEach((el) => io.observe(el));
    const tabBtn = document.querySelector('[data-tab="framework"]');
    if (tabBtn) tabBtn.addEventListener("click", () => setTimeout(revealAll, 80));
  } else {
    revealAll();
  }
}

/* ---------- Ask-the-bot chat (Claude via the Cloudflare Worker proxy) ---------- */
// Set BOT_PROXY to your deployed Worker URL (see qarp-bot-worker.js). The browser
// builds a compact context from the live data and sends {system, messages}; the
// Worker adds the API key and streams Claude's reply. Until BOT_PROXY is set, the
// widget explains how to connect it.
const BOT_PROXY = "https://qarp-bot.murshidjaleel-990.workers.dev";   // deployed Cloudflare Worker (proxies to Anthropic; key server-side)
// 2026-10-30 (site audit): the Worker now accepts only the site's origin AND a shared secret that
// travels inside the encrypted payload (meta.bot_key, from the build's QARP_BOT_KEY secret).
function botHeaders() {
  const h = { "content-type": "application/json" };
  const k = DATA && DATA.meta && DATA.meta.bot_key;
  if (k) h["x-qarp-bot"] = k;
  return h;
}
let botHistory = [];

/* full dossier for one name — the bot's retrieval unit (everything the drawer knows) */
function botDossier(tk) {
  const u = (DATA.universe || []).find((x) => x.ticker === tk);
  const p = (DATA.portfolio || []).find((x) => x.ticker === tk);
  if (!u && !p) return "";
  const d = u || {};
  const L = [`=== ${tk} — ${d.name || (p && p.name) || ""} ===`];
  if (u) {
    L.push(`Rank #${d.rank}/${DATA.universe.length}. QARP ${d.qarp} → ${d.verdict}. Quality ${d.mech}/105 (Valuation ${d.val}/25, Growth ${d.grw}/20, Moat&Returns ${d.qual}/20, BalanceSheet ${d.bs}/20, CapitalAlloc ${d.cap}/20); DCF value ${d.dcf}/5.`);
    L.push(`Price $${d.price}${d.day_pct != null ? ` (${fmtPct(d.day_pct)} day)` : ""}; mktcap $${d.mktcap_b}B; P/E trailing→forward ${d.trailing_pe != null ? d.trailing_pe : "n/a"}→${d.forward_pe != null ? d.forward_pe : "n/a"}${d.cyclical ? " (CYCLICAL — DCF anchored on forward earnings, not trailing)" : ""}.`);
    if (d.mom) L.push(`Momentum gate: ${d.mom.state} (${fmtPct(d.mom.vs50)} vs 50-day). Gate times entries; it never changes the score.`);
    if (d.catalyst) L.push(`Catalyst (shadow preview, not in the live score): ${d.catalyst.label} — ${(d.catalyst.note || "").replace(/<[^>]+>/g, "")}`);
    if (d.insider) L.push(`Insider (6-mo Form 4, refreshed with the build): ${d.insider}.`);
    if (d.shariah_grade) L.push(`Shariah (Musaffa, AAOIFI): ${d.shariah_grade}, verdict as of ${d.shariah_asof || "n/a"}.`);
    if (d.first_date) L.push(`Current call opened ${d.first_date} @ $${d.first_price}; since ${fmtPct(d.since_pct)} vs S&P ${fmtPct(d.since_sp_pct)} (alpha ${fmtPct(d.alpha_pct)}). Verdict path: ${(d.verdict_path || []).join(" → ")}.`);
    if (d.dcf_note) L.push(`Valuation & thesis note (the desk's own reasoning): ${String(d.dcf_note).replace(/<[^>]+>/g, "")}`);
  }
  const ab = d.about || (p && p.about);
  if (ab && ab.desc) L.push(`What the company does: ${ab.desc.slice(0, 480)}${ab.desc.length > 480 ? "…" : ""} (Industry: ${ab.industry || "?"}${ab.emp ? `, ~${Number(ab.emp).toLocaleString("en-US")} employees` : ""}.)`);
  if (p) L.push(privUnlocked()
    ? `JALEEL HOLDS IT: ${fmtNum(p.shares, 2)} sh, value ${fmtUSD(p.value, 0)} = ${p.weight_pct}% of the book, unrealized ${fmtUSD(p.gain, 0)} (${fmtPct(p.gain_pct)}).`
    : `JALEEL HOLDS IT: ${p.weight_pct}% of the book, unrealized ${fmtPct(p.gain_pct)}. (Position sizes are owner-private — never state or estimate dollar amounts or share counts.)`);
  return L.join("\n");
}

/* which names does the question mention? tickers (short ones must be typed UPPERCASE) + company names */
function botMatchTickers(q) {
  const raw = " " + (q || "") + " ", ql = raw.toLowerCase();
  const seen = new Set(), found = [];
  for (const x of [...(DATA.universe || []), ...(DATA.portfolio || [])]) {
    if (seen.has(x.ticker) || found.length >= 4) continue;
    const tk = x.ticker;
    const esc2 = tk.replace(".", "\\.");
    const tkHit = tk.length <= 3
      ? new RegExp(`(^|[^A-Za-z0-9])${esc2}([^A-Za-z0-9]|$)`).test(raw)              // short: exact case
      : new RegExp(`(^|[^a-z0-9])${esc2.toLowerCase()}([^a-z0-9]|$)`).test(ql);       // long: any case
    const nm = ((x.name || "").split(/[ ,.]/)[0] || "").toLowerCase();
    const nmHit = nm.length > 3 && ql.includes(nm);
    if (tkHit || nmHit) { seen.add(tk); found.push(tk); }
  }
  return found;
}

function buildBotContext(question) {
  const t = (DATA.meta && DATA.meta.portfolio_totals) || {};
  const holds = (DATA.portfolio || []).map((h) => `${h.ticker} ${h.weight_pct}%${privUnlocked() ? " " + fmtUSD(h.value, 0) : ""} ${fmtPct(h.gain_pct)} (${h.verdict || "?"})`).join("; ");
  const calls = (DATA.portfolio || []).map((h) => { try { return `${h.ticker}:${holdingCall(h.ticker).call}`; } catch (e) { return ""; } }).filter(Boolean).join(", ");
  const top = [...(DATA.universe || [])].filter((u) => u.qarp != null).sort((a, b) => b.qarp - a.qarp).slice(0, 15).map((u) => `${u.ticker} ${fmtNum(u.qarp, 0)} ${u.verdict}${u.mom ? " " + u.mom.state : ""}`).join("; ");
  const S = (typeof SIGNALS !== "undefined" && SIGNALS) || {};
  const risk = (S.risk || []).map((r) => `${r.ticker} (${r.tag})`).join(", ");
  const sectors = (S.sectors || []).map((s) => `${s.sector} ${s.dir}`).join(", ");
  const cats = (S.catalysts || []).map((x) => `${x.when}: ${x.what}`).join("; ");
  const A = DATA.additions || {};
  const adds = (A.candidates || []).map((x) => `${x.ticker} (${x.verdict}, ${x.macro}: ${(x.why || [])[0] || ""})`).join("; ");
  const gaps = (A.sector_gaps || []).map((g) => `${g.macro} ${g.book_pct}%`).join(", ");
  const drift = ((DATA.meta || {}).drift || {});
  // meta.drift is DRIFT_META ({date, flagged[]}) some days and a bare count on others —
  // the bare-count shape made this .map throw and killed the whole Ask bot.
  const driftLine = (Array.isArray(drift.flagged) ? drift.flagged : []).map((f) => `${f.ticker}(w${f.weight})`).join(", ");
  const dossiers = botMatchTickers(question).map(botDossier).filter(Boolean).join("\n\n");
  return [
    "You are the desk analyst for the Jaleel Capital QARP dashboard — a Shariah-compliant, capital-preservation-first equity framework. Answer like a sharp senior analyst: direct answer first, then the reasoning, citing the actual numbers from the context. Challenge consensus, note both sides, never sugar-coat. Use ONLY the data below — never invent a price, verdict, Shariah status, or figure; if it isn't here, say so and suggest naming the ticker (full dossiers load for names mentioned in the question). Informational only — NOT financial advice. Keep answers TIGHT — under ~250 words unless asked to go deeper; end with a one-line NET: takeaway so the answer never cuts off mid-thought.",
    "METHOD (compressed): QARP = w×(Quality/105×100) + (1−w)×(DCF/5×100); w slides with size 60% (≥$15B) → 75% (≤$0.3B) because small-cap DCFs are unreliable — quality/survival weighs more. Quality pillars: Valuation 25, Growth 20, Moat&Returns 20, BalanceSheet 20, CapitalAllocation 20. DCF 1–5 from triangulated fair value (AlphaSpread + analyst consensus + GF Value, conservative leg wins; first score capped at 4); re-banded DAILY against live price from a fixed anchor. CYCLICALS (semis, energy, chemicals, homebuilders…) are FORWARD-anchored — trailing P/E lies at troughs (looks dear when cheap) and peaks (looks cheap when dear). AI-disruption software capped at DCF 4. Bands: ≥85 STRONGEST, ≥72 STRONG BUY, ≥66 BUY, ≥60 HOLD-QUAL, 35–59 AVOID, <35 STRONG AVOID. Momentum gate (GO/TURN/WAIT vs 50/20-day) times entries only. Catalyst (SET/WATCH/WEAK/NONE) is a shadow preview. Gate 1 = AAOIFI Shariah (Musaffa, stricter-view-wins; quarterly re-screen). House rules: concentration is cured by ADDING elsewhere, never selling a name below fair value; an upcoming earnings print is event risk, not a reason to buy.",
    privUnlocked()
      ? `Data as of ${DATA.meta && DATA.meta.date}. Account ${fmtUSD(t.account, 0)}, cash ${fmtUSD(t.cash, 2)}, unrealized ${fmtUSD(t.gain, 0)} (${fmtPct(t.gain_pct)}).`
      : `Data as of ${DATA.meta && DATA.meta.date}. Book unrealized ${fmtPct(t.gain_pct)}. (The account's dollar size is owner-private — never state or estimate dollar amounts or share counts.)`,
    `Holdings (weight${privUnlocked() ? ", value" : ""}, P/L, verdict): ${holds}.`,
    `Daily Add/Hold/Trim calls: ${calls}.`,
    `Top of the universe by QARP: ${top}.`,
    `Additions desk (unheld, event-hooked candidates): ${adds || "none today"}. Book sector gaps: ${gaps || "none"}.`,
    `Re-score queue (fundamentals drifted, ${drift.date || "n/a"}): ${driftLine || "empty"}.`,
    `Signals — macro: ${(S.macro && S.macro.headline) || "n/a"}. Risk flags: ${risk || "none"}. Sector tape: ${sectors || "n/a"}. Catalysts ahead: ${cats || "n/a"}.`,
    dossiers ? `FULL DOSSIERS for names in this question:\n\n${dossiers}` : "",
  ].filter(Boolean).join("\n\n");
}

function botAppend(role, text) {
  const log = document.getElementById("bot-log");
  const row = document.createElement("div");
  row.className = "bot-msg " + role;
  row.textContent = text;
  log.appendChild(row);
  log.scrollTop = log.scrollHeight;
  return row;
}

async function botSend(text) {
  botAppend("user", text);
  if (!BOT_PROXY || BOT_PROXY.includes("YOUR-WORKER")) {
    botAppend("assistant", "The bot isn't connected yet. Deploy the Cloudflare Worker (qarp-bot-worker.js), add your ANTHROPIC_API_KEY secret, then paste its URL into BOT_PROXY in app.js.");
    return;
  }
  botHistory.push({ role: "user", content: text });
  if (botHistory.length > 16) botHistory = botHistory.slice(-16);
  const bubble = botAppend("assistant", "…");
  try {
    const res = await fetch(BOT_PROXY, {
      method: "POST", headers: botHeaders(),
      body: JSON.stringify({ system: buildBotContext(text), messages: botHistory }),
    });
    if (!res.ok || !res.body) { bubble.textContent = `Bot error (${res.status}). Check the Worker + API key.`; return; }
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = "", acc = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n"); buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const d = line.slice(5).trim();
        if (!d || d === "[DONE]") continue;
        try {
          const ev = JSON.parse(d);
          if (ev.type === "content_block_delta" && ev.delta && ev.delta.type === "text_delta") {
            acc += ev.delta.text; bubble.textContent = acc;
            document.getElementById("bot-log").scrollTop = 1e9;
          } else if (ev.type === "error") {
            bubble.textContent = "Bot error: " + (ev.error && ev.error.message || "unknown");
          }
        } catch (e) { /* ignore keep-alives */ }
      }
    }
    if (acc) botHistory.push({ role: "assistant", content: acc });
    else if (bubble.textContent === "…") bubble.textContent = "(no response)";
  } catch (e) {
    bubble.textContent = "Couldn't reach the bot — is the Worker URL right?";
  }
}

function initBot() {
  const fab = document.getElementById("bot-fab"), panel = document.getElementById("bot-panel");
  if (!fab || !panel) return;
  const open = () => { panel.hidden = false; fab.hidden = true; setTimeout(() => document.getElementById("bot-input").focus(), 50);
    if (!document.getElementById("bot-log").children.length) botAppend("assistant", "Hi — ask me about Jaleel's holdings, a QARP verdict, the signals, or the market. e.g. \"Why is LULU a hold?\" or \"What should I watch this week?\""); };
  fab.addEventListener("click", open);
  document.getElementById("bot-close").addEventListener("click", () => { panel.hidden = true; fab.hidden = false; });
  document.getElementById("bot-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const inp = document.getElementById("bot-input"); const v = inp.value.trim();
    if (!v) return; inp.value = ""; botSend(v);
  });
}

initTips();
initFrameworkCalc();
initInformed();
initPortfolioSubtabs();
initUniverseSubtabs();
initBot();
boot();

// asset-version bump 2026-06-30: force browser refetch (Stay Informed relevance UI was cache-stale)

/* =====================================================================================
   CHARTS TAB — "the Chart Room" + "Chart School"                          (2026-08-07)
   Boundary: charts inform TIMING only — nothing here reads into verdicts or signals.
   Data: charts/<TKR>.json = ~520 settled daily OHLCV bars (cloud-appended post-close);
   the TODAY candle is drawn live from the Finnhub quote (o/h/l/c) while the market is
   open. All indicators (MA/RSI/S&R) compute client-side from the bars. Levels are drawn
   BY RULE (swing pivots, 2.5%-clustered, >=2 touches) — never by hand, never invented.
   ===================================================================================== */
const CR = {
  tkr: null, bars: null, live: null,   // live = {o,h,l,c,d} synthetic today-candle
  range: "6M", scale: "D",
  ovl: { sr: true, ma: true, cost: true, earn: true, vol: true },
  cache: new Map(), timer: null, signals: null, lastGeo: null,
  pendingRender: false,                // a tick landed while the cursor was on the chart — applied on mouseleave
};
const CR_RANGES = { "3M": 63, "6M": 126, "1Y": 251, "2Y": 9999 };

function crSMA(vals, w) {
  const out = new Array(vals.length).fill(null); let s = 0;
  for (let i = 0; i < vals.length; i++) {
    s += vals[i]; if (i >= w) s -= vals[i - w];
    if (i >= w - 1) out[i] = s / w;
  }
  return out;
}
function crRSI(vals, w = 14) {
  const out = new Array(vals.length).fill(null);
  let ag = null, al = null, g = 0, l = 0;
  for (let i = 1; i < vals.length; i++) {
    const ch = vals[i] - vals[i - 1], up = Math.max(ch, 0), dn = Math.max(-ch, 0);
    if (i <= w) { g += up; l += dn; if (i === w) { ag = g / w; al = l / w; } }
    else { ag = (ag * (w - 1) + up) / w; al = (al * (w - 1) + dn) / w; }
    if (ag !== null) out[i] = 100 - 100 / (1 + (al > 1e-12 ? ag / al : 1e9));
  }
  return out;
}
// Swing pivots (k=3) + clustered S/R levels over the trailing window — the same rule the
// backtest used: a level is real only when >=2 confirmed swings agree within 2.5%.
function crLevels(bars, look = 190) {
  const K = 3, n = bars.c.length, piv = [];
  const lo = Math.max(K, n - look);
  for (let i = lo; i < n - K; i++) {
    let isH = true, isL = true;
    for (let j = i - K; j <= i + K; j++) {
      if (bars.h[j] > bars.h[i]) isH = false;
      if (bars.l[j] < bars.l[i]) isL = false;
    }
    if (isH) piv.push({ i, p: bars.h[i] });
    if (isL) piv.push({ i, p: bars.l[i] });
  }
  piv.sort((a, b) => a.p - b.p);
  const cls = [];
  for (const pv of piv) {
    const cl = cls.find((c) => Math.abs(pv.p - c.level) / c.level < 0.025);
    if (cl) { cl.m.push(pv); cl.level = cl.m.reduce((s, x) => s + x.p, 0) / cl.m.length; }
    else cls.push({ level: pv.p, m: [pv] });
  }
  return cls.filter((c) => c.m.length >= 2)
    .map((c) => ({ level: c.level, touches: c.m.length, last: bars.d[Math.max(...c.m.map((x) => x.i))] }));
}
async function crLoadBars(tkr) {
  // cache is PAYLOAD-DATE versioned (2026-08-10): a tab left open across sessions used to
  // serve day-old bars forever — when softRefresh rolls DATA.meta.date, bars refetch once.
  const ver = (DATA.meta && DATA.meta.date) || "";
  const hit = CR.cache.get(tkr);
  if (hit && hit._ver === ver) return hit;
  try {
    const r = await fetch(`charts/${encodeURIComponent(tkr)}.json?v=${ver}`, { cache: "no-store" });
    if (!r.ok) throw new Error("no chart data");
    const j = await r.json();
    j._ver = ver;
    CR.cache.set(tkr, j);
    return j;
  } catch (e) {
    if (hit) return hit;               // refetch failed on a roll (HTTP error OR network reject) — keep the old bars
    throw e;
  }
}
async function crSignals() {
  if (CR.signals) return CR.signals;
  try { CR.signals = await fetchFeed("signals"); }
  catch (e) { CR.signals = {}; }
  return CR.signals;
}
function crRowFor(tkr) {
  return DATA.universe.find((x) => x.ticker === tkr) || null;
}
function crHolding(tkr) {
  return DATA.portfolio.find((x) => x.ticker === tkr) || null;
}
// weekly resample (ISO week buckets by Monday) — MAs/RSI recompute on the resampled series
function crWeekly(bars) {
  const out = { d: [], o: [], h: [], l: [], c: [], v: [] };
  let wk = null;
  for (let i = 0; i < bars.d.length; i++) {
    const dt = new Date(bars.d[i] + "T00:00:00Z");
    const mon = new Date(dt); mon.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
    const key = mon.toISOString().slice(0, 10);
    if (key !== wk) {
      wk = key;
      out.d.push(bars.d[i]); out.o.push(bars.o[i]); out.h.push(bars.h[i]);
      out.l.push(bars.l[i]); out.c.push(bars.c[i]); out.v.push(bars.v[i]);
    } else {
      const j = out.d.length - 1;
      out.d[j] = bars.d[i];
      out.h[j] = Math.max(out.h[j], bars.h[i]);
      out.l[j] = Math.min(out.l[j], bars.l[i]);
      out.c[j] = bars.c[i]; out.v[j] += bars.v[i];
    }
  }
  return out;
}
// merged view = settled bars + (optionally) the live today-candle
function crView() {
  const b = CR.bars;
  if (!b) return null;
  const m = { d: b.d.slice(), o: b.o.slice(), h: b.h.slice(), l: b.l.slice(), c: b.c.slice(), v: b.v.slice() };
  if (CR.live && CR.live.d > m.d[m.d.length - 1]) {
    m.d.push(CR.live.d); m.o.push(CR.live.o); m.h.push(CR.live.h);
    m.l.push(CR.live.l); m.c.push(CR.live.c); m.v.push(0);
  }
  return CR.scale === "W" ? crWeekly(m) : m;
}

function crBuildSvg(view, feats) {
  const N = view.c.length;
  const win = Math.min(CR_RANGES[CR.range] || 126, N);
  const s0 = N - win;
  const X0 = 8, X1 = 826, Y0 = 16, Y1 = 356, VY0 = 372, VY1 = 436, W = 906, H = 462;
  const SLOTS = win + 6;
  const xs = (j) => X0 + (X1 - X0) * (j + 0.5) / SLOTS;
  let lo = Infinity, hi = -Infinity;
  for (let i = s0; i < N; i++) { lo = Math.min(lo, view.l[i]); hi = Math.max(hi, view.h[i]); }
  if (CR.ovl.cost && feats.avgCost) { lo = Math.min(lo, feats.avgCost); hi = Math.max(hi, feats.avgCost); }
  const pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad;
  const ys = (p) => Y1 - (Y1 - Y0) * (p - lo) / (hi - lo);
  let vmax = 1;
  for (let i = s0; i < N; i++) vmax = Math.max(vmax, view.v[i]);
  const yv = (v) => VY1 - (VY1 - VY0) * v / vmax;
  const cw = Math.max(1.2, (X1 - X0) / SLOTS * 0.62);
  const f1 = (x) => x.toFixed(1);
  const parts = [];
  // grid + y labels
  const span = hi - lo;
  const step = span > 400 ? 100 : span > 160 ? 50 : span > 80 ? 20 : span > 40 ? 10 : span > 16 ? 5 : span > 8 ? 2 : 1;
  for (let gp = Math.ceil(lo / step) * step; gp < hi; gp += step) {
    parts.push(`<line x1="${X0}" y1="${f1(ys(gp))}" x2="${X1}" y2="${f1(ys(gp))}" stroke="#e7e2d3"/>`);
    parts.push(`<text x="${X1 + 8}" y="${f1(ys(gp) + 3.5)}" class="cr-ax">${step < 2 ? gp.toFixed(1) : gp.toFixed(0)}</text>`);
  }
  // month/quarter ticks
  let seenM = "";
  for (let i = s0; i < N; i++) {
    const mk = view.d[i].slice(0, 7);
    if (mk !== seenM) {
      seenM = mk;
      const j = i - s0;
      if (j > 2) {
        const mo = new Date(view.d[i] + "T00:00:00Z");
        const lab = mo.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
        const showYr = mo.getUTCMonth() === 0;
        if (win <= 140 || mo.getUTCMonth() % 3 === 0) {
          parts.push(`<line x1="${f1(xs(j))}" y1="${Y0}" x2="${f1(xs(j))}" y2="${VY1}" stroke="#eeeadd"/>`);
          parts.push(`<text x="${f1(xs(j))}" y="${VY1 + 16}" class="cr-ax" text-anchor="middle">${showYr ? lab + " ’" + String(mo.getUTCFullYear()).slice(2) : lab}</text>`);
        }
      }
    }
  }
  // S/R zones — bands/lines in-plot, labels on the right-gutter TAG RAIL.
  // (The old in-plot boxes stacked onto each other and the candles painted
  // over them — user: "can't read the checkpoints". Rail tags are collision-
  // resolved below; dates live in the Trader's Read, tags stay compact.)
  const px = view.c[N - 1], yp = ys(px);
  const rail = [{ y: yp, trueY: yp, pri: 0, fill: "#15181f",
                  txt: px >= 100 ? px.toFixed(0) : px.toFixed(2) }];
  const srLines = [];
  if (CR.ovl.sr) {
    for (const c of feats.levels.filter((c) => c.level > lo && c.level < hi)) {
      const col = c.level >= px ? "#9a6b25" : "#1a2a55";
      const band = c.level * 0.006, ya = ys(c.level + band), yb = ys(c.level - band), ly = ys(c.level);
      srLines.push(`<rect x="${X0}" y="${f1(ya)}" width="${X1 - X0}" height="${f1(yb - ya)}" fill="${col}" opacity="0.08"/>`);
      srLines.push(`<line x1="${X0}" y1="${f1(ly)}" x2="${X1}" y2="${f1(ly)}" stroke="${col}" stroke-dasharray="1 3" opacity="0.7"/>`);
      rail.push({ y: ly, trueY: ly, pri: 2, fill: col,
                  txt: `${c.level >= px ? "R" : "S"} ${c.level >= 100 ? c.level.toFixed(0) : c.level.toFixed(1)} · ${c.touches}t` });
    }
  }
  // MAs
  if (CR.ovl.ma) {
    const mas = [[feats.ma20, "#2c3f77", ""], [feats.ma50, "#9a6b25", ""], [feats.ma200, "#8b8e97", "4 3"]];
    for (const [ser, col, dash] of mas) {
      const pts = [];
      for (let i = s0; i < N; i++) if (ser[i] != null) pts.push(`${f1(xs(i - s0))},${f1(ys(ser[i]))}`);
      if (pts.length > 1) parts.push(`<polyline points="${pts.join(" ")}" fill="none" stroke="${col}" stroke-width="1.4"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`);
    }
  }
  // candles + volume
  const cnd = [], vol = [];
  for (let i = s0; i < N; i++) {
    const up = view.c[i] >= view.o[i], col = up ? "#15803d" : "#be123c";
    const x = xs(i - s0);
    const isLive = CR.live && CR.scale === "D" && view.d[i] === CR.live.d;
    cnd.push(`<line x1="${f1(x)}" y1="${f1(ys(view.h[i]))}" x2="${f1(x)}" y2="${f1(ys(view.l[i]))}" stroke="${col}"/>`);
    const top = ys(Math.max(view.o[i], view.c[i]));
    const bot = Math.max(ys(Math.min(view.o[i], view.c[i])), top + 1);
    cnd.push(`<rect x="${f1(x - cw / 2)}" y="${f1(top)}" width="${f1(cw)}" height="${f1(bot - top)}" fill="${col}"${isLive ? ' opacity="0.75"' : ""}/>`);
    if (view.v[i] > 0) vol.push(`<rect x="${f1(x - cw / 2)}" y="${f1(yv(view.v[i]))}" width="${f1(cw)}" height="${f1(VY1 - yv(view.v[i]))}" fill="${col}" opacity="0.35"/>`);
  }
  parts.push(`<g>${cnd.join("")}</g>`);
  if (srLines.length) parts.push(`<g>${srLines.join("")}</g>`);  // level lines above candles — the checkpoints must be visible
  if (CR.ovl.vol) parts.push(`<g>${vol.join("")}<text x="${X0 + 2}" y="${VY0 + 9}" class="cr-ax">volume</text></g>`);
  // avg cost — dashed line in-plot, label on the rail
  if (CR.ovl.cost && feats.avgCost && feats.avgCost > lo && feats.avgCost < hi) {
    const yc = ys(feats.avgCost);
    parts.push(`<line x1="${X0}" y1="${f1(yc)}" x2="${X1}" y2="${f1(yc)}" stroke="#1a2a55" stroke-width="1.3" stroke-dasharray="7 4"/>`);
    rail.push({ y: yc, trueY: yc, pri: 1, fill: "#2c3f77", txt: `avg ${feats.avgCost.toFixed(2)}` });
  }
  // earnings marker (right gutter)
  if (CR.ovl.earn && feats.earn) {
    const xe = xs(win + 3);
    parts.push(`<g><line x1="${f1(xe)}" y1="${Y0}" x2="${f1(xe)}" y2="${Y1}" stroke="#b45309" stroke-width="1.2" stroke-dasharray="3 3"/>
      <rect x="${f1(xe - 36)}" y="${Y0}" width="72" height="28" rx="3" fill="#fdf3e7" stroke="#b45309" stroke-width="0.8"/>
      <text x="${f1(xe)}" y="${Y0 + 12}" class="cr-srlab" fill="#b45309" text-anchor="middle">earnings</text>
      <text x="${f1(xe)}" y="${Y0 + 23}" class="cr-srlab" fill="#b45309" text-anchor="middle">${feats.earn.slice(5)}</text></g>`);
  }
  // right-gutter tag rail: sort by y, sweep apart to a minimum gap, clamp to
  // the plot, connector ticks point displaced tags back at their true level
  const TAGW = 74, GAPR = 17;
  rail.sort((a, b) => a.y - b.y || a.pri - b.pri);
  for (let i = 1; i < rail.length; i++) rail[i].y = Math.max(rail[i].y, rail[i - 1].y + GAPR);
  const overflow = rail[rail.length - 1].y - (Y1 - 6);
  if (overflow > 0) for (const t of rail) t.y -= overflow;
  for (let i = 0; i < rail.length; i++)
    rail[i].y = Math.max(rail[i].y, (i ? rail[i - 1].y + GAPR : Y0 + 8));
  for (const t of rail) {
    if (Math.abs(t.y - t.trueY) > 4)
      parts.push(`<line x1="${X1}" y1="${f1(t.trueY)}" x2="${X1 + 2}" y2="${f1(t.y)}" stroke="${t.fill}" stroke-width="0.8" opacity="0.55"/>`);
    parts.push(`<rect x="${X1 + 2}" y="${f1(t.y - 8)}" width="${TAGW}" height="16" rx="2" fill="${t.fill}"${t.pri === 2 ? ' opacity="0.93"' : ""}/>
      <text x="${X1 + 2 + TAGW / 2}" y="${f1(t.y + 3.5)}" class="cr-tag" fill="#fbfbf7" text-anchor="middle">${t.txt}</text>`);
  }
  // crosshair skeleton
  parts.push(`<g id="cr-xhair" style="display:none">
    <line id="cr-xv" y1="${Y0}" y2="${VY1}" stroke="#454b57" stroke-width="0.7" stroke-dasharray="2 2"/>
    <line id="cr-xh" x1="${X0}" x2="${X1}" stroke="#454b57" stroke-width="0.7" stroke-dasharray="2 2"/></g>`);
  CR.lastGeo = { X0, X1, Y0, Y1, VY1, SLOTS, lo, hi, s0, win, W, H };
  return `<svg id="cr-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">${parts.join("")}</svg>`;
}

function crFeatures(tkr, view) {
  const b = view;
  const closes = b.c;
  const feats = {};
  feats.ma20 = crSMA(closes, 20); feats.ma50 = crSMA(closes, 50); feats.ma200 = crSMA(closes, 200);
  feats.rsi = crRSI(closes);
  feats.levels = crLevels(b, CR.scale === "W" ? 104 : 190);
  const h = crHolding(tkr);
  feats.avgCost = h ? (h.avg_cost != null ? h.avg_cost : (h.shares ? h.cost / h.shares : null)) : null;
  feats.hi52 = Math.max(...b.h.slice(-252)); feats.lo52 = Math.min(...b.l.slice(-252));
  const n = closes.length;
  feats.px = closes[n - 1];
  const v5 = b.v.slice(-6, -1).filter(Boolean), v20 = b.v.slice(-21, -1).filter(Boolean);
  feats.volRatio = v5.length && v20.length ? (v5.reduce((a, x) => a + x, 0) / v5.length) / (v20.reduce((a, x) => a + x, 0) / v20.length) : null;
  return feats;
}

// The freshness stamp (2026-08-10, promised fix): says exactly what the numbers are priced
// off — settled levels date + whether the price leg is live, today's session, or a close.
function crFreshStamp() {
  const asof = (CR.bars && CR.bars.asof) || "";
  let px;
  CR.stampLive = !!(CR.live && marketOpenNow());  // read by crLiveCandle: one rerender at the close so "price live" can't outlive the session
  if (CR.stampLive) px = "<b>price live</b>";
  else if (CR.live) px = `price from ${CR.live.d}’s session`;
  else px = `price at ${asof} close`;
  return `<span class="cr-fresh">levels from ${asof} close · ${px}</span>`;
}

function crTradersRead(tkr, view, feats) {
  const n = view.c.length, px = feats.px;
  const above = feats.levels.filter((c) => c.level >= px).sort((a, b) => a.level - b.level);
  const below = feats.levels.filter((c) => c.level < px).sort((a, b) => b.level - a.level);
  const r1 = above[0], r2 = above[1], s1 = below[0], s2 = below[1];
  const fp = (p) => "$" + (p >= 100 ? p.toFixed(0) : p.toFixed(1));
  const ma50 = feats.ma50[n - 1], ma200 = feats.ma200[n - 1], ma20 = feats.ma20[n - 1];
  const rsi = feats.rsi[n - 1];
  // trend prose from structure
  let trend;
  if (ma200 && px > ma200 && ma50 && px > ma50) trend = `Uptrend — price above the rising long-term averages; pullbacks to the averages are the pattern to watch.`;
  else if (ma200 && px < ma200 && ma50 && px < ma50) trend = `Downtrend — price below both the 50 and 200-day averages; rallies into overhead supply tend to stall until a base forms.`;
  else trend = `Transition — price is between its major averages; repair after a fall (or first crack in a trend). Structure decides from here.`;
  // washout state
  let wash = "";
  if (rsi != null && rsi < 30) wash = `<span class="cr-wash">KNIFE ZONE — RSI ${rsi.toFixed(0)}; the tested pattern waits for the cross BACK above 30</span>`;
  else {
    for (let i = Math.max(1, n - 5); i < n; i++) {
      if (feats.rsi[i - 1] != null && feats.rsi[i - 1] < 30 && feats.rsi[i] >= 30) {
        wash = `<span class="cr-wash stamped">REBOUND STAMPED ${view.d[i].slice(5)} — RSI crossed back above 30</span>`; break;
      }
    }
  }
  const u = crRowFor(tkr);
  const gate = u && u.mom ? momGate(u) : (ma20 && ma50 ? `<span class="mg mg-${px >= ma50 ? "go" : px >= ma20 ? "turn" : "wait"}">${px >= ma50 ? "GO" : px >= ma20 ? "TURN" : "WAIT"}</span>` : "—");
  const sig = CR.signals || {};
  const earn = sig.earnings_next && sig.earnings_next[tkr];
  const rows = [];
  rows.push(["Trend", trend]);
  rows.push(["Gate", `${gate} ${ma20 && ma50 ? `MA20 ${fp(ma20)} · MA50 ${fp(ma50)}${ma200 ? ` · MA200 ${fp(ma200)}` : ""}` : ""}`]);
  rows.push(["Resistance", r1 ? `${fp(r1.level)} overhead (${r1.touches} touches, last ${r1.last.slice(5)})${r2 ? `, then ${fp(r2.level)}` : ""}.` : `No tested ceiling inside this window — price is in open air near its highs.`]);
  rows.push(["Support", s1 ? `${fp(s1.level)} below (${s1.touches} touches, last ${s1.last.slice(5)})${s2 ? `, then ${fp(s2.level)}` : ""}.` : `No tested floor inside this window — the last defended shelf is below the visible range.`]);
  rows.push(["RSI(14)", rsi != null ? `${rsi.toFixed(0)} — ${rsi < 30 ? "oversold; panic zone" : rsi > 70 ? "overbought; stretched" : "neutral"}. ${wash}` : "—"]);
  if (feats.volRatio != null) rows.push(["Volume", `5-day avg ${feats.volRatio.toFixed(1)}× the 20-day — ${feats.volRatio > 1.15 ? "expanding; moves carry more conviction" : feats.volRatio < 0.85 ? "contracting; quiet tape" : "steady"}.`]);
  rows.push(["52-week", `${fp(feats.lo52)} — ${fp(feats.hi52)}; now ${((px / feats.hi52 - 1) * 100).toFixed(0)}% from the high.`]);
  if (earn) rows.push(["Event", `Earnings ${earn} — gaps ignore levels; a fresh setup after the print beats a position through it.`]);
  const html = rows.map(([k, v]) => `<div class="cr-trrow"><span class="cr-trk">${k}</span><span>${v}</span></div>`).join("");
  // playbooks (honest: risk structures, not signals — with the study numbers)
  let pb = "";
  if (r1 && ma20) {
    const entry = r1.level * 1.005, target = r2 ? r2.level : (ma50 && ma50 > entry ? ma50 : feats.hi52);
    const stop = s1 ? Math.min(s1.level * 0.99, ma20 * 0.99) : ma20 * 0.99;
    const rr = (target - entry) / Math.max(entry - stop, 0.01);
    pb += `<div class="cr-pb"><div class="cr-pbh">Breakout structure <span class="cr-lessonlink" onclick="openLesson(9)">lesson 09 →</span></div>
      A close above <b>${fp(entry)}</b> (the ${r1.touches}-touch ceiling) opens the road toward <b>${fp(target)}</b>; stop under <b>${fp(stop)}</b> → reward-to-risk ≈ <b>${rr > 0 ? rr.toFixed(1) : "—"}</b>.
      <i>Our own 50-name test: breakouts alone carried no edge — this is a risk template, not a signal.</i></div>`;
  }
  if (s1) {
    pb += `<div class="cr-pb"><div class="cr-pbh">Pullback structure <span class="cr-lessonlink" onclick="openLesson(4)">lesson 04 →</span></div>
      Patient bids at the <b>${fp(s1.level)}</b> shelf (${s1.touches} touches), stop just beneath it — tighter risk, better price, may never fill.
      <i>Best used with the washout stamp below.</i></div>`;
  }
  pb += `<div class="cr-pb cr-pb-study"><div class="cr-pbh">What our data says <span class="cr-lessonlink" onclick="openLesson(11)">lesson 11 →</span></div>
    Across 50 of our own names, the only entry timing that stayed positive everywhere: <b>buy weakness after it stabilizes</b> —
    RSI crossing back above 30 ran ≈ +2–4% vs untimed entry over the next quarter (fails ~1 name in 3; suggestive, not proven). Chasing strength tested at zero.</div>`;
  return `<h3>the Trader’s Read</h3>
    <div class="cr-read-note">Auto-written from this chart’s computed features — education, not a signal. Levels are rule-drawn (swing clusters, touch-counted). ${crFreshStamp()}</div>
    ${html}<h3 style="margin-top:16px">Entry structures</h3>${pb}`;
}

function crRenderRoom() {
  const el = document.getElementById("cr-room-body");
  if (!CR.bars) { el.innerHTML = `<div class="cr-empty">Pick a name to open its chart.</div>`; return; }
  const tkr = CR.tkr;
  const view = crView();
  const feats = crFeatures(tkr, view);
  const sig = CR.signals || {};
  feats.earn = sig.earnings_next && sig.earnings_next[tkr];
  const u = crRowFor(tkr), h = crHolding(tkr);
  const name = (u && u.name) || (h && h.name) || "";
  const sect = (u && u.sector) || "";
  // live candle close first: for non-holdings the payload price can lag the candle the
  // plan below just priced — the header must agree with the plan (2026-08-10 fix)
  const px = (CR.live && CR.live.c) || (h && h.price) || (u && u.price) || feats.px;
  // day% follows the same source as the price — a live candle close next to a payload-stale
  // day% chip read as a contradiction on non-holdings
  const dp = (CR.live && CR.live.dp != null) ? CR.live.dp
    : (h && h.day_pct) != null ? h.day_pct : (u && u.day_pct);
  const verd = (u && u.verdict) || (h && h.verdict) || "";
  const wt = h ? ` · ${h.weight_pct}% of book` : "";
  const svg = crBuildSvg(view, feats);
  el.innerHTML = `
    <div class="cr-grid"><div>
      <div class="cr-tickhead">
        <span class="cr-tk">${esc(tkr)}</span><span class="cr-nm">${esc(name)}${sect ? " · " + esc(sect) : ""}${wt}</span>
        <span class="cr-px">${fmtUSD(px, 2)}</span>
        ${dp != null ? `<span class="cr-dd ${signClass(dp)}">${fmtPct(dp)}</span>` : ""}
        ${verd ? verdictBadge(verd) : ""}
        <span class="cr-chip52">52w ${feats.lo52 >= 100 ? feats.lo52.toFixed(0) : feats.lo52.toFixed(1)} — ${feats.hi52 >= 100 ? feats.hi52.toFixed(0) : feats.hi52.toFixed(1)}</span>${extChip(h || u)}
      </div>
      <div class="cr-ctl">
        <div class="cr-ranges">
          ${Object.keys(CR_RANGES).map((r) => `<button class="cr-rbtn${CR.range === r ? " on" : ""}" data-crr="${r}">${r}</button>`).join("")}
          <span class="cr-rsep"></span>
          <button class="cr-rbtn cr-scale${CR.scale === "D" ? " on" : ""}" data-crs="D">D</button>
          <button class="cr-rbtn cr-scale${CR.scale === "W" ? " on" : ""}" data-crs="W">W</button>
        </div>
        <div class="cr-ovl">
          <label><input type="checkbox" data-cro="sr"${CR.ovl.sr ? " checked" : ""}>S/R levels</label>
          <label><input type="checkbox" data-cro="ma"${CR.ovl.ma ? " checked" : ""}>MA 20·50·200</label>
          ${feats.avgCost ? `<label><input type="checkbox" data-cro="cost"${CR.ovl.cost ? " checked" : ""}>my cost</label>` : ""}
          ${feats.earn ? `<label><input type="checkbox" data-cro="earn"${CR.ovl.earn ? " checked" : ""}>earnings</label>` : ""}
          <label><input type="checkbox" data-cro="vol"${CR.ovl.vol ? " checked" : ""}>volume</label>
        </div>
      </div>
      <div class="cr-chartcard"><div id="cr-readout"></div>${svg}</div>
      <div class="cr-foot">Settled daily bars through ${esc(CR.bars.asof || "")}${CR.live ? " + today’s live candle from the quote feed" : ""}.
        Levels are computed from swing highs &amp; lows (2.5%-clustered, touch-counted) — drawn by rule, never by hand. Crosshair: move your cursor over the chart.</div>
      ${crDeskPlan(tkr, view, feats)}
    </div>
    <div class="cr-read">${crTradersRead(tkr, view, feats)}</div></div>`;
  // wire controls
  el.querySelectorAll("[data-crr]").forEach((b) => b.addEventListener("click", () => { CR.range = b.dataset.crr; crRenderRoom(); }));
  el.querySelectorAll("[data-crs]").forEach((b) => b.addEventListener("click", () => { CR.scale = b.dataset.crs; crRenderRoom(); }));
  el.querySelectorAll("[data-cro]").forEach((c) => c.addEventListener("change", () => { CR.ovl[c.dataset.cro] = c.checked; crRenderRoom(); }));
  crWireCrosshair(view);
  crMarkChips();
}
function crWireCrosshair(view) {
  const svg = document.getElementById("cr-svg"), ro = document.getElementById("cr-readout");
  if (!svg || !CR.lastGeo) return;
  const G = CR.lastGeo;
  svg.addEventListener("mousemove", (e) => {
    const r = svg.getBoundingClientRect();
    const vx = (e.clientX - r.left) * G.W / r.width, vy = (e.clientY - r.top) * G.H / r.height;
    const xh = document.getElementById("cr-xhair");
    if (vx < G.X0 || vx > G.X1 || vy > G.VY1) { xh.style.display = "none"; ro.style.display = "none"; return; }
    let j = Math.round((vx - G.X0) * G.SLOTS / (G.X1 - G.X0) - 0.5);
    j = Math.max(0, Math.min(j, G.win - 1));
    const i = G.s0 + j;
    const bx = G.X0 + (G.X1 - G.X0) * (j + 0.5) / G.SLOTS;
    xh.style.display = "";
    document.getElementById("cr-xv").setAttribute("x1", bx); document.getElementById("cr-xv").setAttribute("x2", bx);
    document.getElementById("cr-xh").setAttribute("y1", vy); document.getElementById("cr-xh").setAttribute("y2", vy);
    const cp = (G.lo + (G.Y1 - vy) * (G.hi - G.lo) / (G.Y1 - G.Y0));
    ro.style.display = "";
    const fm = (x) => x >= 100 ? x.toFixed(1) : x.toFixed(2);
    ro.innerHTML = `<b>${view.d[i]}</b> &nbsp;O ${fm(view.o[i])} &nbsp;H ${fm(view.h[i])} &nbsp;L ${fm(view.l[i])} &nbsp;C <b>${fm(view.c[i])}</b>${view.v[i] ? ` &nbsp;V ${(view.v[i] / 1e6).toFixed(1)}M` : ""}${vy <= G.Y1 ? ` &nbsp;·&nbsp; ${fm(cp)}` : ""}`;
  });
  svg.addEventListener("mouseleave", () => {
    const xh = document.getElementById("cr-xhair");
    if (xh) xh.style.display = "none";
    ro.style.display = "none";
    if (CR.pendingRender) crRerender();  // a tick landed mid-hover — apply it now
  });
}
// Apply a fresh quote to the open chart: sets the live today-candle and re-renders the room,
// which recomputes EVERYTHING downstream (Desk Plan, Trader's Read, RSI state, R:R) from the
// live close. Callers: the holdings tick (zero-cost feed) + crLiveCandle (non-holdings).
function crApplyQuote(q) {
  if (!CR.bars || !q || !(q.c > 0) || !(q.o > 0) || !q.t) return;
  const qd = new Date(q.t * 1000).toISOString().slice(0, 10);
  if (qd <= CR.bars.d[CR.bars.d.length - 1]) return;  // settled bar already covers this session
  const L = CR.live;
  if (L && L.d === qd && L.c === q.c && L.h === q.h && L.l === q.l) return; // unchanged tick — skip the rebuild
  CR.live = { d: qd, o: q.o, h: q.h, l: q.l, c: q.c, dp: typeof q.dp === "number" ? +q.dp.toFixed(2) : null };
  crRerender();
}
// Hover-safe re-render: a full innerHTML swap mid-crosshair would yank the readout out from
// under the cursor — defer the render until the mouse leaves the chart. Desktop only: touch
// :hover is sticky after a tap and mouseleave may never fire, which would park renders forever.
function crRerender() {
  const svg = document.getElementById("cr-svg");
  if (svg && matchMedia("(hover: hover)").matches && svg.matches(":hover")) { CR.pendingRender = true; return; }
  CR.pendingRender = false;
  crRenderRoom();
}
async function crLiveCandle() {
  if (!CR.tkr || !CR.bars) return;
  // long-lived tabs: when softRefresh rolls the payload date, refetch settled bars once so
  // the levels/asof roll forward too (runs market-open or closed — it's a static-file fetch)
  const ver = (DATA.meta && DATA.meta.date) || "";
  if (CR.bars._ver !== ver) {
    const tkr = CR.tkr, prev = CR.bars;
    try {
      const bars = await crLoadBars(tkr);
      if (CR.tkr !== tkr) return;      // user switched charts mid-refetch — same race guard as openChart
      const advanced = bars.d[bars.d.length - 1] > prev.d[prev.d.length - 1];
      // a payload roll whose bars did NOT advance = lagging charts/ deploy or a BLD-style
      // stale hole — don't latch the new version; the next tick retries the fetch
      if (bars !== prev && !advanced) bars._ver = prev._ver;
      CR.bars = bars;
      if (CR.live && CR.live.d <= CR.bars.d[CR.bars.d.length - 1]) CR.live = null; // candle settled into the bars
      if (advanced) crRerender();
    } catch (e) { /* keep the old bars — the freshness stamp says what they are */ }
  }
  if (!marketOpenNow()) {
    // one-shot rerender at the open->closed transition so a rendered "price live" stamp
    // can't outlive the session (crFreshStamp resets CR.stampLive on that render)
    if (CR.stampLive) crRerender();
    return;
  }
  if (Date.now() < throttleUntil) return;
  // holdings are fed by the holdings tick's own quotes (crApplyQuote hook) — once a candle
  // exists, a second fetch here would just double-spend the 429 budget. First candle after
  // chart-open still fetches directly so the room doesn't sit candle-less for up to 60s.
  if (CR.live && crHolding(CR.tkr)) return;
  try {
    const tkr = CR.tkr;
    const q = await fetchQuote(tkr);
    if (CR.tkr !== tkr) return;        // switched mid-flight — never paint one name's quote on another's chart
    crApplyQuote(q);
  } catch (e) { /* quiet — the stamp reads "at close" until a quote lands */ }
}
async function openChart(tkr) {
  const btn = document.querySelector('.tab[data-tab="charts"]');
  if (btn && !btn.classList.contains("active")) btn.click();
  crShowSub("room");
  // CR.bars nulls too: leaving the OLD name's bars up during the await let a mid-load tick
  // render the new header over the old levels (the chimera the race guard below closes)
  CR.tkr = tkr; CR.live = null; CR.bars = null;
  try { localStorage.setItem("jc_chart_tkr", tkr); } catch (e) {}
  const el = document.getElementById("cr-room-body");
  el.innerHTML = `<div class="cr-empty">Loading ${esc(tkr)}…</div>`;
  try {
    await crSignals();
    const bars = await crLoadBars(tkr);
    // race guard (2026-08-10): two overlapping openCharts (auto-open + a chip click) used to
    // let the LAST resolver own CR.bars regardless of CR.tkr — one name's header over another
    // name's levels. If a later open superseded this one, stand down.
    if (CR.tkr !== tkr) return;
    CR.bars = bars;
    crRenderRoom();
    crLiveCandle();
  } catch (e) {
    if (CR.tkr !== tkr) return;
    CR.bars = null;
    el.innerHTML = `<div class="cr-empty">No chart data for ${esc(tkr)} yet — bars are baked daily; new names appear after the next cloud build.</div>`;
  }
}
function crMarkChips() {
  document.querySelectorAll(".cr-chip").forEach((c) => c.classList.toggle("on", c.dataset.tk === CR.tkr));
}
function crAllNames() {
  const seen = new Set(), out = [];
  for (const p of DATA.portfolio) { if (!seen.has(p.ticker)) { seen.add(p.ticker); out.push({ t: p.ticker, n: p.name || "" }); } }
  for (const u of DATA.universe) { if (!seen.has(u.ticker)) { seen.add(u.ticker); out.push({ t: u.ticker, n: u.name || "" }); } }
  return out;
}
function crShowSub(which) {
  document.querySelectorAll("#c-subtabs .csub-btn").forEach((b) => b.classList.toggle("active", b.dataset.csub === which));
  document.querySelectorAll("#tab-charts .csub").forEach((p) => p.classList.toggle("active", p.id === "csub-" + which));
  document.getElementById("cr-title").textContent = which === "school" ? "Chart School" : "the Chart Room";
  if (which === "school") renderSchool();
}
function openLesson(nn) {
  crShowSub("school");
  const anchor = document.getElementById("cs-l" + nn);
  if (anchor) anchor.scrollIntoView({ block: "start", behavior: "smooth" });
}
function enterCharts() {
  if (!CR.tkr) {
    let last = null;
    try { last = localStorage.getItem("jc_chart_tkr"); } catch (e) {}
    const biggest = DATA.portfolio.slice().sort((a, b) => b.value - a.value)[0];
    openChart(last || (biggest && biggest.ticker) || DATA.universe[0].ticker);
    const chips = document.getElementById("cr-holdchips");
    if (chips && !chips.childElementCount) {
      chips.innerHTML = DATA.portfolio.slice().sort((a, b) => b.value - a.value).slice(0, 8)
        .map((p) => `<button class="cr-chip" data-tk="${esc(p.ticker)}">${esc(p.ticker)}</button>`).join("");
      chips.querySelectorAll(".cr-chip").forEach((c) => c.addEventListener("click", () => openChart(c.dataset.tk)));
    }
  }
  if (CR.timer) clearInterval(CR.timer);
  CR.timer = setInterval(crLiveCandle, 60000);
}
function leaveCharts() { if (CR.timer) { clearInterval(CR.timer); CR.timer = null; } }
function initCharts() {
  document.querySelectorAll("#c-subtabs .csub-btn").forEach((b) =>
    b.addEventListener("click", () => crShowSub(b.dataset.csub)));
  const inp = document.getElementById("cr-search"), list = document.getElementById("cr-search-list");
  if (!inp) return;
  let selIdx = -1;
  function hide() { list.hidden = true; selIdx = -1; }
  function show(items) {
    if (!items.length) { hide(); return; }
    list.innerHTML = items.map((x, i) => `<div class="cr-search-item${i === selIdx ? " sel" : ""}" data-tk="${esc(x.t)}"><b>${esc(x.t)}</b><span>${esc(x.n)}</span></div>`).join("");
    list.hidden = false;
    list.querySelectorAll(".cr-search-item").forEach((r) => r.addEventListener("mousedown", (e) => { e.preventDefault(); openChart(r.dataset.tk); inp.value = ""; hide(); }));
  }
  function matches() {
    const q = inp.value.trim().toUpperCase();
    // DATA is a top-level `let`, NOT window.DATA — typeof is the only safe pre-unlock probe
    if (!q || typeof DATA === "undefined" || !DATA) return [];
    const all = crAllNames();
    const pri = all.filter((x) => x.t.startsWith(q));
    const sec = all.filter((x) => !x.t.startsWith(q) && (x.t.includes(q) || x.n.toUpperCase().includes(q)));
    return pri.concat(sec).slice(0, 12);
  }
  inp.addEventListener("input", () => { selIdx = -1; show(matches()); });
  inp.addEventListener("keydown", (e) => {
    const items = matches();
    if (e.key === "ArrowDown") { e.preventDefault(); selIdx = Math.min(selIdx + 1, items.length - 1); show(items); }
    else if (e.key === "ArrowUp") { e.preventDefault(); selIdx = Math.max(selIdx - 1, 0); show(items); }
    else if (e.key === "Enter") { e.preventDefault(); const pick = items[Math.max(selIdx, 0)]; if (pick) { openChart(pick.t); inp.value = ""; hide(); } }
    else if (e.key === "Escape") hide();
  });
  inp.addEventListener("blur", () => setTimeout(hide, 150));
}
initCharts();

/* ---------- Chart School: the curriculum ---------- */
function crMiniChart(kind, bars) {
  const n = bars.c.length, s0 = Math.max(0, n - 30);
  const seg = { o: bars.o.slice(s0), h: bars.h.slice(s0), l: bars.l.slice(s0), c: bars.c.slice(s0) };
  const m = seg.c.length;
  let lo = Math.min(...seg.l), hi = Math.max(...seg.h);
  const mx = (j) => 5 + j * 106 / (m - 1);
  const my = (p) => 62 - 54 * (p - lo) / (hi - lo);
  const parts = [];
  if (kind === "line") {
    parts.push(`<polyline points="${seg.c.map((c, j) => `${mx(j).toFixed(1)},${my(c).toFixed(1)}`).join(" ")}" fill="none" stroke="#1a2a55" stroke-width="1.5"/>`);
  } else if (kind === "bars") {
    for (let j = 0; j < m; j++) {
      const col = seg.c[j] >= seg.o[j] ? "#15803d" : "#be123c", x = mx(j);
      parts.push(`<line x1="${x.toFixed(1)}" y1="${my(seg.h[j]).toFixed(1)}" x2="${x.toFixed(1)}" y2="${my(seg.l[j]).toFixed(1)}" stroke="${col}"/>`);
      parts.push(`<line x1="${(x - 1.6).toFixed(1)}" y1="${my(seg.o[j]).toFixed(1)}" x2="${x.toFixed(1)}" y2="${my(seg.o[j]).toFixed(1)}" stroke="${col}"/>`);
      parts.push(`<line x1="${x.toFixed(1)}" y1="${my(seg.c[j]).toFixed(1)}" x2="${(x + 1.6).toFixed(1)}" y2="${my(seg.c[j]).toFixed(1)}" stroke="${col}"/>`);
    }
  } else if (kind === "candle" || kind === "ha") {
    let series = seg;
    if (kind === "ha") {
      let ho = null, hc = null; const hs = { o: [], h: [], l: [], c: [] };
      for (let j = 0; j < m; j++) {
        const c2 = (seg.o[j] + seg.h[j] + seg.l[j] + seg.c[j]) / 4;
        const o2 = ho === null ? (seg.o[j] + seg.c[j]) / 2 : (ho + hc) / 2;
        hs.o.push(o2); hs.c.push(c2); hs.h.push(Math.max(seg.h[j], o2, c2)); hs.l.push(Math.min(seg.l[j], o2, c2));
        ho = o2; hc = c2;
      }
      series = hs;
    }
    for (let j = 0; j < m; j++) {
      const col = series.c[j] >= series.o[j] ? "#15803d" : "#be123c", x = mx(j);
      parts.push(`<line x1="${x.toFixed(1)}" y1="${my(series.h[j]).toFixed(1)}" x2="${x.toFixed(1)}" y2="${my(series.l[j]).toFixed(1)}" stroke="${col}" stroke-width="0.8"/>`);
      const t = my(Math.max(series.o[j], series.c[j])), b = Math.max(my(Math.min(series.o[j], series.c[j])), t + 0.8);
      parts.push(`<rect x="${(x - 1.4).toFixed(1)}" y="${t.toFixed(1)}" width="2.8" height="${(b - t).toFixed(1)}" fill="${col}"/>`);
    }
  }
  return `<svg viewBox="0 0 116 70" xmlns="http://www.w3.org/2000/svg">${parts.join("")}</svg>`;
}
function renderSchool() {
  const el = document.getElementById("cs-body");
  if (!el || el._rendered) return;
  el._rendered = true;
  const TOC = [
    "Reading a candle", "Chart types", "Trend & market structure", "Support, resistance & the role flip",
    "Volume — the fuel gauge", "Moving averages & our Gate", "Continuation patterns", "Reversal patterns",
    "Breakouts — and bull traps", "Entries, stops & risk-reward", "What our own data says",
  ];
  const card = (nn, title, fig, body, live, liveTk) => `
    <div class="cs-card${nn === 11 ? " cs-wide" : ""}" id="cs-l${nn}">
      <span class="cs-lk">Lesson ${String(nn).padStart(2, "0")}</span><h4>${title}</h4>
      ${fig ? `<figure>${fig}</figure>` : ""}${body}
      ${live ? `<span class="cs-live" onclick="openChart('${liveTk}')">See it live: ${live} →</span>` : ""}</div>`;
  const D = "cs-dlab", DB = "cs-dlab-b";
  const figCandle = `<svg viewBox="0 0 280 150" xmlns="http://www.w3.org/2000/svg">
    <line x1="90" y1="18" x2="90" y2="132" stroke="#15803d" stroke-width="2"/><rect x="72" y="45" width="36" height="60" fill="#15803d"/>
    <text x="120" y="22" class="${D}">high</text><text x="120" y="50" class="${D}">close</text>
    <text x="120" y="108" class="${D}">open</text><text x="120" y="133" class="${D}">low</text>
    <line x1="210" y1="30" x2="210" y2="120" stroke="#be123c" stroke-width="2"/><rect x="192" y="52" width="36" height="45" fill="#be123c"/>
    <text x="56" y="145" class="${D}">buyer’s day</text><text x="180" y="145" class="${D}">seller’s day</text></svg>`;
  const figTrend = `<svg viewBox="0 0 280 150" xmlns="http://www.w3.org/2000/svg">
    <polyline points="10,120 40,86 62,104 96,62 120,84 156,40 180,58 214,22" fill="none" stroke="#15803d" stroke-width="2"/>
    <circle cx="62" cy="104" r="3" fill="none" stroke="#15803d" stroke-width="1.4"/><circle cx="120" cy="84" r="3" fill="none" stroke="#15803d" stroke-width="1.4"/>
    <text x="12" y="30" class="${DB}" fill="#15803d">uptrend: higher highs + higher lows</text>
    <text x="52" y="122" class="${D}">HL</text><text x="112" y="100" class="${D}">HL</text>
    <polyline points="216,118 236,96 248,112 266,84" fill="none" stroke="#be123c" stroke-width="1.6"/>
    <text x="272" y="138" class="${D}" fill="#be123c" text-anchor="end">break of structure = first warning</text></svg>`;
  const figSR = `<svg viewBox="0 0 280 150" xmlns="http://www.w3.org/2000/svg">
    <line x1="12" y1="78" x2="268" y2="78" stroke="#9a6b25" stroke-width="1.4" stroke-dasharray="5 3"/>
    <polyline points="14,120 40,84 58,112 84,82 104,116 128,80 150,58 172,40 192,60 210,74 228,52 252,30" fill="none" stroke="#1a2a55" stroke-width="2"/>
    <circle cx="40" cy="84" r="3.5" fill="none" stroke="#be123c" stroke-width="1.5"/><circle cx="84" cy="82" r="3.5" fill="none" stroke="#be123c" stroke-width="1.5"/>
    <circle cx="128" cy="80" r="3.5" fill="none" stroke="#be123c" stroke-width="1.5"/><circle cx="210" cy="74" r="3.5" fill="none" stroke="#15803d" stroke-width="1.5"/>
    <text x="26" y="103" class="${D}">3 touches = resistance</text><text x="140" y="48" class="${D}">breakout</text>
    <text x="196" y="95" class="${D}">retest → support</text>
    <path d="M210,64 l0,-14 l-4,5 m4,-5 l4,5" stroke="#15803d" stroke-width="1.6" fill="none"/></svg>`;
  const figVol = `<svg viewBox="0 0 280 150" xmlns="http://www.w3.org/2000/svg">
    <line x1="12" y1="60" x2="268" y2="60" stroke="#9a6b25" stroke-width="1.2" stroke-dasharray="5 3"/>
    <polyline points="14,100 40,72 62,90 88,66 112,84 134,64 150,52 172,40" fill="none" stroke="#1a2a55" stroke-width="2"/>
    ${[14,26,38,50,62,74,86,98,110,122].map((x,i)=>`<rect x="${x+2}" y="${132-8-(i%3)*4}" width="6" height="${8+(i%3)*4}" fill="#8b8e97" opacity="0.5"/>`).join("")}
    <rect x="136" y="108" width="6" height="32" fill="#15803d" opacity="0.8"/><rect x="148" y="102" width="6" height="38" fill="#15803d" opacity="0.8"/>
    <rect x="160" y="112" width="6" height="28" fill="#15803d" opacity="0.8"/>
    <text x="132" y="100" class="${DB}" fill="#15803d">volume expands = real</text>
    <text x="16" y="30" class="${D}">a breakout without volume is a rumor</text></svg>`;
  const figMA = `<svg viewBox="0 0 280 150" xmlns="http://www.w3.org/2000/svg">
    <polyline points="12,40 34,58 52,46 70,72 88,62 106,92 124,84 142,108 160,96 178,116 196,102 214,86 232,72 252,56" fill="none" stroke="#15181f" stroke-width="1.6"/>
    <path d="M12,60 C 60,64 110,96 160,110 C 190,114 225,96 252,74" fill="none" stroke="#2c3f77" stroke-width="1.6"/>
    <path d="M12,78 C 70,74 130,96 190,104 C 215,106 235,100 252,92" fill="none" stroke="#9a6b25" stroke-width="1.6"/>
    <circle cx="238" cy="82" r="4" fill="#fbfbf7" stroke="#15803d" stroke-width="2"/>
    <text x="252" y="66" class="${DB}" fill="#15803d" text-anchor="end">cross = GO</text>
    <text x="140" y="132" class="${D}" text-anchor="middle">under both = WAIT · between = TURN · above = GO</text>
    <text x="16" y="55" class="${D}" fill="#2c3f77">MA20</text><text x="16" y="92" class="${D}" fill="#9a6b25">MA50</text></svg>`;
  const figCont = `<svg viewBox="0 0 280 150" xmlns="http://www.w3.org/2000/svg">
    <polyline points="10,120 26,100 40,108 56,84 70,92 84,66" fill="none" stroke="#1a2a55" stroke-width="2"/>
    <polyline points="84,66 94,74 104,68 114,78 124,72" fill="none" stroke="#1a2a55" stroke-width="1.5"/>
    <line x1="80" y1="60" x2="128" y2="70" stroke="#9a6b25" stroke-dasharray="4 3"/><line x1="84" y1="82" x2="130" y2="90" stroke="#9a6b25" stroke-dasharray="4 3"/>
    <polyline points="124,72 140,52 154,38" fill="none" stroke="#15803d" stroke-width="2.2"/>
    <text x="14" y="52" class="${D}">flag</text>
    <polyline points="168,118 184,92 196,104 210,84 222,94 236,80 250,88 262,78" fill="none" stroke="#1a2a55" stroke-width="1.8"/>
    <line x1="180" y1="86" x2="264" y2="74" stroke="#9a6b25" stroke-dasharray="4 3"/><line x1="176" y1="122" x2="264" y2="92" stroke="#9a6b25" stroke-dasharray="4 3"/>
    <text x="188" y="140" class="${D}">triangle: range tightens, then resolves</text></svg>`;
  const figRev = `<svg viewBox="0 0 280 150" xmlns="http://www.w3.org/2000/svg">
    <polyline points="10,120 30,60 48,88 68,58 88,124" fill="none" stroke="#1a2a55" stroke-width="2"/>
    <line x1="16" y1="90" x2="92" y2="90" stroke="#be123c" stroke-dasharray="4 3"/>
    <text x="16" y="140" class="${D}">double top: M shape, neckline breaks</text>
    <polyline points="150,120 168,84 182,98 198,52 214,96 230,80 248,122" fill="none" stroke="#1a2a55" stroke-width="2"/>
    <line x1="156" y1="98" x2="252" y2="98" stroke="#be123c" stroke-dasharray="4 3"/>
    <text x="164" y="140" class="${D}">head &amp; shoulders</text></svg>`;
  const figBrk = `<svg viewBox="0 0 280 150" xmlns="http://www.w3.org/2000/svg">
    <line x1="12" y1="64" x2="130" y2="64" stroke="#9a6b25" stroke-width="1.3" stroke-dasharray="5 3"/>
    <polyline points="14,110 34,72 52,96 74,68 92,88 110,58 124,44" fill="none" stroke="#15803d" stroke-width="2"/>
    <text x="16" y="38" class="${DB}" fill="#15803d">clean break: close + volume + hold</text>
    <line x1="152" y1="64" x2="268" y2="64" stroke="#9a6b25" stroke-width="1.3" stroke-dasharray="5 3"/>
    <polyline points="154,108 176,70 192,92 210,58 224,52 238,74 252,102 264,118" fill="none" stroke="#be123c" stroke-width="2"/>
    <circle cx="224" cy="52" r="4" fill="none" stroke="#be123c" stroke-width="1.5"/>
    <text x="160" y="140" class="${D}" fill="#be123c">bull trap: pokes above, closes back under</text></svg>`;
  const figRR = `<svg viewBox="0 0 280 150" xmlns="http://www.w3.org/2000/svg">
    <line x1="30" y1="96" x2="250" y2="96" stroke="#1a2a55" stroke-width="1.4"/>
    <line x1="30" y1="118" x2="250" y2="118" stroke="#be123c" stroke-width="1.2" stroke-dasharray="4 3"/>
    <line x1="30" y1="40" x2="250" y2="40" stroke="#15803d" stroke-width="1.2" stroke-dasharray="4 3"/>
    <text x="34" y="90" class="${D}">entry — at the level, never mid-air</text>
    <text x="34" y="132" class="${D}" fill="#be123c">stop — where the idea is WRONG</text>
    <text x="34" y="34" class="${D}" fill="#15803d">target — next tested level</text>
    <path d="M262,96 L262,118" stroke="#be123c" stroke-width="2"/><path d="M262,96 L262,40" stroke="#15803d" stroke-width="2"/>
    <text x="268" y="112" class="${D}" fill="#be123c">1R</text><text x="268" y="66" class="${D}" fill="#15803d">2.5R</text></svg>`;
  const study = `
    <p><b>We do not teach folklore here.</b> Before this page shipped, we backtested the entry rules it explains on our own
    universe — 15 random names, then 74 rule variants, then the winners frozen and retested on 35 names the search had never
    seen (50 names, 5 years, entry at next day’s open, every method judged against each stock’s own drift — code audited for
    look-ahead, results reproduced independently). The full result, unvarnished:</p>
    <table class="cs-tbl"><tr><th>Entry rule</th><th>Sample 1 (15)</th><th>Sample 2 (15)</th><th>Sample 3 (20)</th><th>Verdict</th></tr>
    <tr><td>Breakout (fresh 50-day high)</td><td class="neg">−0.4%</td><td class="neg">−1.2%</td><td>—</td><td>no edge, worst stop-race odds</td></tr>
    <tr><td>Breakout + heavy volume</td><td class="neg">−2.1%</td><td class="neg">−4.8%</td><td>—</td><td>negative both samples</td></tr>
    <tr><td>Pullback to support (uptrend)</td><td class="neg">−2.0%</td><td>+0.7%</td><td>—</td><td>negative in every robustness run</td></tr>
    <tr><td>Golden cross / MA50 reclaim</td><td>≈0</td><td>flips sign</td><td>—</td><td>regime-dependent noise</td></tr>
    <tr><td><b>RSI(14) rebound through 30</b></td><td class="pos">+2.0% · 11/15</td><td class="pos">+1.9% · 9/15</td><td class="pos">+4.1% · 14/20</td><td><b>only rule positive everywhere</b></td></tr></table>
    <p>Read the last row honestly: <b>+2–4% median over the following quarter, works on roughly 2 names in 3, and the sample
    cannot statistically separate it from timing luck</b> (oversold rebounds cluster in market-wide selloffs, so 50 names are
    really a handful of independent episodes). No rule reached 80% of names — nothing does; anyone claiming otherwise is
    selling an overfit backtest. What survives: <b>entries don’t create edge — they structure risk.</b> The one directional
    truth in our data favors <b>buying weakness after it stabilizes</b> on already-vetted names, never chasing strength.
    That is exactly how this desk already adds. The verdict decides <i>what</i>; the washout stamp helps with <i>when</i>.</p>`;
  el.innerHTML = `
    <div class="cs-cols">
      <div class="cs-toc"><h3>the Curriculum</h3>
        <ol>${TOC.map((t, i) => `<li onclick="openLesson(${i + 1})">${t}</li>`).join("")}</ol>
        <p class="cs-toc-note">Short lessons, hand-drawn figures, and — where we make a claim — our own tested numbers.
        Every “see it live” opens a real chart from this universe.</p></div>
      <div><div class="cs-lgrid">
        ${card(1, "Reading a candle", figCandle,
          `<p>One candle is one session’s argument between buyers and sellers: the <b>body</b> is where it settled, the
          <b>wicks</b> are where it was refused. Long lower wicks at a support level mean buyers showed up into the fall —
          that is the entire grammar; everything else is sentences built from it.</p>`, "the July defense on RKLB", "RKLB")}
        ${card(2, "Chart types", `<div class="cs-types" id="cs-types"></div>`,
          `<p>The same days, four dialects. <b>Line</b> shows the path, <b>OHLC bars</b> add each day’s range,
          <b>candlesticks</b> make the buyer/seller fight visible at a glance, and <b>Heikin-Ashi</b> averages the noise away
          to show the trend’s spine. The Chart Room speaks candlestick; know the others exist.</p>`, null, null)}
        ${card(3, "Trend & market structure", figTrend,
          `<p>A trend is just a staircase: <b>higher highs and higher lows</b> going up, lower ones going down. The market
          tips its hand at the joints — when a stock stops making higher lows, the staircase is broken <i>before</i> the
          averages notice. Structure first, indicators second.</p>`, "NVDA’s staircase", "NVDA")}
        ${card(4, "Support, resistance & the role flip", figSR,
          `<p>A level the market rejects repeatedly is a memory. <b>Support</b> is where regret and waiting bids live;
          <b>resistance</b> is where trapped buyers wait to get out even. When price finally breaks a ceiling and
          <b>retests it from above</b>, the trapped side flips — the old ceiling becomes a floor, with the stop just
          beneath it. Our levels are computed, never drawn by eye: swing points, clustered, touch-counted.</p>`, "the tested shelf on SAP", "SAP")}
        ${card(5, "Volume — the fuel gauge", figVol,
          `<p>Price says what moved; volume says <b>who showed up</b>. A breakout on expanding volume is participation; the
          same candle on silence is a rumor. In our own test, volume alone rescued nothing (breakout + heavy volume still
          tested negative) — treat it as a <b>veto</b>, not a green light.</p>`, null, null)}
        ${card(6, "Moving averages & our Gate", figMA,
          `<p>An MA is the crowd’s average memory of price. Trend traders don’t predict — they stand aside below it, lean in
          above it. This is precisely the <b>GO / TURN / WAIT</b> gate printed all over this site; in the Chart Room you
          finally <i>see</i> the lines it reads.</p>`, "the gate on your largest holding", "RKLB")}
        ${card(7, "Continuation patterns", figCont,
          `<p>Strong moves rest. <b>Flags</b> (a tight drift against the trend) and <b>triangles</b> (range compressing to a
          point) are the market catching its breath — the move that follows usually resolves in the direction it was already
          going. The measured target is the prior move’s height stacked on the break.</p>`, null, null)}
        ${card(8, "Reversal patterns", figRev,
          `<p><b>Double tops</b> (an M that breaks its neckline) and <b>head-and-shoulders</b> mark exhaustion: each rally
          attracts fewer buyers until the last support gives. They matter most after long runs — a reversal pattern at the
          start of a trend is usually just a pullback wearing a costume.</p>`, null, null)}
        ${card(9, "Breakouts — and bull traps", figBrk,
          `<p>The textbook loves breakouts; our data doesn’t. A <b>clean break</b> needs a close through the level, volume,
          and a hold — and even then, across 50 of our names, fresh-high breakouts carried <b>no edge</b> over just owning
          the stock. The <b>bull trap</b> — a poke above that closes back under — is why: obvious levels attract obvious
          orders. If you play them, play the <i>retest</i>, and let lesson 11 calibrate your expectations.</p>`, null, null)}
        ${card(10, "Entries, stops & risk-reward", figRR,
          `<p>An entry’s real job is to define <b>where you’re wrong, cheaply</b>. Enter at a tested level so the stop sits
          just beneath it; the target is the next tested level. Risk one unit to make two or three — then position size so
          the one unit is survivable. This page’s playbooks are these templates with live numbers; none of them is a
          signal.</p>`, "a live R:R on EFX", "EFX")}
        ${card(11, "What our own data says", null, study, null, null)}
      </div></div></div>`;
  // lesson-2 minis from real bars (whatever chart is loaded; RKLB as fallback)
  const fillTypes = (bars, tk) => {
    const t = document.getElementById("cs-types");
    if (!t) return;
    t.innerHTML = [["line", "Line"], ["bars", "OHLC bars"], ["candle", "Candlesticks"], ["ha", "Heikin-Ashi"]]
      .map(([k, lab]) => `<figure>${crMiniChart(k, bars)}<figcaption>${lab}</figcaption></figure>`).join("")
      + `<div style="grid-column:1/-1;font:italic 11px 'PT Serif',var(--serif);color:var(--ink-3)">real ${esc(tk)} bars, last 30 sessions</div>`;
  };
  if (CR.bars) fillTypes(CR.bars, CR.tkr);
  else crLoadBars("RKLB").then((b) => fillTypes(b, "RKLB")).catch(() => {});
}

/* ---------- the Desk Plan: enter / stop / sell, computed from the chart's own levels ----------
   Advisory overlay for the owner (he executes, he holds responsibility). Numbers come from
   tested structure only — shelves, ceilings, averages — never invented. It reconciles with
   the framework: the verdict decides WHAT deserves capital; this strip advises WHERE. */
function crDeskPlan(tkr, view, feats) {
  const n = view.c.length, px = feats.px;
  // No dead band (fixed 2026-09-25): the old ±0.5% filters dropped a shelf the price was
  // SITTING ON from both lists, so the read above said "support $X" while this strip said
  // "no tested floor". Anything not clearly overhead is structure beneath.
  const above = feats.levels.filter((c) => c.level >= px * 1.005).sort((a, b) => a.level - b.level);
  const below = feats.levels.filter((c) => c.level < px * 1.005).sort((a, b) => b.level - a.level);
  const s1 = below[0], s2 = below[1], r1 = above[0], r2 = above[1];
  const rsi = feats.rsi[n - 1], ma50 = feats.ma50[n - 1], ma20 = feats.ma20[n - 1];
  const fp = (p) => "$" + (p >= 1000 ? p.toFixed(0) : p >= 100 ? p.toFixed(1) : p.toFixed(2));
  const h = crHolding(tkr), u = crRowFor(tkr);
  const verd = (u && u.verdict) || (h && h.verdict) || "";
  const sig = CR.signals || {};
  const earn = sig.earnings_next && sig.earnings_next[tkr];
  // ---- ENTER ----
  let entry = null, entryTxt = "—", entrySub = "", entryTone = "";
  if (rsi != null && rsi < 30) {
    entryTxt = "not yet";
    entrySub = `RSI ${rsi.toFixed(0)} — knife zone. Our tested rule: wait for the cross back above 30, then bid ${s1 ? "the " + fp(s1.level) + " shelf" : "the base that forms"}.`;
    entryTone = "wait";
  } else if (s1 && (px - s1.level) / s1.level <= 0.015) {
    entry = px; entryTxt = fp(px);
    entrySub = `Enter here — price is sitting on the ${s1.touches}-touch shelf at ${fp(s1.level)}.`;
  } else if (s1) {
    entry = s1.level; entryTxt = fp(s1.level);
    entrySub = `Patient limit at the ${s1.touches}-touch shelf, ${((s1.level / px - 1) * 100).toFixed(1)}% below (last defended ${s1.last.slice(5)}).`;
  } else if (ma50 && ma50 < px * 0.995) {
    entry = ma50; entryTxt = fp(ma50);
    entrySub = `No tested shelf in range — the rising 50-day average (${fp(ma50)}) is the fallback bid.`;
  } else if (feats.lo52 && feats.lo52 < px * 0.995) {
    // Symmetric with the SELL card's 52-week-high fallback (2026-09-25): a name that has
    // broken below every tested cluster still has one rule-drawn mark beneath it.
    entry = feats.lo52; entryTxt = fp(feats.lo52);
    entrySub = `No tested shelf beneath — the 52-week low (${fp(feats.lo52)}, ${((feats.lo52 / px - 1) * 100).toFixed(1)}% below) is the last mark on the map. One low, untested: half size until it holds twice.`;
  } else {
    entryTxt = "not yet";
    entrySub = "Printing the 52-week low — nothing rule-drawn exists beneath this price yet. The first higher low becomes the level; until it prints there is nothing to bid.";
    entryTone = "wait";
  }
  // ---- STOP ----
  let stop = null, stopTxt = "—", stopSub = "Without an entry there is nothing to protect.";
  if (entry) {
    stop = entry * 0.97;
    if (s2 && s2.level * 0.99 > stop) stop = s2.level * 0.99;
    stopTxt = fp(stop);
    stopSub = `${((stop / entry - 1) * 100).toFixed(1)}% under the entry — the shelf failing is the idea failing. Swing stop: honor it. Accumulating per the verdict instead? A break means re-check, not auto-sell.`;
  }
  // ---- SELL ----
  let target = null, targetTxt = "—", targetSub = "", rrChip = "";
  if (r1) {
    // The chart decides WHERE, never WHETHER: the verdict / weight / event decides whether
    // to sell; the ceiling only picks the best-paid spot once that decision exists.
    target = r1.level; targetTxt = fp(r1.level);
    const avg = h ? (h.avg_cost != null ? h.avg_cost : (h.shares ? h.cost / h.shares : null)) : null;
    targetSub = `The ${r1.touches}-touch ceiling, +${((r1.level / px - 1) * 100).toFixed(1)}% — ${r1.touches} rejections = trapped supply waiting there, though each absorbed test also weakens it${r2 ? ` (a close through flips the map toward ${fp(r2.level)})` : ""}. `;
    const offList = h && (h.shariah === "NON-COMPLIANT" || h.shariah === "DOUBTFUL");
    const zb = h && /AVOID/.test(verd) && !offList ? deskBusiness(tkr) : null;
    if (offList && avg && target > avg) {
      targetSub += `<b>Swing entries harvest here.</b> The position: not on the Shariah list and this level is above your cost, so this is the spot to sell into strength.`;
    } else if (offList) {
      targetSub += `<b>Swing entries harvest here.</b> The position: not on the Shariah list — no adds, and no sale below your${avg ? " " + fp(avg) : ""} cost.`;
    } else if (zb && zb.fell) {
      targetSub += `<b>Swing entries harvest here.</b> The position: the business has weakened (${zb.why}), so selling is allowed${avg && target <= avg ? ", even below your " + fp(avg) + " cost" : ""}; the ceiling is the best-paid spot for it.`;
    } else if (zb) {
      targetSub += `<b>Swing entries harvest here.</b> The position: ${zb.known ? "the rating fell on price, not on the business" : "no earlier rating is on record to compare the business against"} — held, no adds. This level is a checkpoint, not an exit.`;
    } else if (h && avg && target <= avg) {
      targetSub += `<b>Swing entries harvest here.</b> The position: this sits below your ${fp(avg)} cost — no selling at a loss; the exit question waits for strength or a verdict change.`;
    } else if (/STRONG|BUY/.test(verd) && !/AVOID/.test(verd)) {
      targetSub += `<b>Swing entries harvest here</b> — it completes the R:R taken. The investment does NOT auto-sell: the verdict still prices upside, and take-profit rules tested <i>negative</i> in our own study — treat this as a checkpoint, not an exit.`;
    } else {
      targetSub += `<b>Swing entries harvest here.</b> Held as an investment, it is a checkpoint — the chart picks the spot; whether to sell belongs to the verdict.`;
    }
  } else if (feats.hi52 > px * 1.01) {
    target = feats.hi52; targetTxt = fp(feats.hi52);
    targetSub = `No tested ceiling overhead — the 52-week high is the last mark on the map.`;
  } else {
    targetSub = `Open air — at the highs there is no ceiling to sell into; trail the 20-day average${ma20 ? " (" + fp(ma20) + ")" : ""} instead of picking a number.`;
  }
  if (entry && stop && target && target > entry) {
    const rr = (target - entry) / Math.max(entry - stop, 0.01);
    rrChip = `<span class="cr-rr">R:R ${rr.toFixed(1)}</span>`;
  }
  // ---- the advisor's line ----
  const heldAvg = h ? (h.avg_cost != null ? h.avg_cost : (h.shares ? h.cost / h.shares : null)) : null;
  const held = h
    ? (privUnlocked() && h.shares != null
        ? `You hold ${h.shares % 1 ? h.shares.toFixed(1) : h.shares} sh at ${fp(h.shares ? h.cost / h.shares : heldAvg)} (${h.gain_pct >= 0 ? "+" : ""}${(h.gain_pct || 0).toFixed(1)}%). `
        : `You hold this at ${heldAvg != null ? fp(heldAvg) + " avg" : "cost"} (${h.gain_pct >= 0 ? "+" : ""}${(h.gain_pct || 0).toFixed(1)}%). `)
    : "";
  let frame;
  if (/STRONG|BUY/.test(verd) && !/AVOID/.test(verd)) frame = `The framework backs this name (${verd}) — this plan times the add.`;
  else if (/HOLD/.test(verd)) frame = `Framework says ${verd} — quality without a discount; take entries strictly at the levels or not at all.`;
  else if (/AVOID/.test(verd)) frame = `The framework does NOT back this name (${verd}) — anything entered here is a trade, sized small, stop honored without debate.`;
  else frame = `No framework verdict on this name — chart-only read; size accordingly.`;
  // warn only when the print is close enough to be event risk (<=7 calendar days)
  const earnDays = earn ? Math.round((new Date(earn + "T00:00:00Z") - Date.now()) / 86400000) : null;
  const earnWarn = earn && earnDays != null && earnDays >= 0 && earnDays <= 7
    ? ` <b class="cr-plan-warn">⚠ Earnings ${earn} (${earnDays === 0 ? "today" : earnDays + "d"}) — halve size into the print or wait for it; gaps ignore levels.</b>` : "";
  return `<div class="cr-plan">
    <div class="cr-plan-head"><h3>the Desk Plan</h3>
      <span class="cr-plan-note">${crFreshStamp()} · my advisory read of this chart — you hold the wheel · not licensed advice</span></div>
    <div class="cr-plan-grid">
      <div class="cr-pbox${entryTone ? " " + entryTone : ""}"><div class="cr-pbox-k">Enter</div>
        <div class="cr-pbox-v">${entryTxt}</div><div class="cr-pbox-s">${entrySub}</div></div>
      <div class="cr-pbox stop"><div class="cr-pbox-k">Stop loss</div>
        <div class="cr-pbox-v">${stopTxt}</div><div class="cr-pbox-s">${stopSub}</div></div>
      <div class="cr-pbox sell"><div class="cr-pbox-k">Sell / target ${rrChip}</div>
        <div class="cr-pbox-v">${targetTxt}</div><div class="cr-pbox-s">${targetSub}</div></div>
    </div>
    <div class="cr-plan-say">${held}${frame}${earnWarn}</div>
  </div>`;
}

/* ============================== THE ESTIMATES DESK ==============================
   Rebuilt 2026-11-03 as a sell-side style earnings page: two tables — UPCOMING (consensus,
   revisions, revision ratio, distance from the 60-session high, a four-label Setup) and
   REPORTED (actual vs the frozen consensus, surprise, result, guidance, reaction, 5d / 21d,
   a five-label Action) — plus a per-name expansion. Every label is computed in the bake
   (earnings_desk.desk_tables); this file only renders DATA.estimates. The house PRINT /
   GUIDE / TAPE calls no longer ship: over 80 graded prints they sat below their base rates
   (studies/estimates_desk_2026-11-03). Nothing here reads `calls`. */

/* hover text: what each column, label and figure means (owner, 2026-11-03: "a brief description of
   what each cell / column / number / box means when I hover over it") */
const ED_HELP = {
  tk: "Ticker. Tap the row to open the detail: consensus, surprise history, price.",
  company: "Company name.",
  date: "Scheduled report date (confirmed by the company or its calendar).",
  session: "When the numbers come out: BMO = before the market opens, AMC = after the market closes.",
  rating: "QARP rating of the stock today: the score's tier.",
  position: "\"held\" = the stock is in the portfolio right now.",
  price: "Last price in this build.",
  cons_eps: "Street consensus EPS for the quarter being reported, with the number of analysts in the pool.",
  yoy: "Consensus EPS vs the same quarter a year ago, in %.",
  revenue: "Street consensus revenue for the quarter; the small figure is its growth vs a year ago.",
  revisions: "Analysts who raised (↑) vs cut (↓) their EPS estimate in the last 30 days. Green = more raises, red = more cuts.",
  ratio: "Revision ratio = raises ÷ (raises + cuts) over 30 days. 1.0 = every change was a raise, 0.0 = every change was a cut. Blank when nothing moved.",
  dd60: "Where the price sits vs its highest close of the last 60 sessions. 0.0% = at the high; -20% = a fifth below it.",
  setup: "The desk's pre-report label, from the revisions and the distance from the 60-session high. Hover the label for its meaning.",
  rdate: "Report date; BMO / AMC = before the open / after the close.",
  actual: "EPS the company reported.",
  consensus: "Street consensus EPS at the last check before the report, with the analyst count. This is what the result is judged against.",
  surprise: "Reported EPS vs that consensus, in %. On a near-zero consensus the dollar gap is shown instead.",
  result: "BEAT / IN LINE / MISS vs the pre-report consensus. In line = within ±2% (±$0.01 when the consensus is under $0.10).",
  rev_vs: "Reported revenue vs the pre-report revenue consensus, in %. Blank until the figure is in.",
  guidance: "What the company did to its outlook with the report: RAISED, MAINTAINED, LOWERED, or NONE when the release gave no outlook. Read from the company's press release the morning after the report, then confirmed or overridden by the analyst's re-read. \"pending\" until it has been read.",
  reaction: "Stock move on the first session after the numbers (close to close).",
  ret5: "Stock move over the 5 sessions after the report, from the close before the reaction. Blank until 5 sessions have passed.",
  ret21: "Stock move over the 21 sessions after the report. Blank until 21 sessions have passed.",
  action: "The desk's rule for this name after the report. Hover the label for its meaning.",
  this_week: "Names on the calendar that report this week (Monday to Sunday).",
  reported: "Names that reported in the last 10 trading sessions and are in the table below.",
  asof: "The date the consensus and revision figures were last refreshed.",
};
const ED_LABEL_HELP = {
  "POSITIVE REVISIONS": "More analysts raised their estimate than cut it in the last 30 days. In the record so far such names beat consensus 80-92% of the time.",
  "POSITIVE · OFF HIGHS": "Estimates rising AND the price is 15% or more below its 60-session high: the strongest setup in the record (beat 92% of the time, 12 cases).",
  "NEGATIVE REVISIONS": "More analysts cut their estimate than raised it in the last 30 days. Such names beat only about half the time and carried nearly every miss.",
  "NO REVISIONS": "No net change to estimates in the last 30 days (none moved, or raises and cuts cancelled). Beat rate about a coin flip in the record.",
  "AT HIGHS": "Price within 5% of its 60-session high: the good news may already be paid for (such names beat often but trailed the market afterwards).",
  "BEAT": "Reported EPS above the pre-report consensus by more than the in-line band.",
  "IN LINE": "Reported EPS within ±2% of the pre-report consensus (±$0.01 on a near-zero base).",
  "MISS": "Reported EPS below the pre-report consensus by more than the in-line band.",
  "RAISED": "The company raised its outlook with the report.",
  "MAINTAINED": "The company kept (or narrowed) its outlook with the report.",
  "LOWERED": "The company cut or withdrew its outlook with the report.",
  "NONE": "The release gave no forward outlook: the company does not guide, or said nothing quantitative about the year ahead.",
  "ADD": "Beat, guidance raised, stock closed up, and the rating is BUY or better: in the record such names kept beating the market for a month (+10 points over 21 sessions, 7 cases). Add within two sessions.",
  "TRIM": "Missed consensus on a held name: in the record misses kept falling (-17 points vs the market over 21 sessions). Trim or exit.",
  "AVOID ADDS": "Missed consensus on a name not held: do not add until the next report.",
  "NO ACTION": "Beat but the stock closed down (the market disagreed; such names lagged -8 points afterwards), or an in-line print. Nothing to do.",
  "HOLD": "Every other case, including guidance not yet read. Keep the position as it is.",
  "held": "In the portfolio right now.",
};
const edT = (k) => ` title="${esc(ED_HELP[k] || "")}"`;

// 2026-12-27: revenue consensus comes in the company's reporting currency (TSM: Taiwan dollars,
// NT$1,711.9B, about US$54B), so it carries its own sign; no currency on file = US dollars.
const ED_CCY = { USD: "$", TWD: "NT$", EUR: "€", GBP: "£", JPY: "¥", CNY: "CN¥", HKD: "HK$",
  CAD: "C$", AUD: "A$", CHF: "CHF ", KRW: "₩", INR: "₹", DKK: "DKK ", SEK: "SEK ", BRL: "R$" };
function edMoney(n, ccy) {
  if (n == null || n === 0) return "—";  // 0 = Yahoo's empty-pool placeholder, never real revenue
  const c = !ccy ? "$" : (ED_CCY[ccy] || `${ccy} `);
  const a = Math.abs(n);
  if (a >= 1e9) return `${c}${(n / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${c}${(n / 1e6).toFixed(1)}M`;
  return `${c}${fmtNum(n, 2)}`;
}
function edDateTxt(iso) {
  const d = new Date(iso + "T12:00:00");
  const mon = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getMonth()];
  const wd = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][d.getDay()];
  return `${wd} ${mon} ${d.getDate()}`;
}
function edShort(iso, year) {
  if (!iso) return "—";
  const d = new Date(iso + "T12:00:00");
  const mon = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getMonth()];
  return `${mon} ${d.getDate()}${year ? ", " + d.getFullYear() : ""}`;
}
const edNA = `<span class="ed-na">—</span>`;
const edNum = (n, dp) => (n == null ? edNA : fmtNum(n, dp));
const edPct = (n, dp = 1) => (n == null ? edNA : `<span class="${signClass(n)}">${fmtPct(n, dp)}</span>`);
const edEps = (n) => (n == null ? edNA : fmtNum(n, Math.abs(n) < 0.10 ? 3 : 2));
const edUsdDelta = (d) => `<span class="${signClass(d)}">${d >= 0 ? "+" : "−"}$${Math.abs(d).toFixed(2)}</span>`;
/* surprise on a near-zero base is noise as a %, so it shows as the dollar gap (the grader's own rule) */
function edSurprise(actual, cons, pct) {
  if (actual == null || cons == null) return edNA;
  if (Math.abs(cons) < 0.10) return edUsdDelta(actual - cons);
  return edPct(pct);
}
function edLab(t) { return t ? `<span class="ed-lab" title="${esc(ED_LABEL_HELP[t] || "")}">${esc(t)}</span>` : edNA; }
/* guidance cell: the label, with the release's own sentence in the tooltip when the morning-after reader supplied it */
function edGuide(r) {
  if (!r.guidance || r.guidance === "pending") return `<span class="ed-pend" title="${esc(ED_HELP.guidance)}">pending</span>`;
  const tip = (ED_LABEL_HELP[r.guidance] || "") + (r.guide_quote ? ` From the release: “${r.guide_quote}”` : "");
  return `<span class="ed-lab" title="${esc(tip)}">${esc(r.guidance)}</span>`;
}
function edRating(tk, fallback) {
  // the live row wins (the client stale guard may have held a buy); the badge is the score's tier
  const row = (DATA.portfolio || []).find((h) => h.ticker === tk) || (DATA.universe || []).find((u) => u.ticker === tk);
  const v = (row && row.verdict) || fallback;
  if (!v) return edNA;
  return verdictBadge(v).replace('class="badge ', `title="${esc(ED_HELP.rating)}" class="badge sm `);
}
const edHeld = (h) => (h ? `<span class="ed-held" title="${esc(ED_LABEL_HELP.held)}">held</span>` : "");
function edRevisions(rv) {
  const up = (rv && rv.up30) || 0, dn = (rv && rv.dn30) || 0;
  if (!up && !dn) return `<span class="ed-na">0 ↑ 0 ↓</span>`;
  return `<span class="${signClass(up - dn)}">${up} ↑ ${dn} ↓</span>`;
}
function edKv(k, v) { return `<div class="ed-kv"><span class="k">${k}</span><span class="v">${v}</span></div>`; }
function edLadder(l) {
  const pts = [["90d", l.d90], ["60d", l.d60], ["30d", l.d30], ["7d", l.d7], ["now", l.now]].filter((p) => p[1] != null);
  if (pts.length < 2) return "";
  return `<table class="ed-mini"><tr>${pts.map((p) => `<th>${p[0]}</th>`).join("")}</tr><tr>${pts.map((p) => `<td>${edEps(p[1])}</td>`).join("")}</tr></table>`;
}
function edSurpriseRows(hs) {
  if (!hs || !hs.length) return `<div class="ed-kv"><span class="k">No reported quarters on file</span></div>`;
  return `<table class="ed-mini"><tr><th>Quarter</th><th>Actual</th><th>Estimate</th><th>Surprise</th></tr>${hs.map((h) =>
    `<tr><td>${esc((h.q || "").slice(0, 7))}</td><td>${edEps(h.act)}</td><td>${edEps(h.est)}</td><td>${edSurprise(h.act, h.est, h.pct == null ? null : h.pct * 100)}</td></tr>`).join("")}</table>`;
}
function edReactionRows(rx) {
  const rows = (rx && rx.rows) || [];
  if (!rows.length) return "";
  return `<table class="ed-mini"><tr><th>Prior print</th><th>Session</th><th>Reaction</th></tr>${rows.slice(0, 6).map((r) =>
    `<tr><td>${edShort(r.date)}</td><td>${esc(r.timing === "UNK" ? "—" : (r.timing || "—"))}</td><td>${edPct(r.close)}</td></tr>`).join("")}</table>`;
}

/* per-cell hover text (owner, 2026-11-09: the same column text on every row told him nothing). The column
   header keeps the general definition; each cell says what THIS stock's numbers are. */
const edTip = (t) => ` title="${esc(t)}"`;
const edD = (n, dp = 2) => (n == null ? "?" : `${n < 0 ? "−" : ""}$${Math.abs(Number(n)).toFixed(Math.abs(n) < 0.10 ? 3 : dp)}`);
const edP = (n, dp = 1) => (n == null ? "?" : `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(dp)}%`);
const edAn = (k) => `${k} analyst${k === 1 ? "" : "s"}`;
function edFull(iso) { return iso ? `${edDateTxt(iso)}, ${iso.slice(0, 4)}` : "?"; }
function edUpTips(e) {
  const eps = e.eps || {}, rev = e.rev || {}, rv = e.revisions || {}, l = e.ladder || {};
  const up = rv.up30 || 0, dn = rv.dn30 || 0, u7 = rv.up7 || 0, d7 = rv.dn7 || 0, tk = e.tk;
  const t = {};
  t.tk = `${tk}: tap the row for its consensus, surprise history and price.`;
  t.date = e.print_date ? `${e.name || tk} reports on ${edFull(e.print_date)}` +
    (e.days_to_print === 0 ? ", today." : e.days_to_print != null ? `, in ${e.days_to_print} day${e.days_to_print === 1 ? "" : "s"}.` : ".") : ED_HELP.date;
  const h = (e.hour || "").toLowerCase();
  t.session = h === "bmo" ? `${tk} reports before the market opens on ${edFull(e.print_date)}.`
    : h === "amc" ? `${tk} reports after the market closes on ${edFull(e.print_date)}; the price reacts the next session.`
    : `${tk} has not said what time of day it reports.`;
  t.price = e.px == null ? ED_HELP.price : `${tk} last traded at ${edD(e.px)} in this build.`;
  t.cons_eps = eps.avg == null ? `No EPS consensus on file for ${tk}.` :
    `${edAn(eps.n || 0)} expect ${tk} to earn ${edD(eps.avg)} a share this quarter` +
    (eps.low != null && eps.high != null ? `, ranging from ${edD(eps.low)} to ${edD(eps.high)}.` : ".");
  t.yoy = e.eps_yoy == null || eps.year_ago == null ? `No year-ago EPS on file for ${tk}.` :
    `${edD(eps.avg)} expected vs ${edD(eps.year_ago)} in the same quarter a year ago: ${edP(e.eps_yoy)}.`;
  t.revenue = !rev.avg ? `No revenue consensus on file for ${tk}.` :
    `Analysts expect revenue of ${edMoney(rev.avg, e.rev_ccy)}` + (e.rev_yoy == null ? "." : `, ${edP(e.rev_yoy)} on the same quarter a year ago.`);
  let r = (!up && !dn) ? `No analyst changed their ${tk} EPS estimate in the last 30 days.`
    : `In the last 30 days ${up} analyst${up === 1 ? "" : "s"} raised and ${dn} cut their ${tk} EPS estimate` +
      (up > dn ? ": more raises than cuts." : dn > up ? ": more cuts than raises." : ": raises and cuts cancel out.");
  if (up || dn || u7 || d7) r += ` Last 7 days: ${u7} up, ${d7} down.`;
  if (l.d30 != null && l.now != null) {
    const ch = l.d30 > 0.10 ? (l.now - l.d30) / l.d30 * 100 : null;
    r += ch != null && Math.abs(ch) < 0.5 ? ` The average estimate barely moved: ${edD(l.d30, 3)} to ${edD(l.now, 3)}.`
      : ` The average estimate moved from ${edD(l.d30)} to ${edD(l.now)}${ch == null ? "" : ` (${edP(ch)})`}.`;
  }
  t.revisions = r;
  t.ratio = e.rev_ratio == null ? `Nothing moved on ${tk} in 30 days, so there is no ratio.` :
    `${up} raise${up === 1 ? "" : "s"} out of ${up + dn} change${up + dn === 1 ? "" : "s"} = ${fmtNum(e.rev_ratio, 2)}. ` +
    (e.rev_ratio >= 0.5 ? "0.5 or more: most changes were raises." : "Below 0.5: most changes were cuts.");
  if (e.dd60 == null) t.dd60 = ED_HELP.dd60;
  else {
    const hi = e.px != null ? e.px / (1 + e.dd60 / 100) : null;
    t.dd60 = Math.abs(e.dd60) < 0.05 ? `${tk} closed at its highest level of the last 60 sessions.`
      : `${tk} is ${Math.abs(e.dd60).toFixed(1)}% below its 60-session high` + (hi ? ` of about ${edD(hi)}.` : ".");
  }
  return t;
}
function edRepTips(r) {
  const tk = r.tk, t = {}, h = (r.hour || "").toLowerCase();
  t.tk = `${tk}: tap the row for guidance, the full-year estimate and price.`;
  t.rdate = `${tk} reported on ${edFull(r.print_date)}` + (h === "bmo" ? ", before the open." : h === "amc" ? ", after the close." : ".");
  t.actual = r.actual == null ? `${tk}'s reported EPS is not in yet.` : `${tk} reported EPS of ${edD(r.actual)} a share.`;
  t.consensus = r.consensus == null ? `No pre-report consensus on file for ${tk}.` :
    `Before the report, ${edAn(r.eps_n || 0)} expected ${edD(r.consensus)} a share. The result is judged against this.`;
  if (r.actual == null || r.consensus == null) t.surprise = `No surprise yet for ${tk}.`;
  else {
    const gap = r.actual - r.consensus, word = gap > 0 ? "above" : gap < 0 ? "below" : "level with";
    t.surprise = `${edD(r.actual)} reported vs ${edD(r.consensus)} expected: ` +
      (Math.abs(r.consensus) < 0.10 || r.surprise_pct == null ? `$${Math.abs(gap).toFixed(3)} ${word} the estimate.`
        : `${Math.abs(r.surprise_pct).toFixed(1)}% ${word} the estimate.`);
  }
  t.rev_vs = r.rev_surprise_pct == null ? `${tk}'s revenue vs consensus is not in yet.` :
    `${tk}'s revenue came in ${Math.abs(r.rev_surprise_pct).toFixed(1)}% ${r.rev_surprise_pct >= 0 ? "above" : "below"} the consensus.`;
  t.reaction = r.reaction == null ? `${tk}'s first session after the report has not closed yet.` :
    `${tk} ${r.reaction >= 0 ? "rose" : "fell"} ${Math.abs(r.reaction).toFixed(1)}% on the first session after the report.`;
  t.ret5 = r.ret5 == null ? `5 sessions have not passed since ${tk}'s report.` :
    `${tk} is ${edP(r.ret5)} over the 5 sessions after the report.`;
  t.ret21 = r.ret21 == null ? `21 sessions have not passed since ${tk}'s report.` :
    `${tk} is ${edP(r.ret21)} over the 21 sessions after the report.`;
  return t;
}

/* ---- Table A: upcoming ---- */
function edUpRow(e) {
  const tp = edUpTips(e);
  const eps = e.eps || {}, rev = e.rev || {};
  const sess = e.hour ? e.hour.toUpperCase() : "—";
  const date = `${edShort(e.print_date)}${e.days_to_print === 0 ? `<span class="ed-n">today</span>` : ""}`;
  const cons = eps.avg == null ? edNA : `${edEps(eps.avg)}<span class="ed-n">(${eps.n == null ? "?" : eps.n})</span>`;
  const revenue = rev.avg ? `${edMoney(rev.avg, e.rev_ccy)}${e.rev_yoy == null ? "" : `<span class="ed-n ${signClass(e.rev_yoy)}">${fmtPct(e.rev_yoy, 0)}</span>`}` : edNA;
  const setup = e.setup ? `${edLab(e.setup)}${e.at_highs ? `<span class="ed-mark" title="${esc(ED_LABEL_HELP["AT HIGHS"])}">AT HIGHS</span>` : ""}` : (e.at_highs ? `<span class="ed-mark" title="${esc(ED_LABEL_HELP["AT HIGHS"])}">AT HIGHS</span>` : edNA);
  return `<tr class="ed-r" data-tk="${esc(e.tk)}" onclick="edToggle(this)">
    <td${edTip(tp.tk)}><span class="ed-tk">${esc(e.tk)}</span></td>
    <td class="ed-nm" title="${esc(e.name || "")}">${esc(e.name || "")}</td>
    <td${edTip(tp.date)}>${date}</td><td${edTip(tp.session)}>${esc(sess)}</td>
    <td>${edRating(e.tk, e.verdict)}</td><td>${edHeld(e.held)}</td>
    <td class="num"${edTip(tp.price)}>${edNum(e.px, 2)}</td>
    <td class="num"${edTip(tp.cons_eps)}>${cons}</td>
    <td class="num"${edTip(tp.yoy)}>${edPct(e.eps_yoy)}</td>
    <td class="num"${edTip(tp.revenue)}>${revenue}</td>
    <td class="num"${edTip(tp.revisions)}>${edRevisions(e.revisions)}</td>
    <td class="num"${edTip(tp.ratio)}>${e.rev_ratio == null ? "" : fmtNum(e.rev_ratio, 1)}</td>
    <td class="num"${edTip(tp.dd60)}>${edPct(e.dd60)}</td>
    <td>${setup}</td>
  </tr>
  <tr class="ed-x" hidden><td colspan="14"><div class="ed-xw">${edUpDetail(e)}</div></td></tr>`;
}
function edUpDetail(e) {
  const eps = e.eps || {}, rev = e.rev || {}, fy = e.fwd_fy || {}, ru = e.runup || {}, rx = e.reactions || {};
  const cons = `<div class="ed-blk"><h4>Consensus${e.period ? ` · quarter to ${esc(edShort(e.period, true))}` : ""}</h4>
    ${edKv("EPS consensus", `${edEps(eps.avg)}<span class="ed-n">n=${eps.n == null ? "?" : eps.n}</span>`)}
    ${edKv("Low / high", eps.low == null ? edNA : `${edEps(eps.low)} / ${edEps(eps.high)}`)}
    ${edKv("Year-ago EPS", eps.year_ago == null ? edNA : `${edEps(eps.year_ago)}${e.eps_yoy == null ? "" : `<span class="ed-n">${fmtPct(e.eps_yoy)} YoY</span>`}`)}
    ${edKv("Revenue consensus", rev.avg ? `${edMoney(rev.avg, e.rev_ccy)}${e.rev_yoy == null ? "" : `<span class="ed-n ${signClass(e.rev_yoy)}">${fmtPct(e.rev_yoy)} YoY</span>`}` : edNA)}
    ${edKv("FY EPS consensus", fy.avg == null ? edNA : `${edEps(fy.avg)}<span class="ed-n">n=${fy.n == null ? "?" : fy.n}${fy.end ? " · FY to " + esc(edShort(fy.end, true)) : ""}</span>`)}
    ${edKv("Revisions 30d / 7d", `${edRevisions(e.revisions)}<span class="ed-n">${(e.revisions || {}).up7 || 0} ↑ ${(e.revisions || {}).dn7 || 0} ↓ 7d</span>`)}
    ${e.ladder ? `<h4 style="margin-top:6px">EPS estimate, trailing 90 days</h4>${edLadder(e.ladder)}` : ""}
  </div>`;
  const spr = `<div class="ed-blk"><h4>Surprise history · last ${Math.min(4, (e.surprises || []).length) || 4} quarters</h4>${edSurpriseRows(e.surprises)}</div>`;
  const px = `<div class="ed-blk"><h4>Price</h4>
    ${edKv("Last", edNum(e.px, 2))}
    ${edKv("Run-up 5d / 20d / 60d", ru.d5 == null ? edNA : `${edPct(ru.d5)} / ${edPct(ru.d20)} / ${edPct(ru.d60)}`)}
    ${edKv("vs 60-session high", `${edPct(e.dd60)}${e.at_highs ? `<span class="ed-mark" title="${esc(ED_LABEL_HELP["AT HIGHS"])}">AT HIGHS</span>` : ""}`)}
    ${rx.median_abs != null ? edKv("Median reaction, prior prints", `±${fmtNum(rx.median_abs, 1)}%<span class="ed-n">n=${rx.n || (rx.rows || []).length}</span>`) : ""}
    ${edReactionRows(rx) ? `<h4 style="margin-top:6px">Prior reactions</h4>${edReactionRows(rx)}` : ""}
  </div>`;
  return cons + spr + px;
}

/* ---- Table B: reported ---- */
function edRepRow(r) {
  const tp = edRepTips(r);
  const cons = r.consensus == null ? edNA : `${edEps(r.consensus)}<span class="ed-n">(${r.eps_n == null ? "?" : r.eps_n})</span>`;
  const guide = edGuide(r);
  return `<tr class="ed-r" data-tk="${esc(r.tk)}" onclick="edToggle(this)">
    <td${edTip(tp.tk)}><span class="ed-tk">${esc(r.tk)}</span></td>
    <td${edTip(tp.rdate)}>${edShort(r.print_date)}${r.hour ? `<span class="ed-n">${esc(r.hour.toUpperCase())}</span>` : ""}</td>
    <td>${edRating(r.tk, r.verdict)}</td><td>${edHeld(r.held)}</td>
    <td class="num"${edTip(tp.actual)}>${edEps(r.actual)}</td>
    <td class="num"${edTip(tp.consensus)}>${cons}</td>
    <td class="num"${edTip(tp.surprise)}>${edSurprise(r.actual, r.consensus, r.surprise_pct)}</td>
    <td>${r.result ? edLab(r.result) : edNA}</td>
    <td class="num"${edTip(tp.rev_vs)}>${edPct(r.rev_surprise_pct)}</td>
    <td>${guide}</td>
    <td class="num"${edTip(tp.reaction)}>${edPct(r.reaction)}</td>
    <td class="num"${edTip(tp.ret5)}>${edPct(r.ret5)}</td>
    <td class="num"${edTip(tp.ret21)}>${edPct(r.ret21)}</td>
    <td>${r.action ? edLab(r.action) : edNA}</td>
  </tr>
  <tr class="ed-x" hidden><td colspan="14"><div class="ed-xw">${edRepDetail(r)}</div></td></tr>`;
}
function edRepDetail(r) {
  const fyChg = (r.fy_frozen && r.fy_now != null) ? ((r.fy_now - r.fy_frozen) / Math.abs(r.fy_frozen)) * 100 : null;
  const gsrc = r.guidance_src === "note" ? "company guidance, read by the analyst after the report"
    : r.guidance_src === "release" ? "the company's press release, read the morning after the report"
    : r.guidance_src === "consensus" ? "Street FY estimate, 7 sessions after the report, vs the freeze"
    : "not yet available";
  const cons = `<div class="ed-blk"><h4>Consensus before the report${r.period ? ` · quarter to ${esc(edShort(r.period, true))}` : ""}</h4>
    ${edKv("EPS consensus", `${edEps(r.consensus)}<span class="ed-n">n=${r.eps_n == null ? "?" : r.eps_n}</span>`)}
    ${edKv("Revenue consensus", r.rev_consensus ? edMoney(r.rev_consensus, r.rev_ccy) : edNA)}
    ${edKv("FY EPS consensus", r.fy_frozen == null ? edNA : `${edEps(r.fy_frozen)}${r.fy_now == null ? "" : ` → ${edEps(r.fy_now)}<span class="ed-n ${signClass(fyChg)}">${fmtPct(fyChg)}</span>`}`)}
    ${edKv("Revisions 30d before the report", edRevisions(r.revisions))}
    ${edKv("Consensus as of", r.frozen_at ? esc(edShort(r.frozen_at, true)) : edNA)}
  </div>`;
  const res = `<div class="ed-blk"><h4>Result</h4>
    ${edKv("Actual EPS", `${edEps(r.actual)}${r.result ? `<span class="ed-n">${esc(r.result)}</span>` : ""}`)}
    ${edKv("EPS surprise", edSurprise(r.actual, r.consensus, r.surprise_pct))}
    ${edKv("Revenue, actual vs consensus", r.rev_actual ? `${edMoney(r.rev_actual, r.rev_ccy)}<span class="ed-n">vs ${edMoney(r.rev_consensus, r.rev_ccy)}</span> ${edPct(r.rev_surprise_pct)}` : edNA)}
    ${edKv("Guidance", edGuide(r))}
    ${edKv("Guidance source", `<span class="ed-n" style="margin:0">${gsrc}</span>`)}
    ${r.guide_quote ? edKv("From the release", `<span class="ed-n" style="margin:0">“${esc(r.guide_quote)}”</span>`) : ""}
  </div>`;
  const px = `<div class="ed-blk"><h4>Price</h4>
    ${edKv("Before the report", edNum(r.px_frozen, 2))}
    ${edKv("Reaction, first session", edPct(r.reaction))}
    ${edKv("5 sessions", edPct(r.ret5))}
    ${edKv("21 sessions", edPct(r.ret21))}
    ${edKv("Last", edNum(r.px, 2))}
  </div>`;
  return cons + res + px;
}

function edToggle(tr) {
  const x = tr.nextElementSibling;
  if (!x || !x.classList.contains("ed-x")) return;
  const open = x.hasAttribute("hidden");
  if (open) x.removeAttribute("hidden"); else x.setAttribute("hidden", "");
  tr.classList.toggle("open", open);
}
function edSizeWraps() {
  document.querySelectorAll("#ed-body .ed-wrap").forEach((w) => w.style.setProperty("--edw", w.clientWidth + "px"));
}

const ED_TEXT_A = "Point-in-time record, 80 prints since Aug 2026: names with positive revisions beat consensus 80-92% of the time (1 miss in 30); negative or no revisions beat 50% and carried every other miss. The label describes the print, not the reaction: positive-revision names closed up on reaction day 35% of the time.";
const ED_TEXT_B = "Post-earnings drift, 21 sessions vs SPUS, same record: beat + raised + up close +10.0 pp (n=7); beat but down close -8.1 pp (n=6); miss -17.4 pp (n=4). Small samples from one season; re-graded after the February reports.";

/* A payload baked before the 2026-11-03 rebuild carries only the old docket + scorecard. Until the
   next bake lands, build the two tables from that shape in the browser (setup from the revision
   counts alone — the distance from the 60-session high needs bars the page does not have). */
function edFromLegacy(est) {
  const port = new Set((DATA.portfolio || []).map((h) => h.ticker));
  const rowOf = (tk) => (DATA.portfolio || []).find((h) => h.ticker === tk) || (DATA.universe || []).find((u) => u.ticker === tk) || {};
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = (est.docket || []).filter((e) => e.print_date && (e.days_to_print == null || e.days_to_print >= 0)).map((e) => {
    const rv = e.revisions || {}, up = rv.up30 || 0, dn = rv.dn30 || 0, eps = e.eps || {}, rev = e.rev || {}, r = rowOf(e.tk);
    const setup = e.skip ? null : up > dn ? "POSITIVE REVISIONS" : dn > up ? "NEGATIVE REVISIONS" : "NO REVISIONS";
    return Object.assign({}, e, { verdict: r.verdict || e.verdict, held: port.has(e.tk) || !!e.held, px: r.price || e.px,
      eps_yoy: (eps.avg != null && eps.year_ago > 0) ? (eps.avg / eps.year_ago - 1) * 100 : null,
      rev_yoy: rev.growth == null ? null : rev.growth * 100,
      rev_ratio: (up + dn) ? Math.round(10 * up / (up + dn)) / 10 : null, dd60: null, setup, at_highs: false,
      surprises: (e.surprises || []).slice(-4) });
  });
  const cutoff = new Date(Date.now() - 15 * 86400000).toISOString().slice(0, 10);
  const RES = { BEAT: "BEAT", INLINE: "IN LINE", MISS: "MISS" }, GD = { RAISE: "RAISED", CUT: "LOWERED", HOLD: "MAINTAINED" };
  const reported = (((est.scorecard || {}).rows) || []).filter((x) => x.print_date >= cutoff && x.print_date <= today).map((x) => {
    const g = x.grades || {}, p = g.print || {}, t = g.tape || {}, gd = g.guide || {}, r = rowOf(x.tk), held = port.has(x.tk);
    const result = RES[p.outcome] || null, guidance = GD[gd.outcome] || "pending", reaction = t.move == null ? null : t.move;
    let action = null;
    if (result === "MISS") action = held ? "TRIM" : "AVOID ADDS";
    else if (result === "IN LINE") action = "NO ACTION";
    else if (result === "BEAT") action = (reaction != null && reaction < 0) ? "NO ACTION"
      : (guidance === "RAISED" && reaction > 0 && ["BUY", "STRONG BUY", "STRONGEST"].includes(r.verdict || "")) ? "ADD" : "HOLD";
    return { tk: x.tk, name: r.name || x.tk, print_date: x.print_date, hour: x.hour, verdict: r.verdict, held,
      actual: p.actual == null ? null : p.actual, consensus: p.frozen_est == null ? null : p.frozen_est, eps_n: null,
      surprise_pct: (p.actual != null && p.frozen_est) ? (p.actual - p.frozen_est) / Math.abs(p.frozen_est) * 100 : null,
      result, guidance, guidance_src: gd.outcome ? "consensus" : null, reaction, ret5: null, ret21: null, action,
      px: r.price, fy_frozen: gd.fy_frozen, fy_now: gd.fy_now, fy_chg_pct: gd.chg_pct, frozen_at: x.frozen_at, revisions: {} };
  });
  return Object.assign({}, est, { upcoming, reported, consensus_asof: est.asof, counts: { reported: reported.length } });
}

function renderEstimates() {
  const el = document.getElementById("ed-body");
  if (!el || typeof DATA === "undefined" || !DATA) return;
  let est = DATA.estimates;
  if (est && !est.upcoming && !est.reported && (est.docket || []).length) est = edFromLegacy(est);
  if (!est || (!(est.upcoming || []).length && !(est.reported || []).length)) {
    el.innerHTML = `<p class="muted" style="padding:24px 0">No earnings data in this build.</p>`;
    return;
  }
  const up = est.upcoming || [], rep = est.reported || [];
  const c = est.counts || {};
  const head = `<div class="ed-head"><span>Earnings calendar · <span${edT("asof")}>consensus as of ${esc(edShort(est.consensus_asof || est.asof, true))}</span> · <span${edT("this_week")}><b>${c.this_week == null ? up.filter((u) => u.days_to_print != null && u.days_to_print <= 6).length : c.this_week}</b> names this week</span> · <span${edT("reported")}><b>${c.reported == null ? rep.length : c.reported}</b> printed in the last ${est.reported_sessions || 10} sessions</span></span>
    <span class="ed-src">Consensus and revisions: Yahoo Finance analyst pool · timing: Finnhub · reactions: QARP bars</span></div>`;
  const th = (label, k, num) => `<th${num ? ' class="num"' : ""}${edT(k)}>${label}</th>`;
  const thA = `<thead><tr>${th("Ticker", "tk")}${th("Company", "company")}${th("Date", "date")}${th("Session", "session")}${th("Rating", "rating")}${th("Position", "position")}${th("Price", "price", 1)}${th("Consensus EPS", "cons_eps", 1)}${th("YoY", "yoy", 1)}${th("Revenue", "revenue", 1)}${th("Revisions 30d", "revisions", 1)}${th("Ratio", "ratio", 1)}${th("vs 60d high", "dd60", 1)}${th("Setup", "setup")}</tr></thead>`;
  const thB = `<thead><tr>${th("Ticker", "tk")}${th("Date", "rdate")}${th("Rating", "rating")}${th("Position", "position")}${th("Actual EPS", "actual", 1)}${th("Consensus", "consensus", 1)}${th("Surprise", "surprise", 1)}${th("Result", "result")}${th("Revenue vs cons.", "rev_vs", 1)}${th("Guidance", "guidance")}${th("Reaction", "reaction", 1)}${th("5d", "ret5", 1)}${th("21d", "ret21", 1)}${th("Action", "action")}</tr></thead>`;
  el.innerHTML = `<div class="ed-sheet">${head}
    <div class="ed-sec"><h3 title="Names on the calendar with a confirmed report date inside the next ${est.window_days || 21} days, soonest first.">Upcoming · ${up.length}</h3><p>${ED_TEXT_A}</p></div>
    ${up.length ? `<div class="ed-wrap"><table class="ed-t ed-ta">${thA}<tbody>${up.map(edUpRow).join("")}</tbody></table></div>`
      : `<div class="ed-empty">No confirmed prints inside the next ${est.window_days || 21} days.</div>`}
    <div class="ed-sec"><h3 title="Names that reported in the last ${est.reported_sessions || 10} trading sessions, newest first, judged against the consensus frozen before the report.">Reported · ${rep.length}</h3><p>${ED_TEXT_B}</p></div>
    ${rep.length ? `<div class="ed-wrap"><table class="ed-t ed-tb">${thB}<tbody>${rep.map(edRepRow).join("")}</tbody></table></div>`
      : `<div class="ed-empty">No names reported in the last ${est.reported_sessions || 10} sessions.</div>`}
  </div>`;
  edSizeWraps();
  if (!window._edResize) { window._edResize = true; window.addEventListener("resize", edSizeWraps); }
}

function enterEstimates() { renderEstimates(); }

/* ---------- Daily Movers tab (2026-12-05, owner: "study all the stocks that move ... 0-5% and 5-10% 10-20% and 20%+
   in a single day ... up and down ... is it the sector, is it reports, is it rumors, is it earnings").
   Reads movers.json, published by the build repo's movers.yml whenever the daily movers routine pushes a new
   session (movers/site.json there; method in movers/METHOD.md). Public facts only: prices, filings, headlines. */
let MOVERS = null, MV_DAY = 0, MV_CAUSE = "all", MV_DIR = "all", MV_LOADING = false;
const MV_SIZES = ["20%+", "10-20%", "5-10%", "0-5%"];
function mvPct(v, nd) { return v == null ? "n/a" : (v > 0 ? "+" : "") + Number(v).toFixed(nd == null ? 2 : nd) + "%"; }
function mvCls(v) { return v == null || v === 0 ? "" : v > 0 ? "pos" : "neg"; }
function mvDate(s) {
  const d = new Date(s + "T12:00:00Z");
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}
function mvAge(made) {
  const t = Date.parse(String(made || "").replace(" ", "T").replace("Z", ":00Z"));
  if (!t) return "";
  const h = (Date.now() - t) / 3600000;
  return h < 1 ? "under an hour ago" : h < 48 ? Math.round(h) + " hours ago" : Math.round(h / 24) + " days ago";
}
async function enterMovers() {
  const el = document.getElementById("mv-body");
  if (!el) return;
  if (MOVERS) { renderMovers(); return; }
  if (MV_LOADING) return;
  MV_LOADING = true;
  try {
    const r = await fetch(`movers.json?cb=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    MOVERS = await r.json();
    renderMovers();
  } catch (e) {
    el.innerHTML = `<p class="muted" style="padding:24px 0">The daily movers record could not be loaded. It is written after each New York close.</p>`;
  } finally { MV_LOADING = false; }
}
function renderMovers() {
  const el = document.getElementById("mv-body");
  if (!el || !MOVERS) return;
  const days = MOVERS.days || [];
  if (!days.length) { el.innerHTML = `<p class="muted" style="padding:24px 0">No session has been recorded yet.</p>`; return; }
  const full = days.filter((x) => x.movers);
  if (MV_DAY >= full.length) MV_DAY = 0;
  const d = full[MV_DAY], c = d.counts, a = d.all, b = d.bench, LAB = Object.fromEntries(MOVERS.labels);
  const up5 = c["up 5-10%"] + c["up 10-20%"] + c["up 20%+"], dn5 = c["down 5-10%"] + c["down 10-20%"] + c["down 20%+"];
  const pick = `<select id="mv-pick" title="Choose a session">${full.map((x, i) => `<option value="${i}"${i === MV_DAY ? " selected" : ""}>${esc(mvDate(x.date))}</option>`).join("")}</select>`;
  const head = `<div class="ed-head"><span>Daily movers · price session <b>${esc(mvDate(d.date))}</b> (New York close) · written ${esc(d.made_at)}, ${esc(mvAge(d.made_at))}</span>
    <span class="ed-src">Session ${pick}</span></div>`;
  const sec = (title, note) => `<div class="ed-sec"><h3>${title}</h3><p>${note || ""}</p></div>`;
  const idx = Object.keys(b).map((k) => `<span class="mv-ix">${esc(k)} <b class="${mvCls(b[k])}">${mvPct(b[k])}</b></span>`).join("");
  const day = `<div class="mv-line">${idx}</div>
    <div class="mv-line">Of <b>${d.priced}</b> listed stocks, <b class="pos">${a.up}</b> rose and <b class="neg">${a.down}</b> fell. The median stock moved <b class="${mvCls(a.median)}">${mvPct(a.median)}</b>.
    <b>${up5 + dn5}</b> moved 5% or more: <b class="pos">${up5}</b> up, <b class="neg">${dn5}</b> down.</div>`;
  const note = d.note && d.note.why
    ? `<div class="mv-note">${d.note.why.split(/\n\n+/).map((p) => `<p>${esc(p)}</p>`).join("")}${(d.note.sources || []).length ? `<p class="mv-srcs">Sources: ${d.note.sources.map(esc).join("; ")}.</p>` : ""}</div>`
    : `<div class="ed-empty">No one has written up this session. The figures below are complete; the causes are an automatic first pass.</div>`;
  const bRows = MV_SIZES.map((s) => `<tr><td>${s}</td><td class="num pos">${c["up " + s]}</td><td class="num neg">${c["down " + s]}</td></tr>`).join("")
    + `<tr><td>Unchanged</td><td class="num" colspan="2" style="text-align:center">${c["unchanged"]}</td></tr>`;
  const buckets = `<table class="ed-t mv-small"><thead><tr><th>One-day move</th><th class="num">Up</th><th class="num">Down</th></tr></thead><tbody>${bRows}</tbody></table>`;
  const cRows = MOVERS.labels.map(([k, lab]) => { const x = d.causes[k]; const n = x.up + x.down;
    return `<tr class="ed-r mv-c${MV_CAUSE === k ? " open" : ""}" data-c="${k}" title="Show only these stocks below"><td>${esc(lab)}</td><td class="num pos">${x.up}</td><td class="num neg">${x.down}</td><td class="num"><b>${n}</b></td></tr>`; }).join("");
  const drv = Object.entries(d.drivers || {}).map(([k, v]) => `${v} were in a sector moved by ${esc((LAB[k] || k).charAt(0).toLowerCase() + (LAB[k] || k).slice(1))}`).join(", ");
  const nSec = d.causes.sector.up + d.causes.sector.down;
  const unread = d.movers.length - d.read;
  const causes = `<table class="ed-t mv-small"><thead><tr><th>Cause of the moves of 5% or more</th><th class="num">Up</th><th class="num">Down</th><th class="num">Total</th></tr></thead><tbody>${cRows}</tbody></table>
    ${drv ? `<div class="mv-foot">Of the ${nSec} stocks that moved with their sector, ${drv}.</div>` : ""}
    ${unread ? `<div class="mv-foot">${unread} of these causes are an automatic first pass from filings, dates and headline words. Nobody read the evidence.</div>` : ""}`;
  const sRow = (s, grp) => `<tr><td>${esc(s.name)}${grp ? ` <span class="ed-n">group across sectors</span>` : ""}</td><td class="num">${s.n}</td><td class="num ${mvCls(s.median)}">${mvPct(s.median)}</td><td class="num pos">${s.up}</td><td class="num neg">${s.down}</td><td class="num pos">${s.up5}</td><td class="num neg">${s.down5}</td><td>${s.etf ? `${esc(s.etf)} <span class="${mvCls(s.etf_move)}">${mvPct(s.etf_move)}</span>` : ""}</td></tr>`;
  const sectors = `<div class="ed-wrap"><table class="ed-t mv-sec"><thead><tr><th>Sector</th><th class="num">Stocks</th><th class="num">Median move</th><th class="num">Up</th><th class="num">Down</th><th class="num">Up 5%+</th><th class="num">Down 5%+</th><th>Sector fund</th></tr></thead>
    <tbody>${d.sectors.map((s) => sRow(s)).join("")}${(d.groups || []).map((s) => sRow(s, true)).join("")}</tbody></table></div>`;
  const listed = new Set(((typeof DATA !== "undefined" && DATA && DATA.universe) || []).map((u) => u.ticker));
  const rows = d.movers.filter((m) => (MV_CAUSE === "all" || m.c === MV_CAUSE) && (MV_DIR === "all" || (MV_DIR === "up") === (m.m > 0)));
  const mRow = (m) => `<tr${listed.has(m.t) ? ` class="ed-r mv-r" data-tk="${esc(m.t)}"` : ""}><td><span class="ed-tk">${esc(m.t)}</span></td><td class="ed-nm" title="${esc(m.n)}">${esc(m.n)}</td>
    <td class="num ${mvCls(m.m)}"><b>${mvPct(m.m)}</b></td><td>${esc(m.s)}</td><td class="mv-cause">${esc(LAB[m.c] || m.c)}${m.by === "desk" ? "" : ` <span class="ed-n">first pass</span>`}</td>
    <td class="mv-why">${esc(m.w)}${m.src ? ` <span class="mv-src">Source: ${m.l ? `<a href="${esc(m.l)}" target="_blank" rel="noopener">${esc(m.src)}</a>` : esc(m.src)}.</span>` : ""}</td></tr>`;
  const chip = (k, lab, cur, attr) => `<button class="mv-chip${cur === k ? " on" : ""}" data-${attr}="${k}">${lab}</button>`;
  const chips = `<div class="mv-chips">${chip("all", "Up and down", MV_DIR, "dir")}${chip("up", "Up", MV_DIR, "dir")}${chip("down", "Down", MV_DIR, "dir")}
    <span class="mv-gap"></span>${chip("all", "Every cause", MV_CAUSE, "cause")}${MOVERS.labels.filter(([k]) => d.causes[k].up + d.causes[k].down).map(([k, lab]) => chip(k, esc(lab), MV_CAUSE, "cause")).join("")}</div>`;
  const movers = `${chips}<div class="ed-wrap mv-wrap"><table class="ed-t mv-t"><thead><tr><th>Ticker</th><th>Company</th><th class="num">One-day move</th><th>Sector</th><th>Cause</th><th>What the evidence says</th></tr></thead>
    <tbody>${rows.length ? rows.map(mRow).join("") : `<tr><td colspan="6">No stock matches.</td></tr>`}</tbody></table></div>`;
  const hRow = (x) => { const cc = x.counts, u = cc["up 5-10%"] + cc["up 10-20%"] + cc["up 20%+"], dn = cc["down 5-10%"] + cc["down 10-20%"] + cc["down 20%+"];
    return `<tr><td>${esc(mvDate(x.date).replace(/, \d{4}$/, "").replace(",", ""))}</td><td class="num ${mvCls(x.bench["S&P 500"])}">${mvPct(x.bench["S&P 500"])}</td><td class="num ${mvCls(x.all.median)}">${mvPct(x.all.median)}</td><td class="num pos">${x.all.up}</td><td class="num neg">${x.all.down}</td><td class="num pos">${u}</td><td class="num neg">${dn}</td>${MOVERS.labels.map(([k]) => `<td class="num">${x.causes[k].up + x.causes[k].down}</td>`).join("")}<td>${x.read === u + dn ? "a reader" : x.read ? "a reader, in part" : "rules only"}</td></tr>`; };
  const hist = `<div class="ed-wrap"><table class="ed-t mv-hist"><thead><tr><th>Session</th><th class="num">S&amp;P 500</th><th class="num">Median stock</th><th class="num">Up</th><th class="num">Down</th><th class="num">Up 5%+</th><th class="num">Down 5%+</th>${MOVERS.labels.map(([k, lab]) => `<th class="num" title="${esc(lab)}">${esc({ earnings: "Earnings", filing: "Filing", analyst: "Analyst", news: "News", rumor: "Rumor", sector: "Sector", market: "Market", none: "No cause" }[k] || lab)}</th>`).join("")}<th title="A reader went through the evidence for each stock, or the causes are an automatic first pass from filings, dates and headline words">Causes named by</th></tr></thead><tbody>${days.map(hRow).join("")}</tbody></table></div>`;
  const covers = `<div class="mv-foot"><b>What this covers.</b> The ${d.listed} stocks listed on this site, not every stock in the market; ${d.priced} had a price for both sessions${(d.no_price || []).length ? ` (no price: ${d.no_price.map(esc).join(", ")})` : ""}${(d.left_out || []).length ? `; ${d.left_out.map(esc).join(", ")} trades on another market's calendar and is left out` : ""}.
    A move is the session's closing price against the previous session's close (${esc(mvDate(d.prev))}), from Yahoo's daily prices. ${esc(d.check || "")}
    A cause is named only from evidence read for that session: a filing with its time, a report date, an analyst's change, a headline. Where none was found the cause is "No cause found".
    The 0-5% moves are counted, not explained one by one: most small moves have no cause of their own.${(d.gaps || []).length ? ` Evidence that could not be read: ${d.gaps.map(esc).join("; ")}.` : ""} This is a record of what happened, not advice to buy or sell.</div>`;
  el.innerHTML = `<div class="ed-sheet mv-sheet">${head}
    ${sec("The day", "Index moves and how many listed stocks rose and fell")}<div class="mv-pad">${day}</div>
    ${sec("Why the market moved", "Written from the evidence read after the close")}${note}
    ${sec("Buckets and causes", "Every listed stock by the size of its one-day move; tap a cause to list its stocks")}<div class="mv-two"><div>${buckets}</div><div>${causes}</div></div>
    ${sec("Sectors", "Listed stocks in each sector, with the sector's exchange-traded fund as a yardstick")}${sectors}
    ${sec(`Stocks that moved 5% or more · ${rows.length}${rows.length === d.movers.length ? "" : " of " + d.movers.length}`, "Largest rise first; tap a stock for its page")}${movers}
    ${sec("Recent sessions", "The same counts for each session on record")}${hist}
    ${covers}</div>`;
  const p = document.getElementById("mv-pick");
  if (p) p.addEventListener("change", () => { MV_DAY = +p.value; MV_CAUSE = "all"; MV_DIR = "all"; renderMovers(); });
  el.querySelectorAll(".mv-chip[data-dir]").forEach((x) => x.addEventListener("click", () => { MV_DIR = x.dataset.dir; renderMovers(); }));
  el.querySelectorAll(".mv-chip[data-cause]").forEach((x) => x.addEventListener("click", () => { MV_CAUSE = x.dataset.cause; renderMovers(); }));
  el.querySelectorAll("tr.mv-c").forEach((x) => x.addEventListener("click", () => { MV_CAUSE = MV_CAUSE === x.dataset.c ? "all" : x.dataset.c; renderMovers(); }));
  el.querySelectorAll("tr.mv-r").forEach((x) => x.addEventListener("click", (ev) => { if (ev.target.closest("a")) return; if (typeof openDrawer === "function") openDrawer(x.dataset.tk); }));
}

function openEstimates(tk) {
  const btn = document.querySelector('.tab[data-tab="estimates"]');
  if (btn && !btn.classList.contains("active")) btn.click();
  setTimeout(() => {
    const tr = document.querySelector(`#ed-body tr.ed-r[data-tk="${tk}"]`);
    if (!tr) return;
    if (tr.nextElementSibling && tr.nextElementSibling.hasAttribute("hidden")) edToggle(tr);
    tr.scrollIntoView({ behavior: "smooth", block: "center" });
  }, 60);
}

/* ---------- PERFORMANCE CHART — Portfolio tab (2026-11-04; spec = prompts/portfolio_performance_chart_mock.html) ----------
   One number (earned = what the account is worth minus everything deposited, withdrawals added back),
   one line, a sentence under the number, a hover/touch readout per day, periods 1M / 3M / since 3 Jun /
   all, and "Compare with SPUS". The bake computes everything (book_performance.py): every percent arrives
   computed on the period's opening balance plus its net deposits, so a deposit or a withdrawal can never
   move the line. The page re-bases only the owner's dollar series (PRIV.performance). Locked viewers see
   the percent in place of every dollar — no dollar, balance or share count renders in that branch. */
const PERF_WORDS = { "1M": "in the last month", "3M": "in the last 3 months", S: "since 3 Jun", ALL: "all time" };
const perfState = { period: null, cmp: false, hover: null, bound: false, drawnW: 0 };
function perfFmtUSD(v) { return (v < 0 ? "−" : "+") + "$" + Math.abs(Math.round(v)).toLocaleString("en-US"); }
function perfFmtPct(v) { return v == null ? "—" : (v < 0 ? "−" : "+") + Math.abs(v).toFixed(1) + "%"; }
function perfDay(iso) { const [y, m, d] = iso.split("-"); return new Date(+y, +m - 1, +d).toLocaleDateString("en-GB", { day: "numeric", month: "short" }); }
// The series for the chosen period: dollars when the owner blob is unlocked, else the percent series.
function perfSeries() {
  const P = DATA && DATA.performance;
  if (!P || !Array.isArray(P.dates) || !P.periods) return null;
  const per = P.periods[perfState.period] || P.periods.S;
  if (!per || !Array.isArray(per.pct)) return null;
  const i0 = per.i0 | 0, i1 = P.dates.length - 1, n = i1 - i0 + 1;
  if (n < 2 || per.pct.length !== n) return null;
  const V = privUnlocked() && PRIV && PRIV.performance && Array.isArray(PRIV.performance.earned)
    && PRIV.performance.earned.length === P.dates.length ? PRIV.performance : null;
  const ps = Array.isArray(per.spus_pct) && per.spus_pct.length === n ? per.spus_pct : null;
  const e = V ? V.earned.slice(i0, i1 + 1).map((v) => +(v - V.earned[i0]).toFixed(2)) : per.pct.map((v) => v == null ? 0 : v);
  const twin = V && Array.isArray(V.spus_earned) && V.spus_earned.length === P.dates.length ? V.spus_earned : null;
  const s = V ? (twin ? twin.slice(i0, i1 + 1).map((v) => +(v - twin[i0]).toFixed(2)) : null) : (ps ? ps.map((v) => v == null ? 0 : v) : null);
  return { P, i0, i1, n, dollars: !!V, e, s, pe: per.pct, ps };
}
function perfIndexAt(ev) {
  const fig = document.getElementById("perf-fig"), S = perfSeries();
  if (!fig || !S) return null;
  const r = fig.getBoundingClientRect();
  const cx = ev.touches && ev.touches.length ? ev.touches[0].clientX : ev.clientX;
  const x = cx - r.left, PL = 8, PR = 8;
  return Math.max(0, Math.min(S.n - 1, Math.round((x - PL) / ((r.width - PL - PR) / (S.n - 1)))));
}
function perfDraw() {
  const fig = document.getElementById("perf-fig"), S = perfSeries();
  if (!fig || !S) return;
  const { P, i0, i1, n, dollars, e, s } = S;
  const cmp = perfState.cmp && !!s;
  const W = Math.max(300, Math.round(fig.clientWidth || 1000));   // 0 while the tab is hidden: the observer below redraws it
  const H = W < 600 ? 200 : Math.min(300, Math.round(W * 0.28));
  perfState.drawnW = W;
  const PL = 8, PR = 8, PT = 14, PB = 26;
  const vals = cmp ? e.concat(s) : e;
  let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const pad = (hi - lo) * 0.08 || (dollars ? 100 : 1);
  lo -= pad; hi += pad;
  const X = (i) => PL + i * (W - PL - PR) / (n - 1), Y = (v) => PT + (hi - v) / (hi - lo) * (H - PT - PB);
  const path = (a) => "M" + a.map((v, i) => X(i).toFixed(1) + "," + Y(v).toFixed(1)).join(" L");
  const k = perfState.hover == null ? n - 1 : Math.max(0, Math.min(n - 1, perfState.hover));
  const up = e[k] >= 0, z = Y(0).toFixed(1);
  let o = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">`;
  o += `<line class="perf-zero" x1="${PL}" x2="${W - PR}" y1="${z}" y2="${z}"/>`;
  o += `<path class="perf-area ${up ? "pos" : "neg"}" d="${path(e)} L${X(n - 1).toFixed(1)},${z} L${PL},${z} Z"/>`;
  if (cmp) o += `<path class="perf-cmp-line" d="${path(s)}"/>`;
  o += `<path class="perf-line" d="${path(e)}"/>`;
  // dates along the bottom only: the first day, each month start, the last day
  const lab = [];
  for (let i = 0; i < n; i++) if (i === 0 || P.dates[i0 + i].slice(0, 7) !== P.dates[i0 + i - 1].slice(0, 7)) lab.push(i);
  const gap = W < 600 ? 46 : 60;   // a label is ~40px wide; the first is start-anchored, the last end-anchored
  let lastX = -1e9;
  lab.forEach((i) => {
    const x = X(i);
    if (i > 0 && x - lastX < gap) return;
    if (X(n - 1) - x < gap + 22) return;
    o += `<text class="perf-ax" x="${x.toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : "middle"}">${perfDay(P.dates[i0 + i])}</text>`;
    lastX = i === 0 ? x + 30 : x;
  });
  o += `<text class="perf-ax" x="${W - PR}" y="${H - 6}" text-anchor="end">${perfDay(P.dates[i1])}</text>`;
  if (perfState.hover != null) {
    o += `<line class="perf-hair" x1="${X(k).toFixed(1)}" x2="${X(k).toFixed(1)}" y1="${PT}" y2="${H - PB}"/>`;
    if (cmp) o += `<circle class="perf-dot-cmp" cx="${X(k).toFixed(1)}" cy="${Y(s[k]).toFixed(1)}" r="3.5"/>`;
  }
  o += `<circle class="perf-dot" cx="${X(k).toFixed(1)}" cy="${Y(e[k]).toFixed(1)}" r="4"/></svg>`;
  fig.innerHTML = o;
  // the number and the sentence become the chosen day's
  const pe = S.pe[k], ps = S.ps ? S.ps[k] : null, words = PERF_WORDS[perfState.period] || PERF_WORDS.S;
  const big = document.getElementById("perf-big"), sub = document.getElementById("perf-sub");
  big.textContent = dollars ? perfFmtUSD(e[k]) : perfFmtPct(pe);
  big.className = "perf-big " + (up ? "pos" : "neg");
  const day = perfDay(P.dates[i0 + k]);
  if (perfState.hover == null) {
    sub.innerHTML = dollars
      ? `Earned ${words} · <b>${perfFmtPct(pe)}</b> return${cmp ? ` · if in SPUS <b>${perfFmtUSD(s[k])}</b>` : ""}`
      : `Return ${words}${cmp ? ` · if in SPUS <b>${perfFmtPct(ps)}</b>` : ""}`;
  } else {
    sub.innerHTML = dollars
      ? `On <b>${day}</b> you had earned <b>${perfFmtUSD(e[k])}</b> ${words}${cmp ? ` · in SPUS it would have been <b>${perfFmtUSD(s[k])}</b>` : ""}`
      : `On <b>${day}</b> <b>${perfFmtPct(pe)}</b> ${words}${cmp ? ` · in SPUS <b>${perfFmtPct(ps)}</b>` : ""}`;
  }
  document.getElementById("perf-asof").textContent = "Daily record to " + perfDay(P.dates[i1]);
  document.querySelectorAll("#perf-ctl span[data-p]").forEach((x) => x.classList.toggle("on", x.dataset.p === perfState.period));
  document.getElementById("perf-cmp").classList.toggle("on", perfState.cmp);
}
function renderPerformance() {
  const el = document.getElementById("perf");
  if (!el) return;
  if (!perfState.period) {
    try { perfState.period = localStorage.getItem("jc_perf_period") || "S"; } catch (e) { perfState.period = "S"; }
  }
  if (!(DATA && DATA.performance && DATA.performance.periods && DATA.performance.periods[perfState.period])) perfState.period = "S";
  const S = perfSeries();
  if (!S) { el.hidden = true; return; }
  el.hidden = false;
  if (!el.dataset.built) {
    el.dataset.built = "1";
    el.innerHTML = `
      <div class="perf-top">
        <div class="perf-lead"><div class="perf-big" id="perf-big"></div><div class="perf-sub" id="perf-sub"></div></div>
        <div class="perf-ctl" id="perf-ctl"><span data-p="1M">1M</span><span data-p="3M">3M</span><span data-p="S">Since 3 Jun</span><span data-p="ALL">All</span><span class="perf-cmp" id="perf-cmp">Compare with SPUS</span></div>
      </div>
      <div class="perf-fig" id="perf-fig"></div>
      <div class="perf-foot"><span>Earned = what the account is worth minus everything you deposited. Return = earned divided by the opening balance plus net deposits over the period. Deposits and withdrawals never move the line.</span><span id="perf-asof"></span></div>`;
    const fig = document.getElementById("perf-fig");
    fig.addEventListener("mousemove", (ev) => { perfState.hover = perfIndexAt(ev); perfDraw(); });
    fig.addEventListener("mouseleave", () => { perfState.hover = null; perfDraw(); });
    fig.addEventListener("touchstart", (ev) => { perfState.hover = perfIndexAt(ev); perfDraw(); ev.preventDefault(); }, { passive: false });
    fig.addEventListener("touchmove", (ev) => { perfState.hover = perfIndexAt(ev); perfDraw(); ev.preventDefault(); }, { passive: false });
    const end = () => { perfState.hover = null; perfDraw(); };
    fig.addEventListener("touchend", end); fig.addEventListener("touchcancel", end);
    el.querySelectorAll("#perf-ctl span[data-p]").forEach((x) => x.addEventListener("click", () => {
      perfState.period = x.dataset.p; perfState.hover = null;
      try { localStorage.setItem("jc_perf_period", perfState.period); } catch (e) {}
      perfDraw();
    }));
    document.getElementById("perf-cmp").addEventListener("click", () => { perfState.cmp = !perfState.cmp; perfDraw(); });
  }
  if (!perfState.bound) {
    perfState.bound = true;
    // The figure is drawn in viewBox units equal to its pixel width, so it must redraw whenever that
    // width changes — a window resize, or the Portfolio tab becoming visible (width 0 while hidden).
    const redraw = () => { const f = document.getElementById("perf-fig"); if (f && f.clientWidth && Math.round(f.clientWidth) !== perfState.drawnW) perfDraw(); };
    window.addEventListener("resize", redraw);
    if (typeof ResizeObserver === "function") new ResizeObserver(redraw).observe(document.getElementById("perf-fig"));
  }
  perfDraw();
}
