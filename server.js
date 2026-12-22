const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const express = require("express");
const helmet = require("helmet");
const multer = require("multer");
const QRCode = require("qrcode");
const { getState, initialize, updateState } = require("./store");

const app = express();
const server = http.createServer(app);
const uploadDirectory = process.env.PRINTF_UPLOAD_DIR
  ? path.resolve(process.env.PRINTF_UPLOAD_DIR)
  : path.join(__dirname, "uploads");
const maxFileSize = 25 * 1024 * 1024;
const allowedTypes = new Map([
  [".pdf", "application/pdf"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"]
]);

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDirectory,
    filename: (req, file, callback) => {
      callback(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`);
    }
  }),
  limits: { fileSize: maxFileSize, files: 1 },
  fileFilter: (req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    if (allowedTypes.get(extension) !== file.mimetype) {
      const error = new Error("Choose a PDF, JPG, or PNG file.");
      error.code = "UNSUPPORTED_FILE_TYPE";
      callback(error);
      return;
    }
    callback(null, true);
  }
});

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      "default-src": ["'self'"],
      "img-src": ["'self'", "data:", "blob:"],
      "frame-src": ["'self'", "blob:"],
      "style-src": ["'self'"],
      "script-src": ["'self'"]
    }
  }
}));
app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (req, res) => res.status(200).json({ status: "ok" }));

function publicShop(shop) {
  return {
    id: shop.id,
    name: shop.name,
    address: shop.address,
    phone: shop.phone,
    email: shop.email,
    createdAt: shop.createdAt
  };
}

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function createPasswordHash(password, salt = crypto.randomBytes(16).toString("hex")) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, derivedKey) => {
      if (error) return reject(error);
      resolve(`${salt}:${derivedKey.toString("hex")}`);
    });
  });
}

async function passwordMatches(password, savedHash) {
  const [salt, savedKeyHex] = savedHash.split(":");
  if (!salt || !savedKeyHex) return false;
  const candidate = await createPasswordHash(password, salt);
  const savedKey = Buffer.from(savedKeyHex, "hex");
  const candidateKey = Buffer.from(candidate.split(":")[1], "hex");
  return savedKey.length === candidateKey.length && crypto.timingSafeEqual(savedKey, candidateKey);
}

function getCookie(req, name) {
  const cookieHeader = req.get("cookie") || "";
  const entry = cookieHeader.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return entry ? entry.slice(name.length + 1) : "";
}

async function issueSession(shop) {
  const token = crypto.randomBytes(32).toString("base64url");
  const session = {
    tokenHash: hash(token),
    shopId: shop.id,
    expiresAt: Date.now() + 14 * 24 * 60 * 60 * 1000
  };
  await updateState((state) => {
    state.sessions = state.sessions.filter((item) => item.expiresAt > Date.now());
    state.sessions.push(session);
    return session;
  });
  return token;
}

function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `printfree_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1209600${secure}`);
}

function requireOwner(req, res, next) {
  const token = getCookie(req, "printfree_session");
  const session = getState().sessions.find((item) => item.tokenHash === hash(token) && item.expiresAt > Date.now());
  const shop = session && getState().shops.find((item) => item.id === session.shopId);
  if (!shop) return res.status(401).json({ error: "Please sign in to your shop account." });
  if (req.params.shopId && shop.id !== req.params.shopId) {
    return res.status(403).json({ error: "You can only manage your own shop." });
  }
  req.shop = shop;
  req.sessionHash = session.tokenHash;
  return next();
}

function validateFileSignature(file) {
  const bytes = file.buffer;
  const extension = path.extname(file.originalname).toLowerCase();
  if (extension === ".pdf") return bytes.subarray(0, 5).toString("ascii") === "%PDF-";
  if (extension === ".png") return bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  return (extension === ".jpg" || extension === ".jpeg")
    && bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

app.post("/api/auth/register", async (req, res) => {
  const name = typeof req.body.shopName === "string" ? req.body.shopName.trim() : "";
  const address = typeof req.body.address === "string" ? req.body.address.trim() : "";
  const phone = typeof req.body.phone === "string" ? req.body.phone.trim() : "";
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: "Shop name must be 2–80 characters." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) return res.status(400).json({ error: "Enter a valid email address." });
  if (password.length < 10 || password.length > 200) return res.status(400).json({ error: "Password must be at least 10 characters." });
  if (address.length > 160 || phone.length > 32) return res.status(400).json({ error: "Address or phone number is too long." });
  if (getState().shops.some((shop) => shop.email === email)) return res.status(409).json({ error: "An account with this email already exists." });

  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "shop";
  const shop = {
    id: `${slug}-${crypto.randomBytes(4).toString("hex")}`,
    name,
    address,
    phone,
    email,
    passwordHash: await createPasswordHash(password),
    createdAt: new Date().toISOString()
  };
  await updateState((state) => {
    if (state.shops.some((item) => item.email === email)) return false;
    state.shops.push(shop);
    return true;
  }).then((created) => {
    if (!created) throw Object.assign(new Error("An account with this email already exists."), { status: 409 });
  });
  setSessionCookie(res, await issueSession(shop));
  return res.status(201).json({ shop: publicShop(shop) });
});

app.post("/api/auth/login", async (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  const shop = getState().shops.find((item) => item.email === email);
  if (!shop || !(await passwordMatches(password, shop.passwordHash))) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  setSessionCookie(res, await issueSession(shop));
  return res.json({ shop: publicShop(shop) });
});

app.post("/api/auth/logout", requireOwner, async (req, res) => {
  await updateState((state) => {
    state.sessions = state.sessions.filter((item) => item.tokenHash !== req.sessionHash);
  });
  res.setHeader("Set-Cookie", "printfree_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
  return res.status(204).end();
});

app.get("/api/auth/me", (req, res) => {
  const token = getCookie(req, "printfree_session");
  const session = getState().sessions.find((item) => item.tokenHash === hash(token) && item.expiresAt > Date.now());
  const shop = session && getState().shops.find((item) => item.id === session.shopId);
  return res.json({ shop: shop ? publicShop(shop) : null });
});

app.get("/api/shops/:shopId", (req, res) => {
  const shop = getState().shops.find((item) => item.id === req.params.shopId);
  if (!shop) return res.status(404).json({ error: "Print shop not found." });
  return res.json({ shop: publicShop(shop) });
});

app.get("/api/shops/:shopId/qr", requireOwner, async (req, res) => {
  const baseUrl = (process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
  const uploadUrl = `${baseUrl}/upload.html?shop=${encodeURIComponent(req.shop.id)}`;
  const dataUrl = await QRCode.toDataURL(uploadUrl, { errorCorrectionLevel: "M", margin: 2, width: 360 });
  return res.json({ uploadUrl, dataUrl });
});

app.get("/api/shops/:shopId/orders", requireOwner, (req, res) => {
  const orders = getState().orders
    .filter((order) => order.shopId === req.shop.id)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  return res.json({ orders });
});

app.post("/api/orders", upload.single("file"), async (req, res) => {
  const cleanup = async () => {
    if (!req.file) return;
    try { await fs.unlink(req.file.path); } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  };
  if (!req.file) return res.status(400).json({ error: "Choose a PDF, JPG, or PNG file." });
  const shopId = typeof req.body.shopId === "string" ? req.body.shopId.trim() : "";
  const shop = getState().shops.find((item) => item.id === shopId);
  if (!shop) {
    await cleanup();
    return res.status(404).json({ error: "This print shop could not be found. Scan its QR code again." });
  }
  const customerName = typeof req.body.customerName === "string" ? req.body.customerName.trim() : "";
  const customerPhone = typeof req.body.customerPhone === "string" ? req.body.customerPhone.trim() : "";
  const notes = typeof req.body.notes === "string" ? req.body.notes.trim() : "";
  const copies = Number.parseInt(req.body.copies, 10);
  const paperSize = req.body.paperSize;
  const printMode = req.body.printMode;
  const sides = req.body.sides;
  const allowedPaper = ["A4", "A3", "Letter"];
  if (customerName.length > 80 || customerPhone.length > 32 || notes.length > 500) {
    await cleanup();
    return res.status(400).json({ error: "Customer details or print notes are too long." });
  }
  if (!Number.isInteger(copies) || copies < 1 || copies > 100) {
    await cleanup();
    return res.status(400).json({ error: "Copies must be between 1 and 100." });
  }
  if (!allowedPaper.includes(paperSize) || !["color", "black-and-white"].includes(printMode) || !["single", "double"].includes(sides)) {
    await cleanup();
    return res.status(400).json({ error: "Choose valid print options." });
  }
  const handle = await fs.open(req.file.path, "r");
  const bytes = Buffer.alloc(8);
  try {
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    req.file.buffer = bytes.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
  if (!validateFileSignature(req.file)) {
    await cleanup();
    return res.status(400).json({ error: "The file contents do not match the selected file type." });
  }

  const order = {
    id: crypto.randomUUID(),
    shopId,
    customerName,
    customerPhone,
    notes,
    originalName: path.basename(req.file.originalname).slice(0, 160),
    storedName: req.file.filename,
    size: req.file.size,
    copies,
    paperSize,
    printMode,
    sides,
    status: "pending",
    createdAt: new Date().toISOString()
  };
  try {
    await updateState((state) => {
      state.orders.push(order);
      return order;
    });
  } catch (error) {
    await cleanup();
    throw error;
  }
  return res.status(201).json({ order: { id: order.id, status: order.status } });
});

app.patch("/api/orders/:orderId/status", requireOwner, async (req, res) => {
  const current = getState().orders.find((item) => item.id === req.params.orderId && item.shopId === req.shop.id);
  if (!current) return res.status(404).json({ error: "Print request not found." });
  const transitions = {
    pending: ["approved", "rejected"],
    approved: ["printing"],
    printing: ["completed"],
    completed: [],
    rejected: []
  };
  const nextStatus = req.body.status;
  if (!transitions[current.status]?.includes(nextStatus)) {
    return res.status(409).json({ error: "That print request status change is not allowed." });
  }
  const order = await updateState((state) => {
    const item = state.orders.find((candidate) => candidate.id === current.id);
    item.status = nextStatus;
    item.updatedAt = new Date().toISOString();
    return item;
  });
  return res.json({ order });
});

app.get("/api/orders/:orderId/file", requireOwner, (req, res) => {
  const order = getState().orders.find((item) => item.id === req.params.orderId && item.shopId === req.shop.id);
  if (!order) return res.status(404).json({ error: "Print request not found." });
  if (order.status === "rejected") return res.status(409).json({ error: "This print request was rejected." });
  const filePath = path.join(uploadDirectory, order.storedName);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Disposition", "inline");
  return res.sendFile(filePath, (error) => {
    if (error && !res.headersSent) res.status(error.statusCode || 500).json({ error: "Could not open the uploaded file." });
  });
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "Files must be 25 MB or smaller." });
  }
  if (error.code === "UNSUPPORTED_FILE_TYPE") return res.status(400).json({ error: error.message });
  if (error.status === 409) return res.status(409).json({ error: error.message });
  console.error(error);
  return res.status(500).json({ error: "The request could not be completed." });
});

const port = Number(process.env.PORT || 5000);
async function start() {
  await fs.mkdir(uploadDirectory, { recursive: true });
  await initialize();
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => {
      server.off("error", reject);
      console.log(`PrintFree running at http://localhost:${server.address().port}`);
      resolve(server);
    });
  });
}

if (require.main === module) {
  start().catch((error) => {
    console.error("Could not start PrintFree:", error);
    process.exitCode = 1;
  });
}

module.exports = { app, server, start };
