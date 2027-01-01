/* Google Analytics (gtag.js) start-up, loaded as a file so the Content Security Policy needs no inline-script
   exception. The measurement id comes from the data-ga-id attribute that GoogleAnalytics.tsx sets. */
(function () {
  var s = document.currentScript;
  var id = s && s.getAttribute("data-ga-id");
  if (!id || !/^G-[A-Z0-9]{4,20}$/.test(id)) return;
  window.dataLayer = window.dataLayer || [];
  function gtag() {
    window.dataLayer.push(arguments);
  }
  window.gtag = window.gtag || gtag;
  gtag("js", new Date());
  /* The address of an invitation or of a sign-in link holds a secret: Google Analytics gets the page without it. */
  var l = window.location;
  var secret = /[#?&](t|code|token|token_hash|access_token|refresh_token)=/.test(l.search + l.hash);
  gtag("config", id, secret ? { page_location: l.origin + l.pathname } : {});
  /* Events tracked before this file ran are waiting for it (src/lib/analytics.ts). */
  window.dispatchEvent(new Event("semitree:analytics-ready"));
})();
