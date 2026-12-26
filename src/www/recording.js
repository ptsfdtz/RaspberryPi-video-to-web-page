"use strict";

// Only the canvas of decoded JPEGs is captured. This code has no device inputs.
function frameRecorder(canvas) {
  const record = document.getElementById("recordButton");
  const snapshot = document.getElementById("snapshot");
  const elapsed = document.getElementById("elapsed");
  const status = document.getElementById("recordStatus");
  const download = document.getElementById("recordDownload");
  const discard = document.getElementById("discard");
  const snapshotUrls = new Set();
  const supported = typeof MediaRecorder === "function" && typeof canvas.captureStream === "function";
  let frame = null;
  let active = null;
  let clip = null;
  let example = false;

  function controls(message) {
    record.disabled = !frame || !supported || !!clip || !!active?.stopping;
    record.textContent = active ? "停止录制" : "开始录制";
    record.classList.toggle("recording", !!active);
    snapshot.disabled = !frame;
    download.hidden = discard.hidden = !clip;
    if (!message && !clip && !active) {
      message = example ? "本地示例只供预览。连接视频服务后可保存收到的画面。" :
        !supported ? "此浏览器不支持录像，可保存当前帧。" :
        frame ? "画面已就绪。录像只保存在当前页面，请在离开前下载。" :
        "收到有效画面后可手动录制或保存当前帧。";
    }
    if (message) status.textContent = message;
  }

  function clearClip() {
    if (clip) URL.revokeObjectURL(clip);
    clip = null;
    download.removeAttribute("href");
    controls();
  }

  function stop(reason) {
    if (!active || active.stopping) return;
    active.stopping = true;
    active.reason = reason;
    clearInterval(active.timer);
    elapsed.hidden = true;
    controls("正在整理录像…");
    if (active.recorder.state !== "inactive") active.recorder.stop();
    active.stream.getTracks().forEach((track) => track.stop());
  }

  function start() {
    const stream = canvas.captureStream(30);
    try {
      const recorder = new MediaRecorder(stream);
      const chunks = [];
      const session = { stream, recorder, bytes: 0, started: performance.now() };
      recorder.ondataavailable = ({ data }) => {
        if (session !== active || !data.size) return;
        chunks.push(data);
        session.bytes += data.size;
        if (session.bytes >= 100_000_000) stop("已达到大小上限");
      };
      recorder.onerror = () => {
        if (active === session) stop("录制中断");
      };
      recorder.onstop = () => {
        if (active !== session) return;
        active = null;
        clearInterval(session.timer);
        stream.getTracks().forEach((track) => track.stop());
        elapsed.hidden = true;
        if (!chunks.length) {
          controls("没有可保存的录像，请等到接收新画面后再试。");
          return;
        }
        const type = recorder.mimeType || chunks[0].type;
        const ext = type.includes("mp4") ? "mp4" : "webm";
        clip = URL.createObjectURL(new Blob(chunks, { type }));
        download.href = clip;
        download.download = "capture-" + Date.now() + "." + ext;
        controls((session.reason || "录制已停止") + "。请先下载，清除后可录下一段。");
      };
      recorder.start(1000);
      active = session;
      elapsed.textContent = "REC 00:00";
      elapsed.hidden = false;
      // A sparse feed may paint only once, before the encoder is ready.
      // Re-submit that same received image for the duration of a visible hold.
      const holdFrame = () => {
        session.lastFrame = performance.now();
        stream.getVideoTracks()[0]?.requestFrame?.();
        canvas.getContext("2d").drawImage(canvas, 0, 0);
      };
      holdFrame();
      session.timer = setInterval(() => {
        if (document.hidden || !document.hasFocus()) return stop("页面不在前台，录制停止");
        const now = performance.now();
        const seconds = Math.floor((now - session.started) / 1000);
        if (seconds >= 300) return stop("已达到时长上限");
        if (now - session.lastFrame >= 200) holdFrame();
        elapsed.textContent = "REC " + new Date(seconds * 1000).toISOString().slice(14, 19);
      }, 250);
      controls("正在本地录制。手动停止后即可下载。");
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      throw error;
    }
  }

  record.addEventListener("click", (event) => {
    if (active) return stop("录制已停止");
    if (!event.isTrusted || !frame || clip || document.hidden || !document.hasFocus()) return;
    try {
      start();
    } catch {
      controls("无法启动录像，请改用保存当前帧。");
    }
  });
  discard.addEventListener("click", clearClip);
  snapshot.addEventListener("click", (event) => {
    if (!event.isTrusted || !frame || document.hidden) return;
    const url = URL.createObjectURL(frame);
    snapshotUrls.add(url);
    const link = document.createElement("a");
    link.download = "frame-" + Date.now() + ".jpg";
    link.href = url;
    link.click();
    setTimeout(() => {
      if (snapshotUrls.delete(url)) URL.revokeObjectURL(url);
    }, 1000);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop("页面已隐藏，录制停止");
  });
  window.addEventListener("blur", () => stop("窗口失去焦点，录制停止"));
  window.addEventListener("pagehide", () => {
    stop();
    active = null;
    frame = null;
    clearClip();
    snapshotUrls.forEach((url) => URL.revokeObjectURL(url));
    snapshotUrls.clear();
  });

  controls();
  return {
    receive(blob) {
      const first = !frame;
      frame = blob;
      if (active) active.lastFrame = performance.now();
      if (first) controls();
    },
    reset() {
      stop("画面已断开，录制停止");
      frame = null;
      example = false;
      controls();
    },
    example() {
      example = true;
      controls();
    },
    resized: () => stop("画面尺寸改变，录制停止"),
  };
}
