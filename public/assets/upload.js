const params = new URLSearchParams(window.location.search);
const shopId = params.get("shop");
const form = document.querySelector("#upload-form");
const fileInput = document.querySelector("#print-file");
const errorElement = document.querySelector("#upload-error");

function showError(message) {
  errorElement.textContent = message;
}

function escapeText(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

async function loadShop() {
  if (!shopId) {
    showError("This upload link is missing the shop code. Scan the shop's QR code again.");
    form.querySelector("button[type=submit]").disabled = true;
    return;
  }
  try {
    const response = await fetch(`/api/shops/${encodeURIComponent(shopId)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not find this print shop.");
    document.querySelector("#upload-title").innerHTML = `Send a file to <span>${escapeText(data.shop.name)}</span>.`;
    document.querySelector("#upload-shop-note").textContent = data.shop.address
      ? `${data.shop.address}. Choose a file and print options; the shop will review your request before printing.`
      : "Choose a file and print options. The shop will review your request before printing.";
  } catch (error) {
    showError(error.message);
    form.querySelector("button[type=submit]").disabled = true;
  }
}

fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  document.querySelector("#file-name").textContent = file ? file.name : "Choose a file to print";
  showError("");
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  showError("");
  const button = form.querySelector("button[type=submit]");
  const original = button.innerHTML;
  button.disabled = true;
  button.textContent = "Sending your file…";
  const formData = new FormData(form);
  formData.append("shopId", shopId);
  try {
    const response = await fetch("/api/orders", { method: "POST", body: formData });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not send your print request.");
    document.querySelector("#order-reference").textContent = data.order.id.slice(0, 8).toUpperCase();
    form.hidden = true;
    document.querySelector("#upload-success").hidden = false;
  } catch (error) {
    showError(error.message);
  } finally {
    button.disabled = false;
    button.innerHTML = original;
  }
});

loadShop();
