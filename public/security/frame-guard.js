/* Clickjacking guard. GitHub Pages can't send the X-Frame-Options or CSP frame-ancestors headers, and
   frame-ancestors is ignored in a <meta> policy, so a page that finds itself inside another site's frame hides
   itself and tries to open in the top window instead. Same-site frames (none today) are allowed.
   See docs/SECURITY_REPORT.md (clickjacking) for the header to add if a CDN is put in front of the site. */
(function () {
  try {
    if (window.top === window.self) return;
    var sameSite = false;
    try {
      sameSite = window.top.location.origin === window.location.origin;
    } catch (e) {
      sameSite = false;
    }
    if (sameSite) return;
    document.documentElement.style.display = "none";
    try {
      window.top.location.replace(window.location.href);
    } catch (e) {
      /* Sandboxed frame without top navigation: the page stays hidden. */
    }
  } catch (e) {
    /* Never break the page because of the guard itself. */
  }
})();
