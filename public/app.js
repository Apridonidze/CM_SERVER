function storedUser() {
  try {
    return JSON.parse(sessionStorage.getItem("sourcematch_user") || "null");
  } catch {
    sessionStorage.removeItem("sourcematch_user");
    return null;
  }
}

const state = {
  token: sessionStorage.getItem("sourcematch_token") || "",
  user: storedUser(),
  requirementsById: new Map(),
  editingRequirementId: "",
  viewingManufacturerId: "",
};
let notificationTimer;
let notificationToastTimer;
const seenNotificationIds = new Set();

function apiBaseUrl() {
  const configured = document.querySelector('meta[name="api-base-url"]')?.content.trim();
  if (configured) return configured.replace(/\/$/, "");

  const isLocalHost = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  if (window.location.protocol === "file:" || (isLocalHost && window.location.port && window.location.port !== "8080")) {
    return "http://localhost:8080";
  }
  return window.location.origin;
}

const API_BASE_URL = apiBaseUrl();
document.querySelector("#google-login").href = `${API_BASE_URL}/auth/oauth/google/start`;
document.querySelector("#github-login").href = `${API_BASE_URL}/auth/oauth/github/start`;
const authTabs = document.querySelector(".auth-tabs");
const loginForm = document.querySelector("#login-form");
const signupForm = document.querySelector("#signup-form");
const passwordResetToggle = document.querySelector("#password-reset-toggle");
const passwordResetRequestForm = document.querySelector("#password-reset-request-form");
const passwordResetCompleteForm = document.querySelector("#password-reset-complete-form");
const passwordResetRequestCancel = document.querySelector("#password-reset-request-cancel");
const passwordResetCompleteCancel = document.querySelector("#password-reset-complete-cancel");
const loginMessage = document.querySelector("#login-message");
const deliveryDateInput = document.querySelector('input[name="requiredBy"]');
const editDeliveryDateInput = document.querySelector('#edit-requirement-form input[name="requiredBy"]');
const today = new Date();
const minDate = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"),
  String(today.getDate()).padStart(2, "0")].join("-");
if (deliveryDateInput) deliveryDateInput.min = minDate;
if (editDeliveryDateInput) editDeliveryDateInput.min = minDate;

function showAuthMode(mode) {
  const resetMode = mode === "reset-request" || mode === "reset-complete";
  if (authTabs) authTabs.hidden = resetMode;
  if (loginForm) loginForm.hidden = resetMode || mode !== "login";
  if (signupForm) signupForm.hidden = resetMode || mode !== "signup";
  if (passwordResetToggle) passwordResetToggle.hidden = mode !== "login";
  if (passwordResetRequestForm) passwordResetRequestForm.hidden = mode !== "reset-request";
  if (passwordResetCompleteForm) passwordResetCompleteForm.hidden = mode !== "reset-complete";
  if (loginMessage) loginMessage.textContent = "";
  document.querySelectorAll("[data-auth-view]").forEach((candidate) => {
    candidate.classList.toggle("active", candidate.dataset.authView === mode);
  });
}

function openPasswordResetRequest() {
  showAuthMode("reset-request");
}

function openPasswordResetComplete() {
  showAuthMode("reset-complete");
}

function closePasswordReset() {
  const parameters = new URLSearchParams(window.location.search);
  parameters.delete("reset_token");
  parameters.delete("email");
  const nextUrl = `${window.location.pathname}${parameters.toString() ? `?${parameters}` : ""}${window.location.hash}`;
  window.history.replaceState(null, "", nextUrl);
  showAuthMode("login");
}

function enhanceMultiSelect(select) {
  select.classList.add("native-multiselect");
  select.tabIndex = -1;
  select.setAttribute("aria-hidden", "true");

  const widget = document.createElement("div");
  widget.className = "multi-select";
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "multi-select-trigger";
  trigger.setAttribute("aria-expanded", "false");
  const menu = document.createElement("div");
  menu.className = "multi-select-menu";
  menu.hidden = true;
  const chips = document.createElement("div");
  chips.className = "multi-select-chips";
  chips.setAttribute("aria-live", "polite");
  const checkboxes = new Map();

  for (const child of select.children) {
    if (child.tagName === "OPTGROUP") {
      const heading = document.createElement("span");
      heading.className = "multi-select-group";
      heading.textContent = child.label;
      menu.append(heading);
    }
    const options = child.tagName === "OPTGROUP" ? child.children : [child];
    for (const option of options) {
      if (option.tagName !== "OPTION") continue;
      const row = document.createElement("label");
      row.className = "multi-select-option";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = option.selected;
      checkbox.addEventListener("change", () => {
        option.selected = checkbox.checked;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        update();
      });
      const text = document.createElement("span");
      text.textContent = option.textContent;
      row.append(checkbox, text);
      menu.append(row);
      checkboxes.set(option, checkbox);
    }
  }

  function update() {
    const selected = [...select.selectedOptions];
    trigger.textContent = selected.length === 0
      ? "Choose options"
      : `${selected.length} selected`;
    trigger.classList.toggle("has-selection", selected.length > 0);
    chips.replaceChildren(...selected.map((option) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "multi-select-chip";
      chip.textContent = `${option.textContent} ×`;
      chip.setAttribute("aria-label", `Remove ${option.textContent}`);
      chip.addEventListener("click", (event) => {
        event.stopPropagation();
        option.selected = false;
        checkboxes.get(option).checked = false;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        update();
      });
      return chip;
    }));
  }

  function close() {
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  }
  trigger.addEventListener("click", (event) => {
    event.stopPropagation();
    const opening = menu.hidden;
    document.querySelectorAll(".multi-select-menu").forEach((candidate) => { candidate.hidden = true; });
    document.querySelectorAll(".multi-select-trigger").forEach((candidate) => candidate.setAttribute("aria-expanded", "false"));
    menu.hidden = !opening;
    trigger.setAttribute("aria-expanded", String(opening));
  });
  widget.addEventListener("click", (event) => event.stopPropagation());
  widget.append(trigger, menu, chips);
  select.insertAdjacentElement("afterend", widget);
  select.form?.addEventListener("reset", () => setTimeout(() => {
    for (const [option, checkbox] of checkboxes) checkbox.checked = option.selected;
    update();
    close();
  }));
  select.addEventListener("change", update);
  update();
}

