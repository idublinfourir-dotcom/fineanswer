// Malformed requests get 400, not a 500 from a crash. Real server, throwaway mongod.
const { test, before, after, mock } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const { startTestServer } = require("./testServer");

let srv;
before(async () => {
  srv = await startTestServer(mock);
});
after(() => srv?.stop());

test("security: non-text input is refused with 400 on every public form", async () => {
  const student = (await srv.call("POST", "/api/users", { name: "S", email: "s@example.com", password: "secret123" })).body;
  await srv.collections.users.insertOne({ name: "A", email: "a@example.com", authProvider: "email", isAdmin: true, password: await bcrypt.hash("adminpass1", 4) });
  const admin = (await srv.call("POST", "/api/auth/login", { email: "a@example.com", password: "adminpass1" })).body.token;
  const job = await srv.collections.career.insertOne({ title: "J" });

  const cases = {
    "sign-up numeric password": ["POST", "/api/users", { name: "n", email: "n@example.com", password: 123456 }],
    "sign-up list email": ["POST", "/api/users", { name: "n", email: ["n@example.com"], password: "secret123" }],
    "sign-up object name": ["POST", "/api/users", { name: { a: 1 }, email: "o@example.com", password: "secret123" }],
    "reset list password": ["POST", "/api/auth/reset-password", { email: "s@example.com", otp: "123456", newPassword: [1, 2, 3, 4, 5, 6] }],
    "reset object otp": ["POST", "/api/auth/reset-password", { email: "s@example.com", otp: { a: 1 }, newPassword: "secret456" }],
    "job apply numeric documents": ["POST", `/api/jobs/${job.insertedId}/apply`, { documents: 5 }, student.token],
    "feedback number": ["PUT", "/api/admin/documents/feedback", { userId: student.data._id, status: "approved", feedback: 5 }, admin],
    "course search repeated level": ["GET", "/api/programs/search?level=a&level=b"],
  };
  for (const [name, [method, url, body, token]] of Object.entries(cases)) {
    assert.equal((await srv.call(method, url, body, token)).status, 400, name);
  }
  assert.equal(await srv.collections.users.countDocuments(), 2, "no account was created");
  assert.equal((await srv.collections.users.findOne({ email: "s@example.com" })).resetOtpAttempts, undefined, "no reset guess was counted");
});

test("normal input still works", async () => {
  const job = await srv.collections.career.insertOne({ title: "J2" });
  const s = (await srv.call("POST", "/api/users", { name: "T", email: "t@example.com", password: "secret123" })).body;
  assert.equal((await srv.call("POST", `/api/jobs/${job.insertedId}/apply`, { documents: "https://example.com/cv", notes: "hi" }, s.token)).status, 201);
  assert.equal((await srv.call("POST", `/api/jobs/${job.insertedId}/apply`, {}, s.token)).status, 201);
});
