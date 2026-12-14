const models = require("./model.cjs");
const fs = require("fs"),
  path = require("path"),
  os = require("os");
const root = path.join(
  process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
  "sessions",
);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const cache = new Map();
function record(s, p, ts) {
  if (p.type === "task_started") {
    s.turn = {
      id: p.turn_id,
      start: ts || p.started_at * 1000,
      i: 0,
      c: 0,
      o: 0,
      n: 0,
    };
    return;
  }
  const t = s.turn;
  if (!t) return;
  if (p.type === "turn_aborted") {
    s.turn = null;
    return;
  }
  if (p.type === "token_count") {
    const u = p.info?.last_token_usage,
      a = p.info?.total_token_usage;
    if (!u || !a) return;
    const key = [a.input_tokens, a.cached_input_tokens, a.output_tokens].join(
      "/",
    );
    if (key === s.last) return;
    s.last = key;
    if (
      ![u.input_tokens, u.cached_input_tokens ?? 0, u.output_tokens].every(
        (x) => Number.isSafeInteger(x) && x >= 0,
      )
    )
      return;
    t.i += u.input_tokens;
    t.c += u.cached_input_tokens || 0;
    t.o += u.output_tokens;
    t.n++;
    for (const w of [p.rate_limits?.primary, p.rate_limits?.secondary]) {
      if (
        w &&
        [300, 10080].includes(w.window_minutes) &&
        Number.isFinite(w.used_percent)
      )
        t[w.window_minutes] = 100 - w.used_percent;
    }
  }
  if (p.type === "task_complete") {
    s.turn = null;
    if (!uuid.test(t.id) || p.turn_id !== t.id || !t.n) return;
    t.ms =
      Number.isFinite(p.duration_ms) && p.duration_ms > 0
        ? p.duration_ms
        : null;
    t.end = ts || p.completed_at * 1000;
    s.rows.set(t.id, t);
  }
}
function read(file) {
  const { size, ino } = fs.statSync(file);
  let s = cache.get(file);
  if (!s || s.offset > size || s.ino !== ino)
    s = { offset: 0, ino, rows: new Map() };
  cache.delete(file);
  cache.set(file, s);
  if (cache.size > 16) cache.delete(cache.keys().next().value);
  if (size <= s.offset) return s;
  const fd = fs.openSync(file, "r"),
    buf = Buffer.alloc(262144);
  try {
    let pos = s.offset,
      prefix = Buffer.alloc(0);
    while (pos < size) {
      const n = fs.readSync(fd, buf, 0, Math.min(buf.length, size - pos), pos);
      if (!n) break;
      const data = Buffer.concat([prefix, buf.subarray(0, n)]);
      pos += n;
      let at = 0,
        k;
      while ((k = data.indexOf(10, at)) >= 0) {
        const line = data.subarray(at, k);
        at = k + 1;
        const kind = line.subarray(0, 400).toString();
        if (
          !/(turn_context|token_usage_record|model_reroute|task_started|task_complete|turn_aborted|token_count)/.test(
            kind,
          )
        )
          continue;
        try {
          const m = JSON.parse(line.toString());
          if (m.type === "event_msg")
            record(s, m.payload, Date.parse(m.timestamp));
          if (
            m.type === "turn_context" ||
            m.type === "token_usage_record" ||
            m.payload?.type === "model_reroute"
          ) {
            models.observe(s, m, path.basename(file, ".jsonl").slice(-36));
          }
        } catch {}
      }
      prefix = Buffer.from(data.subarray(at));
      s.offset = pos - prefix.length;
    }
  } finally {
    fs.closeSync(fd);
  }
  return s;
}
const paths = new Map();
function locate(id) {
  if (!uuid.test(id)) return;
  if (paths.has(id) && fs.existsSync(paths.get(id))) return paths.get(id);
  const d = new Date(parseInt(id.replaceAll("-", "").slice(0, 12), 16));
  for (const shift of [0, -1, 1]) {
    const date = new Date(+d + shift * 86400000);
    const dir = path.join(
      root,
      String(date.getFullYear()),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    );
    if (!fs.existsSync(dir)) continue;
    const name = fs
      .readdirSync(dir)
      .find((x) => x.endsWith("-" + id + ".jsonl"));
    if (name) {
      paths.set(id, path.join(dir, name));
      return paths.get(id);
    }
  }
}

// Completed rows only. Never serialize the raw log, messages or pending tool calls.
const historyDir = path.join(
  process.env.LOCALAPPDATA || os.homedir(),
  "CodexReplyMeter",
  "history",
);
const histories = new Map();
function load(id) {
  if (histories.has(id)) return histories.get(id);
  const file = path.join(historyDir, id + ".json");
  const rows = new Map();
  try {
    for (const t of JSON.parse(fs.readFileSync(file, "utf8"))) {
      if (!uuid.test(t.id)) continue;
      const entry = { id: t.id };
      for (const k of ["request", "used", "effort", "reroute", "different"])
        if (models.clean(t[k])) entry[k] = t[k];
      for (const key of [
        "start",
        "end",
        "i",
        "o",
        "c",
        "n",
        "ms",
        "300",
        "10080",
      ]) {
        if (Number.isFinite(t[key])) entry[key] = t[key];
      }
      if (["i", "o", "c", "n"].every((k) => Number.isFinite(entry[k])))
        rows.set(t.id, entry);
    }
  } catch {}
  const item = { file, rows };
  if (histories.size > 16) histories.delete(histories.keys().next().value);
  histories.set(id, item);
  return item;
}
function snapshot(id, turns, all = false, now = Date.now()) {
  if (typeof id !== "string" || !uuid.test(id)) return { rows: {}, live: null };
  const h = load(id),
    f = locate(id);
  let live = null;
  if (f) {
    const s = read(f);
    if (
      s.changed ||
      s.rows !== h.source ||
      s.rows.size !== h.count ||
      h.dirty
    ) {
      for (const [key, row] of s.rows) {
        if (!require("node:util").isDeepStrictEqual(row, h.rows.get(key))) {
          h.rows.set(key, row);
          h.dirty = true;
        }
      }
      s.changed = false;
      h.source = s.rows;
      h.count = s.rows.size;
      if (h.dirty) {
        try {
          fs.mkdirSync(historyDir, { recursive: true });
          const tmp = h.file + "." + process.pid + ".tmp";
          fs.writeFileSync(tmp, JSON.stringify([...h.rows.values()]));
          fs.renameSync(tmp, h.file);
          h.dirty = false;
        } catch {
          /* report in the UI without interrupting live usage */
        }
      }
    }
    if (
      s.turn &&
      uuid.test(s.turn.id) &&
      s.turn.start > 0 &&
      now - s.turn.start >= 0 &&
      now - fs.statSync(f).mtimeMs < 3600000
    ) {
      live = {
        ...s.turn,
        ms: Math.max(1000, Math.floor((now - s.turn.start) / 1000) * 1000),
      };
    }
  }
  const rows = all
    ? Object.fromEntries(h.rows)
    : Object.fromEntries(
        turns.filter((t) => h.rows.has(t)).map((k) => [k, h.rows.get(k)]),
      );
  return { thread: id, rows, live, unsaved: !!h.dirty };
}
module.exports = { read, snapshot, locate, record };
