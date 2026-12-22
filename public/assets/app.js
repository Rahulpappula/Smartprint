const authView = document.querySelector("#auth-view");
const dashboardView = document.querySelector("#dashboard-view");
const authForm = document.querySelector("#auth-form");
const authError = document.querySelector("#auth-error");
let creatingAccount = false;
let shop;
let orders = [];
let currentFilter = "all";
let refreshTimer;
let toastTimer;

async function api(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(url, { ...options, headers, credentials: "same-origin" });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

function setAuthMode(create) {
  creatingAccount = create;
  authError.textContent = "";
  document.querySelector("#auth-title").textContent = create ? "Set up your shop" : "Welcome back";
  document.querySelector("#auth-subtitle").textContent = create
    ? "Create your owner account to get started."
    : "Sign in to manage your print queue.";
  document.querySelector("#auth-submit").innerHTML = create
    ? 'Create shop account <span aria-hidden="true">→</span>'
    : 'Sign in <span aria-hidden="true">→</span>';
  document.querySelector("#auth-switch-copy").textContent = create ? "Already have an account?" : "New to PrintFree?";
  document.querySelector("#auth-switch").textContent = create ? "Sign in" : "Create a shop account";
  document.querySelector("#password").autocomplete = create ? "new-password" : "current-password";
  document.querySelector("#password-hint").hidden = !create;
  document.querySelector("#password").minLength = create ? 10 : 1;
  ["#shop-name-field", "#address-field", "#phone-field"].forEach((selector) => {
    document.querySelector(selector).hidden = !create;
  });
  document.querySelector("#shop-name").required = create;
}

function showDashboard(currentShop) {
  shop = currentShop;
  authView.hidden = true;
  dashboardView.hidden = false;
  document.querySelector("#sidebar-shop-name").textContent = shop.name;
  document.querySelector("#qr-shop-name").textContent = shop.name;
  document.querySelector("#shop-avatar").textContent = shop.name.slice(0, 1).toUpperCase();
  document.querySelector("#profile-initial").textContent = shop.name.slice(0, 1).toUpperCase();
  document.querySelector("#today-label").textContent = new Date().toLocaleDateString(undefined, {
    weekday: "short", month: "short", day: "numeric"
  });
  const hour = new Date().getHours();
  document.querySelector("#welcome-title").textContent = `${hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"}, ${shop.name}.`;
  loadOrders();
  loadQr();
  clearInterval(refreshTimer);
  refreshTimer = setInterval(loadOrders, 20000);
}

function showAuth() {
  clearInterval(refreshTimer);
  shop = null;
  dashboardView.hidden = true;
  authView.hidden = false;
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 2600);
}

function updateStats() {
  const count = (status) => orders.filter((order) => order.status === status).length;
  const pending = count("pending");
  document.querySelector("#count-pending").textContent = String(pending);
  document.querySelector("#count-approved").textContent = String(count("approved"));
  const today = new Date().toDateString();
  document.querySelector("#count-completed").textContent = String(orders.filter((order) =>
    order.status === "completed" && new Date(order.updatedAt || order.createdAt).toDateString() === today).length);
  document.querySelector("#count-total").textContent = String(orders.length);
  document.querySelector("#nav-pending").textContent = String(pending);
  document.querySelector("#filter-all").textContent = String(orders.length);
  ["pending", "approved", "printing", "completed"].forEach((status) => {
    document.querySelector(`#filter-${status}`).textContent = String(count(status));
  });
}

function statusLabel(status) {
  return ({
    pending: "Needs review",
    approved: "Ready to print",
    printing: "Printing",
    completed: "Completed",
    rejected: "Rejected"
  })[status] || status;
}

function addAction(container, label, status, style, order) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `small-action${style ? ` ${style}` : ""}`;
  button.textContent = label;
  button.addEventListener("click", () => changeStatus(order, status));
  container.append(button);
}

