// Run with node --test test/web.test.cjs and a local installation of Playwright.
const assert = require("node:assert/strict");
const { before, after, test } = require("node:test");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");

let browser;
before(async () => {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL, headless: true });
});
after(async () => browser?.close());

async function open(t, { root = false, small = false, fallback = false } = {}) {
  const page = await browser.newPage({
    viewport: small ? { width: 320, height: 640 } : { width: 1366, height: 900 },
    hasTouch: small, isMobile: small, deviceScaleFactor: small ? 2 : 1,
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    if (route.request().url().startsWith("file:")) return route.continue();
    errors.push("Unexpected network access");
    return route.abort();
  });
  await page.addInitScript((fallback) => {
    window.sockets = [];
    window.tracks = [];
    window.objectUrls = new Set();
    window.deviceRequests = 0;
    const forbidden = () => { window.deviceRequests++; throw new Error("Device access forbidden"); };
    Object.defineProperty(navigator, "mediaDevices", { value: {
      getUserMedia: forbidden, getDisplayMedia: forbidden, enumerateDevices: forbidden,
    } });
    navigator.getGamepads = forbidden;

    window.WebSocket = class {
      static OPEN = 1;
      static CLOSING = 2;
      constructor(url) {
        this.url = url;
        this.readyState = 0;
        this.sent = [];
        window.sockets.push(this);
      }
      open() { this.readyState = 1; this.onopen(); }
      close() { this.readyState = 3; this.onclose(); }
      receive(data) { this.onmessage({ data }); }
      send(message) {
        if (this.readyState !== 1) throw new Error("Sent after close");
        this.sent.push(message);
      }
    };
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      const url = create(blob);
      objectUrls.add(url);
      return url;
    };
    URL.revokeObjectURL = url => { objectUrls.delete(url); revoke(url); };
    const capture = HTMLCanvasElement.prototype.captureStream;
    HTMLCanvasElement.prototype.captureStream = function (rate) {
      const stream = capture.call(this, rate);
      tracks.push(...stream.getTracks());
      return stream;
    };
    if (fallback) {
      window.MediaRecorder = undefined;
      window.createImageBitmap = undefined;
    }
    window.jpeg = async (color = "#f00") => {
      const canvas = document.createElement("canvas");
      canvas.width = 160;
      canvas.height = 120;
      canvas.getContext("2d").fillStyle = color;
      canvas.getContext("2d").fillRect(0, 0, 160, 120);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg"));
      return blob.arrayBuffer();
    };
  }, fallback);
  const target = path.join(__dirname, "..", root ? "index.html" : "src/www/index.html");
  await page.goto(pathToFileURL(target).href);
  t.after(async () => {
    const checks = await page.evaluate(() => {
      window.dispatchEvent(new Event("pagehide"));
      return [
        document.documentElement.scrollWidth <= innerWidth,
        sockets.every(socket => socket.readyState === 3),
        tracks.every(track => track.readyState === "ended"),
        objectUrls.size, deviceRequests,
      ];
    });
    await page.close();
    assert.deepEqual(checks, [true, true, true, 0, 0]);
    assert.deepEqual(errors, []);
  });
  assert.equal(await page.evaluate(() => sockets.length), 0);
  return page;
}

async function connect(page, id) {
  const form = page.locator("#" + id + " form");
  await form.locator("input").fill("ws://" + id + ".invalid:8000/stream");
  await form.locator("button[type=submit]").click();
  await page.evaluate(() => sockets.at(-1).open());
}

async function liveFrame(page) {
  await connect(page, "stream");
  await page.evaluate(async () => sockets.at(-1).receive(await jpeg()));
  await page.waitForSelector("#dimensions:visible");
  assert.equal(await page.textContent("#dimensions"), "160 × 120");
}

async function download(page, selector) {
  const pending = page.waitForEvent("download");
  await page.click(selector);
  const file = await pending;
  const chunks = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk);
  return { name: file.suggestedFilename(), bytes: Buffer.concat(chunks) };
}

test("button page is manual, accepts pushed values in order and ignores bad messages", async t => {
  const page = await open(t, { root: true, small: true });
  await page.click(".example");
  assert.equal(await page.textContent("#status"), "本地示例");
  await page.fill("input", "https://example.invalid");
  await page.click("button[type=submit]");
  assert.equal(await page.evaluate(() => sockets.length), 0);
  await connect(page, "buttons");
  await page.evaluate(() => sockets[0].receive("{"));
  assert.match(await page.textContent("#status"), /无效/);
  await page.evaluate(() => sockets[0].receive(JSON.stringify({
    directions: [1, 0, 0, 1], right_buttons: [false, true, 1, 0],
  })));
  assert.deepEqual(await page.locator("#data strong").allTextContents(),
    ["1", "0", "0", "1", "false", "true", "1", "0"]);
  assert.deepEqual(await page.evaluate(() => sockets[0].sent), []);
  await page.click("button[type=submit]");
  assert.equal(await page.textContent("#button-0 strong"), "—");
});

