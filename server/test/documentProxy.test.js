// Documents: saved links and the proxy accept only our own Cloudinary uploads;
// the proxy needs a login, opens a student's own files only, and follows no
// redirects. Real server, throwaway
// mongod; Cloudinary itself is faked.
const { test, before, after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("stream");
const { ObjectId } = require("mongodb");
const { startTestServer } = require("./testServer");

let srv, token;

before(async () => {
  srv = await startTestServer(mock);
});

after(() => srv?.stop());

beforeEach(async () => {
  await srv.collections.users.deleteMany({});
  srv.axiosGet.mock.resetCalls();
  srv.axiosGet.mock.mockImplementation(async () => ({ data: Readable.from([Buffer.from("%PDF-1.4 fake")]) }));
  const res = await srv.call("POST", "/api/users", { name: "S", email: "s@example.com", password: "secret123" });
  token = res.body.token;
  await srv.collections.documents.deleteMany({});
  await srv.collections.documents.insertOne({ userId: new ObjectId(res.body.data._id), cv: OURS, sop: SCAN });
});

const OURS = "https://res.cloudinary.com/test-cloud/raw/upload/v1/docs/cv.pdf";
const SCAN = "https://res.cloudinary.com/test-cloud/image/upload/v1/docs/scan.pdf";
const proxy = (url, t = token, download = "0") =>
  srv.call("GET", `/api/documents/proxy?url=${encodeURIComponent(url)}&download=${download}`, undefined, t);

test("a signed-in user gets our own document as a PDF", async () => {
  const res = await proxy(OURS);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.equal(res.headers.get("content-disposition"), "inline");
  assert.equal((await proxy(OURS, token, "1")).headers.get("content-disposition"), "attachment; filename=document.pdf");
  for (const c of srv.axiosGet.mock.calls) {
    assert.equal(c.arguments[0], OURS);
    assert.equal(c.arguments[1].maxRedirects, 0, "a redirect could lead anywhere");
  }
  assert.equal((await proxy(SCAN)).status, 200);
});

test("security: a student cannot open a file that is not one of their documents; an admin can", async () => {
  const other = "https://res.cloudinary.com/test-cloud/raw/upload/v1/docs/someone-else.pdf";
  assert.equal((await proxy(other)).status, 403);
  await srv.collections.documents.deleteMany({});
  assert.equal((await proxy(OURS)).status, 403, "no documents record at all");
  assert.equal(srv.axiosGet.mock.callCount(), 0);

  const admin = (await srv.call("POST", "/api/users", { name: "A", email: "a@example.com", password: "secret123" })).body;
  await srv.collections.users.updateOne({ email: "a@example.com" }, { $set: { isAdmin: true } });
  assert.equal((await proxy(other, admin.token)).status, 200);
});

test("security: the proxy needs a valid login", async () => {
  assert.equal((await proxy(OURS, null)).status, 401);
  assert.equal((await proxy(OURS, "not-a-jwt")).status, 401);
  assert.equal(srv.axiosGet.mock.callCount(), 0);
});

test("security: anything but our own Cloudinary files is refused before any fetch", async () => {
  const hostile = [
    "https://res.cloudinary.com/demo/image/fetch/https://evil.com/x.pdf", // another account's fetch relay
    "https://res.cloudinary.com/test-cloud/image/fetch/https://evil.com/x.pdf", // our own account's fetch relay
    "https://res.cloudinary.com/test-cloud/raw/fetch/https://evil.com/x.pdf",
    "https://res.cloudinary.com/test-cloud/image/upload/../fetch/https://evil.com/x",
    "https://res.cloudinary.com/test-cloud/image/private/x.pdf",
    "https://res.cloudinary.com/test-cloud/../demo/image/fetch/https://evil.com/x",
    "https://res.cloudinary.com/test-cloud/%2e%2e/demo/raw/upload/x.pdf",
    "https://res.cloudinary.com/test-cloudy/raw/upload/x.pdf",
    "https://res.cloudinary.com.evil.com/test-cloud/x.pdf",
    "https://res.cloudinary.com@evil.com/test-cloud/x.pdf",
    "https://user:pw@res.cloudinary.com/test-cloud/x.pdf",
    "https://res.cloudinary.com:8443/test-cloud/x.pdf",
    "http://res.cloudinary.com/test-cloud/x.pdf",
    "https://evil.com/res.cloudinary.com/test-cloud/x.pdf",
    "http://169.254.169.254/latest/meta-data/",
    "file:///etc/passwd",
    "not a url",
  ];
  for (const url of hostile) {
    assert.equal((await proxy(url)).status, 400, url);
  }
  const array = await srv.call("GET", `/api/documents/proxy?url=${encodeURIComponent(OURS)}&url=x`, undefined, token);
  assert.equal(array.status, 400, "a repeated url parameter is not a string");
  assert.equal(srv.axiosGet.mock.callCount(), 0, "nothing may be fetched for a refused URL");
});

test("a failed fetch is a 502, so the page falls back to the direct link", async () => {
  srv.axiosGet.mock.mockImplementation(async () => {
    throw new Error("Request failed with status code 302");
  });
  assert.equal((await proxy(OURS)).status, 502);
});

test("performance: 50 document reads take 1 user and 1 documents call each, under 1s", async (t) => {
  const queries = srv.countUserQueries(t);
  const docReads = t.mock.method(srv.collections.documents, "findOne");
  const runs = 50;
  const start = performance.now();
  for (let i = 0; i < runs; i++) assert.equal((await proxy(OURS)).status, 200);
  const ms = performance.now() - start;
  assert.equal(queries.n / runs, 1, `${queries.n / runs} user calls per read`);
  assert.equal(docReads.mock.callCount() / runs, 1, "one documents lookup per read");
  assert.ok(ms < 1000, `took ${ms.toFixed(0)}ms`);
});

test("security: only our own uploads can be saved as document links", async () => {
  await srv.collections.documents.deleteMany({});
  const save = (method, body) => srv.call(method, "/api/documents", body, token);
  for (const bad of [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "https://evil.example/cv.pdf",
    "http://res.cloudinary.com/test-cloud/raw/upload/v1/cv.pdf",
    "https://res.cloudinary.com/other-account/raw/upload/v1/cv.pdf",
    "https://res.cloudinary.com/test-cloud/image/fetch/https://evil.example/x",
    5,
    { href: OURS },
  ]) {
    for (const method of ["POST", "PUT"]) {
      const res = await save(method, { cv: bad });
      assert.equal(res.status, 400, `${method} ${JSON.stringify(bad)}`);
    }
  }
  assert.equal(await srv.collections.documents.countDocuments(), 0, "nothing bad was stored");

  // Normal use still works: first upload, a second file, then clearing one.
  assert.equal((await save("POST", { cv: OURS })).status, 201);
  assert.equal((await save("PUT", { sop: "https://res.cloudinary.com/test-cloud/raw/upload/v2/sop.pdf" })).status, 200);
  const cleared = await save("PUT", { cv: "" });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.data.cv, "");
});
