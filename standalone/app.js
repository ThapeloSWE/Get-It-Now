"use strict";

const stores = [
  {
    id: "jane-furse-kota",
    name: "Jane Furse Kota House",
    category: "kotas",
    categoryLabel: "Kotas & takeaways",
    image: "resources/category-kotas.jpg",
    district: "Jane Furse",
    eta: "20–35 min",
    items: [{ id: "classic-kota", name: "Classic loaded kota", price: 4500 }, { id: "chips", name: "Large slap chips", price: 2800 }],
  },
  {
    id: "mampuru-grocer",
    name: "Mampuru Fresh Grocer",
    category: "spaza",
    categoryLabel: "Groceries & spaza",
    image: "resources/category-groceries.jpg",
    district: "Jane Furse",
    eta: "25–40 min",
    items: [{ id: "meal-meal", name: "Maize meal 5 kg", price: 8999 }, { id: "daily-basket", name: "Daily essentials basket", price: 12500 }],
  },
  {
    id: "sek-hardware",
    name: "Sekhukhune Hardware",
    category: "hardware",
    categoryLabel: "Hardware",
    image: "resources/category-hardware.jpg",
    district: "Jane Furse",
    eta: "30–50 min",
    items: [{ id: "cement", name: "Cement 50 kg", price: 10900 }, { id: "tool-kit", name: "Home tool kit", price: 24900 }],
  },
  {
    id: "family-pharmacy",
    name: "Family Care Pharmacy",
    category: "pharmacy",
    categoryLabel: "Pharmacy",
    image: "resources/category-pharmacy.jpg",
    district: "Jane Furse",
    eta: "20–35 min",
    items: [{ id: "first-aid", name: "Family first-aid kit", price: 11900 }, { id: "vitamins", name: "Daily vitamins", price: 8900 }],
  },
  {
    id: "local-bottle-store",
    name: "Local Bottle Store",
    category: "alcohol",
    categoryLabel: "Liquor & beverages",
    image: "resources/categories/alcohol.jpg",
    district: "Groblersdal",
    eta: "25–45 min",
    items: [{ id: "cooldrink-pack", name: "Cold drink multipack", price: 7999 }, { id: "water-case", name: "Still water case", price: 6500 }],
  },
  {
    id: "mabopane-butcher",
    name: "Neighbourhood Butchery",
    category: "braai_meat",
    categoryLabel: "Butchery & braai",
    image: "resources/categories/braai_meat.jpg",
    district: "Jane Furse",
    eta: "30–45 min",
    items: [{ id: "braai-pack", name: "Family braai pack", price: 18900 }, { id: "charcoal", name: "Charcoal 5 kg", price: 6500 }],
  },
  {
    id: "livestock-market",
    name: "Sekhukhune Poultry Market",
    category: "livestock",
    categoryLabel: "Livestock",
    image: "resources/categories/livestock.jpg",
    district: "Jane Furse",
    eta: "By arrangement",
    items: [{ id: "farm-eggs", name: "Farm eggs tray", price: 7500 }],
  },
  {
    id: "local-salon",
    name: "Local Salon & Grooming",
    category: "salons",
    categoryLabel: "Salons & grooming",
    image: "resources/categories/salons.jpg",
    district: "Jane Furse",
    eta: "Appointment",
    items: [{ id: "haircut", name: "Classic haircut", price: 12000 }],
  },
];

const categoryTitles = {
  kotas: "Kotas & takeaways",
  spaza: "Groceries & spaza",
  hardware: "Hardware",
  pharmacy: "Pharmacy",
  alcohol: "Liquor & beverages",
  livestock: "Livestock",
  braai_meat: "Butchery & braai",
  salons: "Salons & grooming",
};
const categoryImages = {
  kotas: "resources/category-kotas.jpg",
  spaza: "resources/category-groceries.jpg",
  hardware: "resources/category-hardware.jpg",
  pharmacy: "resources/category-pharmacy.jpg",
  alcohol: "resources/categories/alcohol.jpg",
  livestock: "resources/categories/livestock.jpg",
  braai_meat: "resources/categories/braai_meat.jpg",
  salons: "resources/categories/salons.jpg",
};

const storeGrid = document.querySelector("#store-grid");
const searchInput = document.querySelector("#site-search");
const categoryCover = document.querySelector("#category-cover");
const cartDrawer = document.querySelector("#cart-drawer");
const drawerBackdrop = document.querySelector("#drawer-backdrop");
const cartLines = document.querySelector("#cart-lines");
const toast = document.querySelector("#toast");
let activeCategory = "";
let toastTimer;
let cart = loadCart();

function loadCart() {
  try {
    const saved = JSON.parse(localStorage.getItem("get-it-standalone-cart") || "[]");
    if (!Array.isArray(saved)) return [];
    return saved.filter((line) => line && typeof line.id === "string" && Number.isInteger(line.quantity)
      && line.quantity > 0 && stores.some((store) => store.items.some((item) => item.id === line.id)));
  } catch (error) {
    console.warn("Saved preview cart could not be read.", error);
    return [];
  }
}

