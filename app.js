
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, GoogleAuthProvider, signInWithPopup,
  updateProfile, signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, collection,
  addDoc, getDocs, query, where, orderBy, limit, writeBatch,
  serverTimestamp, deleteDoc
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

/* -------------------------------------------------------
   FIREBASE CONFIGURATION
------------------------------------------------------- */
const firebaseConfig = {
  apiKey: "AIzaSyCPTVNQG56pUNOpxul3wBdaTOZnbpXDDy",
  authDomain: "gharsense.firebaseapp.com",
  projectId: "gharsense",
  storageBucket: "gharsense.firebasestorage.app",
  messagingSenderId: "563605367343",
  appId: "1:563605367343:web:a0035b9a2d3dce033c34da",
  measurementId: "G-XRR8MJZTN2"
};

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp);
const googleProvider = new GoogleAuthProvider();

let currentUser = null;
let householdId = null;
let household = null;
let inventory = [];
let purchases = [];
let snapshots = [];
let expenses = [];
let shoppingItems = [];
let priceObservations = [];
let members = [];
let activities = [];
let authMode = "login";
let recordType = "";
let toastTimer;

/* -------------------------------------------------------
   HELPERS
------------------------------------------------------- */
const $ = id => document.getElementById(id);
const money = value => "₹" + Number(value || 0).toLocaleString("en-IN", {
  maximumFractionDigits: 2
});
const dateToday = () => new Date().toISOString().slice(0, 10);
const dateValue = value => {
  if (!value) return "—";
  const d = value.toDate ? value.toDate() : new Date(value);
  return isNaN(d) ? "—" : d.toLocaleDateString("en-IN");
};
const safe = value => String(value ?? "").replace(/[&<>"']/g, c => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
}[c]));
const householdCollection = name => collection(db, "households", householdId, name);
const householdDoc = (name, id) => doc(db, "households", householdId, name, id);

function showToast(message) {
  $("toast").textContent = message;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 2800);
}
function showError(elementId, error) {
  const el = $(elementId);
  if (el) el.textContent = error?.message || String(error);
}
function setScreen(screen) {
  ["authScreen", "familyScreen", "appShell"].forEach(id =>
    $(id).classList.toggle("hidden", id !== screen)
  );
}
function currentMonthExpenses() {
  const now = new Date();
  return expenses.filter(e => {
    const d = new Date(e.date || e.createdAt?.toDate?.() || 0);
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  });
}
function logActivity(message) {
  if (!householdId || !currentUser) return Promise.resolve();
  return addDoc(householdCollection("activities"), {
    message,
    userId: currentUser.uid,
    userName: currentUser.displayName || currentUser.email,
    createdAt: serverTimestamp()
  }).catch(err => console.error("Activity log:", err));
}

/* -------------------------------------------------------
   AUTHENTICATION
------------------------------------------------------- */
function setAuthMode(mode) {
  authMode = mode;
  $("loginTab").classList.toggle("active", mode === "login");
  $("signupTab").classList.toggle("active", mode === "signup");
  $("authName").hidden = mode !== "signup";
  $("authName").required = mode === "signup";
  $("authSubmit").textContent = mode === "login" ? "Sign in" : "Create account";
  $("authPassword").autocomplete = mode === "login" ? "current-password" : "new-password";
  $("authError").textContent = "";
}
$("loginTab").addEventListener("click", () => setAuthMode("login"));
$("signupTab").addEventListener("click", () => setAuthMode("signup"));

$("authForm").addEventListener("submit", async event => {
  event.preventDefault();
  $("authError").textContent = "";
  const email = $("authEmail").value.trim();
  const password = $("authPassword").value;

  try {
    if (authMode === "signup") {
      const name = $("authName").value.trim();
      const result = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(result.user, { displayName: name });
      await setDoc(doc(db, "users", result.user.uid), {
        displayName: name,
        email,
        activeHouseholdId: null,
        createdAt: serverTimestamp()
      });
    } else {
      await signInWithEmailAndPassword(auth, email, password);
    }
  } catch (error) {
    showError("authError", error);
  }
});