document.querySelectorAll("select[multiple]").forEach(enhanceMultiSelect);
document.addEventListener("click", () => {
  document.querySelectorAll(".multi-select-menu").forEach((menu) => { menu.hidden = true; });
  document.querySelectorAll(".multi-select-trigger").forEach((trigger) => trigger.setAttribute("aria-expanded", "false"));
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") document.body.click();
});

const views = {
  login: document.querySelector("#login-view"),
  requirements: document.querySelector("#requirements-view"),
  matches: document.querySelector("#matches-view"),
};
const nav = document.querySelector("#main-nav");
const userMenu = document.querySelector("#user-menu");
const usernameLabel = document.querySelector("#username-label");

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;",
  })[character]);
}

function safeWebsite(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function manufacturerTitle(name, website) {
  const cleaned = typeof name === "string" ? name.trim() : "";
  if (cleaned) return cleaned;
  if (website) {
    try {
      return new URL(website).hostname.replace(/^www\./i, "") || "Unknown manufacturer";
    } catch {
      return "Unknown manufacturer";
    }
  }
  return "Unknown manufacturer";
}

function normalizeFreshnessStatus(value) {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  return ["fresh", "aging", "stale"].includes(normalized) ? normalized : "unknown";
}

function closeManufacturerDetailsModal() {
  state.viewingManufacturerId = "";
  const modal = document.querySelector("#manufacturer-details-modal");
  if (modal instanceof HTMLDialogElement) modal.close();
}

function manufacturerDetailRows(manufacturer) {
  const headquarters = [manufacturer?.headquarters?.city, manufacturer?.headquarters?.state, manufacturer?.headquarters?.country]
    .filter(Boolean)
    .join(", ");
  const rows = [
    ["Company", manufacturer?.companyName],
    ["Website", manufacturer?.website],
    ["Headquarters", headquarters || undefined],
    ["Categories", Array.isArray(manufacturer?.categories) ? manufacturer.categories.join(", ") : undefined],
    ["Subcategories", Array.isArray(manufacturer?.subcategories) ? manufacturer.subcategories.join(", ") : undefined],
    ["Formats", Array.isArray(manufacturer?.formats) ? manufacturer.formats.join(", ") : undefined],
    ["Certifications", Array.isArray(manufacturer?.certifications) ? manufacturer.certifications.join(", ") : undefined],
    ["MOQ band", manufacturer?.moqBand],
    ["Annual capacity", Number.isFinite(manufacturer?.annualUnitsCapacity)
      ? `${Number(manufacturer.annualUnitsCapacity).toLocaleString("en-US")} units`
      : undefined],
    ["OTC capable", typeof manufacturer?.otcCapable === "boolean" ? (manufacturer.otcCapable ? "Yes" : "No") : undefined],
    ["Last updated", manufacturer?.lastUpdatedAt ? new Date(manufacturer.lastUpdatedAt).toLocaleString() : undefined],
  ].filter(([, value]) => value !== undefined && value !== null && value !== "");

  return rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("");
}

async function openManufacturerDetailsModal(manufacturerId, fallbackName) {
  const modal = document.querySelector("#manufacturer-details-modal");
  const content = document.querySelector("#manufacturer-details-content");
  const title = document.querySelector("#manufacturer-details-title");
  if (!(modal instanceof HTMLDialogElement) || !(content instanceof HTMLElement) || !(title instanceof HTMLElement)) return;

  state.viewingManufacturerId = manufacturerId;
  title.textContent = fallbackName || "Manufacturer details";
  content.innerHTML = `<p class="status-panel">Loading details…</p>`;
  if (!modal.open) modal.showModal();

  try {
    const response = await api(`/scraped-data/${manufacturerId}/summary`);
    if (state.viewingManufacturerId !== manufacturerId) return;
    const manufacturer = response?.manufacturer;
    const website = safeWebsite(manufacturer?.website);
    const heading = manufacturerTitle(manufacturer?.companyName, website);
    title.textContent = heading;
    content.innerHTML = `
      <dl class="manufacturer-details-grid">${manufacturerDetailRows(manufacturer)}</dl>
      ${manufacturer?.about ? `<p class="manufacturer-details-notes">${escapeHtml(manufacturer.about)}</p>` : ""}
    `;
  } catch (error) {
    if (state.viewingManufacturerId !== manufacturerId) return;
    content.innerHTML = `<p class="status-panel">${escapeHtml(error instanceof Error ? error.message : "Unable to load manufacturer details")}</p>`;
  }
}

function setSession(token, user) {
  state.token = token;
  state.user = user;
  sessionStorage.setItem("sourcematch_token", token);
  sessionStorage.setItem("sourcematch_user", JSON.stringify(user));
  updateSessionUi();
  startNotificationPolling();
}

function clearSession() {
  state.token = "";
  state.user = null;
  sessionStorage.removeItem("sourcematch_token");
  sessionStorage.removeItem("sourcematch_user");
  localStorage.removeItem("sourcematch_token");
  localStorage.removeItem("sourcematch_user");
  stopNotificationPolling();
  seenNotificationIds.clear();
  updateSessionUi();
}

function updateSessionUi() {
  nav.hidden = !state.token;
  userMenu.hidden = !state.token;
  usernameLabel.textContent = state.user
    ? `${state.user.username}${state.user.role ? ` · ${state.user.role}` : ""}` : "";
}

function showView(name) {
  const requested = state.token ? name : "login";
  Object.entries(views).forEach(([key, element]) => { element.hidden = key !== requested; });
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === requested);
  });
  if (requested === "matches") loadMatches();
  window.location.hash = requested === "login" ? "" : requested;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function api(path, options = {}) {
  const headers = { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const requestUrl = `${API_BASE_URL}${path}`;
  const response = await fetch(requestUrl, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    clearSession();
    showView("login");
    throw new Error("Your session expired. Please sign in again.");
  }
  if (!response.ok) {
    const method = options.method || "GET";
    throw new Error(data.error?.message || `${method} ${requestUrl} failed (${response.status})`);
  }
  return data;
}

function renderNotifications(notifications, unreadCount) {
  const badge = document.querySelector("#notification-badge");
  const list = document.querySelector("#notification-list");
  badge.hidden = unreadCount === 0;
  badge.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
  list.innerHTML = notifications.length === 0
    ? "<p>No notifications yet.</p>"
    : notifications.map((notification) => `<button type="button" class="notification-item ${notification.readAt ? "" : "unread"}">
        <b>${escapeHtml(notification.title)}</b>
        <span>${escapeHtml(notification.message)}</span>
        <small>${escapeHtml(new Date(notification.createdAt).toLocaleString())}</small>
      </button>`).join("");
  list.querySelectorAll(".notification-item").forEach((item) => item.addEventListener("click", async () => {
    showView("matches");
    document.querySelector("#notification-panel").hidden = true;
    await markAllNotificationsRead();
  }));
}

function showNotificationToast(message) {
  const toast = document.querySelector("#notification-toast");
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(notificationToastTimer);
  notificationToastTimer = setTimeout(() => { toast.hidden = true; }, 6_000);
}

async function loadNotifications(showToast = true) {
  if (!state.token) return;
  try {
    const data = await api("/notifications");
    const notifications = data.notifications || [];
    const newUnread = notifications.filter((notification) => !notification.readAt && !seenNotificationIds.has(notification.id));
    notifications.forEach((notification) => seenNotificationIds.add(notification.id));
    renderNotifications(notifications, Number(data.unreadCount) || 0);
    if (showToast && newUnread.length > 0) {
      showNotificationToast(newUnread.length === 1
        ? newUnread[0].message
        : `${newUnread.length} new manufacturer matches are available.`);
      // Automatically refresh matches when new match notifications arrive
      if (newUnread.some((notif) => notif.type === "new-requirement-match")) {
        loadMatches().catch((error) => console.warn("Unable to refresh matches after notification", error));
      }
    }
  } catch (error) {
    console.warn("Unable to refresh notifications", error);
  }
}

async function markAllNotificationsRead() {
  if (!state.token) return;
  try {
    await api("/notifications/read-all", { method: "POST" });
    await loadNotifications(false);
  } catch (error) {
    console.warn("Unable to mark notifications as read", error);
  }
}

function stopNotificationPolling() {
  if (notificationTimer) clearInterval(notificationTimer);
  notificationTimer = undefined;
}

function startNotificationPolling() {
  stopNotificationPolling();
  if (!state.token) return;
  void loadNotifications();
  notificationTimer = setInterval(() => { void loadNotifications(); }, 10_000);
}

function selectedList(formData, field) {
  const items = formData.getAll(field).map((item) => String(item).trim()).filter(Boolean);
  return items.length ? items : undefined;
}

function optionalNumber(value) {
  return value === "" ? undefined : Number(value);
}

async function submitCredentials(event, path, pendingLabel, idleLabel) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  const message = loginMessage;
  message.textContent = "";
  button.disabled = true;
  button.textContent = pendingLabel;
  try {
    const values = Object.fromEntries(new FormData(form));
    if (!values.email) delete values.email;
    const data = await api(path, {
      method: "POST",
      body: JSON.stringify(values),
    });
    setSession(data.token, data.user);
    form.reset();
    showView("requirements");
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = idleLabel;
  }
}