function createOrderCard(order) {
  const card = document.createElement("article");
  card.className = "order-card";
  const fileIcon = document.createElement("span");
  const isPdf = order.originalName.toLowerCase().endsWith(".pdf");
  fileIcon.className = `file-icon${isPdf ? " pdf" : ""}`;
  fileIcon.textContent = isPdf ? "PDF" : "IMAGE";

  const main = document.createElement("div");
  main.className = "order-main";
  const titleRow = document.createElement("div");
  titleRow.className = "order-title-row";
  const title = document.createElement("h3");
  title.textContent = order.originalName;
  title.title = order.originalName;
  titleRow.append(title);
  const meta = document.createElement("p");
  meta.className = "order-meta";
  const color = order.printMode === "color" ? "Color" : "B&W";
  const sides = order.sides === "double" ? "Double-sided" : "Single-sided";
  meta.textContent = `${order.copies} ${order.copies === 1 ? "copy" : "copies"} · ${order.paperSize} · ${color} · ${sides} · ${formatSize(order.size)}`;
  const customer = document.createElement("p");
  customer.className = "order-customer";
  const created = new Date(order.createdAt).toLocaleString();
  customer.textContent = `${order.customerName || "Walk-in customer"}${order.customerPhone ? ` · ${order.customerPhone}` : ""} · ${created}`;
  main.append(titleRow, meta, customer);
  if (order.notes) {
    const notes = document.createElement("p");
    notes.className = "order-customer";
    notes.textContent = `Note: ${order.notes}`;
    main.append(notes);
  }

  const side = document.createElement("div");
  side.className = "order-side";
  const status = document.createElement("span");
  status.className = `status-pill status-${order.status}`;
  status.textContent = statusLabel(order.status);
  const actions = document.createElement("div");
  actions.className = "order-actions";
  if (order.status === "pending") {
    addAction(actions, "Approve", "approved", "primary", order);
    addAction(actions, "Decline", "rejected", "danger", order);
  } else if (order.status === "approved") {
    const printButton = document.createElement("button");
    printButton.type = "button";
    printButton.className = "small-action primary";
    printButton.textContent = "Print job";
    printButton.addEventListener("click", () => openPrintPreview(order));
    actions.append(printButton);
  } else if (order.status === "printing") {
    addAction(actions, "Mark complete", "completed", "primary", order);
  }
  side.append(status, actions);
  card.append(fileIcon, main, side);
  return card;
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return "";
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderOrders() {
  const list = document.querySelector("#orders-list");
  list.replaceChildren();
  const visible = currentFilter === "all" ? orders : orders.filter((order) => order.status === currentFilter);
  if (!visible.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const icon = document.createElement("span");
    icon.className = "empty-icon";
    icon.textContent = currentFilter === "all" ? "⌗" : "✓";
    const heading = document.createElement("h3");
    heading.textContent = currentFilter === "all" ? "Your print queue is ready." : `No ${statusLabel(currentFilter).toLowerCase()} requests.`;
    const message = document.createElement("p");
    message.textContent = currentFilter === "all"
      ? "Share your shop QR at the counter. Customer requests will show up here."
      : "Try another filter or check back when customers send new print requests.";
    empty.append(icon, heading, message);
    list.append(empty);
    return;
  }
  visible.forEach((order) => list.append(createOrderCard(order)));
}

async function loadOrders() {
  if (!shop) return;
  const error = document.querySelector("#orders-error");
  try {
    const result = await api(`/api/shops/${encodeURIComponent(shop.id)}/orders`);
    orders = result.orders;
    error.textContent = "";
    updateStats();
    renderOrders();
  } catch (requestError) {
    error.textContent = requestError.message;
  }
}

async function loadQr() {
  if (!shop) return;
  try {
    const result = await api(`/api/shops/${encodeURIComponent(shop.id)}/qr`);
    document.querySelector("#shop-qr").src = result.dataUrl;
    document.querySelector("#download-qr").href = result.dataUrl;
    document.querySelector("#qr-url").value = result.uploadUrl;
  } catch (error) {
    showToast(error.message);
  }
}

async function changeStatus(order, status) {
  if (status === "approved" && !window.confirm("Approve this print request and confirm the customer’s print options?")) return;
  if (status === "rejected" && !window.confirm("Decline this print request?")) return;
  try {
    await api(`/api/orders/${encodeURIComponent(order.id)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status })
    });
    await loadOrders();
    showToast(`Request ${status === "approved" ? "approved" : status === "rejected" ? "declined" : "marked complete"}.`);
  } catch (error) {
    document.querySelector("#orders-error").textContent = error.message;
  }
}

async function openPrintPreview(order) {
  const preview = window.open("", "_blank");
  if (!preview) {
    showToast("Allow pop-ups to open the print preview.");
    return;
  }
  preview.document.write("<title>Preparing print job</title><p style='font:14px sans-serif;padding:24px'>Preparing your print preview…</p>");
  try {
    await api(`/api/orders/${encodeURIComponent(order.id)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status: "printing" })
    });
    const response = await fetch(`/api/orders/${encodeURIComponent(order.id)}/file`, { credentials: "same-origin" });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Could not open the uploaded file.");
    }
    const objectUrl = URL.createObjectURL(await response.blob());
    const title = preview.document.createElement("title");
    title.textContent = `Print — ${order.originalName}`;
    const style = preview.document.createElement("style");
    style.textContent = "body{margin:0;background:#f4f5f2;font:14px Arial,sans-serif;color:#243128}.bar{height:56px;display:flex;align-items:center;justify-content:space-between;padding:0 20px;background:white;border-bottom:1px solid #ddd}.bar button{padding:9px 14px;border:0;border-radius:7px;background:#2e684b;color:white;font-weight:700;cursor:pointer}iframe{display:block;width:100%;height:calc(100vh - 57px);border:0}@media print{.bar{display:none}iframe{height:100vh}}";
    const bar = preview.document.createElement("header");
    bar.className = "bar";
    const name = preview.document.createElement("span");
    name.textContent = `${order.originalName} · ${order.copies} ${order.copies === 1 ? "copy" : "copies"} · ${order.paperSize}`;
    const printButton = preview.document.createElement("button");
    printButton.type = "button";
    printButton.textContent = "Open print dialog";
    printButton.addEventListener("click", () => preview.print());
    const frame = preview.document.createElement("iframe");
    frame.title = "Print file preview";
    frame.src = objectUrl;
    bar.append(name, printButton);
    preview.document.head.replaceChildren(title, style);
    preview.document.body.replaceChildren(bar, frame);
    preview.addEventListener("beforeunload", () => URL.revokeObjectURL(objectUrl), { once: true });
    await loadOrders();
  } catch (error) {
    preview.close();
    document.querySelector("#orders-error").textContent = error.message;
    await loadOrders();
  }
}

