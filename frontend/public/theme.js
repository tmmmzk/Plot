// Run before styles load, including when the server disallows inline scripts.
(() => {
  let theme = "system";
  try { theme = localStorage.getItem("plot-theme") || "system"; } catch {}
  const resolved = theme === "light" || theme === "dark"
    ? theme : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
})();