$("googleBtn").addEventListener("click", async () => {
  $("authError").textContent = "";
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const userRef = doc(db, "users", result.user.uid);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      await setDoc(userRef, {
        displayName: result.user.displayName || "",
        email: result.user.email || "",
        activeHouseholdId: null,
        createdAt: serverTimestamp()
      });
    }
  } catch (error) {
    showError("authError", error);
  }
});

async function logout() {
  await signOut(auth);
}
$("logoutBtn").addEventListener("click", logout);
$("profileLogoutBtn").addEventListener("click", logout);
$("signOutSetup").addEventListener("click", logout);

onAuthStateChanged(auth, async user => {
  currentUser = user;
  if (!user) {
    householdId = null;
    setScreen("authScreen");
    return;
  }

  try {
    const userSnap = await getDoc(doc(db, "users", user.uid));
    if (!userSnap.exists()) {
      await setDoc(doc(db, "users", user.uid), {
        displayName: user.displayName || "",
        email: user.email || "",
        activeHouseholdId: null,
        createdAt: serverTimestamp()
      });
    }
    const profile = (await getDoc(doc(db, "users", user.uid))).data();
    if (profile?.activeHouseholdId) {
      const membership = await getDoc(doc(db, "households",
        profile.activeHouseholdId, "members", user.uid));
      if (membership.exists() && membership.data().status === "active") {
        householdId = profile.activeHouseholdId;
        await openApplication();
        return;
      }
    }
    setScreen("familyScreen");
  } catch (error) {
    console.error(error);
    setScreen("familyScreen");
    showError("familyError", error);
  }
});

/* -------------------------------------------------------
   HOUSEHOLD CREATION AND JOINING
------------------------------------------------------- */
$("createFamilyForm").addEventListener("submit", async event => {
  event.preventDefault();
  $("familyError").textContent = "";
  const name = $("familyName").value.trim();
  const city = $("familyCity").value.trim();
  const budget = Number($("familyBudget").value || 0);

  if (!name) return showError("familyError", "Enter a household name.");

  try {
    const newHouseholdRef = doc(collection(db, "households"));
    const memberRef = doc(db, "households", newHouseholdRef.id,
      "members", currentUser.uid);
    const userRef = doc(db, "users", currentUser.uid);
    const batch = writeBatch(db);

    batch.set(newHouseholdRef, {
      name, city, monthlyBudget: budget,
      ownerId: currentUser.uid,
      createdAt: serverTimestamp()
    });
    batch.set(memberRef, {
      uid: currentUser.uid,
      displayName: currentUser.displayName || currentUser.email,
      email: currentUser.email,
      role: "owner",
      status: "active",
      joinedAt: serverTimestamp()
    });
    batch.update(userRef, { activeHouseholdId: newHouseholdRef.id });
    await batch.commit();

    householdId = newHouseholdRef.id;
    await openApplication();
    showToast("Your household has been created.");
  } catch (error) {
    showError("familyError", error);
  }
});

$("joinFamilyForm").addEventListener("submit", async event => {
  event.preventDefault();
  showError("familyError",
    "Joining by household ID is disabled for security. Ask the owner to add your account through a verified invitation workflow.");
});

