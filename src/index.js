// PeepeeBox shared high scores: a Cloudflare Worker with one D1 table.
//   GET  /               start page (make a group)
//   POST /new            make a group, go to its page
//   GET  /g/<code>       the group's leaderboard; this link is also what the apps use
//   POST /g/<code>/sync  scores in, everybody's top tens out (text, one per line)
// Whoever has a group's link can read and add scores. There are no accounts.

const TOP = 10;
const MAX_BODY = 128 * 1024;
const MAX_LINES = 1500;
const MAX_ROWS = 5000; // per group: some 60 games, ten scores each
const EPOCH = Date.UTC(1989, 11, 31); // day 1 = 1 January 1990
const DAY_MIN = 10958; // 1 January 2020
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const NAMES = {
  SHANGHAI: "Shanghai", FND_MORD: "Mordillo Find It", FINDIT: "Find It", TOWERS: "Towers",
  ELEVENS: "Elevens", ZULURYAL: "Zulu Royal", SAME: "Same", SUDOKU: "Sudoku", HANGMAN2: "Hangman",
  QUIZSHOW: "Quiz Show", TAKETWO: "Take Two", CONCENT4: "Concentration", PYRAMID: "Pyramid",
  GALAXY: "Galaxy", HEARTS: "Hearts", KNIFFLER: "Kniffler", MARBLES: "Marbles", PIRATES: "Pirates",
  SOCCER: "Soccer", TWINS: "Twins", WORDHUNT: "Word Hunt", ICEAGE: "Ice Age", ESCAPE: "Escape",
  "11SPEED": "11 Speed", FUN21: "Fun 21", GET4: "Get 4", HOMERUN: "Homerun", DIAMOND: "Diamond",
  BOBBLE: "Bobble", COMBO: "Combo", SIGNS: "Signs", SWIM: "Swim", KSERI: "Kseri",
};

export function parseLine(line, today) {
  const f = line.replace(/\r$/, "").split("\t");
  if (f.length !== 5) return null;
  const [game, score, name, day, lang] = f;
  if (!/^[A-Z0-9_]{1,8}$/.test(game) || !/^\d{1,10}$/.test(score) || !/^(?:[0-9a-f]{2}){0,19}$/.test(name)) return null;
  if (!/^\d{1,5}$/.test(day) || !/^[A-Za-z]{0,4}$/.test(lang)) return null;
  if (/^(?:..)*[01]/.test(name)) return null; // control characters
  const s = Number(score), d = Number(day);
  if (s < 1 || s > 0x7fffffff || d < DAY_MIN || d > today + 2) return null;
  return { game, score: s, name, day: d, lang };
}

const dayNow = () => Math.floor((Date.now() - EPOCH) / 86400000);

