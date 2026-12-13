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
  const retryButton = "document.querySelector('main [role=alert] + button')";
  assert.equal(await evaluate(`${retryButton}?.textContent.trim()`), "Try again");
  await evaluate(`window.tvmazeFixtureReady = true; ${retryButton}.click()`);

  const titles = await waitFor(() => evaluate(`(() => {
    const titles = [...document.querySelectorAll('main article h2')].map((title) => title.textContent);
    return titles.length > 0 ? titles : null;
  })()`), "the recovered catalog");
  assert.deepEqual(titles, shows.map((show) => show.name));
});

test("the saved light theme is visible before the client scripts run", { timeout: 35_000 }, async (t) => {
  const send = await openChrome(t);
  const evaluate = browserEvaluator(send);
  const waitForInitialPage = () => waitFor(() => evaluate("document.readyState === 'complete' && !!document.querySelector('main h1')"), "the server-rendered page");

  await send("Page.enable");
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: ["*/_next/static/*.js*"] });
  const navigation = await send("Page.navigate", { url: homeUrl });
  assert.equal(navigation.errorText, undefined);
  await waitForInitialPage();

  const lastLoad = await evaluate("performance.timeOrigin");
  await evaluate("localStorage.setItem('tvmaze-theme', 'light')");
  await send("Page.reload");
  await waitFor(() => evaluate(`performance.timeOrigin !== ${lastLoad}`), "a fresh page load");
  await waitForInitialPage();

  assert.equal(await evaluate("document.querySelector('main [role=status]')?.textContent"), "Loading TV shows…");
  assert.equal(await evaluate("getComputedStyle(document.documentElement).colorScheme"), "light");
});

