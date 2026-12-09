// Unit tests for the signed upload path, with fetch faked: no server, no Cloudinary.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { signedUpload, uploadPrivateDocument } from "./cloudinary.js";

let calls, replies;
beforeEach(() => {
  calls = [];
  replies = [];
  globalThis.localStorage = { getItem: () => "tok" };
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    const [status, body] = replies.shift();
    return new Response(JSON.stringify(body), { status });
  };
});
const file = new Blob(["%PDF-1.4"], { type: "application/pdf" });
const SIG = { cloudName: "c1", apiKey: "k1", signature: "sig1", params: { public_id: "documents/u/f", timestamp: 7, type: "authenticated" } };

test("sends exactly the server's signed fields to Cloudinary, never a preset", async () => {
  replies.push([200, SIG], [200, { secure_url: "https://res.cloudinary.com/c1/raw/authenticated/v7/documents/u/f" }]);
  const url = await signedUpload(file, "raw", "/documents/upload-signature");
  assert.equal(url, "https://res.cloudinary.com/c1/raw/authenticated/v7/documents/u/f");
  assert.match(calls[0].url, /\/api\/documents\/upload-signature$/);
  assert.equal(calls[0].init.headers.Authorization, "Bearer tok");
  assert.equal(calls[1].url, "https://api.cloudinary.com/v1_1/c1/raw/upload");
  const form = calls[1].init.body;
  assert.deepEqual([...form.keys()].sort(), ["api_key", "file", "public_id", "signature", "timestamp", "type"]);
  assert.equal(form.get("type"), "authenticated");
  assert.equal(form.get("signature"), "sig1");
});

test("no Cloudinary key (503) or an older server (404): falls back to the open preset", async () => {
  replies.push([503, { success: false }]);
  assert.equal(await signedUpload(file, "raw", "/documents/upload-signature"), null);
  replies.push([404, { success: false }]);
  assert.equal(await signedUpload(file, "image", "/admin/upload-signature"), null);
  replies.push([503, { success: false }]);
  // The preset upload needs the Vite settings, absent here: proves the fallback ran.
  await assert.rejects(uploadPrivateDocument(file), /cloud name is not configured/);
  assert.equal(calls.length, 3, "nothing sent to Cloudinary");
});

test("errors from our server or Cloudinary reach the page", async () => {
  replies.push([401, { message: "Invalid token" }]);
  await assert.rejects(signedUpload(file, "raw", "/documents/upload-signature"), /Invalid token/);
  replies.push([200, SIG], [400, { error: { message: "Invalid Signature" } }]);
  await assert.rejects(signedUpload(file, "raw", "/documents/upload-signature"), /Invalid Signature/);
  replies.push([200, SIG], [200, {}]);
  await assert.rejects(signedUpload(file, "raw", "/documents/upload-signature"), /Upload failed/);
});
