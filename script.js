import {
  acknowledge, activeExpansion, expand, indicateOutcome, openDialog, readStatistics,
  reveal, syncIndicator, transitionStatistics
} from "./motion.js";

const auth = document.querySelector("#auth");
const authIntro = document.querySelector("#auth-intro");
const loginIntro = authIntro.textContent;
const authForm = document.querySelector("#auth-form");
const { username, password } = authForm.elements;
const authSubmit = document.querySelector("#auth-submit");
const authMessage = document.querySelector("#auth-message");
const switchMode = document.querySelector("#switch-mode");
const dashboard = document.querySelector("#dashboard");
const dashboardMessage = document.querySelector("#dashboard-message");
const currentUser = document.querySelector("#current-user");
const logout = document.querySelector("#logout");
const settings = document.querySelector("#settings");
const settingsButton = document.querySelector("#open-settings");
const settingsMessage = document.querySelector("#settings-message");
const baseInput = document.querySelector("#api-base");
const urlList = document.querySelector("#url-list");
const listMessage = document.querySelector("#list-message");
const urlReceipt = document.querySelector("#url-receipt");
const refreshUrls = document.querySelector("#refresh-urls");
const addUrl = document.querySelector("#add-url");
const urlDialog = document.querySelector("#url-dialog");
const urlForm = document.querySelector("#url-form");
const urlMessage = document.querySelector("#url-message");
const saveUrl = document.querySelector("#save-url");
const cancelUrl = document.querySelector("#cancel-url");
const urlAddress = urlForm.elements.url;
const interval = urlForm.elements.interval_seconds;
const threshold = urlForm.elements.failure_threshold;
const monitoring = document.querySelector("#monitoring");
const statusSummary = document.querySelector("#status-summary");
const navigation = document.querySelector(".page-header nav");
const reports = document.querySelector("#reports");
const editSelected = document.querySelector("#edit-selected");
const reportLinks = document.querySelectorAll('a[href="#reports"]');
const statisticsForm = document.querySelector("#statistics-form");
const day = document.querySelector("#day");
const statistics = reportControls("statistics");
const alerts = reportControls("alerts");
const serviceAddress = document.querySelector("#service-address");
const expandAddress = document.querySelector("#expand-address");
const nextFailure = document.querySelector("#next-failure");
const encodeAddress = document.querySelector("#encode-address");
const statusHint = document.querySelector("#status-hint");
const dayPreview = document.querySelector("#day-preview");
const dayFormat = new Intl.DateTimeFormat("fa-IR-u-ca-gregory", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC"
});
const urlLimit = 20;
let pendingWrite = null;
let unsavedDraft = null;
const limitMessage = "حداکثر ۲۰ آدرس برای هر حساب قابل ثبت است.";
const statusLabels = { up: "در دسترس", down: "خارج از دسترس", pending: "در انتظار بررسی" };
let monitoredUrls = [];
let editingUrl = null;
let selectedId = null;
const sessionKey = "httpMonitorSession";
const usernamePattern = /^[a-zA-Z0-9_]{3,32}$/;
const expiredMessage = "نشست شما به پایان رسیده است. لطفاً دوباره وارد شوید.";
const invalidResponse = "پاسخ سرور معتبر نیست. آدرس سرور را بررسی کنید.";
let apiBase = baseInput.defaultValue;
let session = null;
let registering = false;