function saveCart() {
  try {
    localStorage.setItem("get-it-standalone-cart", JSON.stringify(cart));
  } catch (error) {
    console.warn("Preview cart could not be saved in this browser.", error);
    showToast("Your browser could not save this preview cart.");
  }
}

function money(amountMinor) {
  return `R${(amountMinor / 100).toFixed(2)}`;
}

function renderStores() {
  const search = searchInput.value.trim().toLocaleLowerCase();
  const town = document.querySelector("#town-select").value;
  document.querySelector("#stores-town").textContent = town;
  document.querySelector("#hero-town").textContent = town;
  const matchingStores = stores.filter((store) => {
    const categoryMatches = !activeCategory || store.category === activeCategory;
    const searchMatches = !search || `${store.name} ${store.categoryLabel} ${store.district} ${store.items.map((item) => item.name).join(" ")}`
      .toLocaleLowerCase().includes(search);
    return categoryMatches && searchMatches;
  });

  storeGrid.replaceChildren();
  document.querySelector("#empty-state").hidden = matchingStores.length !== 0;
  for (const store of matchingStores) {
    const article = document.createElement("article");
    article.className = "store-card";
    const cover = document.createElement("div");
    cover.className = "store-card-cover";
    cover.style.backgroundImage = `url("${store.image}")`;
    const status = document.createElement("span");
    status.className = "store-status";
    status.textContent = store.eta;
    const title = document.createElement("div");
    title.className = "store-card-title";
    const heading = document.createElement("h3");
    heading.textContent = store.name;
    const details = document.createElement("p");
    details.textContent = `${store.categoryLabel} · ${store.district}`;
    title.append(heading, details);
    cover.append(status, title);
    const itemList = document.createElement("div");
    itemList.className = "store-items";

    for (const item of store.items) {
      const row = document.createElement("div");
      row.className = "store-item";
      const name = document.createElement("span");
      name.className = "store-item-name";
      name.textContent = item.name;
      const price = document.createElement("span");
      price.className = "store-item-price";
      price.textContent = money(item.price);
      const add = document.createElement("button");
      add.className = "add-button";
      add.type = "button";
      add.textContent = "+";
      add.setAttribute("aria-label", `Add ${item.name} to cart`);
      add.addEventListener("click", () => addToCart(item, store));
      row.append(name, price, add);
      itemList.append(row);
    }
    article.append(cover, itemList);
    storeGrid.append(article);
  }
}

function setCategory(category) {
  activeCategory = category;
  document.querySelectorAll("[data-category]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.category === category));
  });
  if (category && categoryTitles[category]) {
    document.querySelector("#category-cover-title").textContent = categoryTitles[category];
    categoryCover.style.backgroundImage = `linear-gradient(90deg,rgba(9,9,11,.88),rgba(9,9,11,.24)),url("${categoryImages[category]}")`;
    categoryCover.hidden = false;
    document.querySelector("#stores-title").scrollIntoView({ behavior: "smooth", block: "start" });
  } else {
    categoryCover.hidden = true;
    categoryCover.style.backgroundImage = "";
  }
  renderStores();
}

function addToCart(item, store) {
  const line = cart.find((entry) => entry.id === item.id);
  if (line) line.quantity = Math.min(line.quantity + 1, 99);
  else cart.push({ id: item.id, quantity: 1, storeId: store.id });
  saveCart();
  renderCart();
  showToast(`${item.name} added to your cart.`);
}

function changeQuantity(itemId, amount) {
  const line = cart.find((entry) => entry.id === itemId);
  if (!line) return;
  line.quantity += amount;
  if (line.quantity < 1) cart = cart.filter((entry) => entry.id !== itemId);
  if (line.quantity > 99) line.quantity = 99;
  saveCart();
  renderCart();
}

