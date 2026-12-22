// Runs before the page is drawn, so it never flashes the wrong colours. src/theme.ts does the rest.
(function () {
  var choice = null;
  try { choice = localStorage.getItem('theme'); } catch (e) { /* storage is switched off */ }
  document.documentElement.dataset.theme =
    choice === 'light' || choice === 'dark' ? choice : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
})();
