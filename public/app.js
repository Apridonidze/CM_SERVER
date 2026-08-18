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
const deliveryDateInput = document.querySelector('input[name="requiredBy"]');
const today = new Date();
deliveryDateInput.min = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"),
  String(today.getDate()).padStart(2, "0")].join("-");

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
  const message = document.querySelector("#login-message");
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

document.querySelectorAll("[data-auth-view]").forEach((button) => button.addEventListener("click", () => {
  const signup = button.dataset.authView === "signup";
  document.querySelector("#login-form").hidden = signup;
  document.querySelector("#signup-form").hidden = !signup;
  document.querySelectorAll("[data-auth-view]").forEach((candidate) =>
    candidate.classList.toggle("active", candidate === button));
  document.querySelector("#login-message").textContent = "";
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

function renderMatches(records) {
  const list = document.querySelector("#matches-list");
  const status = document.querySelector("#matches-status");
  list.innerHTML = "";
  if (!records.length) {
    status.hidden = false;
    status.textContent = "No saved matches yet. Submit a requirement to build your first shortlist.";
    return;
  }
  status.hidden = true;
  list.innerHTML = records.map((record) => {
    const created = new Date(record.createdAt).toLocaleString();
    const manufacturers = record.matches.map((match, index) => {
      const website = safeWebsite(match.website);
      const hasFitScore = Object.prototype.hasOwnProperty.call(match, "fitScore");
      const fitScore = hasFitScore ? match.fitScore : match.percentage;
      const scoreLabel = fitScore === null ? "Eligible" : `${fitScore}%`;
      const confidence = Number.isFinite(match.evidenceConfidence) ? `${match.evidenceConfidence}% evidence` : "Evidence not rated";
      const freshness = match.freshness?.status || "unknown";
      const confirmedAt = match.freshness?.lastConfirmedAt
        ? ` · checked ${new Date(match.freshness.lastConfirmedAt).toLocaleDateString()}` : "";
      const criteria = Array.isArray(match.criteria) ? match.criteria : [];
      return `
      <article class="manufacturer">
        <div class="score ${fitScore === null ? "score-eligible" : ""}">${escapeHtml(scoreLabel)}</div>
        <div>
          <h3>${escapeHtml(match.companyName)}</h3>
          ${website ? `<a href="${escapeHtml(website)}" target="_blank" rel="noreferrer">Visit website ↗</a>` : ""}
          <div class="trust-summary">
            <span>${escapeHtml(confidence)}</span>
            <span class="freshness freshness-${escapeHtml(freshness)}">${escapeHtml(freshness)}${escapeHtml(confirmedAt)}</span>
          </div>
          <ul class="reasons">${match.reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join("")}</ul>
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
        <span class="match-count">${record.matches.length} match${record.matches.length === 1 ? "" : "es"}</span>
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

function renderUnmatchedRequirements(requirements) {
  const section = document.querySelector("#unmatched-section");
  const list = document.querySelector("#unmatched-list");
  const unmatched = requirements.filter((requirement) => {
    // Show requirements that completed matching with 0 matches
    const isCompleted = requirement.matchingStatus === "completed";
    const hasNoMatches = Number(requirement.matchCount ?? 0) === 0;
    const matches = isCompleted && hasNoMatches;
    
    if (!matches) {
      console.log(`[unmatched filter] ${requirement.productName}: status=${requirement.matchingStatus}, matchCount=${requirement.matchCount}, matches=${matches}`);
    }
    
    return matches;
  });

  section.hidden = unmatched.length === 0;
  console.log(`[renderUnmatchedRequirements] Found ${unmatched.length} unmatched requirements out of ${requirements.length} total`);
  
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
        <span class="match-count no-match-count">0 matches</span>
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
    console.log(`[loadMatches] Received ${(requirementData.requirements || []).length} requirements:`, requirementData.requirements);
    renderMatches(matchingData.matching || []);
    renderUnmatchedRequirements(requirementData.requirements || []);
  } catch (error) {
    status.textContent = error.message;
  }
}

document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => showView(button.dataset.view)));
document.querySelector("#refresh-matches").addEventListener("click", loadMatches);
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
