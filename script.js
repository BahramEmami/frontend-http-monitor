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
const urlLimit = 20;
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
  return new Error(translation || detail || `درخواست ناموفق بود (کد ${response.status}).`);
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

export async function apiRequest(path, { method = "GET", body } = {}) {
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

  let response;
  let data;
  try {
    response = await fetch(apiBase + path, options);
    // A protected 401 invalidates the session even if its body is unreadable.
    if (!protectedRoute || response.status !== 401) data = await readResponse(response);
  } catch (error) {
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
}

function fieldError(field, area, message) {
  // Focus the first invalid field and associate it with its Persian explanation.
  showMessage(area, message, "error");
  field.setAttribute("aria-invalid", "true");
  field.setAttribute("aria-errormessage", area.id);
  field.focus();
}

function clearFieldErrors(form) {
  // A previous validation failure must not describe a later submission.
  for (const field of form.querySelectorAll("[aria-invalid]")) {
    field.removeAttribute("aria-invalid");
    field.removeAttribute("aria-errormessage");
  }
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
  currentUser.textContent = session.username;
  currentUser.hidden = false;
  logout.hidden = false;
  navigation.hidden = dashboard.hidden = false;
  loadUrls();
}

function endSession(message, type = "success") {
  // Remove only this application's session. The server preference survives logout.
  session = null;
  navigation.hidden = dashboard.hidden = true;
  clearUrls();
  currentUser.textContent = "";
  currentUser.hidden = true;
  logout.hidden = true;
  for (const form of dashboard.querySelectorAll("form")) form.reset();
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
  if (!usernamePattern.test(username.value)) {
    fieldError(username, authMessage, "نام کاربری باید ۳ تا ۳۲ نویسه و فقط شامل حروف انگلیسی، عدد و زیرخط (_) باشد.");
    return false;
  }
  // Count Unicode characters rather than UTF-16 code units.
  const length = Array.from(password.value).length;
  if (length < 8 || length > 64) {
    fieldError(password, authMessage, "رمز عبور باید بین ۸ تا ۶۴ نویسه باشد.");
    return false;
  }
  return true;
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

function monitorRow(item, editable = true) {
  // Duplicate addresses are valid. The numeric ID identifies the selected record.
  const row = document.querySelector("#url-row").content.firstElementChild.cloneNode(true);
  const address = row.querySelector(".address");
  // Keep the host prominent while preserving the original string for copying.
  const protocol = document.createElement("span");
  protocol.textContent = item.url.match(/^https?:\/\//i)?.[0] ?? "";
  if (protocol.textContent && protocol.textContent.length < item.url.length) {
    address.append(protocol, item.url.slice(protocol.textContent.length));
  } else {
    address.textContent = item.url;
  }
  address.title = item.url;
  row.querySelector(".monitor-id").textContent = item.id;
  showStatus(row, item.status);
  row.querySelector(".interval").textContent = item.interval_seconds;
  row.querySelector(".threshold").textContent = item.failure_threshold;
  row.querySelector(".failures").textContent = item.consecutive_failures;
  const code = row.querySelector(".http-code");
  code.textContent = item.last_status_code ?? "بررسی نشده";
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
  choose.setAttribute("aria-label", `آمار و هشدارهای ${item.url}، شناسهٔ ${item.id}`);
  edit.setAttribute("aria-label", `ویرایش تنظیمات آدرس با شناسهٔ ${item.id}`);
  row.addEventListener("click", (event) => {
    // Editing and copying text must leave the current report context intact.
    if (edit.contains(event.target)) {
      openUrlForm(item);
    } else if (!event.detail || window.getSelection().isCollapsed) {
      changeSelection(item);
      if (location.hash !== "#reports") location.hash = "reports";
      reports.focus({ preventScroll: true });
      reports.scrollIntoView({ block: "nearest" });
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
    const status = statusLabels[button.dataset.status];
    button.setAttribute("aria-label", `${count} آدرس ${status}. ${button.title}`);
  }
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
  refreshUrls.disabled = busy;
  addUrl.disabled = busy || monitoredUrls.length >= urlLimit;
  editSelected.disabled = busy;
  urlList.inert = busy;
  statusSummary.inert = busy;
  monitoring.setAttribute("aria-busy", String(busy));
  urlList.setAttribute("aria-busy", String(busy));
}

async function loadUrls(created = null) {
  // A fresh list can differ from the POST response, especially on the mock server.
  const owner = session;
  setListBusy(true);
  showMessage(listMessage, "در حال دریافت فهرست آدرس‌ها…", "info");
  try {
    const result = await apiRequest("/urls");
    if (!Array.isArray(result) || !result.every(isMonitor)) throw new Error(invalidResponse);
    monitoredUrls = result;
    renderUrls();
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
    }
  } catch (error) {
    if (owner === session) {
      const stale = !statusSummary.hidden ? " فهرست به‌روز نشد. اطلاعات قبلی نمایش داده می‌شود." : "";
      showMessage(listMessage, error.message + stale, "error");
    }
  } finally {
    if (owner === session) setListBusy(false);
  }
}

function clearReceipt() {
  // Receipts belong to one operation and should not outlive the session.
  urlReceipt.hidden = true;
  urlReceipt.querySelector("tbody").replaceChildren();
}

function clearUrls() {
  // A protected 401 can arrive while the modal still holds private form values.
  monitoredUrls = [];
  changeSelection(null);
  statusSummary.hidden = monitoring.hidden = true;
  for (const count of statusSummary.querySelectorAll("strong")) count.textContent = "";
  for (const button of statusSummary.querySelectorAll("button")) button.removeAttribute("aria-label");
  editingUrl = null;
  urlList.replaceChildren();
  setListBusy(false);
  clearReceipt();
  showMessage(listMessage, "");
  urlDialog.close();
  urlForm.reset();
  showMessage(urlMessage, "");
  setUrlBusy(false);
}

// Registration and editing use the same dialog and numeric constraints.
function openUrlForm(item) {
  // Only creation accepts a new address. Edits keep the URL and history intact.
  editingUrl = item;
  urlForm.reset();
  clearFieldErrors(urlForm);
  showMessage(urlMessage, "");
  document.querySelector("#url-title").textContent = item ? "ویرایش تنظیمات پایش" : "افزودن آدرس";
  if (item) {
    urlAddress.value = item.url;
    interval.value = item.interval_seconds;
    threshold.value = item.failure_threshold;
  }
  setUrlBusy(false);
  urlDialog.showModal();
  (item ? interval : urlAddress).focus();
}

function urlRequestBody() {
  // Validate the original string, without rewriting it or checking for duplicates.
  clearFieldErrors(urlForm);
  const body = {};
  if (!editingUrl) {
    if (monitoredUrls.length >= urlLimit) {
      showMessage(urlMessage, limitMessage, "error");
      return null;
    }
    const value = urlAddress.value;
    if (!/^https?:\/\/[^/]/.test(value) || /[\s\\]/.test(value) || !URL.canParse(value)) {
      fieldError(urlAddress, urlMessage, "یک آدرس معتبر با پیشوند HTTP یا HTTPS وارد کنید.");
      return null;
    }
    if (Array.from(value).length > 2048) {
      fieldError(urlAddress, urlMessage, "آدرس نباید بیش از ۲۰۴۸ نویسه باشد.");
      return null;
    }
    body.url = value;
  }

  // Native range and step checks reject blanks and fractions while allowing zero.
  if (!interval.validity.valid || !Number.isInteger(interval.valueAsNumber)) {
    fieldError(interval, urlMessage, "بازهٔ پایش باید عدد صحیحی بین ۳۰ و ۳۰۰ ثانیه باشد.");
    return null;
  }
  if (!threshold.validity.valid || !Number.isInteger(threshold.valueAsNumber)) {
    fieldError(threshold, urlMessage, "آستانهٔ خطا باید عدد صحیحی بین ۰ و ۱۰۰ باشد.");
    return null;
  }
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
  saveUrl.disabled = cancelUrl.disabled = busy;
  interval.readOnly = threshold.readOnly = busy;
  urlAddress.readOnly = busy || Boolean(editingUrl);
  saveUrl.textContent = busy ? "در حال ذخیره…" : (editingUrl ? "ذخیرهٔ تغییرات" : "ثبت آدرس");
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
  setUrlBusy(true);
  showMessage(urlMessage, "");
  try {
    const result = await apiRequest(path, { method: item ? "PATCH" : "POST", body });
    if (!isMonitor(result) || (item && (item.id !== result.id || item.url !== result.url))) {
      throw new Error(invalidResponse);
    }
    urlDialog.close();
    clearReceipt();
    if (item) {
      // The full PATCH response is authoritative, including previous check history.
      const index = monitoredUrls.indexOf(item);
      monitoredUrls[index] = result;
      renderUrls();
      showMessage(dashboardMessage, `تنظیمات آدرس با شناسهٔ ${result.id} به‌روز شد.`);
      // The inspector button survives rendering. Only the table button needs focus restored.
      if (document.activeElement !== editSelected) {
        urlList.querySelector(`[data-id="${item.id}"] .edit`).focus();
      }
    } else {
      showMessage(dashboardMessage, `آدرس با شناسهٔ ${result.id} ثبت شد.`);
      urlReceipt.querySelector("tbody").append(monitorRow(result, false));
      urlReceipt.hidden = false;
      urlReceipt.open = true;
      await loadUrls(result);
    }
  } catch (error) {
    if (owner === session) showMessage(urlMessage, error.message, "error");
  } finally {
    if (owner === session) setUrlBusy(false);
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
  showMessage(report.message, "");
}

function resetStatistics() {
  // The selected date has no bearing on the complete alert history.
  clearFieldErrors(statisticsForm);
  resetReport(statistics);
}

function showMonitor(item) {
  // Show the complete address here so table rows can stay compact even for long paths.
  reports.querySelector(".identifier").textContent = item ? "#" + item.id : "";
  document.querySelector("#service-address").textContent = item?.url ?? "";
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
    code.textContent = item.last_status_code === null ? "بررسی نشده" : "HTTP " + item.last_status_code;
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
}

function changeSelection(item) {
  // Retain reports on a same-ID refresh, but always update the service configuration.
  const nextId = item?.id ?? null;
  if (nextId !== selectedId) {
    selectedId = nextId;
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
}

async function loadReport(report, endpoint, render) {
  // Keep the other report usable while this request is running.
  if (selectedId === null || report.button.disabled) return;
  const id = selectedId;
  // Selection and date changes clear the output. Only a retry can keep its own result.
  const previous = report.output.querySelector("time");
  if (report === statistics && previous && previous.dateTime !== day.value) resetStatistics();
  const version = report.version;
  report.button.disabled = true;
  report.output.setAttribute("aria-busy", "true");
  const hasResult = report.output.hasChildNodes();
  showMessage(report.message, hasResult ? "در حال به‌روزرسانی گزارش قبلی…" : "در حال دریافت اطلاعات…", "info");
  try {
    const result = await apiRequest(`/urls/${encodeURIComponent(id)}/${endpoint}`);
    if (version !== report.version) return;
    showMessage(report.message, "");
    if (result === null) throw new Error("سرور اطلاعاتی برنگرداند. دوباره تلاش کنید.");
    render(result, id);
  } catch (error) {
    if (version === report.version) {
      const stale = hasResult ? " گزارش به‌روز نشد. نتیجهٔ قبلی نمایش داده می‌شود." : "";
      showMessage(report.message, error.message + stale, "error");
    }
  } finally {
    if (version === report.version) {
      report.button.disabled = false;
      report.output.setAttribute("aria-busy", "false");
    }
  }
}

function requestStatistics(event) {
  // Send the calendar string directly. Converting through local time can shift the day.
  event.preventDefault();
  if (statistics.button.disabled) return;
  if (!day.validity.valid || !/^\d{4}-\d{2}-\d{2}$/.test(day.value)) {
    resetStatistics();
    fieldError(day, statistics.message, "یک تاریخ معتبر برای دریافت آمار انتخاب کنید.");
    return;
  }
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
  statistics.output.replaceChildren(result);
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
  settings.showModal();
}

function saveSettings(event) {
  // Let the native dialog handle cancellation without validating discarded edits.
  if (event.submitter?.value === "cancel") return;
  event.preventDefault();
  const base = normalizeBase(baseInput.value);
  if (!base) {
    fieldError(baseInput, settingsMessage, "آدرس کامل سرور را با HTTP یا HTTPS و بدون نام کاربری، رمز عبور، علامت سؤال یا # وارد کنید.");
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
  // Keep submission disabled until the script can handle credentials safely.
  authForm.addEventListener("submit", submitAuth);
  authSubmit.disabled = false;
  window.addEventListener("hashchange", updateNavigation);
  switchMode.addEventListener("click", switchAuthMode);
  settingsButton.addEventListener("click", openSettings);
  baseInput.form.addEventListener("submit", saveSettings);
  // Keep receipt labels aligned with the list without duplicating column definitions.
  urlReceipt.querySelector("table").prepend(monitoring.querySelector("thead").cloneNode(true));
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
    urlList.querySelector(`[data-id="${target.id}"] .choose`).focus();
  });
  refreshUrls.addEventListener("click", () => {
    // Manual refresh replaces earlier operation feedback with the current list.
    showMessage(dashboardMessage, "");
    clearReceipt();
    loadUrls();
  });
  for (const button of [addUrl, document.querySelector("#add-first")]) {
    button.addEventListener("click", () => {
      // The empty state and toolbar open the same registration form.
      openUrlForm(null);
    });
  }
  editSelected.addEventListener("click", () => {
    // Reuse the edit action for the current ID even if the table has been refreshed.
    const selected = monitoredUrls.find((item) => {
      // Duplicate URLs can refer to completely different settings.
      return item.id === selectedId;
    });
    if (selected) openUrlForm(selected);
  });
  urlForm.addEventListener("submit", submitUrl);
  cancelUrl.addEventListener("click", () => {
    // Discard local edits without sending a PATCH.
    urlDialog.close();
  });
  urlDialog.addEventListener("cancel", (event) => {
    // Escape cannot cancel a write that has already reached the server.
    if (saveUrl.disabled) event.preventDefault();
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
