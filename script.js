const authForm = document.querySelector("#auth-form");
const switchMode = document.querySelector("#switch-mode");
const settings = document.querySelector("#settings");
let registering = false;

function switchAuthMode() {
  // Keep the username but never carry a password between login and registration.
  registering = !registering;
  authForm.elements.password.value = "";
  authForm.elements.password.autocomplete = registering ? "new-password" : "current-password";

  document.querySelector("#auth-title").textContent = registering
    ? "ایجاد حساب کاربری" : "ورود به حساب کاربری";
  document.querySelector("#auth-description").textContent = registering
    ? "برای ثبت‌نام، یک نام کاربری و رمز عبور انتخاب کنید."
    : "برای ورود به داشبورد، اطلاعات حساب خود را وارد کنید.";
  document.querySelector("#auth-submit").textContent = registering ? "ثبت‌نام" : "ورود به داشبورد";
  document.querySelector("#auth-question").textContent = registering
    ? "حساب کاربری دارید؟" : "حساب کاربری ندارید؟";
  switchMode.textContent = registering ? "وارد شوید" : "ثبت‌نام کنید";
  authForm.elements.username.focus();
}

function openSettings() {
  // Discard unsaved edits, including those left by closing the dialog with Escape.
  document.querySelector("#settings-form").reset();
  settings.showModal();
}

switchMode.addEventListener("click", switchAuthMode);
document.querySelector("#open-settings").addEventListener("click", openSettings);
