import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const homeUrl = "http://localhost:3000/";
const apiUrl = "https://api.tvmaze.com/shows?page=0";
const chromeDefaults = {
  darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  win32: join(process.env.ProgramFiles ?? "C:/Program Files", "Google/Chrome/Application/chrome.exe"),
};

async function waitFor(read, label, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await read();
    if (value) return value;
    await delay(50);
  } while (Date.now() < deadline);
  assert.fail(`Timed out waiting for ${label}`);
}

async function openChrome(t) {
  const profile = await mkdtemp(join(tmpdir(), "tvmaze-chrome-"));
  const chrome = spawn(process.env.CHROME_BIN || chromeDefaults[process.platform] || "google-chrome", [
    "--headless",
    "--no-first-run",
    "--no-default-browser-check",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ], { windowsHide: true, stdio: "ignore" });
  let spawnError;
  let socket;
  chrome.on("error", (error) => { spawnError = error; });
  const chromeClosed = once(chrome, "close").catch(() => {});
  t.after(async () => {
    socket?.close();
    if (chrome.exitCode === null) chrome.kill();
    await chromeClosed;
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const port = await waitFor(async () => {
    if (spawnError) throw spawnError;
    if (chrome.exitCode !== null) throw new Error(`Chrome exited with code ${chrome.exitCode}`);
    try {
      return (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(/\r?\n/)[0];
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }, "the Chrome debugging port");

  const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = tabs.find((tab) => tab.type === "page");
  assert.ok(page, "Chrome opened a page for the test");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, "open", { signal: AbortSignal.timeout(5_000) });

  const pending = new Map();
  let sequence = 0;
  socket.addEventListener("message", ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const command = pending.get(id);
    if (!command) return;
    pending.delete(id);
    if (error) command.reject(new Error(error.message));
    else command.resolve(result);
  });
  socket.addEventListener("close", () => {
    for (const command of pending.values()) command.reject(new Error("Chrome debugging connection closed"));
    pending.clear();
  });

  return (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

function installFixture(apiUrl, shows) {
  delete AbortSignal.any;
  delete AbortSignal.timeout;

  const setTimeout = window.setTimeout.bind(window);
  window.setTimeout = (callback, timeout, ...args) => setTimeout(callback, timeout === 15_000 ? 100 : timeout, ...args);

  const fetch = window.fetch.bind(window);
  window.fetch = async (url, options) => {
    if (url !== apiUrl) return fetch(url, options);

    options.signal.throwIfAborted();
    if (window.tvmazeFixtureReady) return Response.json(shows);
    return new Promise((resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
    });
  };
}

function installSearchClock() {
  const clearTimeout = window.clearTimeout.bind(window);
  const timers = new Map();
  let now = 0;
  let nextId = -1;

  window.setTimeout = (callback, timeout = 0, ...args) => {
    const id = nextId--;
    timers.set(id, { due: now + timeout, run: () => callback(...args) });
    return id;
  };
  window.clearTimeout = (id) => {
    if (id < 0) timers.delete(id);
    else clearTimeout(id);
  };
  window.advanceSearchClock = (milliseconds) => {
    now += milliseconds;
    for (const [id, timer] of timers) {
      if (timer.due > now) continue;
      timers.delete(id);
      timer.run();
    }
    // Let React render timer updates without advancing the clock again.
    return new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
  };
}

function browserEvaluator(send) {
  return async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
}

test("the catalog times out and recovers in API order on retry without AbortSignal.any", { timeout: 35_000 }, async (t) => {
  const shows = Array.from({ length: 20 }, (_, index) => ({
    id: 20 - index,
    name: `Fixture show ${20 - index}`,
    image: { medium: "https://static.tvmaze.com/uploads/images/fixture.jpg" },
  }));
  const send = await openChrome(t);
  const evaluate = browserEvaluator(send);

  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(${installFixture})(${JSON.stringify(apiUrl)}, ${JSON.stringify(shows)})`,
  });
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: [shows[0].image.medium] });
  const navigation = await send("Page.navigate", { url: homeUrl });
  assert.equal(navigation.errorText, undefined);

  await waitFor(() => evaluate(`document.querySelector('main [role="alert"]')?.textContent ===
    'Unable to load TV shows. Please try again.'`), "the timeout message");
  assert.equal(await evaluate("document.querySelector('main button')?.textContent.trim()"), "Try again");
  await evaluate("window.tvmazeFixtureReady = true; document.querySelector('main button').click()");

  const titles = await waitFor(() => evaluate(`(() => {
    const titles = [...document.querySelectorAll('main article h2')].map((title) => title.textContent);
    return titles.length > 0 ? titles : null;
  })()`), "the recovered catalog");
  assert.deepEqual(titles, shows.map((show) => show.name));
});

test("title search waits for the last edit and filters the catalog in API order", { timeout: 35_000 }, async (t) => {
  const matchingTitles = ["The Space Station", "Deep Space"];
  const titles = [matchingTitles[0], "Ocean", matchingTitles[1], ...Array.from(
    { length: 17 }, (_, index) => `Fixture show ${index + 1}`,
  )];
  const shows = titles.map((name, index) => ({
    id: index + 1,
    name,
    image: { medium: "https://static.tvmaze.com/uploads/images/fixture.jpg" },
  }));
  const send = await openChrome(t);
  const evaluate = browserEvaluator(send);
  const visibleTitles = () => evaluate("[...document.querySelectorAll('main article h2')].map((title) => title.textContent)");
  const status = () => evaluate("document.querySelector('main [role=status]')?.textContent");
  const advanceClock = (milliseconds) => evaluate(`window.advanceSearchClock(${milliseconds})`);
  const enterQuery = async (query) => {
    await evaluate("document.querySelector('input[type=search]').select()");
    if (query) {
      await send("Input.insertText", { text: query });
    } else {
      await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    }
    assert.equal(await evaluate("document.activeElement.value"), query);
  };

  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(${installFixture})(${JSON.stringify(apiUrl)}, ${JSON.stringify(shows)});
      window.tvmazeFixtureReady = true;`,
  });
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: [shows[0].image.medium] });
  const navigation = await send("Page.navigate", { url: homeUrl });
  assert.equal(navigation.errorText, undefined);

  await waitFor(() => evaluate("document.querySelector('input[type=search]')?.labels[0]?.textContent === 'Search by title'"), "the labeled search field");
  assert.deepEqual(await visibleTitles(), titles);
  await evaluate(`(${installSearchClock})();`);

  await enterQuery("Ocean");
  await advanceClock(400);
  assert.deepEqual(await visibleTitles(), titles);
  await enterQuery("  sPaCe  ");
  await advanceClock(499);
  assert.deepEqual(await visibleTitles(), titles);
  assert.equal(await status(), "");
  await advanceClock(1);
  assert.deepEqual(await visibleTitles(), matchingTitles);

  await enterQuery("a nonexistent show");
  await advanceClock(500);
  assert.equal(await status(), "No TV shows found.");
  assert.deepEqual(await visibleTitles(), []);

  await enterQuery("");
  await advanceClock(499);
  assert.equal(await status(), "No TV shows found.");
  await advanceClock(1);
  assert.deepEqual(await visibleTitles(), titles);
  assert.equal(await status(), "");
});
