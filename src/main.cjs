const path = require("node:path"),
  fs = require("node:fs");
const start = require("./pipe.cjs"),
  { snapshot } = require("./usage.cjs");
const exe = path.join(
  process.env.LOCALAPPDATA,
  "Microsoft/WindowsApps/OpenAI.Codex_2p2nqsd0c76g0/chatgpt-desktop.exe",
);
const base = path.join(process.env.LOCALAPPDATA, "CodexReplyMeter");
const profile = path.join(base, "profile");
const renderer = fs.readFileSync(path.join(__dirname, "renderer.js"), "utf8");
const wait = (t) => new Promise((r) => setTimeout(r, t));
let last = "";
function log(value) {
  if (last === value) return;
  last = value;
  fs.writeFileSync(
    path.join(base, "status.txt"),
    new Date().toISOString() + " " + value,
  );
}
async function main() {
  fs.mkdirSync(base, { recursive: true });
  const { app, call } = start(exe, [
    "--no-first-run",
    "--no-default-browser-check",
    "--user-data-dir=" + profile,
  ]);
  const sessions = new Map();
  const stopFile = path.join(base, "disabled");
  if (!app.pid) throw Error("launch");
  fs.writeFileSync(path.join(base, "pid"), String(app.pid));
  app.on("exit", (code) => process.exit(code === 0 ? 0 : 1));
  app.on("error", () => process.exit(1));
  const stopWatching = require("./model.cjs").watch(
    process.env.CODEX_HOME || path.join(require("node:os").homedir(), ".codex"),
    require("./usage.cjs").read,
    (line) => process.stdout.write(line + "\n"),
    () => fs.existsSync(stopFile),
  );
  let quitting = false;
  async function quit() {
    if (quitting) return;
    quitting = true;
    stopWatching();
    log("统计版已退出");
    setTimeout(() => process.exit(0), 2500);
    await call("Browser.close").catch(() => {});
    setTimeout(() => process.exit(0), 500);
  }
  process.stdin.on("data", (data) => {
    if (data.toString().trim() === "quit") quit();
  });
  process.stdin.on("end", quit);
  log("启动中");
  while (!quitting) {
    try {
      if (fs.existsSync(stopFile)) {
        for (const s of sessions.values()) {
          if (s.context)
            await call(
              "Runtime.evaluate",
              {
                expression: "globalThis.replyMeter?.dispose()",
                contextId: s.context,
              },
              s.sessionId,
            ).catch(() => {});
          await call("Target.detachFromTarget", {
            sessionId: s.sessionId,
          }).catch(() => {});
        }
        sessions.clear();
        log("显示已停用");
        await wait(1000);
        continue;
      }
      const targets = (
        await call("Target.getTargets", { filter: [{}] })
      ).targetInfos.filter(
        (t) =>
          t.type === "page" && /^app:\/\/-\/index\.html(?:[?#]|$)/.test(t.url),
      );
      for (const key of sessions.keys())
        if (!targets.some((t) => t.targetId === key)) sessions.delete(key);
      if (!targets.length) log("等待统计版窗口");
      for (const target of targets) {
        let s = sessions.get(target.targetId);
        if (!s) {
          s = await call("Target.attachToTarget", {
            targetId: target.targetId,
            flatten: true,
          });
          sessions.set(target.targetId, s);
        }
        const rpc = (m, p) => call(m, p, s.sessionId);
        const run = async (expression) => {
          const result = await rpc("Runtime.evaluate", {
            expression,
            contextId: s.context,
            returnByValue: true,
          });
          if (result.exceptionDetails) throw Error("renderer error");
          return result.result.value;
        };
        try {
          if (!s.context) {
            const { frameTree } = await rpc("Page.getFrameTree", {});
            if (!/^app:\/\/-\/index\.html(?:[?#]|$)/.test(frameTree.frame.url))
              continue;
            s.context = (
              await rpc("Page.createIsolatedWorld", {
                frameId: frameTree.frame.id,
                worldName: "ReplyMeter",
              })
            ).executionContextId;
            await run(renderer);
            s.signature = "";
          }
          const scan = await run("globalThis.replyMeter.scan()");
          const data = JSON.stringify(snapshot(scan.id, scan.turns, scan.all));
          const signature = scan.all + data;
          if (s.signature !== signature) {
            await run("globalThis.replyMeter.update(" + data + ")");
            s.signature = signature;
          }
          log(
            "已连接 · " +
              scan.shown +
              " 条 · " +
              (scan.live ? "任务进行中" : "空闲"),
          );
        } catch (e) {
          s.context = null;
          if (/session/i.test(e.message)) sessions.delete(target.targetId);
          log("等待会话重新加载");
        }
      }
    } catch {
      log("等待连接");
    }
    await wait(650);
  }
}
main().catch(() => {
  process.exitCode = 1;
});