document.querySelector("#login-form").addEventListener("submit", (event) =>
  submitCredentials(event, "/auth/login", "Signing in…", "Log in"));
document.querySelector("#signup-form").addEventListener("submit", (event) =>
  submitCredentials(event, "/auth/signup", "Creating account…", "Create account"));

passwordResetToggle?.addEventListener("click", openPasswordResetRequest);
passwordResetRequestCancel?.addEventListener("click", closePasswordReset);
passwordResetCompleteCancel?.addEventListener("click", closePasswordReset);

passwordResetRequestForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  const message = loginMessage;
  message.textContent = "";
  button.disabled = true;
  button.textContent = "Sending…";
  try {
    const values = Object.fromEntries(new FormData(form));
    await api("/auth/password-reset/request", { method: "POST", body: JSON.stringify({ email: values.email }) });
    message.textContent = "If that email is registered, we sent reset instructions.";
    form.reset();
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : "Unable to request password reset";
  } finally {
    button.disabled = false;
    button.textContent = "Send reset link";
  }
});

passwordResetCompleteForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  const message = loginMessage;
  message.textContent = "";
  button.disabled = true;
  button.textContent = "Resetting…";
  try {
    const values = Object.fromEntries(new FormData(form));
    await api("/auth/password-reset/complete", { method: "POST", body: JSON.stringify(values) });
    message.textContent = "Password reset complete. You can sign in with your new password.";
    form.reset();
    closePasswordReset();
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : "Unable to reset password";
  } finally {
    button.disabled = false;
    button.textContent = "Reset password";
  }
});

