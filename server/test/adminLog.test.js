// The admin activity log: every admin change is recorded (who, what, result,
// never the body) before the reply is sent; reads are not logged.
// Real server, throwaway mongod.
const { test, before, after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { startTestServer } = require("./testServer");

let srv, admin, student;
before(async () => {
  srv = await startTestServer(mock);
});
after(() => srv?.stop());

const signUp = async (email) => (await srv.call("POST", "/api/users", { name: "x", email, password: "secret123" })).body;
const log = () => srv.collections.adminLog.find({}).sort({ _id: 1 }).toArray();

beforeEach(async () => {
  await srv.collections.users.deleteMany({});
  await srv.collections.adminLog.deleteMany({});
  admin = await signUp("boss@example.com");
  await srv.collections.users.updateOne({ email: "boss@example.com" }, { $set: { isAdmin: true } });
  student = await signUp("s@example.com");
});

test("each admin change is logged with who, what and the result, and is there when the reply arrives", async () => {
  const blog = await srv.call("POST", "/api/blogs", { title: "T", content: "C", secret: "do-not-store" }, admin.token);
  assert.equal(blog.status, 201);
  let entries = await log(); // read straight after the reply: already written
  assert.equal(entries.length, 1);
  assert.deepEqual(Object.keys(entries[0]).sort(), ["_id", "adminEmail", "adminId", "at", "method", "path", "status"]);
  assert.equal(entries[0].adminEmail, "boss@example.com");
  assert.equal(String(entries[0].adminId), admin.data._id);
  assert.equal(entries[0].method, "POST");
  assert.equal(entries[0].path, "/api/blogs");
  assert.equal(entries[0].status, 201);
  assert.ok(!JSON.stringify(entries).includes("do-not-store"), "request bodies are never stored");

  await srv.call("PUT", `/api/users/${student.data._id}/status`, { disabled: true }, admin.token);
  await srv.call("PUT", `/api/users/${student.data._id}/role`, { isAdmin: true }, admin.token); // refused: not Google
  entries = await log();
  assert.deepEqual(entries.slice(1).map((e) => `${e.method} ${e.path} ${e.status}`), [
    `PUT /api/users/${student.data._id}/status 200`,
    `PUT /api/users/${student.data._id}/role 400`,
  ]);
});

test("reads and refused non-admins are not logged", async () => {
  await srv.call("GET", "/api/users", undefined, admin.token);
  await srv.call("GET", "/api/admin/documents", undefined, admin.token);
  await srv.call("POST", "/api/blogs", { title: "T", content: "C" }, student.token); // 403
  await srv.call("POST", "/api/blogs", { title: "T", content: "C" }); // 401
  assert.equal((await log()).length, 0);
});

test("security: only admins can read the activity log, newest first, 100 at most", async () => {
  assert.equal((await srv.call("GET", "/api/admin/activity")).status, 401);
  assert.equal((await srv.call("GET", "/api/admin/activity", undefined, student.token)).status, 403);
  await srv.collections.adminLog.insertMany(Array.from({ length: 120 }, (_, i) => ({ at: new Date(), method: "PUT", path: `/x/${i}`, status: 200 })));
  const res = await srv.call("GET", "/api/admin/activity", undefined, admin.token);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 100);
  assert.equal(res.body.data[0].path, "/x/119");
});

test("performance: an admin change writes exactly one log entry; the log read stays under 200 ms", async (t) => {
  const inserts = t.mock.method(srv.collections.adminLog, "insertOne");
  await srv.call("PUT", `/api/users/${student.data._id}/status`, { disabled: false }, admin.token);
  assert.equal(inserts.mock.callCount(), 1);
  await srv.collections.adminLog.insertMany(Array.from({ length: 2000 }, () => ({ at: new Date(), method: "PUT", path: "/x", status: 200 })));
  const t0 = performance.now();
  assert.equal((await srv.call("GET", "/api/admin/activity", undefined, admin.token)).status, 200);
  assert.ok(performance.now() - t0 < 200, "uses the _id index, not a full sort");
});