// Names are in the cabinet's own code page: Greek for GRE, Western otherwise.
export function showName(hex, lang) {
  let out = "";
  for (let i = 0; i < hex.length; i += 2) {
    const b = parseInt(hex.substr(i, 2), 16);
    if (lang === "GRE" && b >= 0xb4 && ![0xb7, 0xbb, 0xbd, 0xd2, 0xff].includes(b)) out += String.fromCharCode(b + 0x2d0);
    else out += String.fromCharCode(b);
  }
  return out.trim() || "?";
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let ready = false;
async function setup(db) {
  if (ready) return;
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS groups (code TEXT PRIMARY KEY, made INTEGER NOT NULL)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS scores (code TEXT NOT NULL, game TEXT NOT NULL, score INTEGER NOT NULL,
      name TEXT NOT NULL, day INTEGER NOT NULL, lang TEXT NOT NULL, PRIMARY KEY (code, game, score, name, day)) WITHOUT ROWID`),
  ]);
  ready = true;
}

const top = async (db, code) =>
  (await db.prepare(`SELECT game, score, name, day, lang FROM (SELECT *, ROW_NUMBER() OVER
     (PARTITION BY game ORDER BY score DESC, day, name) AS r FROM scores WHERE code = ?) WHERE r <= ${TOP}
     ORDER BY game, score DESC, day, name`).bind(code).all()).results;

async function sync(req, db, code) {
  if (Number(req.headers.get("content-length") || 0) > MAX_BODY) return text("Too much\n", 413);
  const body = await req.text();
  if (body.length > MAX_BODY) return text("Too much\n", 413);
  const today = dayNow();
  const rows = body.split("\n").slice(0, MAX_LINES).map((l) => parseLine(l, today)).filter(Boolean);
  // Only what is not there yet is written.
  const have = new Set((await top(db, code)).map((r) => [r.game, r.score, r.name, r.day].join("\t")));
  const fresh = rows.filter((r) => !have.has([r.game, r.score, r.name, r.day].join("\t")));
  if (fresh.length) {
    const { n } = await db.prepare("SELECT COUNT(*) AS n FROM scores WHERE code = ?").bind(code).first();
    if (n + fresh.length > MAX_ROWS) return text("This group is full\n", 507);
    // One statement whatever the number of scores (the free plan counts them), and
    // whatever no longer makes a top ten goes.
    await db.batch([
      db.prepare(`INSERT OR IGNORE INTO scores (code, game, score, name, day, lang)
        SELECT ?1, value ->> 'game', value ->> 'score', value ->> 'name', value ->> 'day', value ->> 'lang' FROM json_each(?2)`)
        .bind(code, JSON.stringify(fresh)),
      db.prepare(`DELETE FROM scores WHERE code = ?1 AND (game, score, name, day) IN (SELECT game, score, name, day FROM
        (SELECT *, ROW_NUMBER() OVER (PARTITION BY game ORDER BY score DESC, day, name) AS r FROM scores WHERE code = ?1) WHERE r > ${TOP})`).bind(code),
    ]);
  }
  const out = await top(db, code);
  return text(out.map((r) => [r.game, r.score, r.name, r.day, r.lang].join("\t") + "\n").join(""));
}

const HEAD = {
  "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-robots-tag": "noindex",
};
const text = (s, status = 200) => new Response(s, { status, headers: { ...HEAD, "content-type": "text/plain; charset=utf-8" } });
const page = (title, body, status = 200) =>
  new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>
:root{color-scheme:dark;--bg:#14172b;--card:#1f2442;--line:#343b66;--ink:#f4f3ec;--dim:#a9aecb;--gold:#ffc83d}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.45 system-ui,sans-serif;padding:28px 18px 60px}
main{max-width:1080px;margin:auto}h1{font-size:30px;line-height:1.15;margin:0 0 6px}p{color:var(--dim);margin:0 0 18px;max-width:60ch}
button{font:inherit;font-weight:700;border:0;border-radius:10px;padding:12px 18px;background:var(--gold);color:#241a00;cursor:pointer}
button:focus-visible{outline:3px solid #fff;outline-offset:2px}
.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:16px;margin-top:26px;align-items:start}
section{background:var(--card);border-radius:14px;padding:16px 18px}h2{font-size:19px;margin:0 0 8px}
table{width:100%;border-collapse:collapse}td{padding:7px 0;border-top:1px solid var(--line);vertical-align:baseline}
td:first-child{width:28px;color:var(--dim)}td:last-child{text-align:right;font-variant-numeric:tabular-nums;font-weight:600}
small{display:block;color:var(--dim);font-size:13px}tr:first-child td{border-top:0;color:var(--gold);font-weight:700}
</style><main>${body}</main></html>`, {
    status,
    headers: { ...HEAD, "content-type": "text/html; charset=utf-8",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" },
  });

async function board(db, code) {
  const games = new Map();
  for (const r of await top(db, code)) games.set(r.game, [...(games.get(r.game) || []), r]);
  const date = (d) => new Date(EPOCH + d * 86400000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const cards = [...games].map(([g, rows]) => `<section><h2>${esc(NAMES[g] || g)}</h2><table>${rows
    .map((r, i) => `<tr><td>${i + 1}</td><td>${esc(showName(r.name, r.lang))}<small>${date(r.day)}</small></td><td>${r.score.toLocaleString("en-GB")}</td></tr>`)
    .join("")}</table></section>`).join("");
  return page("Photo Play high scores", `<h1>High scores</h1>
<p>To join, copy this page's link and paste it into PeepeeBox under Shared scores. Anyone with the link can see and add scores, so only send it to friends.</p>
<button id="c">Copy link</button>${cards ? `<div class="g">${cards}</div>` : `<p style="margin-top:26px">No scores yet. Play a game with PeepeeBox connected to this page and it will appear here.</p>`}
<script>document.getElementById("c").onclick=async e=>{const b=e.currentTarget;try{await navigator.clipboard.writeText(location.href);b.textContent="Copied"}catch{prompt("Copy this link",location.href)}}</script>`);
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    try {
      if (path === "/" && req.method === "GET")
        return page("Photo Play high scores", `<h1>Photo Play high scores</h1><p>Make a group, then send its link to the friends you want to play against.</p><form method="post" action="/new"><button>Make a group</button></form>`);
      if (path === "/new" && req.method === "POST") {
        await setup(env.DB);
        const code = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => ALPHABET[b & 31]).join("");
        await env.DB.prepare("INSERT INTO groups (code, made) VALUES (?, ?)").bind(code, dayNow()).run();
        return new Response(null, { status: 303, headers: { ...HEAD, location: `/g/${code}` } });
      }
      const m = /^\/g\/([A-Z2-9]{16})(\/sync)?\/?$/.exec(path);
      if (m && (m[2] ? req.method === "POST" : req.method === "GET")) {
        await setup(env.DB);
        if (await env.DB.prepare("SELECT 1 FROM groups WHERE code = ?").bind(m[1]).first())
          return m[2] ? sync(req, env.DB, m[1]) : board(env.DB, m[1]);
      }
      return m && m[2] ? text("No such group\n", 404) : page("Not found", "<h1>Nothing here</h1><p>Check that you have the whole link.</p>", 404);
    } catch (e) {
      console.error(e);
      return text("The score server had a problem. Try again later.\n", 500);
    }
  },
};