function renderCart() {
  const count = cart.reduce((total, line) => total + line.quantity, 0);
  const subtotal = cart.reduce((total, line) => {
    const item = stores.flatMap((store) => store.items).find((candidate) => candidate.id === line.id);
    return total + (item ? item.price * line.quantity : 0);
  }, 0);
  document.querySelector("#cart-count").textContent = String(count);
  document.querySelector("#cart-subtotal").textContent = money(subtotal);
  document.querySelector("#cart-total").textContent = money(subtotal);
  cartLines.replaceChildren();

  if (cart.length === 0) {
    const empty = document.createElement("p");
    empty.className = "cart-empty";
    empty.textContent = "Your cart is empty. Add something local to get started.";
    cartLines.append(empty);
    return;
  }

  for (const line of cart) {
    const item = stores.flatMap((store) => store.items).find((candidate) => candidate.id === line.id);
    if (!item) continue;
    const row = document.createElement("div");
    row.className = "cart-line";
    const name = document.createElement("strong");
    name.textContent = item.name;
    const price = document.createElement("span");
    price.textContent = money(item.price * line.quantity);
    const controls = document.createElement("div");
    controls.className = "quantity-controls";
    const minus = document.createElement("button");
    minus.type = "button";
    minus.textContent = "−";
    minus.setAttribute("aria-label", `Remove one ${item.name}`);
    minus.addEventListener("click", () => changeQuantity(item.id, -1));
    const quantity = document.createElement("span");
    quantity.textContent = String(line.quantity);
    const plus = document.createElement("button");
    plus.type = "button";
    plus.textContent = "+";
    plus.setAttribute("aria-label", `Add one ${item.name}`);
    plus.addEventListener("click", () => changeQuantity(item.id, 1));
    controls.append(minus, quantity, plus);
    row.append(name, price, controls);
    cartLines.append(row);
  }
}

function setCartOpen(open) {
  cartDrawer.classList.toggle("is-open", open);
  cartDrawer.setAttribute("aria-hidden", String(!open));
  drawerBackdrop.hidden = !open;
  document.body.classList.toggle("cart-open", open);
  if (open) document.querySelector("#close-cart").focus();
  else document.querySelector("[data-open-cart]").focus();
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("is-visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 2400);
}

document.querySelector("#theme-button").addEventListener("click", (event) => {
  const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = nextTheme;
  const button = event.currentTarget;
  button.textContent = nextTheme === "dark" ? "☼" : "☾";
  button.setAttribute("aria-label", nextTheme === "dark" ? "Switch to light mode" : "Switch to dark mode");
  try {
    localStorage.setItem("get-it-theme", nextTheme);
  } catch (error) {
    console.warn("Theme preference could not be saved.", error);
  }
});

document.querySelector("#town-select").addEventListener("change", (event) => {
  try {
    localStorage.setItem("get-it-town", event.currentTarget.value);
  } catch (error) {
    console.warn("Town preference could not be saved.", error);
  }
  renderStores();
});

document.querySelector("#search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  renderStores();
  document.querySelector("#stores").scrollIntoView({ behavior: "smooth" });
});
searchInput.addEventListener("input", renderStores);
document.querySelectorAll("[data-category]").forEach((button) => {
  button.addEventListener("click", () => setCategory(button.dataset.category || ""));
});
document.querySelector("#clear-category").addEventListener("click", () => setCategory(""));
document.querySelector("[data-open-cart]").addEventListener("click", () => setCartOpen(true));
document.querySelector("#close-cart").addEventListener("click", () => setCartOpen(false));
drawerBackdrop.addEventListener("click", () => setCartOpen(false));
document.querySelector("#buy-for-someone").addEventListener("change", (event) => {
  document.querySelector("#recipient-fields").hidden = !event.currentTarget.checked;
});
document.querySelector("#checkout-button").addEventListener("click", () => {
  if (cart.length === 0) {
    showToast("Add an item before continuing.");
    return;
  }
  if (document.querySelector("#buy-for-someone").checked
    && (!document.querySelector("#recipient-name").value.trim() || !document.querySelector("#recipient-phone").value.trim())) {
    showToast("Enter the recipient's name and phone number.");
    document.querySelector("#recipient-name").focus();
    return;
  }
  showToast("Checkout is a preview here. Open Get It Now to place a live order.");
});
document.querySelector("#menu-button").addEventListener("click", (event) => {
  const menu = document.querySelector("#mobile-menu");
  menu.hidden = !menu.hidden;
  event.currentTarget.setAttribute("aria-expanded", String(!menu.hidden));
  event.currentTarget.setAttribute("aria-label", menu.hidden ? "Open navigation" : "Close navigation");
});
document.querySelectorAll("#mobile-menu a").forEach((link) => {
  link.addEventListener("click", () => {
    document.querySelector("#mobile-menu").hidden = true;
    document.querySelector("#menu-button").setAttribute("aria-expanded", "false");
  });
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && cartDrawer.classList.contains("is-open")) setCartOpen(false);
  if (event.key === "Escape") {
    document.querySelector("#mobile-menu").hidden = true;
    document.querySelector("#menu-button").setAttribute("aria-expanded", "false");
  }
});

try {
  const savedTown = localStorage.getItem("get-it-town");
  if (savedTown && Array.from(document.querySelector("#town-select").options).some((option) => option.value === savedTown)) {
    document.querySelector("#town-select").value = savedTown;
  }
} catch (error) {
  console.warn("Saved town preference could not be read.", error);
}
document.querySelector("#year").textContent = String(new Date().getFullYear());
renderStores();
renderCart();

const requestedCategory = new URLSearchParams(window.location.search).get("category");
if (requestedCategory && categoryTitles[requestedCategory]) setCategory(requestedCategory);
