// The server refuses to start without a real JWT secret. Loads the auth
// module in a child process with only the variable under test set.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const load = (secret) =>
  spawnSync(process.execPath, ["-e", `require(${JSON.stringify(path.join(__dirname, "../middleware/auth"))})`], {
    // A local address that is never connected to; config/db.js only parses it.
    env: { PATH: process.env.PATH, MONGODB_URI: "mongodb://127.0.0.1:1", ...(secret === undefined ? {} : { JWT_SECRET: secret }) },
    encoding: "utf8",
  });

test("security: missing, empty or placeholder secrets stop the server", () => {
  for (const secret of [undefined, "", "your_jwt_secret", "your-secret-key-change-this-in-production"]) {
    const r = load(secret);
    assert.notEqual(r.status, 0, String(secret));
    assert.match(r.stderr, /JWT_SECRET must be set/, String(secret));
  }
});

test("a real secret starts fine", () => {
  assert.equal(load("a-long-random-value-0123456789").status, 0);
});