document.querySelectorAll("[data-auth-view]").forEach((button) => button.addEventListener("click", () => {
  const signup = button.dataset.authView === "signup";
  showAuthMode(signup ? "signup" : "login");
}));

document.querySelector("#requirement-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);
  const values = Object.fromEntries(formData);
  const button = form.querySelector("button[type=submit]");
  const message = document.querySelector("#requirement-message");
  message.classList.remove("success");
  message.textContent = "";

  const matchingCriteria = {
    geography: selectedList(formData, "geography"),
    categories: selectedList(formData, "categories"),
    ...(form.elements.otcRequired.checked ? { otcRequired: true } : {}),
    moqBands: selectedList(formData, "moqBands"),
    certifications: selectedList(formData, "certifications"),
    formats: selectedList(formData, "formats"),
    requiredAnnualCapacity: optionalNumber(values.requiredAnnualCapacity),
  };
  Object.keys(matchingCriteria).forEach((key) => matchingCriteria[key] === undefined && delete matchingCriteria[key]);

  const payload = {
    productName: values.productName,
    quantity: Number(values.quantity),
    ...(values.unit ? { unit: values.unit } : {}),
    requiredBy: values.requiredBy,
    ...(values.description ? { description: values.description } : {}),
    ...(Object.keys(matchingCriteria).length ? { matchingCriteria } : {}),
  };

  button.disabled = true;
  button.textContent = "Saving…";
  try {
    const result = await api("/requirements", { method: "POST", body: JSON.stringify(payload) });
    message.classList.add("success");
    message.textContent = "Requirement saved. Manufacturer matching is running in the background.";
    form.reset();
    
    // Show success notification
    showNotificationToast(`Matching started for "${payload.productName}"`);
    
    // Refresh matches after a short delay to allow backend processing
    setTimeout(() => {
      loadMatches().catch((error) => console.warn("Unable to refresh matches", error));
    }, 2000);
    
    setTimeout(() => showView("matches"), 700);
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = "Find manufacturers";
  }
});

function normalizeRequirementId(value) {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";
  if (typeof value.$oid === "string") return value.$oid;
  if (typeof value.id === "string") return value.id;
  return "";
}

function setDateInputValue(input, value) {
  if (!input) return;
  input.value = value ? String(value).slice(0, 10) : "";
}