function showDashboardPage(view) {
  const showQr = view === "shop-qr";
  document.querySelector("#orders-view").hidden = showQr;
  document.querySelector("#qr-view").hidden = !showQr;
  document.querySelector("#page-title").textContent = showQr ? "Shop QR code" : "Print queue";
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.view === view);
  });
  if (showQr) loadQr();
  else loadOrders();
}

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  authError.textContent = "";
  const button = document.querySelector("#auth-submit");
  button.disabled = true;
  const original = button.innerHTML;
  button.textContent = creatingAccount ? "Creating your account…" : "Signing in…";
  const formData = Object.fromEntries(new FormData(authForm));
  try {
    const result = await api(creatingAccount ? "/api/auth/register" : "/api/auth/login", {
      method: "POST",
      body: JSON.stringify(formData)
    });
    authForm.reset();
    showDashboard(result.shop);
  } catch (error) {
    authError.textContent = error.message;
  } finally {
    button.disabled = false;
    button.innerHTML = original;
  }
});

document.querySelector("#auth-switch").addEventListener("click", () => setAuthMode(!creatingAccount));
document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => showDashboardPage(button.dataset.view));
});
document.querySelector("#help-show-qr").addEventListener("click", () => showDashboardPage("shop-qr"));
document.querySelector("#view-qr-primary").addEventListener("click", () => showDashboardPage("shop-qr"));
document.querySelector("#refresh-orders").addEventListener("click", loadOrders);
document.querySelector("#refresh-label").addEventListener("click", loadOrders);
document.querySelectorAll(".filter-button").forEach((button) => {
  button.addEventListener("click", () => {
    currentFilter = button.dataset.filter;
    document.querySelectorAll(".filter-button").forEach((item) => item.classList.toggle("is-active", item === button));
    renderOrders();
  });
});
document.querySelector("#copy-link").addEventListener("click", async () => {
  const input = document.querySelector("#qr-url");
  try {
    await navigator.clipboard.writeText(input.value);
  } catch {
    input.select();
    document.execCommand("copy");
  }
  document.querySelector("#copy-feedback").textContent = "Link copied. Share it with your customers.";
});
document.querySelector("#sign-out").addEventListener("click", async () => {
  try {
    await api("/api/auth/logout", { method: "POST" });
    showAuth();
  } catch (error) {
    showToast(error.message);
  }
});

setAuthMode(false);
api("/api/auth/me")
  .then((result) => result.shop ? showDashboard(result.shop) : showAuth())
  .catch(() => showAuth());
