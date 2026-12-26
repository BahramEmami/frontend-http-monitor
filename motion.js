const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const root = document.documentElement;

function play(element, frames, timing = "state") {
  if (reducedMotion.matches || !element.getClientRects().length) return;
  const styles = getComputedStyle(root);
  return element.animate(frames, {
    duration: parseFloat(styles.getPropertyValue("--motion-" + timing)),
    easing: styles.getPropertyValue("--ease-standard").trim()
  });
}

export function syncIndicator(nav) {
  const active = nav.querySelector("[aria-current]");
  if (!active || nav.hidden || !nav.clientWidth) return;
  nav.style.setProperty("--indicator-x", active.offsetLeft + "px");
  nav.style.setProperty("--indicator-scale", active.offsetWidth / nav.clientWidth);
  nav.dataset.indicator = "";
}

export function openDialog(dialog, opener, field) {
  dialog.getAnimations().find(animation => animation.id === "dialog-opening")?.cancel();
  const focusPreference = field.autofocus;
  field.autofocus = true;
  dialog.showModal();
  field.autofocus = focusPreference;

  if (reducedMotion.matches) return;
  const panel = dialog.getBoundingClientRect();
  const anchor = opener.getBoundingClientRect();
  const x = anchor.left + anchor.width / 2 - panel.left;
  const y = anchor.top + anchor.height / 2 - panel.top;
  const origin = `${Math.max(0, Math.min(x, panel.width))}px ${Math.max(0, Math.min(y, panel.height))}px`;
  const animation = play(dialog, [
    { opacity: .9, transform: "scale(.97)", transformOrigin: origin },
    { opacity: 1, transform: "scale(1)", transformOrigin: origin }
  ], "dialog");
  if (animation) animation.id = "dialog-opening";
}

export function reveal(element) {
  play(element, [{ opacity: .9, transform: "translateY(2px)" }, { opacity: 1, transform: "none" }]);
}

export function acknowledge(element, type) {
  const color = { success: "up", error: "down", warning: "pending" }[type];
  if (!color) return;
  play(element, [
    { backgroundColor: `color-mix(in srgb, var(--${color}) 12%, transparent)` },
    { backgroundColor: "transparent" }
  ], "state");
}

const outcomes = new WeakMap();

export function indicateOutcome(button, outcome) {
  if (reducedMotion.matches) return;
  clearTimeout(outcomes.get(button));
  button.dataset.outcome = outcome;
  const duration = parseFloat(getComputedStyle(root).getPropertyValue("--motion-state"));
  outcomes.set(button, setTimeout(() => {
    delete button.dataset.outcome;
    outcomes.delete(button);
  }, duration));
}

export function activeExpansion(element) {
  return element.getAnimations().find(animation => animation.id === "address-expansion");
}

export function expand(element, update) {
  const before = element.getBoundingClientRect().height;
  update();
  const after = element.getBoundingClientRect().height;
  if (before === after) return;
  const animation = play(element, [{ maxHeight: before + "px" }, { maxHeight: after + "px" }]);
  if (animation) animation.id = "address-expansion";
  return animation;
}

export function readStatistics(output) {
  if (reducedMotion.matches || !output.querySelector("time")) return null;
  return {
    numbers: [...output.querySelectorAll("strong")].map(number => number.textContent),
    bars: [...output.querySelectorAll(".track span")].map(bar => bar.getBoundingClientRect())
  };
}

export function transitionStatistics(output, previous) {
  if (!previous) {
    for (const track of output.querySelectorAll(".track:not([hidden])")) {
      play(track, [{ clipPath: "inset(0 0 0 100%)" }, { clipPath: "inset(0)" }]);
    }
    return;
  }
  for (const [index, number] of [...output.querySelectorAll("strong")].entries()) {
    if (number.textContent !== previous.numbers[index]) {
      play(number, [{ opacity: .9, transform: "translateY(3px)" }, { opacity: 1, transform: "none" }]);
    }
  }
  for (const [index, bar] of [...output.querySelectorAll(".track span")].entries()) {
    const before = previous.bars[index];
    const after = bar.getBoundingClientRect();
    if (!before?.width || !after.width || (before.left === after.left && before.width === after.width)) continue;
    play(bar, [
      { transformOrigin: "left", transform: `translateX(${before.left - after.left}px) scaleX(${before.width / after.width})` },
      { transformOrigin: "left", transform: "none" }
    ]);
  }
}
