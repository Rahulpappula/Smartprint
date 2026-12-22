const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");

let server;
let baseUrl;
let temporaryDirectory;
let shopId;
let cookie;

before(async () => {
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "printfree-test-"));
  process.env.PORT = "0";
  process.env.PRINTF_DATA_DIR = path.join(temporaryDirectory, "data");
  process.env.PRINTF_UPLOAD_DIR = path.join(temporaryDirectory, "uploads");
  const application = require("../server");
  server = await application.start();
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
  if (temporaryDirectory) await fs.rm(temporaryDirectory, { recursive: true, force: true });
});

async function json(url, options = {}) {
  const response = await fetch(`${baseUrl}${url}`, options);
  return { response, data: await response.json().catch(() => ({})) };
}

test("shop owners can register, sign in, and get a private QR and order queue", async () => {
  const health = await json("/api/health");
  assert.equal(health.response.status, 200);
  assert.equal(health.data.status, "ok");

  const anonymousSession = await json("/api/auth/me");
  assert.equal(anonymousSession.response.status, 200);
  assert.equal(anonymousSession.data.shop, null);

  const registration = await json("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      shopName: "Corner Prints",
      email: "OWNER@example.com",
      password: "a-secure-shop-password",
      address: "12 Main Street"
    })
  });
  assert.equal(registration.response.status, 201);
  shopId = registration.data.shop.id;
  cookie = registration.response.headers.get("set-cookie").split(";")[0];
  assert.equal(registration.data.shop.email, "owner@example.com");
  assert.equal(registration.data.shop.passwordHash, undefined);

  const duplicate = await json("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      shopName: "Another Prints",
      email: "owner@example.com",
      password: "a-secure-shop-password"
    })
  });
  assert.equal(duplicate.response.status, 409);

  const unauthenticatedQr = await json(`/api/shops/${shopId}/qr`);
  assert.equal(unauthenticatedQr.response.status, 401);

  const qr = await json(`/api/shops/${shopId}/qr`, { headers: { Cookie: cookie } });
  assert.equal(qr.response.status, 200);
  assert.match(qr.data.uploadUrl, new RegExp(`/upload\\.html\\?shop=${shopId}`));
  assert.match(qr.data.dataUrl, /^data:image\/png;base64,/);

  const login = await json("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "owner@example.com", password: "a-secure-shop-password" })
  });
  assert.equal(login.response.status, 200);
  const invalidLogin = await json("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "owner@example.com", password: "wrong-password" })
  });
  assert.equal(invalidLogin.response.status, 401);
});

test("customers can submit a valid PDF and the owner can progress its print status", async () => {
  const form = new FormData();
  form.append("shopId", shopId);
  form.append("customerName", "Sam");
  form.append("copies", "2");
  form.append("paperSize", "A4");
  form.append("printMode", "color");
  form.append("sides", "double");
  form.append("notes", "Staple on the top left");
  form.append("file", new Blob([Buffer.from("%PDF-1.4\n")], { type: "application/pdf" }), "assignment.pdf");
  const submitted = await json("/api/orders", { method: "POST", body: form });
  assert.equal(submitted.response.status, 201);

  const noCookieQueue = await json(`/api/shops/${shopId}/orders`);
  assert.equal(noCookieQueue.response.status, 401);
  const queue = await json(`/api/shops/${shopId}/orders`, { headers: { Cookie: cookie } });
  assert.equal(queue.response.status, 200);
  assert.equal(queue.data.orders.length, 1);
  const order = queue.data.orders[0];
  assert.equal(order.customerName, "Sam");
  assert.equal(order.notes, "Staple on the top left");
  assert.equal(order.status, "pending");

  const approved = await json(`/api/orders/${order.id}/status`, {
    method: "PATCH",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "approved" })
  });
  assert.equal(approved.response.status, 200);
  const printing = await json(`/api/orders/${order.id}/status`, {
    method: "PATCH",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "printing" })
  });
  assert.equal(printing.data.order.status, "printing");
  const file = await fetch(`${baseUrl}/api/orders/${order.id}/file`, { headers: { Cookie: cookie } });
  assert.equal(file.status, 200);
  assert.equal(await file.text(), "%PDF-1.4\n");

  const complete = await json(`/api/orders/${order.id}/status`, {
    method: "PATCH",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "completed" })
  });
  assert.equal(complete.data.order.status, "completed");
  const invalidTransition = await json(`/api/orders/${order.id}/status`, {
    method: "PATCH",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "pending" })
  });
  assert.equal(invalidTransition.response.status, 409);
});

test("uploads reject a file whose content does not match its extension", async () => {
  const form = new FormData();
  form.append("shopId", shopId);
  form.append("copies", "1");
  form.append("paperSize", "A4");
  form.append("printMode", "black-and-white");
  form.append("sides", "single");
  form.append("file", new Blob([crypto.randomBytes(16)], { type: "application/pdf" }), "fake.pdf");
  const result = await json("/api/orders", { method: "POST", body: form });
  assert.equal(result.response.status, 400);
});
