"use strict";

// Each panel owns its socket and timers. A previous connection may close or
// finish decoding a frame after the user has connected to another server.
function bindChannel(id, { reset, example, render, binary = false, poll = false }) {
  const panel = document.getElementById(id);
  const status = panel.querySelector(".status");
  const form = panel.querySelector("form");
  const input = form.querySelector("input");
  const toggle = form.querySelector("button");
  const demo = form.querySelector(".example");
  const name = panel.querySelector("h2").textContent;
  let socket = null;
  let timeout;
  let nextPoll;

  function report(message, state = "idle") {
    if (status.textContent !== message) status.textContent = message;
    if (status.dataset.state !== state) status.dataset.state = state;
  }

  function controls(active) {
    input.disabled = active;
    demo.disabled = active;
    toggle.textContent = active ? "断开" : "连接";
    toggle.setAttribute("aria-label", toggle.textContent + name);
  }

  function disconnect(message = "未连接", state = "idle") {
    clearTimeout(timeout);
    clearTimeout(nextPoll);
    const previous = socket;
    socket = null;
    if (previous && previous.readyState < WebSocket.CLOSING) previous.close();
    controls(false);
    demo.setAttribute("aria-pressed", "false");
    input.removeAttribute("aria-invalid");
    reset();
    report(message, state);
  }

  demo.addEventListener("click", () => {
    const showing = demo.getAttribute("aria-pressed") === "true";
    disconnect();
    if (showing) return;
    demo.setAttribute("aria-pressed", "true");
    example();
    report("本地示例", "demo");
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (socket) {
      disconnect("已断开");
      return;
    }
    const address = input.value.trim();
    let url;
    try {
      url = new URL(address);
      if (!/^wss?:\/\/[^/\s]/i.test(address) || url.username || url.password || address.includes("#")) {
        throw new Error();
      }
    } catch {
      input.setAttribute("aria-invalid", "true");
      input.focus();
      report("请填写有效的 ws:// 或 wss:// 地址", "error");
      return;
    }
    if (location.protocol === "https:" && url.protocol === "ws:") {
      report("HTTPS 页面需使用 wss:// 地址", "error");
      return;
    }

    disconnect();
    let ws;
    try {
      ws = new WebSocket(url.href);
    } catch {
      report("无法建立连接，请检查地址", "error");
      return;
    }
    socket = ws;
    if (binary) ws.binaryType = "arraybuffer";
    controls(true);
    report("连接中…");
    const current = () => socket === ws && ws.readyState === WebSocket.OPEN;
    const fail = (reason) => {
      if (socket === ws) disconnect(reason, "error");
    };
    timeout = setTimeout(() => fail("连接超时，请检查服务地址"), 10000);

    function requestData() {
      if (!current()) return;
      try {
        ws.send("get_joystick_data");
      } catch {
        fail("请求失败，请重新连接");
      }
    }

    ws.onopen = () => {
      if (!current()) return;
      clearTimeout(timeout);
      report("已连接，等待数据");
      if (poll) requestData();
    };
    ws.onmessage = (event) => {
      if (!current()) return;
      if (binary) {
        render(event.data, current, report);
        return;
      }
      try {
        const valid = render(JSON.parse(event.data));
        if (!valid) throw new Error();
        report("正在接收", "live");
      } catch {
        report("已忽略无效数据", "error");
      }
      if (poll) {
        clearTimeout(nextPoll);
        nextPoll = setTimeout(requestData, 50);
      }
    };
    ws.onerror = () => fail("连接失败，请检查服务地址");
    ws.onclose = () => fail("连接已关闭");
  });

  window.addEventListener("pagehide", () => disconnect());
}

function validSeries(values, length) {
  return Array.isArray(values) && values.length >= length &&
    values.slice(0, length).every((value) => Number.isFinite(value) || typeof value === "boolean");
}
