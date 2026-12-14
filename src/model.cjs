const fs = require("node:fs"),
  path = require("node:path");
const clean = (v) =>
  typeof v === "string" && /^[A-Za-z0-9_.:+/-]{1,120}$/.test(v) ? v : "";
const startup = Date.now();
const warned = new Set();
let sender = () => {};
function warn(ts, thread, turn, kind, a, b) {
  if (!(ts >= startup) || !a || !b || a === b) return;
  const key = [thread, turn, kind, a, b].join("|");
  if (warned.has(key)) return;
  warned.add(key);
  if (warned.size > 1000) warned.delete(warned.values().next().value);
  sender([kind, thread.slice(-8), a, b].join("|"));
}
function observe(state, m, thread) {
  const p = m.payload;
  if (!p) return;
  const id = p.turn_id || (p.type === "model_reroute" && state.turn?.id);
  if (!id || !thread || (p.thread_id && p.thread_id !== thread)) return;
  const t = state.turn?.id === id ? state.turn : state.rows.get(id);
  if (!t) return;
  const ts = Date.parse(m.timestamp);
  if (m.type === "turn_context") {
    t.request = clean(p.model) || t.request;
    t.effort = clean(p.effort) || t.effort;
  } else if (m.type === "token_usage_record") {
    t.used = clean(p.model) || t.used;
  } else if (m.type === "event_msg" && p.type === "model_reroute") {
    const a = clean(p.from_model),
      b = clean(p.to_model);
    if (!a || !b || a === b) return;
    t.reroute = b;
    warn(ts, thread, id, "route", a, b);
  } else return;
  if (t.used && t.request && t.used !== t.request) {
    t.different = t.used;
    if (t.reroute !== t.used) warn(ts, thread, id, "usage", t.request, t.used);
  }
  if (state.rows.has(id)) state.changed = true;
}
function server(text) {
  const m =
    /server reported model ["'`]?([\w./:+-]+)["'`]? while requested model was ["'`]?([\w./:+-]+)/i.exec(
      text,
    );
  return m && clean(m[1]) && clean(m[2]) && m[1] !== m[2] ? [m[2], m[1]] : null;
}
function watch(home, read, notify, disabled) {
  sender = (line) => {
    if (!disabled()) notify(line);
  };
  const sessions = path.join(home, "sessions"),
    changed = new Set();
  let watcher;
  try {
    watcher = fs.watch(sessions, { recursive: true }, (_, name) => {
      if (
        !name ||
        !/^\d{4}[\\/]\d{2}[\\/]\d{2}[\\/]rollout-[0-9T-]+[a-f0-9-]{36}\.jsonl$/i.test(
          name,
        )
      )
        return;
      changed.add(path.join(sessions, name));
    });
    watcher.on("error", () => watcher.close());
  } catch {}
  let cursor, dbName;
  let DatabaseSync;
  try {
    DatabaseSync = require("node:sqlite").DatabaseSync;
  } catch {}
  const poll = () => {
    if (disabled()) {
      changed.clear();
      cursor = undefined;
      return;
    }
    for (const file of changed) {
      try {
        read(file);
      } catch {}
    }
    changed.clear();
    if (!DatabaseSync) return;
    let db;
    try {
      const name = fs
        .readdirSync(home)
        .filter((n) => /^logs_\d+\.sqlite$/.test(n))
        .sort((a, b) => parseInt(b.slice(5)) - parseInt(a.slice(5)))[0];
      if (!name) return;
      db = new DatabaseSync(path.join(home, name), { readOnly: true });
      const hi = db.prepare("SELECT max(id) AS id FROM logs").get().id || 0;
      if (dbName !== name || cursor === undefined || hi < cursor)
        cursor = Math.max(0, hi - 15000);
      dbName = name;
      if (hi > cursor) {
        const rows = db
          .prepare(
            "SELECT id, ts, thread_id, feedback_log_body FROM logs WHERE id>? AND id<=? AND target LIKE 'codex_core::%' AND feedback_log_body LIKE '%server reported model %'",
          )
          .all(cursor, hi);
        for (const row of rows) {
          const diff = server(row.feedback_log_body);
          if (diff)
            warn(
              row.ts * 1000,
              clean(row.thread_id) || "unknown",
              row.id,
              "server",
              ...diff,
            );
        }
      }
      cursor = hi;
    } catch {
    } finally {
      db?.close();
    }
  };
  const timer = setInterval(poll, 2500);
  return () => {
    clearInterval(timer);
    watcher?.close();
    sender = () => {};
  };
}
module.exports = { clean, observe, watch, server };
