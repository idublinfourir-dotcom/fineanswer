// Private student documents: the server signs each upload (its own choice of
// name, folder and privacy), saves only links inside the student's own folder,
// and fetches private files with a link it signs itself, never shown to the
// browser. Off (503, open uploads as before) until the Cloudinary key is set.
// Real server, throwaway mongod; Cloudinary is faked (signing is local math).
const { test, before, after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("stream");
const cloudinary = require("cloudinary").v2;
const { startTestServer } = require("./testServer");

const KEY = "test-key";
const SECRET = "test-secret";
let srv, a, b, admin;

before(async () => {
  srv = await startTestServer(mock);
});
after(() => srv?.stop());

const signUp = async (email) => (await srv.call("POST", "/api/users", { name: "x", email, password: "secret123" })).body;
const privateLink = (userId, file = "f1", sig = "s--AbCd1234--/") =>
  `https://res.cloudinary.com/test-cloud/raw/authenticated/${sig}v1700000000/documents/${userId}/${file}`;
const proxy = (url, token) => srv.call("GET", `/api/documents/proxy?url=${encodeURIComponent(url)}`, undefined, token);
const sign = (token, body) => srv.call("POST", "/api/documents/upload-signature", body, token);

beforeEach(async () => {
  Object.assign(process.env, { CLOUDINARY_API_KEY: KEY, CLOUDINARY_API_SECRET: SECRET });
  await srv.collections.users.deleteMany({});
  await srv.collections.documents.deleteMany({});
  srv.axiosGet.mock.resetCalls();
  srv.axiosGet.mock.mockImplementation(async () => ({ data: Readable.from([Buffer.from("%PDF-1.4 fake")]) }));
  a = await signUp("a@example.com");
  b = await signUp("b@example.com");
  admin = await signUp("boss@example.com");
  await srv.collections.users.updateOne({ email: "boss@example.com" }, { $set: { isAdmin: true } });
});

test("the upload signature covers only what the server chose, in the student's own folder", async () => {
  const res = await sign(a.token, { public_id: `documents/${b.data._id}/x`, folder: "evil", type: "upload", timestamp: 1 });
  assert.equal(res.status, 200);
  const { cloudName, apiKey, params, signature } = res.body;
  const { public_id, timestamp, type } = params;
  assert.deepEqual(Object.keys(params).sort(), ["public_id", "timestamp", "type"], "nothing from the request");
  assert.equal(cloudName, "test-cloud");
  assert.equal(apiKey, KEY);
  assert.equal(type, "authenticated");
  assert.match(public_id, new RegExp(`^documents/${a.data._id}/[0-9a-f-]{36}$`));
  assert.ok(Math.abs(timestamp - Date.now() / 1000) < 60, "the server's clock, not the request's");
  assert.equal(signature, cloudinary.utils.api_sign_request({ public_id, timestamp, type }, SECRET));
  assert.ok(!JSON.stringify(res.body).includes(SECRET), "the secret never leaves the server");
  assert.notEqual((await sign(a.token)).body.params.public_id, public_id, "a new file name every time");
});

test("admin uploads (blog, stories) are signed as plain public uploads, for admins only", async () => {
  const adminSign = (token, body) => srv.call("POST", "/api/admin/upload-signature", body, token);
  const res = await adminSign(admin.token, { type: "authenticated", public_id: `documents/${a.data._id}/x` });
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body.params), ["timestamp"], "no name, folder or type from the request");
  assert.equal(res.body.signature, cloudinary.utils.api_sign_request(res.body.params, SECRET));
  assert.equal((await adminSign(a.token)).status, 403);
  assert.equal((await adminSign()).status, 401);
  delete process.env.CLOUDINARY_API_SECRET;
  assert.equal((await adminSign(admin.token)).status, 503);
});

