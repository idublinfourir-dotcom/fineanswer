// Unit test of the activity log wrapper in requireAdmin, with no database: a
// failing reply after the log write reaches Express's error handling instead of
// becoming an unhandled rejection (which can stop the server).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
// Nothing connects: the client is only built, never opened.
Object.assign(process.env, { MONGODB_URI: "mongodb://127.0.0.1:1", JWT_SECRET: "unit-test-secret-0123456789abcdef" });
const { collections } = require("../config/db");
const { requireAdmin } = require("../middleware/auth");

test("a handler that replies twice ends in the error handler, not an unhandled rejection", async () => {
  const logged = [];
  collections.adminLog = { insertOne: async (e) => logged.push(e) };
  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on("unhandledRejection", onUnhandled);
  const errors = [];

  const app = express();
  app.use((req, res, next) => ((req.user = { _id: "a1", email: "boss@example.com", isAdmin: true }), next()));
  app.post("/twice", requireAdmin, (req, res) => {
    res.json({ first: true });
    res.json({ second: true });
  });
  app.post("/circular", requireAdmin, (req, res) => {
    const body = {};
    body.self = body;
    res.json(body);
  });
  app.use((err, req, res, next) => {
    errors.push(err.message);
    if (res.headersSent) return next(err);
    res.status(500).json({ success: false });
  });

  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const post = (path) => fetch(base + path, { method: "POST", signal: AbortSignal.timeout(2000) });
    const twice = await post("/twice");
    assert.deepEqual(await twice.json(), { first: true });
    const circular = await post("/circular"); // used to hang: no reply ever went out
    assert.equal(circular.status, 500);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(unhandled.length, 0, unhandled.map(String).join());
    assert.equal(errors.length, 2);
    assert.deepEqual(logged.map((e) => `${e.path} ${e.status}`), ["/twice 200", "/twice 200", "/circular 200", "/circular 500"]);
  } finally {
    process.off("unhandledRejection", onUnhandled);
    server.close();
  }
});
