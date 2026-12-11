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