test("performance: a large document is streamed through, never held whole in memory", async () => {
  const big = Buffer.alloc(6 * 1024 * 1024, 0x41); // over Vercel's 4.5 MB cap for a buffered reply
  srv.axiosGet.mock.mockImplementation(async () => ({ data: Readable.from([big.subarray(0, 3e6), big.subarray(3e6)]) }));
  await srv.call("PUT", "/api/documents", { cv: privateLink(a.data._id) }, a.token);
  const t0 = performance.now();
  const res = await proxy(privateLink(a.data._id, "f1", ""), a.token);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-length"), null, "no length up front: streamed, not buffered");
  assert.equal(res.text.length, big.length);
  assert.equal(srv.axiosGet.mock.calls[0].arguments[1].responseType, "stream");
  assert.ok(performance.now() - t0 < 1000);
});

test("a private link is saved without its signature and opened only through a link the server signs", async () => {
  const save = await srv.call("PUT", "/api/documents", { cv: privateLink(a.data._id) }, a.token);
  assert.equal(save.status, 200);
  const stored = privateLink(a.data._id, "f1", "");
  assert.equal(save.body.data.cv, stored, "stored without the s--...-- part");

  const res = await proxy(stored, a.token);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  const fetched = srv.axiosGet.mock.calls[0].arguments[0];
  const expected = cloudinary.url(`documents/${a.data._id}/f1`, {
    cloud_name: "test-cloud", resource_type: "raw", type: "authenticated", version: "1700000000",
    sign_url: true, secure: true, urlAnalytics: false, api_key: KEY, api_secret: SECRET,
  });
  assert.equal(fetched, expected);
  assert.match(fetched, /\/raw\/authenticated\/s--[A-Za-z0-9_-]{8}--\/v1700000000\//);

  assert.equal((await proxy(stored, admin.token)).status, 200, "an admin can open it");
  assert.equal((await proxy(stored, b.token)).status, 403, "another student cannot");
});

test("security: a student cannot save a link into another student's folder or a bent private link", async () => {
  for (const bad of [
    privateLink(b.data._id),
    privateLink("not-an-id"),
    privateLink(a.data._id, "../x"),
    privateLink(a.data._id) + "?x=1",
    privateLink(a.data._id) + "#x",
    `https://res.cloudinary.com/test-cloud/raw/authenticated/v1/documents/${a.data._id}/sub/f1`,
    `https://res.cloudinary.com/test-cloud/raw/authenticated/v1/other/${a.data._id}/f1`,
    `https://res.cloudinary.com/test-cloud/image/authenticated/v1/documents/${a.data._id}/f1`,
    `https://res.cloudinary.com/other-cloud/raw/authenticated/v1/documents/${a.data._id}/f1`,
  ]) {
    assert.equal((await srv.call("PUT", "/api/documents", { cv: bad }, a.token)).status, 400, bad);
  }
  assert.equal(await srv.collections.documents.countDocuments(), 0);
});

test("security: login needed; with no Cloudinary key, signing and private reads are off", async () => {
  assert.equal((await sign()).status, 401);
  assert.equal((await sign("not-a-jwt")).status, 401);
  delete process.env.CLOUDINARY_API_KEY;
  assert.equal((await sign(a.token)).status, 503);
  await srv.call("PUT", "/api/documents", { cv: privateLink(a.data._id) }, a.token);
  assert.equal((await proxy(privateLink(a.data._id, "f1", ""), a.token)).status, 503);
  assert.equal(srv.axiosGet.mock.callCount(), 0);
});

test("performance: a signature costs 1 user call and no other DB work, under 50 ms", async (t) => {
  const counter = srv.countUserQueries(t);
  const docs = t.mock.method(srv.collections.documents, "findOne");
  const t0 = performance.now();
  assert.equal((await sign(a.token)).status, 200);
  assert.ok(performance.now() - t0 < 50);
  assert.equal(counter.n, 1);
  assert.equal(docs.mock.callCount(), 0);
});