function setMultiSelectValues(select, values) {
  if (!select) return;
  const normalize = (value) => String(value ?? "").trim().toLowerCase();
  const selected = new Set(Array.isArray(values) ? values.map((item) => normalize(item)) : []);
  [...select.options].forEach((option) => {
    const byValue = normalize(option.value);
    const byText = normalize(option.textContent);
    option.selected = selected.has(byValue) || selected.has(byText);
  });
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function closeEditRequirementModal() {
  const modal = document.querySelector("#edit-requirement-modal");
  if (modal?.open) modal.close();
  state.editingRequirementId = "";
}

async function deleteRequirement(requirementId) {
  const requirement = state.requirementsById.get(requirementId);
  const name = requirement?.productName || "this requirement";
  const confirmed = window.confirm(`Delete "${name}"? This will also remove saved matches and related notifications.`);
  if (!confirmed) return;

  try {
    await api(`/requirements/${requirementId}`, { method: "DELETE" });
    state.requirementsById.delete(requirementId);
    showNotificationToast("Requirement deleted.");
    await loadMatches();
  } catch (error) {
    showNotificationToast(error instanceof Error ? error.message : "Unable to delete requirement");
  }
}

function openEditRequirementModal(requirement) {
  const requirementId = normalizeRequirementId(requirement.id);
  if (!requirementId) return;

  const modal = document.querySelector("#edit-requirement-modal");
  const form = document.querySelector("#edit-requirement-form");
  const message = document.querySelector("#edit-requirement-message");
  if (!modal || !form) return;

  state.editingRequirementId = requirementId;
  form.productName.value = requirement.productName ?? "";
  form.quantity.value = requirement.quantity ?? "";
  form.unit.value = requirement.unit ?? "";
  setDateInputValue(form.requiredBy, requirement.requiredBy);
  form.description.value = requirement.description ?? "";

  const criteria = requirement.matchingCriteria ?? {};
  setMultiSelectValues(form.geography, criteria.geography);
  setMultiSelectValues(form.categories, criteria.categories);
  setMultiSelectValues(form.moqBands, criteria.moqBands);
  setMultiSelectValues(form.certifications, criteria.certifications);
  setMultiSelectValues(form.formats, criteria.formats);
  form.requiredAnnualCapacity.value = criteria.requiredAnnualCapacity ? String(criteria.requiredAnnualCapacity) : "";
  form.otcRequired.checked = criteria.otcRequired === true;

  message.textContent = "";
  message.classList.remove("success");
  modal.showModal();
}

function editPayloadFromForm(form) {
  const formData = new FormData(form);
  const matchingCriteria = {
    geography: selectedList(formData, "geography"),
    categories: selectedList(formData, "categories"),
    ...(form.otcRequired.checked ? { otcRequired: true } : {}),
    moqBands: selectedList(formData, "moqBands"),
    certifications: selectedList(formData, "certifications"),
    formats: selectedList(formData, "formats"),
    requiredAnnualCapacity: optionalNumber(String(formData.get("requiredAnnualCapacity") ?? "")),
  };
  Object.keys(matchingCriteria).forEach((key) => matchingCriteria[key] === undefined && delete matchingCriteria[key]);

  return {
    productName: String(formData.get("productName") ?? "").trim(),
    quantity: Number(formData.get("quantity")),
    ...(String(formData.get("unit") ?? "").trim() ? { unit: String(formData.get("unit") ?? "").trim() } : {}),
    requiredBy: String(formData.get("requiredBy") ?? ""),
    ...(String(formData.get("description") ?? "").trim() ? { description: String(formData.get("description") ?? "").trim() } : {}),
    matchingCriteria,
  };
}

async function waitForRequirementRematch(requirementId, retries = 12, delayMs = 1500) {
  for (let index = 0; index < retries; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    try {
      const data = await api("/requirements");
      const requirement = (data.requirements || []).find((item) => normalizeRequirementId(item.id) === requirementId);
      if (!requirement) continue;
      const status = requirement.matchingStatus;
      if (status === "completed" || status === "failed") return requirement;
    } catch {
      // Polling should be best-effort and silent.
    }
  }
  return undefined;
}

function renderMatches(records) {
  const list = document.querySelector("#matches-list");
  const status = document.querySelector("#matches-status");
  list.innerHTML = "";
  
  // Filter to only show records with matches
  const recordsWithMatches = records.filter((record) => record.matches.length > 0);
  
  if (!recordsWithMatches.length) {
    status.hidden = false;
    status.textContent = "No saved matches yet. Submit a requirement to build your first shortlist.";
    return;
  }
  status.hidden = true;
  list.innerHTML = recordsWithMatches.map((record) => {
    const requirementId = normalizeRequirementId(record.requirementId);
    const created = new Date(record.createdAt).toLocaleString();
    const manufacturers = record.matches.map((match, index) => {
      const website = safeWebsite(match.website);
      const companyTitle = manufacturerTitle(match.companyName, website);
      const hasFitScore = Object.prototype.hasOwnProperty.call(match, "fitScore");
      const fitScore = hasFitScore ? match.fitScore : match.percentage;
      const scoreLabel = Number.isFinite(fitScore) ? `${fitScore}%` : `${Number(match.evidenceConfidence || 0)}%`;
      const confidence = Number.isFinite(match.evidenceConfidence) ? `${match.evidenceConfidence}% evidence` : "Evidence not rated";
      const freshness = normalizeFreshnessStatus(match.freshness?.status);
      const confirmedAt = match.freshness?.lastConfirmedAt
        ? ` · checked ${new Date(match.freshness.lastConfirmedAt).toLocaleDateString()}` : "";
      const explanation = match.matchExplanation || {};
      const criteria = Array.isArray(match.criteria) ? match.criteria : [];
      const matchedFields = Array.isArray(match.matchedFields) ? match.matchedFields : [];
      const criterionStatusByKey = new Map(
        criteria
          .filter((criterion) => criterion && typeof criterion.key === "string")
          .map((criterion) => [String(criterion.key), String(criterion.status || "")]),
      );
      
      // Get requirement data from state
      const requirement = state.requirementsById.get(requirementId);
      const reqCriteria = requirement?.matchingCriteria || {};

      const capacityValue = Number.isFinite(Number(reqCriteria.requiredAnnualCapacity))
        ? `${Number(reqCriteria.requiredAnnualCapacity).toLocaleString("en-US")} units`
        : "Not provided";
      const criteriaReasons = [
        {
          key: "geography",
          label: "Geography",
          value: Array.isArray(reqCriteria.geography) && reqCriteria.geography.length ? reqCriteria.geography.join(", ") : "Not provided",
          matched: matchedFields.includes("geography"),
        },
        {
          key: "category",
          label: "Category",
          value: Array.isArray(reqCriteria.categories) && reqCriteria.categories.length ? reqCriteria.categories.join(", ") : "Not provided",
          matched: matchedFields.includes("categories"),
        },
        {
          key: "otc",
          label: "OTC capability",
          value: reqCriteria.otcRequired === true ? "Required" : "Not provided",
          matched: matchedFields.includes("otc"),
        },
        {
          key: "moq",
          label: "MOQ band",
          value: Array.isArray(reqCriteria.moqBands) && reqCriteria.moqBands.length ? reqCriteria.moqBands.join(", ") : "Not provided",
          matched: matchedFields.includes("moq"),
        },
        {
          key: "certifications",
          label: "Certifications",
          value: Array.isArray(reqCriteria.certifications) && reqCriteria.certifications.length ? reqCriteria.certifications.join(", ") : "Not provided",
          matched: matchedFields.includes("certifications"),
        },
        {
          key: "formats",
          label: "Format overlap",
          value: Array.isArray(reqCriteria.formats) && reqCriteria.formats.length ? reqCriteria.formats.join(", ") : "Not provided",
          matched: matchedFields.includes("formats"),
        },
        {
          key: "capacity",
          label: "Capacity fit",
          value: capacityValue,
          matched: matchedFields.includes("capacity"),
        },
      ];

      const reasonsListHtml = criteriaReasons.map((item) => {
        const criterionKey = item.key === "category" ? "categories" : item.key;
        const status = criterionStatusByKey.get(criterionKey);
        const hasRequestedValue = item.value !== "Not provided";
        const matched = item.matched || status === "confirmed" || status === "inferred";
        const noManufacturerEvidence = hasRequestedValue && status === "missing";

        const autoPass = !hasRequestedValue;
        const stateClass = noManufacturerEvidence
          ? "reason-neutral"
          : (autoPass || matched)
            ? "reason-matched"
            : "reason-unmatched";
        const marker = noManufacturerEvidence
          ? "•"
          : (autoPass || matched)
            ? "✓"
            : "✗";
        const detail = noManufacturerEvidence
          ? `${item.value} (manufacturer info: Not provided)`
          : autoPass
            ? "Not provided by user (auto-pass)"
            : item.value;

        return `<li class="${stateClass}">${marker} <b>${escapeHtml(item.label)}:</b> ${escapeHtml(detail)}</li>`;
      }).join("");
      return `
      <article class="manufacturer">
        <div class="score ${fitScore === null ? "score-eligible" : ""}">${escapeHtml(scoreLabel)}</div>
        <div>
          <h3>${escapeHtml(companyTitle)}</h3>
          <div class="manufacturer-actions">
            ${website ? `<a href="${escapeHtml(website)}" target="_blank" rel="noreferrer">Visit website ↗</a>` : ""}
            ${match.manufacturerId ? `<button type="button" class="button button-secondary manufacturer-details-button" data-manufacturer-id="${escapeHtml(match.manufacturerId)}" data-manufacturer-name="${escapeHtml(companyTitle)}">View details</button>` : ""}
          </div>
          <div class="trust-summary">
            <span>${escapeHtml(confidence)}</span>
            ${fitScore === null ? "<span>Score based on evidence (no fit preferences supplied)</span>" : ""}
            <span class="freshness freshness-${escapeHtml(freshness)}">Freshness: ${escapeHtml(freshness)}${escapeHtml(confirmedAt)}</span>
          </div>
          ${explanation.headline ? `<p class="match-explanation"><b>${escapeHtml(explanation.headline)}</b>${explanation.detail ? `<span>${escapeHtml(explanation.detail)}</span>` : ""}</p>` : ""}
          <details class="reasons-details">
            <summary>Requirement checklist (${matchedFields.length} matched)</summary>
            <ul class="reasons reasons-column">${reasonsListHtml}</ul>
          </details>
          ${criteria.length ? `<details class="criteria-details">
            <summary>Review ${criteria.length} evaluated criteria</summary>
            <ul>${criteria.map((criterion) => `<li>
              <span class="criterion-status status-${escapeHtml(criterion.status)}">${escapeHtml(criterion.status)}</span>
              <div><b>${escapeHtml(criterion.label)}</b><small>${escapeHtml(criterion.detail)}</small></div>
            </li>`).join("")}</ul>
          </details>` : ""}
        </div>
        <span class="rank">#${index + 1}</span>
      </article>`;
    }).join("");
    return `<section class="match-group">
      <header class="match-group-header">
        <div><h2>${escapeHtml(record.productName)}</h2><p>${escapeHtml(record.quantity)} units${record.requiredBy ? ` · delivery ${escapeHtml(displayDate(record.requiredBy))}` : ""} · ${escapeHtml(created)} · ${escapeHtml(record.evaluatedCount)} evaluated · ${escapeHtml(record.hardFilterPassedCount ?? record.matches.length)} eligible${Number.isFinite(record.ineligibleCount) ? ` · ${escapeHtml(record.ineligibleCount)} ineligible` : ""}${record.retrievalTruncated ? ` · relevance-ranked from ${escapeHtml(record.candidateCount)} candidates` : ""}</p></div>
        <div class="match-header-actions">
          ${requirementId ? `<button type="button" class="button button-secondary edit-requirement-button" data-requirement-id="${escapeHtml(requirementId)}" data-source="matching">Edit</button>` : ""}
          ${requirementId ? `<button type="button" class="button button-danger delete-requirement-button" data-requirement-id="${escapeHtml(requirementId)}">Delete</button>` : ""}
          <span class="match-count">${record.matches.length} match${record.matches.length === 1 ? "" : "es"}</span>
        </div>
      </header>
      <div class="manufacturer-list">${manufacturers}</div>
    </section>`;
  }).join("");
}

function displayValue(value) {
  if (Array.isArray(value)) return value.join(", ");
  if (value && typeof value === "object") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return value ?? "";
}

function displayDate(value) {
  if (!value) return undefined;
  const dateOnly = String(value).slice(0, 10);
  const date = new Date(`${dateOnly}T00:00:00`);
  return Number.isNaN(date.getTime()) ? dateOnly : date.toLocaleDateString();
}

function renderUnmatchedRequirements(requirements, matchingRecords = []) {
  const section = document.querySelector("#unmatched-section");
  const list = document.querySelector("#unmatched-list");
  
  // Get requirement IDs that have matching records with 0 matches
  const matchingRecordsMap = new Map(matchingRecords.map((record) => [normalizeRequirementId(record.requirementId), record]));
  
  const unmatched = requirements.filter((requirement) => {
    const record = matchingRecordsMap.get(normalizeRequirementId(requirement.id));
    // Show in no-matches section if:
    // 1. Matching completed but no matches found
    // 2. OR matching hasn't started/completed yet
    return requirement.matchingStatus === "completed" && Number(requirement.matchCount ?? 0) === 0;
  });

  section.hidden = unmatched.length === 0;
  list.innerHTML = unmatched.map((requirement) => {
    const criteria = requirement.matchingCriteria || {};
    const parameters = [
      ["Quantity", `${requirement.quantity}${requirement.unit ? ` ${requirement.unit}` : ""}`],
      ["Requested delivery", displayDate(requirement.requiredBy)],
      ["Description", requirement.description],
      ["Geography", criteria.geography],
      ["Categories", criteria.categories],
      ["OTC required", criteria.otcRequired],
      ["MOQ bands", criteria.moqBands],
      ["Certifications", criteria.certifications],
      ["Formats", criteria.formats],
      ["Annual capacity", criteria.requiredAnnualCapacity],
    ].filter(([, value]) => value !== undefined && value !== null && value !== "" && (!Array.isArray(value) || value.length));

    return `<article class="match-group unmatched-card">
      <header class="match-group-header">
        <div><h2>${escapeHtml(requirement.productName)}</h2><p>Submitted ${escapeHtml(new Date(requirement.createdAt).toLocaleString())}</p></div>
        <div class="match-header-actions">
          <button type="button" class="button button-secondary edit-requirement-button" data-requirement-id="${escapeHtml(requirement.id)}" data-source="requirement">Edit</button>
          <button type="button" class="button button-danger delete-requirement-button" data-requirement-id="${escapeHtml(requirement.id)}">Delete</button>
          <span class="match-count no-match-count">0 matches</span>
        </div>
      </header>
      <dl class="requirement-parameters">
        ${parameters.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(displayValue(value))}</dd></div>`).join("")}
      </dl>
    </article>`;
  }).join("");
}

async function loadMatches() {
  const status = document.querySelector("#matches-status");
  status.hidden = false;
  status.textContent = "Loading matches…";
  try {
    const [matchingData, requirementData] = await Promise.all([api("/matching"), api("/requirements")]);
    const requirements = requirementData.requirements || [];
    const matchingRecords = matchingData.matching || [];
    state.requirementsById = new Map(requirements.map((requirement) => [normalizeRequirementId(requirement.id), requirement]));
    renderMatches(matchingRecords);
    renderUnmatchedRequirements(requirements, matchingRecords);
  } catch (error) {
    status.textContent = error.message;
  }
}

document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => showView(button.dataset.view)));
document.querySelector("#refresh-matches").addEventListener("click", loadMatches);
document.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;

  const detailsButton = target.closest(".manufacturer-details-button");
  if (detailsButton) {
    const manufacturerId = detailsButton.getAttribute("data-manufacturer-id") || "";
    const manufacturerName = detailsButton.getAttribute("data-manufacturer-name") || "Manufacturer details";
    if (!manufacturerId) return;
    void openManufacturerDetailsModal(manufacturerId, manufacturerName);
    return;
  }

  const deleteButton = target.closest(".delete-requirement-button");
  if (deleteButton) {
    const requirementId = deleteButton.getAttribute("data-requirement-id") || "";
    if (!requirementId) return;
    void deleteRequirement(requirementId);
    return;
  }

  const editButton = target.closest(".edit-requirement-button");
  if (!editButton) return;

  const requirementId = editButton.getAttribute("data-requirement-id") || "";
  if (!requirementId) return;

  const requirement = state.requirementsById.get(requirementId);
  if (!requirement) {
    showNotificationToast("Unable to load requirement details for editing.");
    return;
  }
  openEditRequirementModal(requirement);
});

document.querySelector("#edit-requirement-cancel")?.addEventListener("click", closeEditRequirementModal);
document.querySelector("#edit-requirement-cancel-top")?.addEventListener("click", closeEditRequirementModal);
document.querySelector("#edit-requirement-modal")?.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeEditRequirementModal();
});
document.querySelector("#manufacturer-details-close")?.addEventListener("click", closeManufacturerDetailsModal);
document.querySelector("#manufacturer-details-close-top")?.addEventListener("click", closeManufacturerDetailsModal);
document.querySelector("#manufacturer-details-modal")?.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeManufacturerDetailsModal();
});
document.querySelector("#edit-requirement-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!(form instanceof HTMLFormElement) || !state.editingRequirementId) return;

  const message = document.querySelector("#edit-requirement-message");
  const submitButton = document.querySelector("#edit-requirement-submit");
  const payload = editPayloadFromForm(form);

  if (!payload.productName || !Number.isFinite(payload.quantity) || payload.quantity <= 0 || !payload.requiredBy) {
    if (message) message.textContent = "Please complete product name, quantity, and requested delivery date.";
    return;
  }

  if (submitButton instanceof HTMLButtonElement) {
    submitButton.disabled = true;
    submitButton.textContent = "Saving…";
  }
  if (message) {
    message.textContent = "";
    message.classList.remove("success");
  }

  try {
    const response = await api(`/requirements/${state.editingRequirementId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });

    const matchingStatus = response?.matching?.status;
    if (matchingStatus === "completed") {
      if (message) {
        const count = Number(response?.matching?.matchCount ?? 0);
        message.textContent = `Requirement updated. Rematch completed instantly (${count} match${count === 1 ? "" : "es"}).`;
        message.classList.add("success");
      }
      showNotificationToast("Requirement updated. Matches refreshed instantly.");
      setTimeout(() => {
        closeEditRequirementModal();
        void loadMatches();
      }, 250);
    } else {
      if (message) {
        message.textContent = "Requirement updated. Re-matching is running in the background.";
        message.classList.add("success");
      }
      showNotificationToast("Requirement updated. We will notify you once rematch completes.");
      setTimeout(() => {
        closeEditRequirementModal();
        void loadMatches();
      }, 300);

      void waitForRequirementRematch(state.editingRequirementId).then((requirement) => {
        if (!requirement) return;
        if (requirement.matchingStatus === "completed") {
          showNotificationToast("Rematch completed. Results have been refreshed.");
          void loadMatches();
        }
      });
    }
  } catch (error) {
    if (message) message.textContent = error instanceof Error ? error.message : "Unable to update requirement";
  } finally {
    if (submitButton instanceof HTMLButtonElement) {
      submitButton.disabled = false;
      submitButton.textContent = "Save and re-match";
    }
  }
});