test("joystick keeps the original mapping, polls once per reply and cancels on close", async t => {
  const page = await open(t);
  await connect(page, "joystick");
  await page.evaluate(() => {
    for (const item of ["not-json", "null", "{}"]) sockets[0].receive(item);
  });
  assert.match(await page.textContent("#joystick-status"), /无效/);
  await page.waitForFunction(() => sockets[0].sent.length === 2);
  await page.evaluate(() => {
    sockets[0].receive(JSON.stringify({
      left_stick: [0.5, -1], right_stick: [1, 0], triggers: [0.2, 0.7], LB: 0, RB: 1,
    }));
  });
  assert.equal(await page.textContent("#triggers"), "0.70 / 0.20");
  assert.equal(await page.textContent("#shoulders"), "1.00 / 0.00");
  assert.ok(Math.abs(Number(await page.getAttribute("#LeftStick", "cx")) - 5.6) < 0.001);
  const sent = await page.evaluate(() => {
    sockets[0].receive("null");
    sockets[0].close();
    return sockets[0].sent;
  });
  assert.ok(sent.every(item => item === "get_joystick_data"));
  await connect(page, "joystick");
  await page.evaluate(() => sockets[0].receive("bad late message"));
  await page.waitForTimeout(120);
  assert.deepEqual(await page.evaluate(() => sockets.map(s => s.sent)), [sent, ["get_joystick_data"]]);
  assert.equal(await page.textContent("#left-value"), "—");
  await page.evaluate(() => sockets[1].onerror());
  assert.match(await page.textContent("#joystick-status"), /失败/);
});

test("a late decode cannot replace the next stream and bursts retain only the newest pending frame", async t => {
  const page = await open(t);
  await page.click("#stream .example");
  assert.equal(await page.isDisabled("#recordButton"), true);
  assert.equal(await page.isDisabled("#snapshot"), true);
  assert.equal(await page.evaluate(() => sockets.length), 0);
  await connect(page, "stream");
  await page.evaluate(() => sockets[0].receive("text"));
  assert.match(await page.textContent("#video-status"), /JPEG/);
  await page.evaluate(() => sockets[0].receive(Uint8Array.of(255, 216, 1).buffer));
  await page.waitForFunction(() => document.getElementById("video-status").textContent.includes("解码"));
  assert.equal(await page.isDisabled("#recordButton"), true);
  await page.evaluate(async () => {
    const original = window.createImageBitmap;
    const pause = new Promise(resolve => { window.resume = resolve; });
    window.decoded = 0;
    window.released = 0;
    window.createImageBitmap = async blob => {
      decoded++;
      await pause;
      const image = await original(blob);
      const close = image.close.bind(image);
      image.close = () => { close(); released++; };
      return image;
    };
    sockets[0].receive(await jpeg("#ff0000"));
    sockets[0].close();
  });
  await connect(page, "stream");
  await page.evaluate(async () => {
    const first = await jpeg("#0000ff");
    const last = await jpeg("#00ff00");
    for (let i = 0; i < 20; i++) sockets[1].receive(first);
    sockets[1].receive(last);
    resume();
  });
  await page.waitForFunction(() => released === 2);
  assert.deepEqual(await page.evaluate(() => [decoded, released, objectUrls.size]), [2, 2, 0]);
  assert.ok(await page.evaluate(() => document.getElementById("video")
    .getContext("2d").getImageData(0, 0, 1, 1).data[1] > 240));
});

test("snapshot fallback retains no frame URLs and saves the original JPEG", async t => {
  const page = await open(t, { small: true, fallback: true });
  await liveFrame(page);
  assert.equal(await page.isDisabled("#recordButton"), true);
  assert.match(await page.textContent("#recordStatus"), /不支持/);
  assert.equal(await page.evaluate(() => objectUrls.size), 0);
  const image = await download(page, "#snapshot");
  assert.match(image.name, /\.jpg$/);
  assert.deepEqual(image.bytes, Buffer.from(await page.evaluate(async () => Array.from(new Uint8Array(await jpeg())))));
  await page.waitForFunction(() => objectUrls.size === 0);
});

async function startRecording(page) {
  await page.click("#recordButton");
  assert.equal(await page.textContent("#recordButton"), "停止录制");
  // Confirm each generated color was decoded and painted, including on slow machines.
  for (const [color, channel] of [["#00f", 2], ["#f00", 0], ["#0f0", 1]]) {
    await page.evaluate(async color => sockets[0].receive(await jpeg(color)), color);
    await page.waitForFunction(channel => {
      const context = document.getElementById("video").getContext("2d");
      return context.getImageData(0, 0, 1, 1).data[channel] > 240;
    }, channel);
  }
  await page.waitForFunction(() => document.getElementById("elapsed").textContent !== "REC 00:00");
  await page.evaluate(async () => sockets[0].receive(await jpeg("#00f")));
  await page.waitForFunction(() => document.getElementById("video")
    .getContext("2d").getImageData(0, 0, 1, 1).data[2] > 240);
}

