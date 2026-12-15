// Draws the profile README cards as a whiteboard: the header diagram, the activity
// board and the link notes, from .github/profile-cards.json and the GitHub
// contribution calendar (private contributions count when the profile shows them).
// Usage: GITHUB_TOKEN=... PROFILE_USER=DhimanKhushal node scripts/profile-cards.mjs
import { mkdir, readFile, writeFile } from "node:fs/promises";

const token = process.env.GITHUB_TOKEN;
const username = process.env.PROFILE_USER || process.env.GITHUB_REPOSITORY_OWNER;
if (!token || !username) throw new Error("GITHUB_TOKEN and PROFILE_USER are required");

const config = JSON.parse(await readFile(new URL("../.github/profile-cards.json", import.meta.url), "utf8"));
const OUT = new URL("../assets/cards/", import.meta.url);
const C = config.palette;

const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const HEAVY = "'Arial Black', 'Helvetica Neue', Arial, sans-serif";

// ---------- data ----------

async function graphql(query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "profile-cards" },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GitHub API: ${JSON.stringify(json.errors ?? json)}`);
  return json.data;
}

const CALENDAR = `contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }`;

async function loadActivity() {
  const base = await graphql(
    `query($login: String!) { user(login: $login) { createdAt contributionsCollection { contributionYears ${CALENDAR} } } }`,
    { login: username },
  );
  const { contributionYears, contributionCalendar } = base.user.contributionsCollection;
  const weeks = contributionCalendar.weeks;

  const byDate = new Map();
  for (const year of contributionYears) {
    const data = await graphql(
      `query($login: String!, $from: DateTime!, $to: DateTime!) { user(login: $login) { contributionsCollection(from: $from, to: $to) { ${CALENDAR} } } }`,
      { login: username, from: `${year}-01-01T00:00:00Z`, to: `${year}-12-31T23:59:59Z` },
    );
    for (const week of data.user.contributionsCollection.contributionCalendar.weeks)
      for (const day of week.contributionDays) byDate.set(day.date, day.contributionCount);
  }
  for (const week of weeks) for (const day of week.contributionDays) byDate.set(day.date, day.contributionCount);

  // Year queries return the rest of the current year as empty days; stop at today.
  const today = weeks.at(-1).contributionDays.at(-1).date;
  const days = [...byDate.entries()].filter(([d]) => d <= today).sort(([a], [b]) => (a < b ? -1 : 1));

  let longest = { length: 0, start: null, end: null };
  let run = { length: 0, start: null };
  for (const [date, n] of days) {
    if (n > 0) {
      run = run.length ? { length: run.length + 1, start: run.start } : { length: 1, start: date };
      if (run.length > longest.length) longest = { length: run.length, start: run.start, end: date };
    } else run = { length: 0, start: null };
  }

  // Today may have no contributions yet; the streak is still alive until it ends.
  let i = days.length - 1;
  if (i >= 0 && days[i][1] === 0) i -= 1;
  let current = 0;
  while (i >= 0 && days[i][1] > 0) { current += 1; i -= 1; }

  const weekly = weeks.map((w) => ({
    start: w.contributionDays[0].date,
    total: w.contributionDays.reduce((s, d) => s + d.contributionCount, 0),
  }));

  return {
    since: base.user.createdAt.slice(0, 10),
    lastYear: contributionCalendar.totalContributions,
    allTime: days.reduce((sum, [, n]) => sum + n, 0),
    current,
    longest,
    weekly,
  };
}

// ---------- drawing ----------

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (n) => n.toLocaleString("en-IN");
const fmtDate = (iso, withYear = true) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(withYear && { year: "numeric" }), timeZone: "UTC" });

// Seeded so the strokes only move when the data does.
function pen(seed) {
  let a = seed >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const j = (n) => (rnd() * 2 - 1) * n;
  const f = (n) => n.toFixed(1);

  const line = (x1, y1, x2, y2, color, width = 4) => {
    const mx = (x1 + x2) / 2 + j(3), my = (y1 + y2) / 2 + j(3);
    return `<path d="M${f(x1 + j(2))} ${f(y1 + j(2))} Q${f(mx)} ${f(my)} ${f(x2 + j(2))} ${f(y2 + j(2))}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`;
  };
  // Four strokes that overshoot their corners, the way a marker box is drawn.
  const box = (x, y, w, h, color) =>
    line(x - 2, y, x + w + 7, y + j(2), color) +
    line(x + w, y - 5, x + w + j(2), y + h + 4, color) +
    line(x + w + 4, y + h, x - 5, y + h + j(2), color) +
    line(x, y + h + 6, x + j(2), y - 3, color);
  const arrow = (x1, y1, x2, y2, color) => {
    const a = Math.atan2(y2 - y1, x2 - x1);
    const head = (s) => line(x2 - 17 * Math.cos(a + s), y2 - 17 * Math.sin(a + s), x2, y2, color, 3.5);
    return line(x1, y1, x2, y2, color, 3.5) + head(0.45) + head(-0.45);
  };
  return { line, box, arrow, j };
}

