/* Loaded in the page at /chip-lab/, before the public introduction. A signed-in visitor gets the workspace there, so
   the introduction, which is in the page's HTML for visitors and search engines, is kept hidden for them while the
   app starts. It only looks for a session cookie; whether it is valid is decided by ChipLabAuthGuard, which also
   removes the class. The timer brings the introduction back if the app never starts. */
(function () {
  try {
    if (!/(^|;\s*)sb-[^=;]+-auth-token(\.\d+)?=/.test(document.cookie)) return;
    var root = document.documentElement;
    root.classList.add("chip-lab-opening");
    setTimeout(function () {
      root.classList.remove("chip-lab-opening");
    }, 10000);
  } catch (e) {
    /* Without cookies there is no session to wait for. */
  }
})();
