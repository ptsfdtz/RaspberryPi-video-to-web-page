"use strict";

const video = document.getElementById("video");
const context = video.getContext("2d");
const empty = document.getElementById("empty");
const dimensions = document.getElementById("dimensions");
const recording = frameRecorder(video);
let pending = null;
let decoding = false;

function resetVideo() {
  pending = null;
  recording.reset();
  context.clearRect(0, 0, video.width, video.height);
  empty.hidden = false;
  dimensions.hidden = true;
}

function videoExample() {
  recording.example();
  video.width = 640;
  video.height = 480;
  const bars = ["#e7edee", "#edce73", "#53c3bd", "#5a9c80", "#aa70ab", "#d75971", "#416599"];
  bars.forEach((color, i) => {
    context.fillStyle = color;
    context.fillRect(Math.floor(i * 640 / 7), 0, 92, 340);
  });
  context.fillStyle = "#11202a";
  context.fillRect(0, 340, 640, 140);
  context.fillStyle = "#fff";
  context.font = "bold 28px system-ui";
  context.fillText("本地示例", 38, 404);
  context.font = "18px monospace";
  context.fillText("640 × 480   /   TEST PATTERN", 38, 440);
  empty.hidden = true;
}

async function decode(blob) {
  if (typeof createImageBitmap === "function") return createImageBitmap(blob);
  const image = new Image();
  const url = URL.createObjectURL(blob);
  try {
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Decode one frame at a time. A slow browser needs only the latest queued frame.
async function videoFrame(bytes, current, report) {
  const header = bytes instanceof ArrayBuffer && new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (!header || header[0] !== 255 || header[1] !== 216) {
    report("已忽略非 JPEG 数据", "error");
    return;
  }
  pending = { bytes, current, report };
  if (decoding) return;
  decoding = true;
  try {
    while (pending) {
      const frame = pending;
      pending = null;
      let image;
      try {
        const blob = new Blob([frame.bytes], { type: "image/jpeg" });
        image = await decode(blob);
        if (!frame.current()) continue;
        if (video.width !== image.width || video.height !== image.height) {
          recording.resized();
          video.width = image.width;
          video.height = image.height;
        }
        context.drawImage(image, 0, 0);
        recording.receive(blob);
        empty.hidden = true;
        dimensions.hidden = false;
        const size = video.width + " × " + video.height;
        if (dimensions.textContent !== size) dimensions.textContent = size;
        frame.report("正在接收", "live");
      } catch {
        if (frame.current()) frame.report("已忽略无法解码的画面", "error");
      } finally {
        image?.close?.();
      }
    }
  } finally {
    decoding = false;
  }
}

bindChannel("stream", {
  binary: true,
  reset: resetVideo,
  example: videoExample,
  render: videoFrame,
});

function showStick(id, values) {
  const stick = document.getElementById(id);
  const scale = Number(stick.getAttribute("r")) * 0.4;
  const [x, y] = values;
  stick.setAttribute("cx", x * scale);
  stick.setAttribute("cy", y * scale);
  stick.style.fill = "rgba(0,0,0," + Math.min(x * x + y * y, 1) + ")";
}

function showJoystick(data) {
  if (data && (!validSeries(data.left_stick, 2) || !validSeries(data.right_stick, 2) ||
               !validSeries(data.triggers, 2) || !validSeries([data.RB, data.LB], 2))) return false;

  // Preserve the original controller view, including its mirrored shoulders.
  const left = data?.left_stick ?? [0, 0];
  const right = data?.right_stick ?? [0, 0];
  const buttons = {
    L1: Number(data?.RB ?? 0), R1: Number(data?.LB ?? 0),
    L2: Number(data?.triggers[1] ?? 0), R2: Number(data?.triggers[0] ?? 0),
  };
  showStick("LeftStick", left);
  showStick("RightStick", right);
  for (const [id, opacity] of Object.entries(buttons)) {
    document.getElementById(id).style.fill = "rgba(0,0,0," + opacity + ")";
  }
  const values = (id, [a, b]) => {
    document.getElementById(id).textContent = data ?
      Number(a).toFixed(2) + " / " + Number(b).toFixed(2) : "—";
  };
  values("left-value", left);
  values("right-value", right);
  values("shoulders", [buttons.L1, buttons.R1]);
  values("triggers", [buttons.L2, buttons.R2]);
  return true;
}

bindChannel("joystick", {
  poll: true,
  reset: () => showJoystick(null),
  example: () => showJoystick({
    left_stick: [0.6, -0.4], right_stick: [-0.2, 0.5],
    triggers: [0.25, 0.75], RB: 1, LB: 0,
  }),
  render: (data) => !!data && showJoystick(data),
});
