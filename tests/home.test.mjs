import assert from "node:assert/strict";
import test from "node:test";

test("the home page responds with the catalog heading and initial loading status", async () => {
  const response = await fetch("http://localhost:3000/", {
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });

  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(
    html,
    /<h1\b[^>]*>\s*TV Show Catalog\s*<\/h1>/,
  );
  assert.match(html, /<p\b[^>]*role="status"[^>]*>\s*Loading TV shows…\s*<\/p>/);
});

test("the home page provides an SVG icon and a favicon at /favicon.ico", async () => {
  const home = new URL("http://localhost:3000/");
  const response = await fetch(home, { signal: AbortSignal.timeout(30_000) });
  const html = await response.text();
  const svgLink = html.match(/<link\b(?=[^>]*\brel="icon")(?=[^>]*\btype="image\/svg\+xml")[^>]*\bhref="([^"]+)"/);

  const favicon = await fetch(new URL("/favicon.ico", home), { signal: AbortSignal.timeout(30_000) });
  assert.equal(favicon.status, 200);
  assert.match(favicon.headers.get("content-type"), /^image\//);

  assert.ok(svgLink, "The home page links to an SVG icon");
  const svg = await fetch(new URL(svgLink[1], home), { signal: AbortSignal.timeout(30_000) });
  assert.equal(svg.status, 200);
  assert.match(svg.headers.get("content-type"), /^image\/svg\+xml\b/);
});