test("the theme switch updates the catalog colors and restores both themes on reload", { timeout: 35_000 }, async (t) => {
  const shows = Array.from({ length: 20 }, (_, index) => ({
    id: index + 1,
    name: `Fixture show ${index + 1}`,
    image: { medium: "https://static.tvmaze.com/uploads/images/fixture.jpg" },
  }));
  const send = await openChrome(t);
  const evaluate = browserEvaluator(send);
  const themeSwitch = "document.querySelector('header [role=switch]')";
  const waitForCatalog = () => waitFor(() => evaluate("document.querySelectorAll('main article').length === 20"), "the catalog");
  const readColors = () => evaluate(`[
    getComputedStyle(document.body).backgroundImage,
    getComputedStyle(document.body).color,
    getComputedStyle(document.querySelector('main article')).backgroundColor,
    getComputedStyle(document.querySelector('#catalog-search')).backgroundColor,
  ]`);
  async function waitForTheme(theme) {
    const checked = theme === "dark" ? "true" : "false";
    await waitFor(() => evaluate(`document.documentElement.dataset.theme === '${theme}' &&
      ${themeSwitch}?.getAttribute('aria-checked') === '${checked}' &&
      getComputedStyle(document.documentElement).colorScheme === '${theme}'`), `the ${theme} theme`);
  }

  async function reloadInTheme(theme, colors) {
    const lastLoad = await evaluate("performance.timeOrigin");
    await send("Page.reload");
    await waitFor(() => evaluate(`performance.timeOrigin !== ${lastLoad}`), "a fresh page load");
    await waitForCatalog();
    await waitForTheme(theme);
    assert.deepEqual(await readColors(), colors);
  }

  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(${installFixture})(${JSON.stringify(apiUrl)}, ${JSON.stringify(shows)}); window.tvmazeFixtureReady = true;`,
  });
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: [shows[0].image.medium] });
  const navigation = await send("Page.navigate", { url: homeUrl });
  assert.equal(navigation.errorText, undefined);

  await waitForCatalog();
  assert.equal(await evaluate(`${themeSwitch}.getAttribute('aria-label')`), "Dark theme");
  assert.equal(await evaluate("localStorage.getItem('tvmaze-theme')"), null);
  await waitForTheme("dark");
  const darkColors = await readColors();

  await t.test("forced colors show the active position and both icons", async () => {
    await send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
    const readIndicator = () => evaluate(`(() => {
      const button = ${themeSwitch};
      const track = getComputedStyle(button);
      const thumb = getComputedStyle(button, "::before");
      return {
        outlined: thumb.borderTopStyle === "solid" && thumb.borderTopWidth !== "0px",
        contrasting: thumb.borderTopColor !== track.backgroundColor,
        iconsVisible: [...button.querySelectorAll("svg")].every((icon) => getComputedStyle(icon).color === thumb.borderTopColor),
        position: thumb.transform,
      };
    })()`);
    const darkIndicator = await readIndicator();
    await evaluate(`${themeSwitch}.click()`);
    await waitFor(() => evaluate(`${themeSwitch}.getAttribute('aria-checked') === 'false'`), "the light position in forced colors");
    const lightIndicator = await readIndicator();
    await send("Emulation.setEmulatedMedia", { features: [] });

    assert.ok(darkIndicator.outlined && darkIndicator.contrasting && darkIndicator.iconsVisible, "the dark position is visible");
    assert.ok(lightIndicator.outlined && lightIndicator.contrasting && lightIndicator.iconsVisible, "the light position is visible");
    assert.notEqual(lightIndicator.position, darkIndicator.position);
  });

  assert.equal(await evaluate("localStorage.getItem('tvmaze-theme')"), "light");
  const lightColors = await readColors();
  for (const [index, color] of lightColors.entries()) {
    assert.notEqual(color, darkColors[index]);
  }
  await reloadInTheme("light", lightColors);

  await evaluate(`${themeSwitch}.focus()`);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  await waitForTheme("dark");
  assert.equal(await evaluate("localStorage.getItem('tvmaze-theme')"), "dark");
  assert.deepEqual(await readColors(), darkColors);
  await reloadInTheme("dark", darkColors);

  await evaluate("localStorage.setItem('tvmaze-theme', 'unknown')");
  await reloadInTheme("dark", darkColors);

  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `Object.defineProperty(window, "localStorage", {
      get() { throw new DOMException("Storage is blocked", "SecurityError"); }
    });`,
  });
  await reloadInTheme("dark", darkColors);
  await evaluate(`${themeSwitch}.click()`);
  await waitForTheme("light");
  assert.deepEqual(await readColors(), lightColors);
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

test("catalog cards cap wide rows at five and align metadata within every row", { timeout: 35_000 }, async (t) => {
  const poster = "https://static.tvmaze.com/uploads/images/fixture.jpg";
  const shows = Array.from({ length: 20 }, (_, index) => ({
    id: index + 1,
    name: index === 0 ? "A Series With a Long Title That Wraps Across Several Lines Even on a Wide Screen" : `Show ${index + 1}`,
    image: { medium: poster },
    genres: index === 1 ? ["Action", "Adventure", "Science-Fiction", "Thriller"] : index === 2 ? [] : ["Drama"],
    premiered: index === 4 ? null : "2013-06-24",
    rating: { average: index === 3 ? null : 8.4 },
  }));
  const send = await openChrome(t);
  const evaluate = browserEvaluator(send);

  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(${installFixture})(${JSON.stringify(apiUrl)}, ${JSON.stringify(shows)}); window.tvmazeFixtureReady = true;`,
  });
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: [poster] });
  const navigation = await send("Page.navigate", { url: homeUrl });
  assert.equal(navigation.errorText, undefined);
  await waitFor(() => evaluate("document.querySelectorAll('article h2').length === 20"), "the catalog cards");

  for (const [width, columns] of [[1920, 5], [1280, 5], [1024, 4], [768, 3], [390, 2]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await waitFor(() => evaluate(`innerWidth === ${width}`), `the ${width}px viewport`);
    const rows = await evaluate(`(() => {
      const rows = new Map();
      for (const card of document.querySelectorAll('article')) {
        const top = card.getBoundingClientRect().top;
        const row = rows.get(top) ?? [];
        const title = card.querySelector('h2 button').getBoundingClientRect();
        row.push({
          title: title.top,
          titleHeight: title.height,
          genre: card.querySelector('p')?.getBoundingClientRect().top,
          metadata: card.querySelector('.tabular-nums > :first-child')?.getBoundingClientRect().top,
          bottom: card.getBoundingClientRect().bottom,
        });
        rows.set(top, row);
      }
      return [...rows.values()];
    })()`);

    assert.equal(rows[0].length, columns, `Render ${columns} cards per row at ${width}px`);
    assert.ok(rows[0][0].titleHeight > rows[0][1].titleHeight, "The long title wraps");
    for (const row of rows) {
      for (const field of ["title", "genre", "metadata", "bottom"]) {
        const offsets = row.map((card) => card[field]).filter((offset) => offset !== undefined);
        if (offsets.length > 1) {
          assert.ok(Math.max(...offsets) - Math.min(...offsets) < 1, `Align ${field} within the row at ${width}px`);
        }
      }
    }
  }

  await t.test("the fallback aligns full titles after resizing and filtering", async () => {
    const lastLoad = await evaluate("performance.timeOrigin");
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(() => {
        const supports = CSS.supports.bind(CSS);
        CSS.supports = (...args) => args[0] === 'grid-template-rows' && args[1] === 'subgrid'
          ? false : supports(...args);
      })();`,
    });
    await send("Page.reload");
    await waitFor(() => evaluate(`performance.timeOrigin !== ${lastLoad} && document.querySelectorAll('article h2').length === 20`),
      "the catalog without subgrid support");
    await evaluate(`(() => {
      for (const sheet of document.styleSheets) {
        for (let index = sheet.cssRules.length - 1; index >= 0; index--) {
          const rule = sheet.cssRules[index];
          if (rule instanceof CSSSupportsRule && rule.conditionText === '(grid-template-rows: subgrid)') {
            sheet.deleteRule(index);
          }
        }
      }
    })()`);

    const readFirstRow = () => evaluate(`(() => {
      const [first, second] = document.querySelectorAll('article');
      const heading = first.querySelector('h2');
      const button = heading.querySelector('button');
      return {
        display: getComputedStyle(first).display,
        genreTops: [first, second].map((card) => card.querySelector('p')?.getBoundingClientRect().top),
        headingHeight: heading.getBoundingClientRect().height,
        titleHeight: button.getBoundingClientRect().height,
        titleLines: button.getBoundingClientRect().height / parseFloat(getComputedStyle(button).lineHeight),
        clamped: button.scrollHeight > button.clientHeight,
      };
    })()`);
    const waitForAlignment = () => waitFor(async () => {
      const row = await readFirstRow();
      return row.genreTops[0] === row.genreTops[1] && row.headingHeight === row.titleHeight ? row : null;
    }, "aligned genres in the fallback row");

    const layouts = [];
    for (const width of [1920, 350]) {
      await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await waitFor(() => evaluate(`innerWidth === ${width}`), `the ${width}px fallback viewport`);
      const layout = await waitForAlignment();
      assert.equal(layout.display, "flex");
      assert.equal(layout.clamped, false);
      layouts.push(layout);
    }
    assert.ok(layouts[1].titleLines > 3, "The long title is visible beyond three lines");
    assert.ok(layouts[1].headingHeight > layouts[0].headingHeight, "The row adjusts when the long title wraps further");

    await evaluate("document.getElementById('catalog-search').focus()");
    await send("Input.insertText", { text: "Show" });
    await waitFor(() => evaluate("document.querySelectorAll('article').length === 19"), "the catalog without the long title");
    await waitFor(async () => (await readFirstRow()).headingHeight < layouts[1].headingHeight,
      "the shorter heading height after filtering");

    await evaluate("document.getElementById('catalog-search').select()");
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    await waitFor(() => evaluate("document.querySelectorAll('article').length === 20"), "all shows after clearing the filter");
    assert.equal((await waitForAlignment()).headingHeight, layouts[1].headingHeight);

    await evaluate("document.querySelector('article h2 button').click()");
    const dialogTitle = await waitFor(() => evaluate("document.querySelector('dialog[open] h2')?.textContent"),
      "the full title in the dialog");
    assert.equal(dialogTitle, shows[0].name);
  });
});

test("show details handle selection, missing data, dismissal, and cast requests", { timeout: 35_000 }, async (t) => {
  const poster = "https://static.tvmaze.com/uploads/images/fixture.jpg";
  const shows = Array.from({ length: 20 }, (_, index) => ({
    id: index + 1,
    name: `Fixture show ${index + 1}`,
    image: { medium: poster },
  }));
  Object.assign(shows[0], {
    summary: "<p>A <b>summary</b> &amp; details.</p><p>Another paragraph.</p><script>Ignored</script>",
    genres: ["Drama"],
    rating: { average: 8.4 },
    status: "Ended",
    premiered: "2013-06-24",
    ended: "2015-09-10",
    averageRuntime: 42,
    runtime: 60,
    network: { name: "Fixture Network" },
    webChannel: { name: "Fixture Stream" },
  });
  Object.assign(shows[1], {
    summary: "<p>&nbsp;</p>",
    genres: [],
    premiered: "2023-02-30",
    ended: null,
    status: " ",
    rating: { average: null },
    averageRuntime: null,
    runtime: 25,
    network: { name: null },
  });

  const actors = Array.from({ length: 7 }, (_, index) => ({
    person: { name: `Actor ${index + 1}` },
    character: { name: `Character ${index + 1}` },
  }));
  const send = await openChrome(t);
  const evaluate = browserEvaluator(send);
  const cards = "document.querySelectorAll('article.show-card')";
  const triggers = "document.querySelectorAll('article h2 > button[aria-haspopup=dialog]')";
  const dialog = "document.querySelector('dialog[open]')";
  const waitForTitle = (number) => waitFor(
    () => evaluate(`${dialog}?.querySelector('h2')?.textContent === 'Fixture show ${number}'`),
    `the dialog for show ${number}`,
  );
  const waitForClose = (index) => waitFor(
    () => evaluate(`!document.querySelector('dialog') && document.activeElement === ${triggers}[${index}]`),
    "dialog removal and focus restoration",
  );

  async function click(x, y) {
    await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, x, y });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, x, y });
  }

  async function press(key, code, virtualKeyCode) {
    const params = { key, code, windowsVirtualKeyCode: virtualKeyCode };
    await send("Input.dispatchKeyEvent", key === "Enter"
      ? { ...params, type: "keyDown", text: "\r", unmodifiedText: "\r" }
      : { ...params, type: "rawKeyDown" });
    await send("Input.dispatchKeyEvent", { ...params, type: "keyUp" });
  }

  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      const fetch = window.fetch.bind(window);
      const state = window.castFixture = { requests: [], aborted: [], completed: [] };
      const actors = ${JSON.stringify(actors)};
      window.fetch = async (url, options) => {
        if (url === ${JSON.stringify(apiUrl)}) return Response.json(${JSON.stringify(shows)});
        const match = /\\/shows\\/(\\d+)\\/cast$/.exec(String(url));
        if (!match) return fetch(url, options);
        await Promise.resolve();
        options.signal.throwIfAborted();
        const id = Number(match[1]);
        state.requests.push(id);
        if (id === 1 && state.defer) {
          options.signal.addEventListener("abort", () => state.aborted.push(id), { once: true });
          return new Promise((resolve) => {
            state.finish = () => resolve(Response.json([
              { person: { name: "Outdated actor" }, character: { name: "Outdated character" } },
            ]));
          });
        }
        if (id === 1) return Response.json([{ person: { name: "Incomplete" } }, ...actors]);
        state.completed.push(id);
        return id === 2 ? Response.json([]) : new Response(null, { status: 503 });
      };
    })();`,
  });
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: [poster] });
  const navigation = await send("Page.navigate", { url: homeUrl });
  assert.equal(navigation.errorText, undefined);
  await waitFor(() => evaluate(`${cards}.length === 20`), "the catalog cards");
  assert.deepEqual(await evaluate(`[...${triggers}].map((button) => button.textContent.trim())`),
    shows.map(({ name }) => name), "Each show title is its card's dialog button");
  assert.ok(await evaluate(`[...${cards}].every((card) => card.querySelectorAll('button').length === 1)`));
  assert.ok(await evaluate(`[...${cards}].every((card) => !card.hasAttribute('role') && card.tabIndex === -1)`));
  assert.deepEqual(await evaluate("window.castFixture.requests"), []);

  async function clickCardPart(selector, offset) {
    const point = await evaluate(`(() => {
      const part = ${cards}[0].querySelector(${JSON.stringify(selector)});
      part.scrollIntoView({ block: "center", behavior: "instant" });
      const { left, top, width, height } = part.getBoundingClientRect();
      const x = ${offset ? "left + 4" : "left + width / 2"};
      const y = ${offset ? "top + 4" : "top + height / 2"};
      return { x, y, hitsPart: part.contains(document.elementFromPoint(x, y)) };
    })()`);
    assert.ok(point.hitsPart, `The browser hit ${selector} directly`);
    await click(point.x, point.y);
    await waitForTitle(1);
  }

  await clickCardPart(":scope > div:first-child");
  assert.equal(await evaluate("document.activeElement.textContent"), "Close");
  assert.deepEqual(await evaluate(`[...${dialog}.querySelectorAll("p")].map(({ textContent }) => textContent)`), [
    "A summary & details.", "Another paragraph.",
  ]);
  assert.deepEqual(await evaluate(`[...${dialog}.querySelectorAll("dd")].map(({ textContent }) => textContent)`), [
    "Drama", "8.4/10", "Ended", "June 24, 2013", "September 10, 2015", "42 min", "Fixture Network", "Fixture Stream",
  ]);
  await waitFor(() => evaluate(`${dialog}.querySelectorAll("section li").length === 6`), "the six cast members");
  assert.deepEqual(await evaluate(`[...${dialog}.querySelectorAll("section li")].map(({ textContent }) => textContent)`),
    actors.slice(0, 6).map(({ person, character }) => `${person.name} as ${character.name}`));
  const headingPoint = await evaluate(`(() => {
    const { left, top } = ${dialog}.querySelector("h2").getBoundingClientRect();
    return { x: left + 2, y: top + 2 };
  })()`);
  await click(headingPoint.x, headingPoint.y);
  assert.ok(await evaluate(`!!${dialog}`));
  await evaluate(`${dialog}.querySelector('button').click()`);
  await waitForClose(0);

  for (const [selector, offset] of [["h2", false], ["time", false], [":scope > div:last-child", true], ["button", false]]) {
    await clickCardPart(selector, offset);
    await press("Escape", "Escape", 27);
    await waitForClose(0);
  }

  await evaluate("document.getElementById('catalog-search').focus()");
  await press("Tab", "Tab", 9);
  assert.ok(await evaluate(`document.activeElement === ${triggers}[0] && ${triggers}[0].matches(':focus-visible')`));
  assert.equal(await evaluate(`getComputedStyle(${cards}[0]).outlineStyle`), "solid");
  await evaluate(`${cards}[0].addEventListener('click', (event) => {
    window.enterClickedTitle = event.target === ${triggers}[0] && event.detail === 0;
  }, { once: true })`);
  await evaluate("window.castFixture.defer = true");
  await press("Enter", "Enter", 13);
  await waitForTitle(1);
  assert.equal(await evaluate("window.enterClickedTitle"), true);
  await waitFor(() => evaluate("typeof window.castFixture.finish === 'function'"), "the pending cast request");
  assert.equal(await evaluate(`${dialog}.querySelectorAll("section").length`), 0);
  await press("Escape", "Escape", 27);
  await waitForClose(0);
  assert.equal(await evaluate(`getComputedStyle(${triggers}[0]).outlineStyle`), "none");
  assert.equal(await evaluate(`getComputedStyle(${cards}[0]).outlineStyle`), "solid");
  assert.deepEqual(await evaluate("window.castFixture.aborted"), [1]);

  await press("Tab", "Tab", 9);
  assert.ok(await evaluate(`document.activeElement === ${triggers}[1]`));
  await evaluate(`${cards}[1].addEventListener('click', (event) => {
    window.spaceClickedTitle = event.target === ${triggers}[1] && event.detail === 0;
  }, { once: true })`);
  const space = { key: " ", code: "Space", windowsVirtualKeyCode: 32 };
  await send("Input.dispatchKeyEvent", { ...space, type: "rawKeyDown" });
  assert.equal(await evaluate("window.spaceClickedTitle"), undefined);
  await send("Input.dispatchKeyEvent", { ...space, type: "keyUp" });
  await waitForTitle(2);
  assert.equal(await evaluate("window.spaceClickedTitle"), true);
  await waitFor(() => evaluate("window.castFixture.completed.includes(2)"), "the empty cast response");
  await evaluate(`new Promise((resolve) => {
    window.castFixture.finish();
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  })`);
  assert.deepEqual(await evaluate(`[...${dialog}.querySelectorAll("dt, dd")].map(({ textContent }) => textContent)`), [
    "Episode runtime", "25 min",
  ]);
  assert.equal(await evaluate(`${dialog}.querySelectorAll("p, section").length`), 0);
  assert.doesNotMatch(await evaluate(`${dialog}.textContent`), /undefined|null|Outdated/);
  await click(2, 2);
  await waitForClose(1);

  await evaluate(`${triggers}[2].click()`);
  await waitForTitle(3);
  await waitFor(() => evaluate("window.castFixture.completed.includes(3)"), "the unsuccessful cast response");
  assert.equal(await evaluate(`${dialog}.querySelectorAll("p, dl, section").length`), 0);

  await t.test("clicking at the right edge of a narrow viewport dismisses the dialog", async () => {
    await send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 780,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await click(388, 100);
    await waitForClose(2);
  });
});
