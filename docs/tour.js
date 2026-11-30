/* Guided tour: eight short steps over the main parts of the page, in the current language */
(function () {
  "use strict";
  const TARGETS = [".hero", "#map", "#kpis", "#compare-card", "#inputs", "#parity-card", "#ranking", "#report-btn"];
  const box = document.getElementById("tour");
  let step = -1;

  function clearFocus() {
    document.querySelectorAll(".tour-focus").forEach((el) => el.classList.remove("tour-focus"));
  }

  function place(el) {
    const r = el.getBoundingClientRect();
    const bw = box.offsetWidth, bh = box.offsetHeight;
    const vw = window.innerWidth, vh = window.innerHeight;
    let top = r.bottom + 12;
    if (top + bh > vh - 8) top = Math.max(8, r.top - bh - 12);
    if (top < 8 || r.height > vh * 0.6) top = Math.min(vh - bh - 16, Math.max(70, r.top + 16));
    let left = Math.min(Math.max(8, r.left), vw - bw - 8);
    box.style.top = top + "px";
    box.style.left = left + "px";
  }

  function render() {
    const { t } = window.GL_APP;
    const steps = t("tour");
    if (step < 0 || step >= steps.length) return close();
    const el = document.querySelector(TARGETS[step]);
    clearFocus();
    if (el.tagName === "DETAILS") el.open = true;
    el.classList.add("tour-focus");
    el.scrollIntoView({ behavior: "instant", block: "center" });
    const last = step === steps.length - 1;
    box.innerHTML =
      `<h4>${steps[step][0]}</h4><p>${steps[step][1]}</p>` +
      `<div class="row"><span class="count">${step + 1} / ${steps.length}</span><span>` +
      `<button class="close">${t("tour_close")}</button> ` +
      (step > 0 ? `<button class="prev">${t("tour_prev")}</button> ` : "") +
      `<button class="next">${last ? t("tour_done") : t("tour_next")}</button></span></div>`;
    box.style.display = "block";
    place(el);
    box.querySelector(".close").onclick = close;
    box.querySelector(".next").onclick = () => { step++; render(); };
    const prev = box.querySelector(".prev");
    if (prev) prev.onclick = () => { step--; render(); };
  }

  function close() {
    step = -1;
    clearFocus();
    box.style.display = "none";
  }

  function start() { step = 0; render(); }

  document.getElementById("tour-start").addEventListener("click", start);
  document.getElementById("tour-start-2").addEventListener("click", start);
  document.addEventListener("keydown", (e) => {
    if (step < 0) return;
    if (e.key === "Escape") close();
    if (e.key === "ArrowRight") { step++; render(); }
    if (e.key === "ArrowLeft" && step > 0) { step--; render(); }
  });
  window.addEventListener("resize", () => { if (step >= 0) render(); });

  window.GL_TOUR = { start, refresh: () => { if (step >= 0) render(); } };
})();
