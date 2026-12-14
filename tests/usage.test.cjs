const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "replymeter-test-"));
process.env.LOCALAPPDATA = root;
process.env.CODEX_HOME = root;
const { snapshot, locate } = require("../src/usage.cjs");
const id = "01940000-0000-7000-b000-000000000001";
const turn = "01940000-0000-7000-b000-000000000002";
const date = new Date(0x019400000000);
const dir = path.join(
  root,
  "sessions",
  String(date.getFullYear()),
  String(date.getMonth() + 1).padStart(2, "0"),
  String(date.getDate()).padStart(2, "0"),
);
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, "rollout-test-" + id + ".jsonl");
const event = (type, extra = {}) =>
  JSON.stringify({
    timestamp: new Date(Date.now() - 10000).toISOString(),
    type: "event_msg",
    payload: { type, turn_id: turn, ...extra },
  }) + "\n";
const counts = (i, c, o) => ({
  input_tokens: i,
  cached_input_tokens: c,
  output_tokens: o,
});
const usage = (total, last) =>
  event("token_count", {
    info: { total_token_usage: total, last_token_usage: last },
  });
test("active, complete, reopen and read offline", () => {
  const step = counts(100, 60, 15);
  fs.writeFileSync(
    file,
    event("task_started") +
      usage(step, step) +
      usage(step, step) +
      usage(counts(300, 210, 22), counts(200, 150, 7)),
  );
  assert.equal(locate(id), file);
  const active = snapshot(id, []);
  assert.equal(active.live.i, 300);
  assert.equal(active.live.c, 210);
  assert.equal(active.live.o, 22);
  assert.equal(active.live.n, 2);
  assert.equal(Object.keys(active.rows).length, 0);
  assert.equal(snapshot("invalid", []).live, null);
  const complete = event("task_complete", {
    duration_ms: 2200,
    last_agent_message: "DO_NOT_PERSIST",
  });
  fs.appendFileSync(file, complete.slice(0, 60));
  assert.ok(snapshot(id, []).live);
  fs.appendFileSync(file, complete.slice(60));
  const done = snapshot(id, [turn]);
  assert.equal(done.live, null);
  assert.equal(done.rows[turn].ms, 2200);
  assert.deepEqual(snapshot(id, []).rows, {});
  assert.equal(snapshot(id, [], true).rows[turn].o, 22);
  const history = path.join(root, "CodexReplyMeter", "history", id + ".json");
  assert(!fs.readFileSync(history, "utf8").includes("DO_NOT_PERSIST"));
  fs.renameSync(file, file + ".away");
  delete require.cache[require.resolve("../src/usage.cjs")];
  assert.deepEqual(
    require("../src/usage.cjs").snapshot(id, [turn]).rows,
    done.rows,
  );
});
test("a cancelled task has no live indicator and no completed record", () => {
  const state = { rows: new Map() },
    { record } = require("../src/usage.cjs");
  record(state, { type: "task_started", turn_id: turn }, Date.now());
  record(state, { type: "turn_aborted", turn_id: turn });
  assert.equal(state.turn, null);
  assert.equal(state.rows.size, 0);
});
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
test("alert only on fresh mismatches in the same turn", () => {
  const m = require("../src/model.cjs"),
    notices = [];
  const stop = m.watch(
    root,
    () => {},
    (line) => notices.push(line),
    () => false,
  );
  try {
    const state = { turn: { id: turn }, rows: new Map() };
    const observe = (type, props, ts = Date.now()) =>
      m.observe(
        state,
        {
          type,
          payload: { turn_id: turn, ...props },
          timestamp: new Date(ts).toISOString(),
        },
        id,
      );
    observe("turn_context", { model: "example-a", effort: "high" });
    observe("token_usage_record", { model: "example-b", thread_id: turn });
    observe("token_usage_record", { model: "example-b", turn_id: id });
    observe("token_usage_record", { model: "example-a" });
    assert.equal(state.turn.effort, "high");
    assert.equal(state.turn.used, "example-a");
    observe("token_usage_record", { model: "old" }, 1);
    assert.equal(notices.length, 0);
    observe("token_usage_record", { model: "example-b" });
    observe("token_usage_record", { model: "example-b" });
    assert.equal(notices.length, 1);
    observe("event_msg", {
      type: "model_reroute",
      from_model: "example-a",
      to_model: "example-c",
    });
    assert.equal(notices.length, 2);
    assert.deepEqual(
      m.server(
        "server reported model example-a while requested model was example-b",
      ),
      ["example-b", "example-a"],
    );
    assert.equal(
      m.server("server reported model example-a (matches requested model)"),
      null,
    );
  } finally {
    stop();
  }
});