/* -------------------------------------------------------
   LOAD AND DISPLAY APPLICATION
------------------------------------------------------- */
async function loadCollection(name, sortField = null) {
  let q = householdCollection(name);
  if (sortField) q = query(q, orderBy(sortField, "desc"), limit(200));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

async function openApplication() {
  const householdSnap = await getDoc(doc(db, "households", householdId));
  if (!householdSnap.exists()) {
    householdId = null;
    setScreen("familyScreen");
    return;
  }
  household = { id: householdSnap.id, ...householdSnap.data() };

  $("sidebarHousehold").textContent = household.name || "My household";
  $("familyHeading").textContent = household.name || "My household";
  $("familyDetails").textContent = household.city || "Household location not set";
  $("householdIdDisplay").textContent = householdId;
  $("welcomeTitle").textContent = `Welcome home, ${(currentUser.displayName || "there").split(" ")[0]}.`;
  $("profileName").textContent = currentUser.displayName || "User";
  $("profileEmail").textContent = currentUser.email || "";
  $("userInitial").textContent = (currentUser.displayName || currentUser.email || "U")[0].toUpperCase();
  $("todayLabel").textContent = new Date().toLocaleDateString("en-IN", {
    weekday: "short", day: "numeric", month: "short"
  });

  setScreen("appShell");
  await refreshData();
  showPage("dashboard");
}

async function refreshData() {
  try {
    [inventory, purchases, snapshots, expenses, shoppingItems,
      priceObservations, members, activities] = await Promise.all([
      loadCollection("items"),
      loadCollection("purchases", "date"),
      loadCollection("stockSnapshots", "date"),
      loadCollection("expenses", "date"),
      loadCollection("shoppingLists"),
      loadCollection("priceObservations", "date"),
      loadCollection("members"),
      loadCollection("activities", "createdAt")
    ]);
    renderAll();
  } catch (error) {
    console.error("Could not load household data:", error);
    showToast("Some data could not be loaded. Check your Firestore rules.");
  }
}

function renderAll() {
  renderDashboard();
  renderInventory();
  renderForecastOptions();
  renderExpenses();
  renderShopping();
  renderPrices();
  renderBudget();
  renderMembers();
  renderActivity();
}

/* -------------------------------------------------------
   NAVIGATION
------------------------------------------------------- */
const pageTitles = {
  dashboard: "Overview", inventory: "Inventory",
  forecast: "Consumption forecast", prices: "Market prices",
  budget: "Budget forecast", shopping: "Shopping list",
  expenses: "Expenses", scenarios: "Scenario planner",
  family: "Family management", settings: "Settings"
};

function showPage(page) {
  document.querySelectorAll(".page").forEach(el => el.classList.remove("active"));
  $("page-" + page)?.classList.add("active");
  document.querySelectorAll(".nav-link[data-page]").forEach(el =>
    el.classList.toggle("active", el.dataset.page === page)
  );
  $("pageTitle").textContent = pageTitles[page] || "GharSense";
  $("pageEyebrow").textContent = household?.name?.toUpperCase() || "YOUR HOUSEHOLD";
  $("profileMenu").classList.add("hidden");
  if (page === "settings") fillSettings();
}
document.querySelectorAll(".nav-link[data-page]").forEach(button => {
  button.addEventListener("click", () => showPage(button.dataset.page));
});
document.querySelectorAll("[data-goto]").forEach(button => {
  button.addEventListener("click", () => showPage(button.dataset.goto));
});
$("profileBtn").addEventListener("click", () =>
  $("profileMenu").classList.toggle("hidden")
);
$("switchHouseholdBtn").addEventListener("click", () => {
  $("profileMenu").classList.add("hidden");
  showPage("family");
});

/* -------------------------------------------------------
   DASHBOARD
------------------------------------------------------- */
function renderDashboard() {
  $("statItems").textContent = inventory.length;
  const stockValue = inventory.reduce((sum, item) =>
    sum + Number(item.quantity || 0) * Number(item.unitPrice || 0), 0);
  $("statStockValue").textContent = money(stockValue);
  const monthExpenses = currentMonthExpenses();
  const totalExpenses = monthExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
  $("statExpenses").textContent = money(totalExpenses);

  const low = inventory.filter(i => Number(i.quantity || 0) <= Number(i.minimumStock || 0));
  $("statLowStock").textContent = low.length;
  $("lowStockList").innerHTML = low.length ? low.map(item =>
    `<div class="shopping-row"><span class="shopping-name"><strong>${safe(item.name)}</strong><br><small>${safe(item.quantity)} ${safe(item.unit)} remaining</small></span><span class="status low">Restock</span></div>`
  ).join("") : "No low-stock items right now.";

  $("budgetLimit").textContent = money(household.monthlyBudget);
}

function renderActivity() {
  $("recentActivity").innerHTML = activities.slice(0, 6).map(a =>
    `<div class="shopping-row"><span class="shopping-name">${safe(a.message)}</span><small>${dateValue(a.createdAt)}</small></div>`
  ).join("") || "Your recent updates will appear here.";
}

/* -------------------------------------------------------
   INVENTORY
------------------------------------------------------- */
function renderInventory() {
  const search = ($("inventorySearch").value || "").toLowerCase();
  const category = $("categoryFilter").value;
  const rows = inventory.filter(i =>
    i.name?.toLowerCase().includes(search) &&
    (!category || i.category === category)
  );

  $("inventoryRows").innerHTML = rows.map(item => {
    const low = Number(item.quantity || 0) <= Number(item.minimumStock || 0);
    return `<tr>
      <td><strong>${safe(item.name)}</strong></td>
      <td>${safe(item.category)}</td>
      <td>${safe(item.quantity)} ${safe(item.unit)}</td>
      <td>${safe(item.minimumStock)} ${safe(item.unit)}</td>
      <td>${money(item.unitPrice)}</td>
      <td><span class="status ${low ? "low" : ""}">${low ? "Low stock" : "In stock"}</span></td>
      <td>
        <button class="table-action" data-stock="${item.id}">Stock check</button>
        <button class="table-action" data-purchase="${item.id}">Purchase</button>
        <button class="table-action" data-edit="${item.id}">Edit</button>
      </td>
    </tr>`;
  }).join("") || `<tr><td colspan="7">No inventory items yet. Add your first item.</td></tr>`;

  $("inventoryRows").querySelectorAll("[data-stock]").forEach(b =>
    b.addEventListener("click", () => openRecord("stock", inventory.find(i => i.id === b.dataset.stock)));
  $("inventoryRows").querySelectorAll("[data-purchase]").forEach(b =>
    b.addEventListener("click", () => openRecord("purchase", inventory.find(i => i.id === b.dataset.purchase)));
  $("inventoryRows").querySelectorAll("[data-edit]").forEach(b =>
    b.addEventListener("click", () => openRecord("editItem", inventory.find(i => i.id === b.dataset.edit)));
}

$("inventorySearch").addEventListener("input", renderInventory);
$("categoryFilter").addEventListener("change", renderInventory);
$("addItemBtn").addEventListener("click", () => openRecord("item"));

/* -------------------------------------------------------
   RECORD MODAL
------------------------------------------------------- */
const fields = {
  item: [
    ["name", "Item name", "text", true],
    ["category", "Category", "select", true, ["Groceries","Dairy","Cleaning","Personal care","Other"]],
    ["quantity", "Current quantity", "number", true],
    ["unit", "Unit (kg, g, litre, ml, pieces)", "text", true],
    ["minimumStock", "Minimum stock level", "number", true],
    ["unitPrice", "Price per unit (₹)", "number", false],
    ["expiryDate", "Expiry date (optional)", "date", false]
  ],
  editItem: [
    ["name", "Item name", "text", true],
    ["category", "Category", "select", true, ["Groceries","Dairy","Cleaning","Personal care","Other"]],
    ["quantity", "Current quantity", "number", true],
    ["unit", "Unit", "text", true],
    ["minimumStock", "Minimum stock level", "number", true],
    ["unitPrice", "Price per unit (₹)", "number", false],
    ["expiryDate", "Expiry date", "date", false]
  ],
  stock: [
    ["quantity", "Physical stock count", "number", true],
    ["date", "Stock check date", "date", true]
  ],
  purchase: [
    ["quantity", "Quantity purchased", "number", true],
    ["unitPrice", "Price per unit (₹)", "number", true],
    ["date", "Purchase date", "date", true],
    ["source", "Shop / retailer (optional)", "text", false]
  ],
  expense: [
    ["description", "Description", "text", true],
    ["category", "Category", "select", true, ["Groceries","Dairy","Cleaning","Personal care","Utilities","Other"]],
    ["amount", "Amount (₹)", "number", true],
    ["date", "Date", "date", true]
  ],
  shopping: [
    ["name", "Item name", "text", true],
    ["quantity", "Quantity", "number", true],
    ["unit", "Unit", "text", true]
  ],
  price: [
    ["itemName", "Item name", "text", true],
    ["price", "Observed price (₹)", "number", true],
    ["packSize", "Pack size", "number", true],
    ["unit", "Unit (kg, g, litre, ml, pieces)", "text", true],
    ["source", "Shop / retailer", "text", true],
    ["location", "Location", "text", false],
    ["date", "Observation date", "date", true]
  ]
};

function openRecord(type, existing = null) {
  recordType = type;
  const title = {
    item: "Add inventory item", editItem: "Edit inventory item",
    stock: "Record stock check", purchase: "Record purchase",
    expense: "Add expense", shopping: "Add shopping item",
    price: "Record market price"
  }[type];
  $("modalTitle").textContent = title;
  const container = $("modalFields");
  container.innerHTML = "";

  if (type === "stock" || type === "purchase") {
    const itemLabel = document.createElement("p");
    itemLabel.textContent = `Item: ${existing?.name || ""}`;
    itemLabel.className = "muted";
    container.appendChild(itemLabel);
  }

  (fields[type] || []).forEach(([name, label, inputType, required, options]) => {
    const wrap = document.createElement("div");
    const lab = document.createElement("label");
    lab.textContent = label;
    lab.htmlFor = "record-" + name;
    let input;
    if (inputType === "select") {
      input = document.createElement("select");
      options.forEach(option => {
        const opt = document.createElement("option");
        opt.value = option;
        opt.textContent = option;
        input.appendChild(opt);
      });
    } else {
      input = document.createElement("input");
      input.type = inputType;
      if (inputType === "number") input.min = "0";
    }
    input.id = "record-" + name;
    input.name = name;
    input.required = required;
    input.value = existing?.[name] ?? (name === "date" ? dateToday() : "");
    wrap.append(lab, input);
    container.appendChild(wrap);
  });

  $("recordDialog").showModal();
}
function closeRecord() {
  $("recordDialog").close();
  $("recordForm").reset();
}
$("closeDialog").addEventListener("click", closeRecord);
$("cancelDialog").addEventListener("click", closeRecord);
$("addExpenseBtn").addEventListener("click", () => openRecord("expense"));
$("addShoppingBtn").addEventListener("click", () => openRecord("shopping"));
$("addPriceBtn").addEventListener("click", () => openRecord("price"));

$("recordForm").addEventListener("submit", async event => {
  event.preventDefault();
  const formData = new FormData(event.currentTarget);
  const data = Object.fromEntries(formData.entries());
  for (const key of Object.keys(data)) {
    if (["quantity","minimumStock","unitPrice","amount","price","packSize"].includes(key)) {
      data[key] = Number(data[key] || 0);
    }
  }

  try {
    if (recordType === "item" || recordType === "editItem") {
      if (!data.name?.trim()) throw new Error("Enter an item name.");
      if (recordType === "item") {
        const ref = await addDoc(householdCollection("items"), {
          ...data, name: data.name.trim(), createdAt: serverTimestamp(),
          createdBy: currentUser.uid
        });
        await addDoc(householdCollection("stockSnapshots"), {
          itemId: ref.id, quantity: data.quantity, date: dateToday(),
          createdAt: serverTimestamp(), type: "initial"
        });
        await logActivity(`Added ${data.name} to inventory`);
      } else {
        const item = inventory.find(i => i.id === document.querySelector("#recordFields")?.dataset?.id);
        const id = $("modalFields").dataset.itemId;
        if (!id) throw new Error("Item could not be identified.");
        await updateDoc(householdDoc("items", id), data);
        await logActivity(`Updated ${data.name}`);
      }
    }

    if (recordType === "stock") {
      const id = $("modalFields").dataset.itemId;
      const item = inventory.find(i => i.id === id);
      if (!item) throw new Error("Item not found.");
      await addDoc(householdCollection("stockSnapshots"), {
        itemId: id, quantity: data.quantity, date: data.date,
        createdAt: serverTimestamp(), type: "stock-check"
      });
      await updateDoc(householdDoc("items", id), { quantity: data.quantity });
      await logActivity(`Recorded stock check for ${item.name}`);
    }

    if (recordType === "purchase") {
      const id = $("modalFields").dataset.itemId;
      const item = inventory.find(i => i.id === id);
      if (!item) throw new Error("Item not found.");
      await addDoc(householdCollection("purchases"), {
        itemId: id, itemName: item.name, quantity: data.quantity,
        unitPrice: data.unitPrice, total: data.quantity * data.unitPrice,
        date: data.date, source: data.source || "",
        createdAt: serverTimestamp(), createdBy: currentUser.uid
      });
      await updateDoc(householdDoc("items", id), {
        quantity: Number(item.quantity || 0) + data.quantity,
        unitPrice: data.unitPrice
      });
      await logActivity(`Recorded purchase of ${item.name}`);
    }

    if (recordType === "expense") {
      await addDoc(householdCollection("expenses"), {
        ...data, createdBy: currentUser.uid,
        createdByName: currentUser.displayName || currentUser.email,
        createdAt: serverTimestamp()
      });
      await logActivity(`Recorded expense: ${data.description}`);
    }

    if (recordType === "shopping") {
      await addDoc(householdCollection("shoppingLists"), {
        ...data, completed: false, createdAt: serverTimestamp(),
        createdBy: currentUser.uid
      });
    }

    if (recordType === "price") {
      await addDoc(householdCollection("priceObservations"), {
        ...data, createdAt: serverTimestamp(),
        createdBy: currentUser.uid
      });
    }

    closeRecord();
    await refreshData();
    showToast("Record saved successfully.");
  } catch (error) {
    console.error(error);
    showToast(error.message || "Could not save record.");
  }
});

// Store the selected item ID on the modal before displaying it.
const originalOpenRecord = openRecord;
openRecord = function(type, existing = null) {
  originalOpenRecord(type, existing);
  $("modalFields").dataset.itemId = existing?.id || "";
};

/* -------------------------------------------------------
   EXPENSES AND BUDGET
------------------------------------------------------- */
function renderExpenses() {
  $("expenseRows").innerHTML = expenses.map(e => `
    <tr><td>${safe(e.description)}</td><td>${safe(e.category)}</td>
    <td>${money(e.amount)}</td><td>${dateValue(e.date)}</td>
    <td>${safe(e.createdByName || "Household member")}</td></tr>
  `).join("") || `<tr><td colspan="5">No expenses recorded yet.</td></tr>`;
}
function renderBudget() {
  const limitAmount = Number(household.monthlyBudget || 0);
  const total = currentMonthExpenses().reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const now = new Date();
  const daysPassed = now.getDate();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const projected = daysPassed ? total / daysPassed * daysInMonth : 0;
  $("budgetLimit").textContent = money(limitAmount);
  $("budgetSpent").textContent = money(total);
  $("budgetProjected").textContent = daysPassed ? money(projected) : "—";
  $("budgetRemaining").textContent = money(limitAmount - total);
  $("budgetProgress").style.width = limitAmount ? Math.min(100, total / limitAmount * 100) + "%" : "0%";
  $("budgetMessage").textContent = !limitAmount
    ? "Set a monthly budget to track your spending."
    : projected > limitAmount
      ? "At the current spending pace, you may exceed your monthly budget."
      : "Your current spending pace is within your monthly budget. This is a simple pace estimate, not a full seasonal forecast.";
}
$("budgetForm").addEventListener("submit", async event => {
  event.preventDefault();
  const value = Number($("newBudget").value);
  if (value < 0) return showToast("Budget cannot be negative.");
  try {
    await updateDoc(doc(db, "households", householdId), { monthlyBudget: value });
    household.monthlyBudget = value;
    renderBudget();
    showToast("Monthly budget updated.");
  } catch (error) { showToast(error.message); }
});

/* -------------------------------------------------------
   SHOPPING LIST
------------------------------------------------------- */
function renderShopping() {
  $("shoppingRows").innerHTML = shoppingItems.map(item => `
    <div class="shopping-row ${item.completed ? "done" : ""}">
      <input type="checkbox" data-check="${item.id}" ${item.completed ? "checked" : ""}>
      <span class="shopping-name">${safe(item.name)} — ${safe(item.quantity)} ${safe(item.unit)}</span>
      <button class="table-action" data-delete-shopping="${item.id}">Remove</button>
    </div>
  `).join("") || "Your shopping list is empty.";

  $("shoppingRows").querySelectorAll("[data-check]").forEach(input =>
    input.addEventListener("change", async () => {
      await updateDoc(householdDoc("shoppingLists", input.dataset.check), {
        completed: input.checked
      });
      await refreshData();
    })
  );
  $("shoppingRows").querySelectorAll("[data-delete-shopping]").forEach(button =>
    button.addEventListener("click", async () => {
      await deleteDoc(householdDoc("shoppingLists", button.dataset.deleteShopping));
      await refreshData();
    })
  );
}
$("printShoppingBtn").addEventListener("click", () => window.print());
$("clearCompletedBtn").addEventListener("click", async () => {
  const completed = shoppingItems.filter(i => i.completed);
  try {
    const batch = writeBatch(db);
    completed.forEach(item => batch.delete(householdDoc("shoppingLists", item.id)));
    await batch.commit();
    await refreshData();
    showToast("Completed items cleared.");
  } catch (error) { showToast(error.message); }
});

/* -------------------------------------------------------
   PRICE TRACKER
------------------------------------------------------- */
function renderPrices() {
  $("priceRows").innerHTML = priceObservations
    .sort((a,b) => String(b.date).localeCompare(String(a.date)))
    .map(p => `<tr><td>${safe(p.itemName)}</td><td>${money(p.price)}</td>
      <td>${safe(p.packSize)} ${safe(p.unit)}</td><td>${safe(p.source)}</td>
      <td>${dateValue(p.date)}</td></tr>`)
    .join("") || `<tr><td colspan="5">No price observations yet.</td></tr>`;
}

/* -------------------------------------------------------
   CONSUMPTION FORECAST
------------------------------------------------------- */
function renderForecastOptions() {
  $("forecastItem").innerHTML = `<option value="">Select an item</option>` +
    inventory.map(i => `<option value="${i.id}">${safe(i.name)}</option>`).join("");
}

function estimateConsumption(itemId) {
  const itemSnapshots = snapshots
    .filter(s => s.itemId === itemId && s.date)
    .sort((a,b) => new Date(a.date) - new Date(b.date));

  if (itemSnapshots.length < 2) {
    return { sufficient: false, reason: "Record at least two stock checks on different dates to estimate consumption." };
  }

  const intervals = [];
  for (let i = 1; i < itemSnapshots.length; i++) {
    const previous = itemSnapshots[i - 1];
    const current = itemSnapshots[i];
    const days = (new Date(current.date) - new Date(previous.date)) / 86400000;
    if (days <= 0) continue;

    const bought = purchases
      .filter(p => p.itemId === itemId &&
        new Date(p.date) > new Date(previous.date) &&
        new Date(p.date) <= new Date(current.date))
      .reduce((sum, p) => sum + Number(p.quantity || 0), 0);

    const used = Number(previous.quantity || 0) + bought - Number(current.quantity || 0);
    if (used < 0) continue;
    intervals.push({ days, used, rate: used / days });
  }

  if (!intervals.length) {
    return { sufficient: false, reason: "No valid stock interval was found. Check your stock records and dates." };
  }

  const totalDays = intervals.reduce((s, x) => s + x.days, 0);
  const totalUse = intervals.reduce((s, x) => s + x.used, 0);
  const dailyRate = totalUse / totalDays;

  if (totalDays < 7 || totalUse <= 0) {
    return { sufficient: false, reason: "There is not enough positive consumption history yet. Continue recording stock checks and purchases." };
  }
  return { sufficient: true, dailyRate, intervals, totalDays, totalUse };
}

$("runForecastBtn").addEventListener("click", () => {
  const item = inventory.find(i => i.id === $("forecastItem").value);
  const output = $("forecastResult");
  if (!item) {
    output.textContent = "Please select an item.";
    return;
  }

  const estimate = estimateConsumption(item.id);
  if (!estimate.sufficient) {
    output.innerHTML = `<strong>Forecast not available yet</strong><p>${safe(estimate.reason)}</p>`;
    return;
  }

  const days = Number($("forecastPeriod").value);
  const daily = estimate.dailyRate;
  const current = Number(item.quantity || 0);
  const runOutDays = daily > 0 ? current / daily : Infinity;
  const runOutDate = Number.isFinite(runOutDays)
    ? new Date(Date.now() + runOutDays * 86400000).toLocaleDateString("en-IN")
    : "Not estimated";
  const suggested = Math.max(0, daily * 30 - current);

  output.innerHTML = `
    <div class="stat-grid">
      <article class="stat-card"><span>Estimated daily use</span><strong>${daily.toFixed(2)}</strong><small>${safe(item.unit)} per day</small></article>
      <article class="stat-card"><span>Estimated ${days}-day use</span><strong>${(daily * days).toFixed(2)}</strong><small>${safe(item.unit)}</small></article>
      <article class="stat-card"><span>Estimated run-out</span><strong>${Number.isFinite(runOutDays) ? Math.ceil(runOutDays) + " days" : "—"}</strong><small>${runOutDate}</small></article>
      <article class="stat-card"><span>Suggested 30-day quantity</span><strong>${suggested.toFixed(2)}</strong><small>${safe(item.unit)} additional</small></article>
    </div>
    <p class="muted">Based on ${estimate.intervals.length} recorded interval(s) spanning ${estimate.totalDays.toFixed(0)} days. This is a baseline average-rate estimate, not a seasonal ARIMA model. It assumes the recent average rate continues.</p>
  `;
});

/* -------------------------------------------------------
   SCENARIO PLANNER
------------------------------------------------------- */
$("scenarioDate").value = dateToday();
$("scenarioForm").addEventListener("submit", event => {
  event.preventDefault();
  const type = $("scenarioType").value;
  const people = Number($("scenarioPeople").value);
  const days = Number($("scenarioDays").value);
  if (people <= 0 || days <= 0) return showToast("Enter valid people and days.");

  const foodCategories = ["Groceries", "Dairy"];
  const results = inventory.map(item => {
    const base = estimateConsumption(item.id);
    if (!base.sufficient) return null;
    let factor = 0;
    if (type === "guests" && foodCategories.includes(item.category)) factor = people * 0.7;
    if (type === "away" && foodCategories.includes(item.category)) factor = -people * 0.7;
    if (type === "outside" && foodCategories.includes(item.category)) factor = -people * 0.5;
    if (type === "extra") factor = people * 0.5;
    return { name: item.name, unit: item.unit, change: base.dailyRate * days * factor };
  }).filter(x => x && Math.abs(x.change) > 0);

  $("scenarioResult").innerHTML = results.length
    ? `<h3>Estimated scenario impact</h3>${results.map(r =>
        `<div class="shopping-row"><span class="shopping-name">${safe(r.name)}</span><strong>${r.change > 0 ? "+" : ""}${r.change.toFixed(2)} ${safe(r.unit)}</strong></div>`
      ).join("")}<p class="small muted">Positive values indicate additional consumption; negative values indicate reduced consumption. These are simplified assumptions, not measured effects.</p>`
    : "No items have sufficient consumption history for this scenario yet.";
});

/* -------------------------------------------------------
   FAMILY AND SETTINGS
------------------------------------------------------- */
function renderMembers() {
  $("memberRows").innerHTML = members.map(m => `
    <div class="shopping-row"><span class="shopping-name"><strong>${safe(m.displayName || m.email || "Member")}</strong><br><small>${safe(m.email || "")}</small></span><span class="status">${safe(m.role || "member")}</span></div>
  `).join("") || "No members found.";
}
$("copyHouseholdId").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(householdId);
    showToast("Household ID copied.");
  } catch { showToast("Could not copy. Select the ID and copy it manually."); }
});

function fillSettings() {
  $("displayNameInput").value = currentUser.displayName || "";
  $("displayEmailInput").value = currentUser.email || "";
  $("editFamilyName").value = household.name || "";
  $("editFamilyCity").value = household.city || "";
  $("editFamilyBudget").value = household.monthlyBudget || 0;
}
$("profileForm").addEventListener("submit", async event => {
  event.preventDefault();
  const name = $("displayNameInput").value.trim();
  if (!name) return showToast("Enter a display name.");
  try {
    await updateProfile(currentUser, { displayName: name });
    await updateDoc(doc(db, "users", currentUser.uid), { displayName: name });
    await updateDoc(householdDoc("members", currentUser.uid), { displayName: name });
    $("profileName").textContent = name;
    $("userInitial").textContent = name[0].toUpperCase();
    showToast("Profile updated.");
  } catch (error) { showToast(error.message); }
});

$("householdForm").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const changes = {
      name: $("editFamilyName").value.trim(),
      city: $("editFamilyCity").value.trim(),
      monthlyBudget: Number($("editFamilyBudget").value || 0)
    };
    if (!changes.name) throw new Error("Enter a household name.");
    await updateDoc(doc(db, "households", householdId), changes);
    household = { ...household, ...changes };
    $("sidebarHousehold").textContent = household.name;
    $("familyHeading").textContent = household.name;
    $("familyDetails").textContent = household.city;
    renderBudget();
    showToast("Household details updated.");
  } catch (error) { showToast(error.message); }
});

/* -------------------------------------------------------
   INITIAL PAGE
------------------------------------------------------- */
setAuthMode("login");