// Shared API client
function normalizeBase(value) {
  // Preserve path prefixes, but keep credentials and query strings out of the base.
  const address = value.trim();
  if (!/^https?:\/\/[^/]/i.test(address) || /[\s?#\\]/.test(address)) return null;
  try {
    const url = new URL(address);
    if (url.username || url.password) return null;
    return url.origin + url.pathname.replace(/\/{2,}/g, "/").replace(/\/$/, "");
  } catch {
    return null;
  }
}

function apiError(response, data, path) {
  // Translate contract errors even when a server sends only an HTTP status.
  const messages = {
    invalid_request: "اطلاعات ارسالی معتبر نیست. ورودی‌ها را بررسی کنید.",
    conflict: "این نام کاربری قبلاً ثبت شده است. نام دیگری انتخاب کنید.",
    url_limit_reached: limitMessage,
    not_found: "آدرس پیدا نشد. فهرست آدرس‌ها را به‌روز کنید.",
    unauthorized: "نام کاربری یا رمز عبور اشتباه است.",
    unsupported_media_type: "سرور قالب اطلاعات ارسالی را نمی‌پذیرد.",
    internal_error: "خطایی در سرور رخ داد. کمی بعد دوباره تلاش کنید."
  };
  const statusCodes = {
    400: "invalid_request",
    401: "unauthorized",
    404: "not_found",
    409: path === "/users" ? "conflict" : "url_limit_reached",
    415: "unsupported_media_type",
    500: "internal_error"
  };
  const fallback = statusCodes[response.status];
  const code = data?.code;
  const translation = Object.hasOwn(messages, code) ? messages[code] : messages[fallback];

  // Never reflect arbitrary error text from a request that contained a password.
  const detail = path !== "/login" && path !== "/users" && typeof data?.message === "string"
    ? data.message : "";
  const error = new Error(translation || detail || `درخواست ناموفق بود (کد ${response.status}).`);
  error.status = response.status;
  return error;
}

async function readResponse(response) {
  // Empty responses are valid for the client. Auth endpoints require their own payloads.
  const text = await response.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    // Keep the original HTTP error when a gateway returns a non-JSON error page.
    if (response.ok) throw new Error(invalidResponse);
    return null;
  }
}

export async function apiRequest(path, { method = "GET", body, signal } = {}) {
  // Only the two public endpoints opt out of the contract's Bearer requirement.
  path = "/" + path.replace(/^\/+/, "");
  const protectedRoute = path !== "/users" && path !== "/login";
  const activeSession = session;
  const options = { method, headers: { Accept: "application/json" } };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  if (protectedRoute) {
    if (!activeSession || activeSession.expiresAt <= Date.now()) {
      endSession(expiredMessage, "error");
      throw new Error(expiredMessage);
    }
    options.headers.Authorization = `Bearer ${activeSession.access_token}`;
  }

  // A deadline also covers servers that send headers but never finish the body.
  const deadline = AbortSignal.timeout(15000);
  options.signal = signal ? AbortSignal.any([deadline, signal]) : deadline;
  let response;
  let data;
  try {
    response = await fetch(apiBase + path, options);
    // A protected 401 invalidates the session even if its body is unreadable.
    if (!protectedRoute || response.status !== 401) data = await readResponse(response);
  } catch (error) {
    if (deadline.aborted) throw new Error("مهلت پاسخ سرور تمام شد. اتصال را بررسی کنید.");
    if (error instanceof TypeError) {
      throw new Error("ارتباط با سرور برقرار نشد. اتصال شبکه و آدرس سرور را بررسی کنید.");
    }
    throw error;
  }

  // A delayed reply from an earlier login must not affect a newer session.
  if (protectedRoute && activeSession !== session) throw new Error("نشست تغییر کرده است.");
  if (protectedRoute && response.status === 401) {
    endSession(expiredMessage, "error");
    throw new Error(expiredMessage);
  }
  if (!response.ok) throw apiError(response, data, path);
  return data;
}

// Form feedback and session state
function showMessage(area, text, type = "success") {
  // Keep server-supplied values as plain text inside the live region.
  area.textContent = text;
  area.dataset.type = type;
  if (text) acknowledge(area, type);
}

function clearFieldError(field) {
  // Keep any hint or date preview that was associated before validation.
  const note = document.getElementById(field.id + "-error");
  if (!note) return;
  field.removeAttribute("aria-invalid");
  const hint = note.dataset.hint;
  if (hint) field.setAttribute("aria-describedby", hint);
  else field.removeAttribute("aria-describedby");
  note.remove();
}

function clearFieldErrors(form) {
  // A previous validation failure must not describe a later submission.
  for (const field of form.querySelectorAll("[aria-invalid]")) clearFieldError(field);
}

function showFieldErrors(area, errors) {
  // Attach every explanation before moving focus so one pass covers the whole form.
  if (!errors.length) return false;
  for (const [field, message] of errors) {
    clearFieldError(field);
    const note = document.createElement("p");
    note.id = field.id + "-error";
    note.className = "field-error";
    note.dataset.hint = field.getAttribute("aria-describedby") || "";
    if (field === document.activeElement && errors.length === 1) note.setAttribute("role", "alert");
    note.textContent = message;
    if (field === day) statisticsForm.parentElement.after(note);
    else field.after(note);
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", [note.dataset.hint, note.id].filter(Boolean).join(" "));
  }
  const first = errors[0][0];
  // Avoid reading the same explanation twice when the user submits with Enter.
  showMessage(area, errors.length > 1 ? "موارد مشخص‌شده را اصلاح کنید." : "", "error");
  first.focus();
  return true;
}

function switchAuthMode() {
  // Keep the username but never carry a password between login and registration.
  registering = !registering;
  clearFieldErrors(authForm);
  showMessage(authMessage, "");
  password.value = "";
  password.autocomplete = registering ? "new-password" : "current-password";

  document.querySelector("#auth-title").textContent = registering
    ? "ایجاد حساب کاربری" : "ورود به حساب کاربری";
  authIntro.textContent = registering ? "برای شروع پایش، نام کاربری و رمز عبور انتخاب کنید." : loginIntro;
  document.querySelector("#name-help").hidden = !registering;
  document.querySelector("#password-help").hidden = !registering;
  if (registering) {
    username.setAttribute("aria-describedby", "name-help");
    password.setAttribute("aria-describedby", "password-help");
  } else {
    username.removeAttribute("aria-describedby");
    password.removeAttribute("aria-describedby");
  }
  authSubmit.textContent = registering ? "ثبت‌نام" : "ورود به داشبورد";
  document.querySelector("#auth-question").textContent = registering
    ? "حساب کاربری دارید؟" : "حساب کاربری ندارید؟";
  switchMode.textContent = registering ? "وارد شوید" : "ثبت‌نام کنید";
  username.focus();
}

function showDashboard() {
  // A restored session uses the same view as a new login.
  authForm.reset();
  auth.hidden = true;
  currentUser.textContent = currentUser.title = session.username;
  currentUser.hidden = false;
  logout.hidden = false;
  navigation.hidden = dashboard.hidden = false;
  syncIndicator(navigation);
  loadUrls();
}

function endSession(message, type = "success") {
  // Remove only this application's session. The server preference survives logout.
  session = null;
  navigation.hidden = dashboard.hidden = true;
  clearUrls();
  currentUser.textContent = currentUser.title = "";
  currentUser.hidden = true;
  logout.hidden = true;
  for (const form of dashboard.querySelectorAll("form")) form.reset();
  dayPreview.textContent = "";
  showMessage(dashboardMessage, "");
  auth.hidden = false;
  authForm.reset();
  if (settings.open) settings.close();
  if (registering) switchAuthMode();
  showMessage(authMessage, message, type);
  username.focus();
  try {
    sessionStorage.removeItem(sessionKey);
  } catch {
    showMessage(authMessage, "حذف نشست ذخیره‌شده ممکن نشد. این زبانه را ببندید.", "error");
  }
}

function restoreSession() {
  // Never send a saved token to a server selected in another tab.
  const stored = sessionStorage.getItem(sessionKey);
  if (!stored) return;
  let saved;
  try {
    saved = JSON.parse(stored);
  } catch {
    endSession(expiredMessage, "error");
    return;
  }
  if (typeof saved?.access_token !== "string" || !saved.access_token ||
      typeof saved.username !== "string" || !usernamePattern.test(saved.username) ||
      saved.base !== apiBase || !Number.isFinite(saved.expiresAt) || saved.expiresAt <= Date.now()) {
    endSession(expiredMessage, "error");
    return;
  }
  session = saved;
  showDashboard();
}

function startSession(data, name) {
  // The login response has no username. Preserve the exact case submitted by the user.
  if (typeof data?.access_token !== "string" || !data.access_token || data.token_type !== "Bearer"
      || !Number.isInteger(data.expires_in) || data.expires_in < 1) {
    throw new Error(invalidResponse);
  }
  const nextSession = {
    username: name,
    access_token: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
    base: apiBase
  };
  try {
    sessionStorage.setItem(sessionKey, JSON.stringify(nextSession));
  } catch {
    throw new Error("ذخیرهٔ نشست ممکن نیست. دسترسی مرورگر به فضای ذخیره‌سازی را بررسی کنید.");
  }
  session = nextSession;
  showDashboard();
  // The account name and dashboard confirm login without obscuring monitor failures.
  document.querySelector("#monitors").focus();
}

// Registration and login
function validCredentials() {
  // Validate without trimming or changing case in either credential.
  clearFieldErrors(authForm);
  const errors = [];
  if (!usernamePattern.test(username.value)) {
    errors.push([username, "۳ تا ۳۲ نویسه وارد کنید. فقط حروف انگلیسی، عدد و زیرخط (_) مجاز است."]);
  }
  // Count Unicode characters rather than UTF-16 code units.
  const length = Array.from(password.value).length;
  if (length < 8 || length > 64) errors.push([password, "رمز عبور باید بین ۸ تا ۶۴ نویسه باشد."]);
  return !showFieldErrors(authMessage, errors);
}

function setAuthBusy(busy) {
  // Lock the mode and server as well as the form until the response arrives.
  authForm.setAttribute("aria-busy", String(busy));
  authSubmit.disabled = switchMode.disabled = settingsButton.disabled = busy;
  username.readOnly = password.readOnly = busy;
  if (busy) {
    authSubmit.textContent = registering ? "در حال ثبت‌نام…" : "در حال ورود…";
  } else {
    authSubmit.textContent = registering ? "ثبت‌نام" : "ورود به داشبورد";
  }
}

function finishRegistration(user) {
  // Prism may return a different username from the submitted value.
  if (!Number.isInteger(user?.id) || user.id < 1 ||
      typeof user.username !== "string" || !usernamePattern.test(user.username)) {
    throw new Error(invalidResponse);
  }
  switchAuthMode();
  username.value = user.username;
  showMessage(authMessage, `حساب «${user.username}» با شناسهٔ ${user.id} ایجاد شد. اکنون وارد شوید.`);
  password.focus();
}

async function submitAuth(event) {
  // Prevent the browser from posting credentials to the static web server.
  event.preventDefault();
  if (authSubmit.disabled || !validCredentials()) return;
  const body = { username: username.value, password: password.value };
  showMessage(authMessage, "");
  setAuthBusy(true);
  try {
    const data = await apiRequest(registering ? "/users" : "/login", { method: "POST", body });
    if (registering) {
      finishRegistration(data);
    } else {
      startSession(data, body.username);
    }
  } catch (error) {
    showMessage(authMessage, error.message, "error");
  } finally {
    setAuthBusy(false);
    if (!auth.hidden && document.activeElement === document.body) authSubmit.focus();
  }
}

// Monitoring list and server responses
function isMonitor(item) {
  // A missing setting or identity must never turn into an editable default.
  return Number.isInteger(item?.id) && item.id > 0 && typeof item.url === "string" &&
    Object.hasOwn(statusLabels, item.status) && Number.isInteger(item.interval_seconds) &&
    Number.isInteger(item.failure_threshold) && Number.isInteger(item.consecutive_failures) &&
    (item.last_status_code === null || Number.isInteger(item.last_status_code)) &&
    (item.last_checked_at === null || typeof item.last_checked_at === "string");
}

function utcTimestamp(value, missing = "بررسی نشده") {
  // Normalize timestamp offsets to the same UTC day as the statistics endpoint.
  if (value === null || value === undefined) return missing;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "نامشخص";
  const iso = date.toISOString();
  const time = document.createElement("time");
  time.dateTime = value;
  time.title = value;
  time.dir = "ltr";
  const clock = iso.slice(11, 19);
  const dayLabel = document.createElement("span");
  dayLabel.textContent = iso.slice(0, 10);
  time.append(dayLabel, " ", clock);
  return time;
}

function showStatus(container, state) {
  // Keep the row and the selected service in sync, even when they are far apart.
  const label = container.querySelector(".status");
  label.dataset.status = state ?? "";
  label.textContent = statusLabels[state] ?? "";
}

function missingStatusCode(item) {
  // A connection failure can have a check time without an HTTP response.
  return item.last_checked_at === null ? "بررسی نشده" : "بدون کد HTTP";
}

function inspectMonitor(item) {
  // Row activation and outage traversal share the same focus and report context.
  changeSelection(item);
  if (location.hash !== "#reports") location.hash = "reports";
  reports.focus({ preventScroll: true });
  reports.scrollIntoView({ block: "nearest" });
}

function failedMonitors() {
  // Preserve the API order and treat identical addresses as separate records.
  return monitoredUrls.filter(item => {
    // Pending services must not enter the outage sequence.
    return item.status === "down";
  });
}

function monitorRow(item, editable = true) {
  // Duplicate addresses are valid. The numeric ID identifies the selected record.
  const row = document.querySelector("#url-row").content.firstElementChild.cloneNode(true);
  const address = row.querySelector(".address");
  // Split the literal value, keeping case, port and signed query parameters intact.
  const [, scheme, host, path] = item.url.match(/^(https?:\/\/)([^/?#]+)(.*)$/i) || [];
  const protocol = document.createElement("span");
  protocol.textContent = scheme || "";
  address.append(protocol, host || item.url);
  if (path) {
    // The final path segment often distinguishes endpoints on the same host.
    const tail = document.createElement("span");
    tail.className = "endpoint";
    const literal = document.createElement("bdi");
    literal.dir = "ltr";
    literal.textContent = path;
    tail.append(literal);
    address.after(tail);
  }
  address.title = item.url;
  row.querySelector(".monitor-id").textContent = item.id;
  showStatus(row, item.status);
  row.querySelector(".interval").textContent = item.interval_seconds;
  row.querySelector(".threshold").textContent = item.failure_threshold;
  row.querySelector(".failures").textContent = item.consecutive_failures;
  const code = row.querySelector(".http-code");
  code.textContent = item.last_status_code ?? missingStatusCode(item);
  if (item.last_status_code === null && item.last_checked_at !== null) {
    row.querySelector(".mobile-label").hidden = true;
  }
  code.classList.toggle("unchecked", item.last_status_code === null);
  row.querySelector(".last-check").append(utcTimestamp(item.last_checked_at));

  const choose = row.querySelector(".choose");
  const edit = row.querySelector(".edit");
  if (!editable) {
    // A POST receipt may describe a record that is absent from the current list.
    choose.replaceWith(row.querySelector(".identity"));
    edit.remove();
    return row;
  }
  row.dataset.id = item.id;
  // Native contents include the visible #ID and follow the active breakpoint.
  choose.setAttribute("aria-description", "مشاهدهٔ آمار و هشدارها");
  edit.setAttribute("aria-label", `ویرایش تنظیمات آدرس با شناسهٔ ${item.id}`);
  row.addEventListener("click", (event) => {
    // Editing and copying text must leave the current report context intact.
    if (edit.contains(event.target)) {
      openUrlForm(item, edit);
    } else if (!event.detail || window.getSelection().isCollapsed) {
      inspectMonitor(item);
    }
  });
  return row;
}

function renderSummary(counts) {
  // Unavailable states remain visible as counts without offering a dead shortcut.
  statusSummary.querySelector(".total strong").textContent = monitoredUrls.length;
  for (const button of statusSummary.querySelectorAll("button")) {
    const count = counts[button.dataset.status];
    button.querySelector("strong").textContent = count;
    button.disabled = !count;
    button.title = count ? "رفتن به اولین آدرس با این وضعیت" : "";
    button.setAttribute("aria-description", button.title);
  }
  statusHint.hidden = monitoredUrls.length < 2;
  statusSummary.hidden = false;
}

function renderUrls() {
  // Reuse the previous ID when available, even if the response order changes.
  let selected = monitoredUrls[0];
  const counts = { up: 0, down: 0, pending: 0 };
  urlList.replaceChildren();
  for (const item of monitoredUrls) {
    if (item.id === selectedId) selected = item;
    counts[item.status]++;
    urlList.append(monitorRow(item));
  }
  renderSummary(counts);
  monitoring.hidden = !monitoredUrls.length;
  changeSelection(selected);
  if (!monitoredUrls.length) {
    showMessage(listMessage, "هنوز آدرسی برای پایش ثبت نکرده‌اید.", "empty");
  } else if (monitoredUrls.length >= urlLimit) {
    showMessage(listMessage, limitMessage, "info");
  } else {
    showMessage(listMessage, "");
  }
}

function setListBusy(busy) {
  // Do not allow edits against an old row while a refresh replaces the list.
  // Keep the keyboard anchor while rejecting repeated requests in the click handler.
  refreshUrls.disabled = false;
  refreshUrls.setAttribute("aria-disabled", String(busy));
  addUrl.disabled = busy || monitoredUrls.length >= urlLimit;
  editSelected.disabled = busy;
  nextFailure.disabled = busy;
  urlList.inert = busy;
  statusSummary.inert = busy;
  monitoring.setAttribute("aria-busy", String(busy));
  urlList.setAttribute("aria-busy", String(busy));
}

async function loadUrls(created = null) {
  // A fresh list can differ from the POST response, especially on the mock server.
  const owner = session;
  const firstResult = statusSummary.hidden;
  setListBusy(true);
  showMessage(listMessage, "در حال دریافت فهرست آدرس‌ها…", "info");
  try {
    const result = await apiRequest("/urls");
    if (!Array.isArray(result) || !result.every(isMonitor)) throw new Error(invalidResponse);
    monitoredUrls = result;
    renderUrls();
    if (firstResult) reveal(monitoring.hidden ? listMessage.parentElement : monitoring);
    else indicateOutcome(refreshUrls, "success");
    // Refreshing the list does not run either report again.
    for (const report of [statistics, alerts]) {
      if (report.output.hasChildNodes() && !report.message.textContent) {
        showMessage(report.message, "این گزارش پیش از آخرین به‌روزرسانی فهرست دریافت شده است.", "info");
      }
    }
    if (created) {
      urlReceipt.open = !result.some((item) => {
        // Avoid repeating the new record if it already appears in the list.
        return item.id === created.id;
      });
      urlReceipt.querySelector(".receipt-note").textContent = urlReceipt.open
        ? "این شناسه هنوز در فهرست نیست و در شمارش بالا نیامده است. پیش از ثبت دوباره، فهرست را به‌روز کنید." : "";
    }
  } catch (error) {
    if (owner === session) {
      const stale = !statusSummary.hidden ? " فهرست به‌روز نشد. اطلاعات قبلی نمایش داده می‌شود." : "";
      showMessage(listMessage, error.message + stale, "error");
      indicateOutcome(refreshUrls, "error");
    }
  } finally {
    if (owner === session) setListBusy(false);
  }
}

function clearReceipt() {
  // Receipts belong to one operation and should not outlive the session.
  urlReceipt.hidden = true;
  urlReceipt.querySelector(".receipt-note").textContent = "";
  urlReceipt.querySelector("tbody").replaceChildren();
}

function clearUrls() {
  // A protected 401 can arrive while the modal still holds private form values.
  monitoredUrls = [];
  changeSelection(null);
  statusSummary.hidden = monitoring.hidden = true;
  for (const count of statusSummary.querySelectorAll("strong")) count.textContent = "";
  statusHint.hidden = true;
  pendingWrite?.abort();
  pendingWrite = unsavedDraft = null;
  editingUrl = null;
  urlList.replaceChildren();
  setListBusy(false);
  clearReceipt();
  showMessage(listMessage, "");
  urlDialog.close();
  urlForm.reset();
  clearFieldErrors(urlForm);
  showMessage(urlMessage, "");
  setUrlBusy(false);
}

// Registration and editing use the same dialog and numeric constraints.
function openUrlForm(item, opener) {
  // Only creation accepts a new address. Edits keep the URL and history intact.
  editingUrl = item;
  urlForm.reset();
  clearFieldErrors(urlForm);
  showMessage(urlMessage, "");
  encodeAddress.hidden = true;
  document.querySelector("#url-title").textContent = item ? "ویرایش تنظیمات پایش" : "افزودن آدرس";
  if (item) {
    urlAddress.value = item.url;
    interval.value = item.interval_seconds;
    threshold.value = item.failure_threshold;
  }
  // An interrupted write can have succeeded. Restore the draft only for its own ID.
  if (unsavedDraft && unsavedDraft.id === (item?.id ?? null)) {
    if (!item) urlAddress.value = unsavedDraft.address;
    interval.value = unsavedDraft.interval;
    threshold.value = unsavedDraft.threshold;
    showMessage(urlMessage, "این پیش‌نویس از تلاش قبلی است. پیش از ارسال دوباره، فهرست را بررسی کنید.", "info");
    unsavedDraft = null;
  }
  setUrlBusy(false);
  openDialog(urlDialog, opener, item ? interval : urlAddress);
}

function addressError(value) {
  // The contract requires a URI. Never silently normalize an already signed URL.
  if (!/^https?:\/\/[^/]/.test(value) || /[\s\\]/.test(value) || !URL.canParse(value)) {
    return "یک آدرس معتبر با پیشوند \u2066http://\u2069 یا \u2066https://\u2069 وارد کنید.";
  }
  if (Array.from(value).length > 2048) return "آدرس نباید بیش از ۲۰۴۸ نویسه باشد.";
  if (/%(?![\da-f]{2})/i.test(value)) return "پس از علامت درصد دو رقم مبنای ۱۶ وارد کنید، مانند \u2066%20\u2069.";
  if (/[^\x21-\x7e]|[<>"\x60{}|^]/.test(value)) {
    encodeAddress.hidden = false;
    return "بخشی از آدرس باید کدگذاری شود. پس از تبدیل، آدرس را بررسی کنید.";
  }
  return "";
}

function urlRequestBody() {
  // Build the payload only after every visible field has been checked.
  clearFieldErrors(urlForm);
  encodeAddress.hidden = true;
  const errors = [];
  const body = {};
  if (!editingUrl) {
    if (monitoredUrls.length >= urlLimit) {
      showMessage(urlMessage, limitMessage, "error");
      return null;
    }
    const problem = addressError(urlAddress.value);
    if (problem) errors.push([urlAddress, problem]);
    body.url = urlAddress.value;
  }
  // Native range and step checks reject blanks and fractions while allowing zero.
  if (!interval.validity.valid || !Number.isInteger(interval.valueAsNumber)) {
    errors.push([interval, "عدد صحیح از ۳۰ تا ۳۰۰ وارد کنید."]);
  }
  if (!threshold.validity.valid || !Number.isInteger(threshold.valueAsNumber)) {
    errors.push([threshold, "عدد صحیح از ۰ تا ۱۰۰ وارد کنید."]);
  }
  if (showFieldErrors(urlMessage, errors)) return null;
  for (const field of [interval, threshold]) {
    if (field.valueAsNumber !== editingUrl?.[field.name]) body[field.name] = field.valueAsNumber;
  }
  if (!Object.keys(body).length) {
    showMessage(urlMessage, "برای ذخیره، بازهٔ پایش یا آستانهٔ خطا را تغییر دهید.", "error");
    return null;
  }
  return body;
}

function setUrlBusy(busy) {
  // Keep the submitted values visible while the server decides the result.
  urlForm.setAttribute("aria-busy", String(busy));
  cancelUrl.textContent = busy ? "توقف انتظار" : "انصراف";
  if (busy && document.activeElement === saveUrl) cancelUrl.focus();
  saveUrl.disabled = busy;
  interval.readOnly = threshold.readOnly = busy;
  urlAddress.readOnly = busy || Boolean(editingUrl);
  saveUrl.textContent = busy ? "در حال ذخیره…" : (editingUrl ? "ذخیرهٔ تغییرات" : "ثبت آدرس");
}

function reportSave(item, body, result) {
  // Distinguish an accepted request from a response confirming the exact settings.
  const differences = [];
  if (body.url && body.url !== result.url) {
    differences.push(`آدرس درخواستی ⁦${body.url}⁩، پاسخ سرور ⁦${result.url}⁩`);
  }
  for (const [key, label] of [["interval_seconds", "بازه (ثانیه)"], ["failure_threshold", "آستانه"]]) {
    if (Object.hasOwn(body, key) && body[key] !== result[key]) {
      differences.push(`${label} درخواستی ${body[key]}، پاسخ سرور ${result[key]}`);
    }
  }
  if (differences.length) {
    showMessage(dashboardMessage, `پاسخ سرور برای شناسهٔ ${result.id} با درخواست شما متفاوت است. ${differences.join("؛ ")}. فهرست را دوباره بررسی کنید.`, "warning");
  } else {
    showMessage(dashboardMessage, item ? `تنظیمات آدرس با شناسهٔ ${result.id} به‌روز شد.` : `آدرس با شناسهٔ ${result.id} ثبت شد.`);
  }
}

function uncertainWrite(item, reason) {
  // Stopping the browser request cannot undo a server write. Do not replay it.
  unsavedDraft = {
    id: item?.id ?? null, address: urlAddress.value,
    interval: interval.value, threshold: threshold.value
  };
  urlDialog.close();
  showMessage(dashboardMessage, reason + " نتیجهٔ ذخیره مشخص نیست. پیش از ارسال دوباره، فهرست را به‌روز کنید.", "warning");
  refreshUrls.focus();
}

async function submitUrl(event) {
  // PATCH sends changed fields only. POST always includes all three form fields.
  event.preventDefault();
  if (saveUrl.disabled) return;
  const body = urlRequestBody();
  if (!body) return;
  const owner = session;
  const item = editingUrl;
  const path = item ? `/urls/${encodeURIComponent(item.id)}` : "/urls";
  pendingWrite = new AbortController();
  setUrlBusy(true);
  showMessage(urlMessage, "");
  try {
    const result = await apiRequest(path, { method: item ? "PATCH" : "POST", body, signal: pendingWrite.signal });
    if (!isMonitor(result) || (item && (item.id !== result.id || item.url !== result.url))) {
      throw new Error(invalidResponse);
    }
    pendingWrite = null;
    urlDialog.close();
    clearReceipt();
    reportSave(item, body, result);
    if (item) {
      // The full PATCH response is authoritative, including previous check history.
      const index = monitoredUrls.indexOf(item);
      monitoredUrls[index] = result;
      renderUrls();
      // The inspector button survives rendering. Only the table button needs focus restored.
      if (document.activeElement !== editSelected) {
        urlList.querySelector(`[data-id="${item.id}"] .edit`).focus();
      }
    } else {
      refreshUrls.focus({ preventScroll: true });
      urlReceipt.querySelector("tbody").append(monitorRow(result, false));
      urlReceipt.hidden = false;
      urlReceipt.open = true;
      await loadUrls(result);
    }
  } catch (error) {
    if (owner !== session) return;
    if (!error.status) {
      uncertainWrite(item, error.name === "AbortError" ? "انتظار متوقف شد." : error.message);
    } else {
      showMessage(urlMessage, error.message, "error");
    }
  } finally {
    if (owner === session) {
      pendingWrite = null;
      setUrlBusy(false);
      if (urlDialog.open && document.activeElement === cancelUrl) saveUrl.focus();
    }
  }
}

// Statistics and alerts share one selected ID, but have independent request lifetimes.
function reportControls(name) {
  // A selection change invalidates pending replies even if the user switches back.
  return {
    button: document.querySelector(`#get-${name}`),
    message: document.querySelector(`#${name}-message`),
    output: document.querySelector(`#${name}`),
    version: 0
  };
}

function resetReport(report) {
  // Discard both the visible result and ownership of any unfinished request.
  report.version++;
  report.output.replaceChildren();
  report.output.setAttribute("aria-busy", "false");
  report.button.disabled = selectedId === null;
  report.button.removeAttribute("aria-disabled");
  showMessage(report.message, "");
}

function previewDay() {
  // Read the native date as UTC even if a browser restored it without an input event.
  dayPreview.textContent = day.valueAsDate && day.validity.valid
    ? dayFormat.format(day.valueAsDate) : "";
}

function resetStatistics() {
  // The selected date has no bearing on the complete alert history.
  previewDay();
  clearFieldErrors(statisticsForm);
  resetReport(statistics);
}

function setAddressExpanded(expanded) {
  activeExpansion(serviceAddress)?.cancel();
  // A clipped preview cannot carry an inner scroll position to another service.
  expandAddress.setAttribute("aria-expanded", String(expanded));
  expandAddress.textContent = expanded ? "نمایش کوتاه‌تر" : "نمایش آدرس کامل";
  serviceAddress.classList.toggle("expanded", expanded);
}

function updateAddressControl() {
  // Keep the focused toggle available while the preview is resizing.
  if (activeExpansion(serviceAddress)) return;
  // Firefox includes a few pixels of glyph overhang even for a single line.
  expandAddress.hidden = !serviceAddress.classList.contains("expanded") &&
    serviceAddress.scrollHeight <= serviceAddress.clientHeight + 4;
}

function showMonitor(item) {
  // The inspector provides the full address even when the list shortens a path.
  reports.querySelector(".identifier").textContent = item ? "#" + item.id : "";
  serviceAddress.textContent = item?.url ?? "";
  reports.classList.toggle("single", monitoredUrls.length === 1);
  nextFailure.hidden = item?.status !== "down" || failedMonitors().length < 2;
  document.querySelector("#cadence").textContent = item ? item.interval_seconds + " ثانیه" : "";
  document.querySelector("#limit").textContent = item?.failure_threshold ?? "";
  const checked = document.querySelector("#checked");
  checked.replaceChildren();
  if (item) checked.append(utcTimestamp(item.last_checked_at));
  document.querySelector("#streak").textContent = item?.consecutive_failures ?? "";
  showStatus(reports, item?.status);
  const code = document.querySelector("#service-code");
  code.textContent = "";
  const registered = document.querySelector("#registered");
  registered.textContent = "";
  if (item) {
    code.textContent = item.last_status_code === null ? missingStatusCode(item) : "HTTP " + item.last_status_code;
    code.dir = item.last_status_code === null ? "rtl" : "ltr";
    const created = Date.parse(item.created_at);
    registered.textContent = Number.isFinite(created) ? new Date(created).toISOString().slice(0, 10) + " UTC" : "نامشخص";
  }
}

function updateNavigation() {
  // An empty list has no report destination, even if a previous URL fragment points there.
  const destination = location.hash === "#reports" && !reports.hidden ? "#reports"
    : location.hash === "#monitors" ? "#monitors" : "#top";
  for (const link of navigation.querySelectorAll("a")) {
    if (link.hash === destination) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
  syncIndicator(navigation);
}

function changeSelection(item) {
  // Retain reports on a same-ID refresh, but always update the service configuration.
  const nextId = item?.id ?? null;
  if (nextId !== selectedId) {
    selectedId = nextId;
    setAddressExpanded(false);
    day.disabled = !item;
    resetStatistics();
    resetReport(alerts);
  }
  for (const row of urlList.rows) {
    const active = Number(row.dataset.id) === selectedId;
    row.classList.toggle("selected", active);
    row.querySelector(".choose").setAttribute("aria-pressed", String(active));
  }
  reports.hidden = !item;
  for (const link of reportLinks) link.hidden = !item;
  updateNavigation();
  showMonitor(item);
  updateAddressControl();
}

async function loadReport(report, endpoint, render) {
  // Keep the other report usable while this request is running.
  if (selectedId === null || report.button.getAttribute("aria-disabled") === "true") return;
  const id = selectedId;
  // Selection and date changes clear the output. Only a retry can keep its own result.
  const previous = report.output.querySelector("time");
  if (report === statistics && previous && previous.dateTime !== day.value) resetStatistics();
  const version = report.version;
  report.button.setAttribute("aria-disabled", "true");
  report.output.setAttribute("aria-busy", "true");
  const hasResult = report.output.hasChildNodes();
  showMessage(report.message, hasResult ? "در حال به‌روزرسانی گزارش قبلی…" : "در حال دریافت اطلاعات…", "info");
  try {
    const result = await apiRequest(`/urls/${encodeURIComponent(id)}/${endpoint}`);
    if (version !== report.version) return;
    showMessage(report.message, "");
    if (result === null) throw new Error("سرور اطلاعاتی برنگرداند. دوباره تلاش کنید.");
    render(result, id);
    if (report !== statistics) reveal(report.output);
    indicateOutcome(report.button, "success");
  } catch (error) {
    if (version === report.version) {
      const stale = hasResult ? " گزارش به‌روز نشد. نتیجهٔ قبلی نمایش داده می‌شود." : "";
      showMessage(report.message, error.message + stale, "error");
      indicateOutcome(report.button, "error");
    }
  } finally {
    if (version === report.version) {
      report.button.removeAttribute("aria-disabled");
      report.output.setAttribute("aria-busy", "false");
    }
  }
}

function requestStatistics(event) {
  // Send the calendar string directly. Converting through local time can shift the day.
  event.preventDefault();
  if (statistics.button.disabled || statistics.button.getAttribute("aria-disabled") === "true") return;
  if (!day.validity.valid || !/^\d{4}-\d{2}-\d{2}$/.test(day.value)) {
    resetStatistics();
    showFieldErrors(statistics.message, [[day, "یک تاریخ معتبر برای دریافت آمار انتخاب کنید."]]);
    return;
  }
  previewDay();
  const query = new URLSearchParams({ date: day.value });
  loadReport(statistics, `statistics?${query}`, renderStatistics);
}

function renderStatistics(data, id) {
  // Keep the server's date visible when a mock returns a fixed example for other days.
  const { total_checks: total, successful_checks: successful, failed_checks: failed } = data;
  for (const count of [total, successful, failed]) {
    if (!Number.isInteger(count) || count < 0) throw new Error(invalidResponse);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date)) throw new Error(invalidResponse);
  if (data.url_id !== id) throw new Error("آمار دریافتی مربوط به آدرس انتخابی نیست.");

  const result = document.querySelector("#statistics-result").content.cloneNode(true);
  const date = result.querySelector("time");
  date.dateTime = data.date;
  date.textContent = data.date + " UTC";
  result.querySelector(".total-count").textContent = total;
  result.querySelector("strong.successful").textContent = successful;
  result.querySelector("strong.failed").textContent = failed;

  // Both tracks use one scale. A zero total has labels but no plotted area.
  if (total === 0) {
    for (const track of result.querySelectorAll(".track")) track.hidden = true;
  } else {
    const successShare = `${100 * successful / total}%`;
    result.querySelector(".track .successful").style.width = successShare;
    result.querySelector(".track .failed").style.width = `${100 * failed / total}%`;
  }
  const previous = readStatistics(statistics.output);
  statistics.output.replaceChildren(result);
  transitionStatistics(statistics.output, previous);
  const notices = [];
  if (data.date !== day.value) notices.push("تاریخ پاسخ سرور با تاریخ انتخابی متفاوت است. تاریخ آمار را در نتیجه ببینید.");
  if (total === 0) notices.push("در این روز هیچ بررسی‌ای ثبت نشده است.");
  if (notices.length) showMessage(statistics.message, notices.join(" "), "info");
}

function alertTable(items) {
  // Keep the server's ordering and the threshold recorded at each alert, including zero.
  const table = document.querySelector("#alert-history").content.cloneNode(true);
  const body = table.querySelector("tbody");
  for (const item of items) {
    const row = body.insertRow();
    // Identify individual events even when two alerts have the same timestamp.
    const identifier = row.insertCell();
    identifier.dir = "ltr";
    identifier.textContent = item.id == null ? "—" : "#" + item.id;
    row.insertCell().append(utcTimestamp(item.created_at, "نامشخص"));
    row.insertCell().textContent = item.failure_count ?? "نامشخص";
    row.insertCell().textContent = item.failure_threshold ?? "نامشخص";
  }
  return table;
}

function renderAlerts(items, id) {
  // Do not present another address's alerts as part of the selected history.
  if (!Array.isArray(items)) throw new Error(invalidResponse);
  for (const item of items) {
    if (item?.url_id !== id) throw new Error("هشدارهای دریافتی مربوط به آدرس انتخابی نیستند.");
  }
  if (!items.length) {
    alerts.output.replaceChildren();
    showMessage(alerts.message, "برای این آدرس هشداری ثبت نشده است.", "empty");
    return;
  }
  alerts.output.replaceChildren(alertTable(items));
}

// Server configuration
function openSettings() {
  // Discard unsaved edits, including those left by closing the dialog with Escape.
  baseInput.value = apiBase;
  clearFieldErrors(baseInput.form);
  showMessage(settingsMessage, "");
  openDialog(settings, settingsButton, baseInput);
}

function saveSettings(event) {
  // Let the native dialog handle cancellation without validating discarded edits.
  if (event.submitter?.value === "cancel") return;
  event.preventDefault();
  const base = normalizeBase(baseInput.value);
  if (!base) {
    showFieldErrors(settingsMessage, [[baseInput, "آدرس کامل سرور را با HTTP یا HTTPS و بدون نام کاربری، رمز عبور، علامت سؤال یا # وارد کنید."]]);
    return;
  }
  try {
    localStorage.setItem("apiBase", base);
  } catch {
    showMessage(settingsMessage, "ذخیرهٔ آدرس در مرورگر ممکن نیست.", "error");
    return;
  }
  settings.close();
  const changed = base !== apiBase;
  apiBase = base;
  if (changed && session) {
    endSession("سرور تغییر کرد. لطفاً دوباره وارد شوید.");
    return;
  }
  if (changed) password.value = "";
  clearFieldErrors(authForm);
  showMessage(session ? dashboardMessage : authMessage, "تنظیمات سرور ذخیره شد.");
}

function initialize() {
  // Remove only the transient correction when the user changes its field.
  document.addEventListener("input", (event) => {
    // Keep unrelated messages and hints when a single field changes.
    const field = event.target;
    if (field === urlAddress) encodeAddress.hidden = true;
    if (!field.hasAttribute("aria-invalid")) return;
    clearFieldError(field);
    if (field.form === authForm) showMessage(authMessage, "");
    if (field.form === urlForm) showMessage(urlMessage, "");
  });
  encodeAddress.addEventListener("click", () => {
    // Encoding is opt-in and the user can review the full string before submitting.
    urlAddress.value = new URL(urlAddress.value).href.replace(/[<>"\x60{}|^]/g, encodeURIComponent);
    clearFieldError(urlAddress);
    encodeAddress.hidden = true;
    showMessage(urlMessage, "آدرس تبدیل شد. آن را بررسی و سپس ثبت کنید.", "info");
    urlAddress.focus();
  });
  // Keep submission disabled until the script can handle credentials safely.
  authForm.addEventListener("submit", submitAuth);
  authSubmit.disabled = false;
  window.addEventListener("hashchange", updateNavigation);
  new ResizeObserver(() => syncIndicator(navigation)).observe(navigation);
  switchMode.addEventListener("click", switchAuthMode);
  settingsButton.addEventListener("click", openSettings);
  baseInput.form.addEventListener("submit", saveSettings);
  // Keep receipt labels aligned with the list without duplicating column definitions.
  urlReceipt.querySelector("table").prepend(monitoring.querySelector("thead").cloneNode(true));
  new ResizeObserver(updateAddressControl).observe(serviceAddress);
  nextFailure.addEventListener("click", () => {
    // Wrap to the first failure without changing the order of the source list.
    const failed = failedMonitors();
    const index = failed.findIndex(item => {
      // A URL string can repeat with a different failure threshold.
      return item.id === selectedId;
    });
    if (index >= 0) inspectMonitor(failed[(index + 1) % failed.length]);
  });
  expandAddress.addEventListener("click", () => {
    // Avoid a nested scrollbar even for the longest valid URL.
    const expanded = expandAddress.getAttribute("aria-expanded") === "true";
    const animation = expand(serviceAddress, () => setAddressExpanded(!expanded));
    animation?.addEventListener("finish", updateAddressControl, { once: true });
  });
  document.querySelector("#back-to-list").addEventListener("click", (event) => {
    // Keep the ordinary list anchor as a fallback if refresh removed the row.
    const current = urlList.querySelector(".selected .choose");
    if (!current || urlList.inert) return;
    event.preventDefault();
    history.replaceState(null, "", "#monitors");
    updateNavigation();
    current.focus({ preventScroll: true });
    current.scrollIntoView({ block: "center" });
  });
  day.addEventListener("input", resetStatistics);
  day.addEventListener("change", resetStatistics);
  statisticsForm.addEventListener("submit", requestStatistics);
  alerts.button.addEventListener("click", () => {
    // Alert history covers the whole monitoring period, independent of the day filter.
    loadReport(alerts, "alerts", renderAlerts);
  });
  statusSummary.addEventListener("click", (event) => {
    // The shortcut and inspector must reference the same record, even for duplicate URLs.
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    const target = monitoredUrls.find((item) => {
      // Preserve list order and choose the first matching service.
      return item.status === button.dataset.status;
    });
    if (!target) return;
    changeSelection(target);
    history.replaceState(null, "", "#monitors");
    updateNavigation();
    urlList.querySelector(`[data-id="${target.id}"] .choose`).focus();
  });
  refreshUrls.addEventListener("click", () => {
    // Manual refresh replaces earlier operation feedback with the current list.
    if (refreshUrls.getAttribute("aria-disabled") === "true") return;
    showMessage(dashboardMessage, "");
    clearReceipt();
    loadUrls();
  });
  for (const button of [addUrl, document.querySelector("#add-first")]) {
    button.addEventListener("click", () => {
      // The empty state and toolbar open the same registration form.
      openUrlForm(null, button);
    });
  }
  editSelected.addEventListener("click", () => {
    // Reuse the edit action for the current ID even if the table has been refreshed.
    const selected = monitoredUrls.find((item) => {
      // Duplicate URLs can refer to completely different settings.
      return item.id === selectedId;
    });
    if (selected) openUrlForm(selected, editSelected);
  });
  urlForm.addEventListener("submit", submitUrl);
  cancelUrl.addEventListener("click", () => {
    // Cancel before submission, or stop waiting without implying a rollback.
    if (pendingWrite) pendingWrite.abort();
    else urlDialog.close();
  });
  urlDialog.addEventListener("cancel", (event) => {
    // Use the same uncertain-outcome path for Escape and the visible action.
    if (!pendingWrite) return;
    event.preventDefault();
    pendingWrite.abort();
  });
  logout.addEventListener("click", () => {
    // Logout is local because the API defines no revocation endpoint.
    endSession("از حساب خود خارج شدید.");
  });

  try {
    apiBase = normalizeBase(localStorage.getItem("apiBase") || "") || apiBase;
    restoreSession();
  } catch {
    showMessage(authMessage, "بازیابی تنظیمات یا نشست ممکن نیست. تنظیمات مرورگر را بررسی کنید.", "error");
  }
}

initialize();
