(function initColorSchemeMeta() {
  try {
    var saved = window.localStorage.getItem("color-scheme");
    if (saved === "light" || saved === "dark") {
      var meta = document.querySelector('meta[name="color-scheme"]');
      if (meta) {
        meta.setAttribute("content", saved);
      }
    }
    window.localStorage.removeItem("studio-palette");
    document.documentElement.removeAttribute("data-palette");
  } catch (e) {
    // Ignore storage access errors; fall back to defaults.
  }
})();