document.querySelector("#notification-button").addEventListener("click", (event) => {
  event.stopPropagation();
  const panel = document.querySelector("#notification-panel");
  panel.hidden = !panel.hidden;
  event.currentTarget.setAttribute("aria-expanded", String(!panel.hidden));
  if (!panel.hidden) void loadNotifications(false);
});
document.querySelector("#notification-panel").addEventListener("click", (event) => event.stopPropagation());
document.querySelector("#notifications-read-all").addEventListener("click", () => { void markAllNotificationsRead(); });
document.addEventListener("click", () => {
  document.querySelector("#notification-panel").hidden = true;
  document.querySelector("#notification-button").setAttribute("aria-expanded", "false");
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void loadNotifications();
});
document.querySelector("#logout-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await api("/auth/logout", { method: "POST" });
  } catch { /* A rejected/expired session is already cleared by api(). */ }
  finally {
    clearSession();
    showView("login");
    button.disabled = false;
  }
});
window.addEventListener("hashchange", () => {
  const target = window.location.hash.slice(1);
  if (target in views && target !== "login") showView(target);
});

async function initializeSession() {
  updateSessionUi();
  const parameters = new URLSearchParams(window.location.search);
  const oauthCode = parameters.get("oauth_code");
  const oauthError = parameters.get("oauth_error");
  const resetToken = parameters.get("reset_token");
  const resetEmail = parameters.get("email");
  if (oauthCode || oauthError) window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
  if (oauthError) {
    clearSession();
    document.querySelector("#login-message").textContent = "OAuth sign-in failed. Please try again.";
    showView("login");
    return;
  }
  if (oauthCode) {
    try {
      const data = await api("/auth/oauth/complete", { method: "POST", body: JSON.stringify({ code: oauthCode }) });
      setSession(data.token, data.user);
    } catch {
      clearSession();
      document.querySelector("#login-message").textContent = "OAuth sign-in expired or was already used.";
      showView("login");
      return;
    }
  }
  if (!state.token) {
    if (resetToken && resetEmail && passwordResetCompleteForm) {
      passwordResetCompleteForm.email.value = resetEmail;
      passwordResetCompleteForm.token.value = resetToken;
      showAuthMode("reset-complete");
    } else {
      showAuthMode("login");
    }
    showView("login");
    return;
  }
  try {
    const data = await api("/auth/me");
    setSession(state.token, data.user);
    showView(window.location.hash.slice(1) || "requirements");
  } catch {
    clearSession();
    showView("login");
  }
}

void initializeSession();