async function waitForClip(page) {
  await page.waitForFunction(() => !document.getElementById("recordDownload").hidden ||
    document.getElementById("recordStatus").textContent.includes("没有可保存"));
  assert.ok(await page.isVisible("#recordDownload"), await page.textContent("#recordStatus"));
}

test("manual recording keeps a single received JPEG visible on a sparse feed", async t => {
  const page = await open(t);
  await liveFrame(page);
  await page.click("#recordButton");
  await page.waitForFunction(() => document.getElementById("elapsed").textContent === "REC 00:01");
  await page.click("#recordButton");
  await waitForClip(page);
  assert.equal(await page.evaluate(() => tracks[0].readyState), "ended");
  assert.equal(await page.evaluate(() => sockets[0].sent.length), 0);
});

test("explicit capture creates a playable silent clip and releases it on discard", async t => {
  const page = await open(t);
  await liveFrame(page);
  await page.evaluate(() => document.getElementById("recordButton").click());
  assert.equal(await page.evaluate(() => tracks.length), 0);
  await startRecording(page);
  await page.click("#recordButton");
  await waitForClip(page);
  assert.deepEqual(await page.evaluate(() => tracks.map(t => [t.kind, t.readyState])), [["video", "ended"]]);
  const size = await page.evaluate(() => new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.muted = true;
    video.onloadeddata = () => resolve([video.videoWidth, video.videoHeight]);
    video.onerror = () => reject(new Error("Invalid recording"));
    video.src = document.getElementById("recordDownload").href;
  }));
  assert.deepEqual(size, [160, 120]);
  const result = await download(page, "#recordDownload");
  assert.match(result.name, /\.(webm|mp4)$/);
  assert.ok(result.bytes.length > 100);
  await page.click("#discard");
  assert.equal(await page.evaluate(() => objectUrls.size), 0);
  assert.equal(await page.isEnabled("#recordButton"), true);
});

test("hiding, blurring and disconnecting stop capture without automatic resume", async t => {
  const page = await open(t, { small: true });
  await liveFrame(page);
  for (const reason of ["hidden", "blur", "disconnect"]) {
    await startRecording(page);
    await page.evaluate(reason => {
      if (reason === "hidden") {
        Object.defineProperty(document, "hidden", { configurable: true, value: true });
        document.dispatchEvent(new Event("visibilitychange"));
        delete document.hidden;
        document.dispatchEvent(new Event("visibilitychange"));
      } else if (reason === "blur") {
        window.dispatchEvent(new Event("blur"));
        window.dispatchEvent(new Event("focus"));
      } else {
        sockets[0].close();
      }
    }, reason);
    await waitForClip(page);
    assert.equal(await page.evaluate(() => tracks.every(t => t.readyState === "ended")), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await page.textContent("#recordButton"), "开始录制");
    await page.click("#discard");
  }
  assert.equal(await page.isDisabled("#recordButton"), true);
  assert.equal(await page.isDisabled("#snapshot"), true);
});

test("channels are independent; changing frame size ends only the current clip", async t => {
  const page = await open(t);
  await liveFrame(page);
  await connect(page, "joystick");
  await startRecording(page);
  await page.evaluate(() => sockets[1].close());
  assert.equal(await page.textContent("#recordButton"), "停止录制");
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 96;
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg"));
    sockets[0].receive(await blob.arrayBuffer());
  });
  await waitForClip(page);
  assert.match(await page.textContent("#recordStatus"), /尺寸/);
  assert.equal(await page.textContent("#dimensions"), "128 × 96");
  assert.deepEqual(await page.evaluate(() => sockets.map(s => s.readyState)), [1, 3]);
  assert.equal(await page.isEnabled("#snapshot"), true);
});

test("page exit stops the active recording, including late events", async t => {
  const page = await open(t);
  await liveFrame(page);
  await startRecording(page);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await page.waitForTimeout(150);
  assert.deepEqual(await page.evaluate(() => [
    sockets[0].readyState, tracks[0].readyState, objectUrls.size,
  ]), [3, "ended", 0]);
  assert.equal(await page.isDisabled("#recordButton"), true);
  assert.equal(await page.isHidden("#recordDownload"), true);
});

test("a recorder with no encoded bytes clearly reports the empty clip and allows a retry", async t => {
  const page = await open(t);
  await liveFrame(page);
  await page.evaluate(() => {
    window.MediaRecorder = class {
      start() { this.state = "recording"; }
      stop() {
        this.state = "inactive";
        this.ondataavailable({ data: new Blob([]) });
        queueMicrotask(() => this.onstop());
      }
    };
  });
  await page.click("#recordButton");
  await page.click("#recordButton");
  assert.match(await page.textContent("#recordStatus"), /没有可保存/);
  assert.equal(await page.isHidden("#recordDownload"), true);
  assert.equal(await page.isEnabled("#recordButton"), true);
  assert.equal(await page.evaluate(() => objectUrls.size), 0);
});