function board(w, h, title, desc, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="t d">
<title id="t">${esc(title)}</title>
<desc id="d">${esc(desc)}</desc>
<rect width="${w}" height="${h - 14}" rx="18" fill="${C.frame}"/>
<rect x="12" y="12" width="${w - 24}" height="${h - 38}" rx="8" fill="${C.board}"/>
<rect x="${w / 2 - 160}" y="${h - 16}" width="320" height="12" rx="4" fill="${C.tray}"/>
${body}
</svg>
`;
}

function hero(a) {
  const p = config.profile;
  const pn = pen(11);
  const [d1, d2, d3, d4] = p.diagram;
  const node = (x, y, d) => {
    const color = d.highlight ? C.red : C.blue;
    return pn.box(x, y, 236, 76, color) +
      `<text x="${x + 118}" y="${y + 48}" text-anchor="middle" fill="${color}" font-family="${SANS}" font-size="29" font-weight="700">${esc(d.label)}</text>`;
  };
  const strip = a.weekly.slice(-config.stripWeeks);
  const max = Math.max(1, ...strip.map((w) => w.total));
  const stripTotal = strip.reduce((s, w) => s + w.total, 0);
  const bars = strip
    .map((w, i) => {
      const x = 70 + i * 26, top = 392 - (8 + 96 * (w.total / max));
      return pn.line(x, 392, x + pn.j(1.5), top, w.total ? C.blue : C.empty, 10);
    })
    .join("");

  const body = `
<text x="62" y="128" fill="${C.ink}" font-family="${HEAVY}" font-size="70" font-weight="900" transform="rotate(-1.5 62 128)">${esc(p.name)}</text>
${pn.line(66, 152, 600, 146, C.red, 6)}
<text x="66" y="204" fill="${C.ink}" font-family="${SANS}" font-size="27">${esc(p.role)}</text>
<text x="66" y="244" fill="${C.grey}" font-family="${SANS}" font-size="27">${esc(p.location)}</text>
${node(644, 52, d1)}${node(916, 52, d2)}${node(644, 210, d3)}${node(916, 210, d4)}
${pn.arrow(886, 90, 910, 90, C.ink)}${pn.arrow(762, 136, 762, 202, C.ink)}${pn.arrow(886, 248, 910, 248, C.ink)}${pn.arrow(1034, 136, 1034, 202, C.ink)}
<g aria-hidden="true">${bars}</g>
${pn.line(58, 398, 590, 400, C.ink, 3)}
<text x="644" y="388" fill="${C.ink}" font-family="${SANS}" font-size="26">${num(stripTotal)} contributions in the last ${strip.length} weeks</text>`;
  return board(1200, 470, `${p.name}, ${p.role}`,
    `${p.role} in ${p.location}. Work drawn as a diagram: ${p.diagram.map((d) => d.title).join(", then ")}. ${stripTotal} GitHub contributions in the last ${strip.length} weeks.`, body);
}

function activity(a, updated) {
  const pn = pen(23);
  const cols = [
    { value: num(a.lastYear), label: "Contributions", note: "in the last 12 months" },
    { value: num(a.allTime), label: "All-time", note: `since ${fmtDate(a.since)}` },
    { value: `${a.current}`, unit: a.current === 1 ? "day" : "days", label: "Current streak", note: a.current ? "still going" : "resets with the next commit", color: C.red },
    { value: `${a.longest.length}`, unit: a.longest.length === 1 ? "day" : "days", label: "Longest streak", note: a.longest.start ? `${fmtDate(a.longest.start, false)} to ${fmtDate(a.longest.end)}` : "none yet" },
  ];
  const numbers = cols
    .map((c, i) => {
      const x = 66 + i * 276;
      const sep = i ? pn.line(x - 26, 56, x - 26 + pn.j(3), 212, C.empty, 3) : "";
      const unit = c.unit ? `<tspan font-family="${SANS}" font-size="26" font-weight="400" fill="${C.grey}" dx="10">${c.unit}</tspan>` : "";
      return `${sep}
<text x="${x}" y="128" fill="${c.color ?? C.blue}" font-family="${HEAVY}" font-size="66" font-weight="900">${esc(c.value)}${unit}</text>
<text x="${x}" y="172" fill="${C.ink}" font-family="${SANS}" font-size="27" font-weight="700">${esc(c.label)}</text>
<text x="${x}" y="204" fill="${C.grey}" font-family="${SANS}" font-size="22">${esc(c.note)}</text>`;
    })
    .join("");

  const max = Math.max(1, ...a.weekly.map((w) => w.total));
  const step = 1068 / a.weekly.length;
  let lastMonth = null;
  const year = a.weekly
    .map((w, i) => {
      const x = 70 + i * step, top = 400 - (6 + 116 * (w.total / max));
      const month = w.start.slice(5, 7);
      let label = "";
      if (month !== lastMonth && i > 0) {
        label = `<text x="${x.toFixed(1)}" y="438" fill="${C.grey}" font-family="${SANS}" font-size="20">${new Date(`${w.start}T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })}</text>`;
      }
      lastMonth = month;
      return pn.line(x, 400, x + pn.j(1.2), top, w.total ? C.blue : C.empty, 9) + label;
    })
    .join("");

  const body = `${numbers}
<g aria-hidden="true">${year}</g>
${pn.line(58, 406, 1146, 408, C.ink, 3)}
<text x="1140" y="262" text-anchor="end" fill="${C.grey}" font-family="${SANS}" font-size="20">Weekly contributions, last 12 months. Updated ${esc(updated)}.</text>`;
  return board(1200, 490, "GitHub activity",
    `${a.lastYear} contributions in the last 12 months, ${a.allTime} since ${a.since}. Current streak ${a.current} days, longest streak ${a.longest.length} days. Includes a bar for each week of the last year.`, body);
}

function note(label, i) {
  const pn = pen(40 + i);
  const tilt = [-2.2, 1.6, -1.2][i % 3];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="130" viewBox="0 0 300 130" role="img" aria-label="${esc(label)}">
<g transform="rotate(${tilt} 150 65)">
<rect x="18" y="14" width="264" height="102" fill="${C.noteEdge}"/>
<rect x="16" y="10" width="264" height="102" fill="${C.note}"/>
<text x="148" y="74" text-anchor="middle" fill="${C.ink}" font-family="${HEAVY}" font-size="34" font-weight="900">${esc(label)}</text>
${pn.line(78, 88, 222, 86, C.ink, 3)}
</g>
</svg>
`;
}

const data = await loadActivity();
const updated = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
await mkdir(OUT, { recursive: true });
await writeFile(new URL("hero.svg", OUT), hero(data));
await writeFile(new URL("activity.svg", OUT), activity(data, updated));
for (const [i, n] of config.profile.notes.entries()) await writeFile(new URL(`${n.file}.svg`, OUT), note(n.label, i));
console.log(JSON.stringify({ ...data, weekly: `${data.weekly.length} weeks` }));
