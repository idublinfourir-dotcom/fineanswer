// Starts a throwaway local mongod and the real server (index.js) on a random
// port. Google's signing keys, the mailer and outside fetches are faked; any
// other outside request fails the test. Used by the *.test.js files here.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const jwt = require("jsonwebtoken");

// Kept set on purpose: admin must come from the user record, never this env var.
const ADMIN_EMAIL = "admin@example.com";
const FIREBASE_PROJECT_ID = "test-project";
const CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const google = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });

// A Firebase ID token as Google would issue it after Google sign-in.
const googleToken = (claims = {}) =>
  jwt.sign(
    { sub: "uid-alice", email: "alice@example.com", email_verified: true, firebase: { sign_in_provider: "google.com" }, ...claims },
    google.privateKey,
    {
      algorithm: "RS256",
      keyid: "k1",
      audience: FIREBASE_PROJECT_ID,
      issuer: `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`,
      expiresIn: "1h",
    },
  );

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

async function startTestServer(mock) {
  // Guard: server/.env points at the live database. Nothing may load it first.
  assert.equal(require.cache[require.resolve("../config/db")], undefined, "config/db.js loaded before the test database was set");

  const port = await freePort();
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "fa-test-mongo-"));
  const mongod = spawn("mongod", ["--dbpath", dbDir, "--port", String(port), "--bind_ip", "127.0.0.1"]);
  await new Promise((resolve, reject) => {
    mongod.on("error", reject);
    mongod.on("exit", (code) => reject(new Error(`mongod exited with ${code}`)));
    mongod.stdout.on("data", (d) => String(d).includes("Waiting for connections") && resolve());
  });

  // Set before index.js runs dotenv, which never overrides a variable already set.
  Object.assign(process.env, {
    VERCEL: "1", // index.js exports a handler instead of listening
    MONGODB_URI: `mongodb://127.0.0.1:${port}`,
    JWT_SECRET: "test-secret",
    ADMIN_EMAIL,
    FIREBASE_PROJECT_ID,
    CLOUDINARY_CLOUD_NAME: "test-cloud",
    SMTP_USER: "test@example.com",
    SMTP_PASS: "test",
  });

  // Mail is captured, never sent: mail.mock.calls[i].arguments[0] is the message.
  const mail = mock.fn(async () => ({}));
  mock.method(require("nodemailer"), "createTransport", () => ({ sendMail: mail }));
  // The document proxy uses axios; tests swap in replies.
  const axiosGet = mock.method(require("axios"), "get", async () => {
    throw new Error("outside request in a test");
  });

  const handler = require("../index.js");
  const db = require("../config/db");
  const server = http.createServer(handler).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;

  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url, init) => {
    const href = String(url);
    if (href === CERTS_URL) {
      return new Response(JSON.stringify({ k1: google.publicKey.export({ type: "spki", format: "pem" }) }), {
        headers: { "cache-control": "public, max-age=3600" },
      });
    }
    if (href.startsWith(base)) return realFetch(url, init);
    throw new Error(`Test tried to reach the network: ${href}`);
  });

  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, headers: res.headers, body: json, text };
  };

  // First request waits for the database connection; then make sure it is ours.
  assert.equal((await call("GET", "/api/health")).status, 200);
  assert.equal(await db.collections.users.countDocuments(), 0, "test database is not empty: refusing to run");

  const stop = async () => {
    mock.restoreAll();
    server.close();
    await db.client.close();
    const exited = new Promise((r) => mongod.once("exit", r));
    mongod.kill();
    await exited;
    fs.rmSync(dbDir, { recursive: true, force: true });
  };

  // The 6-digit code in the last email sent to this address.
  const lastCode = (to) => {
    const sent = mail.mock.calls.map((c) => c.arguments[0]).filter((m) => m.to === to);
    return sent.at(-1)?.text.match(/\b\d{6}\b/)?.[0];
  };

  // Counts DB calls on the users collection for performance budgets.
  const countUserQueries = (t) => {
    const counter = { n: 0 };
    for (const m of ["findOne", "findOneAndUpdate", "updateOne", "insertOne"]) {
      const original = db.collections.users[m].bind(db.collections.users);
      t.mock.method(db.collections.users, m, (...args) => (counter.n++, original(...args)));
    }
    return counter;
  };

  return { collections: db.collections, call, mail, axiosGet, lastCode, countUserQueries, stop };
}

module.exports = { ADMIN_EMAIL, googleToken, startTestServer };
