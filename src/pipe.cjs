const { spawn } = require("node:child_process");
function start(exe, args = []) {
  const app = spawn(exe, [...args, "--remote-debugging-pipe"], {
    stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
    windowsHide: false,
  });
  let seq = 0,
    buf = "",
    pending = new Map();
  const fail = () => {
    for (const p of pending.values()) p.reject(new Error("closed"));
    pending.clear();
  };
  app.on("error", fail);
  app.on("exit", fail);
  app.stdio[3].on("error", fail);
  app.stdio[4].on("error", fail);
  app.stdio[4].setEncoding("utf8").on("data", (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\0")) !== -1) {
      let line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line) continue;
      const m = JSON.parse(line),
        p = pending.get(m.id);
      if (!p) continue;
      pending.delete(m.id);
      if (m.error) p.reject(Error(m.error.message));
      else p.resolve(m.result);
    }
  });
  function call(method, params = {}, sessionId) {
    return new Promise((res, rej) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        rej(Error("timeout " + method));
      }, 8000);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          res(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          rej(e);
        },
      });
      app.stdio[3].write(
        JSON.stringify({ id, method, params, sessionId }) + "\0",
      );
    });
  }
  return { app, call };
}
module.exports = start;
