(() => {
  const marker = "data-local-reply-meter";
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
  globalThis.replyMeter?.dispose();
  let stats = {},
    queued = false,
    model = {},
    dialog = null,
    alive = true;
  function thread() {
    if (document.querySelector("[data-thread-opening-pending=true]")) return "";
    const chosen = [
      ...document.querySelectorAll(
        "[data-app-action-sidebar-thread-selected=true]",
      ),
    ]
      .map((x) => x.dataset.appActionSidebarThreadId?.replace(/^local:/, ""))
      .filter((id) => uuid.test(id));
    if (new Set(chosen).size === 1) return chosen[0];
    const visible = new Set(
      [...document.querySelectorAll("[data-response-update-thread]")]
        .map((x) => x.dataset.responseUpdateThread)
        .filter((id) => uuid.test(id)),
    );
    return visible.size === 1 ? [...visible][0] : "";
  }
  const live = document.createElement("div");
  live.setAttribute("data-reply-meter-live", "");
  live.style.cssText =
    "display:flex;align-items:center;justify-content:safe center;flex-wrap:nowrap;gap:12px;min-width:0;overflow-x:auto;scrollbar-width:none;white-space:nowrap;font-size:12px;line-height:25px;padding:0 4px 4px;font-variant-numeric:tabular-nums";
  function showLive(id) {
    const host = document.querySelector("[data-thread-composer-backdrop]");
    const t = model.live;
    if (!host || !t || id !== model.thread) {
      live.remove();
      return;
    }
    if (live.parentNode !== host) host.prepend(live);
    const key = JSON.stringify(t);
    if (live.dataset.state === key) return;
    live.dataset.state = key;
    live.replaceChildren();
    const fields = format(t);
    const description = document.createElement("span");
    description.textContent = modelLabel(t);
    description.style.opacity = ".85";
    live.append(description);
    for (const i of [2, 0, 1, 3, 4]) {
      const item = document.createElement("span");
      const label = document.createElement("span");
      label.style.opacity = ".72";
      label.textContent = fields[i][0] + " ";
      const val = document.createElement("b");
      val.textContent = t.n || i === 4 ? fields[i][1] : "—";
      val.style.fontWeight = 550;
      if (i === 2)
        val.style.color = "color-mix(in srgb, currentColor 28%, #20b48b)";
      if (i === 3)
        val.style.color = "color-mix(in srgb, currentColor 36%, #9384ef)";
      item.append(label, val);
      live.append(item);
    }
    live.title = "本轮累计，按日志更新。速度包含工具等待时间。";
  }
  function closeHistory() {
    dialog?.remove();
    dialog = null;
  }
  function history() {
    if (dialog) return;
    dialog = document.createElement("dialog");
    dialog.style.cssText =
      "margin:auto;padding:20px 24px;max-width:92vw;width:875px;max-height:72vh;overflow:auto;color:inherit;background:var(--color-background-surface,Canvas);border:1px solid #8885;border-radius:18px;font-size:13px;box-shadow:0 18px 60px #0003";
    const close = document.createElement("button");
    close.textContent = "关闭";
    close.style.cssText = "float:right;cursor:pointer";
    close.onclick = closeHistory;
    const title = document.createElement("b");
    title.textContent = "本会话记录";
    const table = document.createElement("table");
    table.style.cssText =
      "width:100%;font-variant-numeric:tabular-nums;margin-top:12px;white-space:nowrap;font-size:12px";
    dialog.append(close, title, table);
    dialog.oncancel = closeHistory;
    document.body.append(dialog);
    dialog.showModal();
  }
  function fillHistory() {
    if (!dialog) return;
    const rows = Object.values(stats).sort((a, b) => b.start - a.start);
    const table = dialog.querySelector("table");
    if (table.dataset.count === String(rows.length)) return;
    table.dataset.count = rows.length;
    table.replaceChildren();
    for (const fields of [
      ["时间", "模型与推理", "输入", "输出", "缓存命中率", "速度", "耗时"],
      ...rows.map((t) => [
        new Date(t.start).toLocaleString("zh-CN", { hour12: false }),
        modelLabel(t),
        t.i.toLocaleString(),
        t.o.toLocaleString(),
        ...format(t)
          .slice(2)
          .map((x) => x[1]),
      ]),
    ]) {
      const tr = table.insertRow();
      fields.forEach((text, i) => {
        const cell = tr.insertCell();
        cell.textContent = text;
        cell.style.cssText =
          "border-bottom:1px solid #8883;padding:8px 3px;text-align:" +
          (i ? "right" : "left");
      });
    }
  }

  const compact = (n) =>
    n >= 1e6
      ? (n / 1e6).toFixed(2) + "M"
      : n >= 1000
        ? (n / 1000).toFixed(1) + "k"
        : String(n);
  function blocks() {
    const result = new Map();
    for (const el of document.querySelectorAll(
      '[data-local-conversation-final-assistant="true"]',
    )) {
      const msg = el.querySelector("[data-response-update-thread]");
      const id =
        el.closest("[data-content-search-turn-key]")?.dataset
          .contentSearchTurnKey || msg?.dataset.responseUpdateTurn;
      const thread = msg?.dataset.responseUpdateThread;
      if (
        uuid.test(thread) &&
        uuid.test(id) &&
        (!msg.dataset.responseUpdateTurn ||
          msg.dataset.responseUpdateTurn === id)
      )
        result.set(id, { el, thread });
    }
    return result;
  }
  function modelLabel(t) {
    const effort =
      {
        low: "低",
        medium: "中",
        high: "高",
        xhigh: "极高",
        minimal: "最低",
        none: "无",
      }[t.effort] ||
      t.effort ||
      "—";
    const model =
      t.used ||
      (t.reroute ? "路由 " + t.reroute : t.request ? "请求 " + t.request : "—");
    return model + " · 推理 " + effort + (t.different || t.reroute ? " ⚠" : "");
  }
  function format(t) {
    const pct = t.i ? ((100 * t.c) / t.i).toFixed(1) + "%" : "—";
    const rate = t.ms ? ((1000 * t.o) / t.ms).toFixed(1) + " tok/s" : "—";
    const duration = t.ms ? (t.ms / 1000).toFixed(1) + "s" : "—";
    return [
      ["输入", compact(t.i)],
      ["输出", compact(t.o)],
      ["缓存命中率", pct],
      ["速度", rate],
      ["耗时", duration],
    ];
  }
  function draw() {
    queued = false;
    if (!alive) return;
    const current = thread();
    if (current !== model.thread) {
      stats = {};
      closeHistory();
    }
    showLive(current);
    const active = new Set();
    for (const [id, { el, thread: owner }] of blocks()) {
      if (owner !== current) continue;
      const t = stats[id];
      if (!t) continue;
      let row = el.querySelector("[" + marker + "]");
      if (!row) {
        row = document.createElement("div");
        row.setAttribute("data-markdown-copy", "exclude");
        row.style.cssText =
          "display:flex;align-items:center;gap:6px;white-space:nowrap;max-width:100%;min-width:0;overflow-x:auto;scrollbar-width:none;line-height:20px;font-size:11.5px;font-variant-numeric:tabular-nums;margin:3px 0 2px;opacity:.85;user-select:none;flex-basis:100%;";
        el.append(row);
      }
      active.add(row);
      if (
        row.getAttribute(marker) === id &&
        row.childElementCount > 0 &&
        row.dataset.label === modelLabel(t) &&
        row.dataset.saved === String(!model.unsaved)
      )
        continue;
      row.dataset.label = modelLabel(t);
      row.dataset.saved = String(!model.unsaved);
      row.replaceChildren();
      row.setAttribute(marker, id);
      const fields = format(t);
      const badge = document.createElement("span");
      badge.textContent = modelLabel(t);
      badge.style.color = t.different || t.reroute ? "#eb9250" : "inherit";
      row.append(badge);
      fields.forEach(([key, value], i) => {
        {
          const dot = document.createElement("span");
          dot.textContent = "·";
          dot.style.opacity = ".38";
          row.append(dot);
        }
        const part = document.createElement("span");
        part.style.opacity = ".8";
        part.textContent = key + " ";
        const val = document.createElement("span");
        val.textContent = value;
        val.style.fontWeight = "500";
        if (i === 2)
          val.style.color = "color-mix(in srgb, currentColor 35%, #22bb96)";
        if (i === 3)
          val.style.color = "color-mix(in srgb, currentColor 36%, #9384ef)";
        part.append(val);
        row.append(part);
      });
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = model.unsaved ? "历史未保存" : "历史";
      button.style.cssText =
        "cursor:pointer;margin-left:4px;opacity:.75;font-size:inherit";
      button.onclick = history;
      row.append(button);
      row.title =
        "请求模型 " +
        (t.request || "—") +
        " · 用量记录 " +
        (t.used || "—") +
        " · 配置强度 " +
        (t.effort || "—") +
        "\n" +
        "本轮 " +
        t.n +
        " 次用量更新 · 输入 " +
        t.i +
        " · 缓存 " +
        t.c +
        " · 输出 " +
        t.o +
        "\n速度为本轮输出除以总耗时，含工具等待" +
        [300, 10080]
          .map((m, i) =>
            t[m] == null
              ? ""
              : "\n" + (i ? "7D" : "5H") + " 当时剩余 " + t[m] + "%",
          )
          .join("");
    }
    for (const node of document.querySelectorAll("[" + marker + "]"))
      if (!active.has(node)) node.remove();
  }
  const observer = new MutationObserver(() => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(draw);
    }
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      "data-content-search-turn-key",
      "data-response-update-turn",
      "data-response-update-thread",
      "data-app-action-sidebar-thread-selected",
      "data-app-action-sidebar-thread-id",
    ],
  });
  globalThis.replyMeter = {
    scan() {
      return {
        id: thread(),
        turns: [...blocks().keys()],
        all: !!dialog,
        shown: document.querySelectorAll("[" + marker + "]").length,
        live: live.isConnected,
      };
    },
    update(data) {
      model = data;
      stats = data.rows;
      draw();
      fillHistory();
    },
    dispose() {
      alive = false;
      observer.disconnect();
      live.remove();
      closeHistory();
      for (const el of document.querySelectorAll("[" + marker + "]"))
        el.remove();
      delete globalThis.replyMeter;
    },
  };
})();
