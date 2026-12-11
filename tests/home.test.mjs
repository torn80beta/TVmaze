import assert from "node:assert/strict";
import test from "node:test";

test("the home page responds with the catalog heading", async () => {
  const response = await fetch("http://localhost:3000/", {
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });

  assert.equal(response.status, 200);
  assert.match(
    await response.text(),
    /<h1\b[^>]*>\s*TV Show Catalog\s*<\/h1>/,
  );
});
