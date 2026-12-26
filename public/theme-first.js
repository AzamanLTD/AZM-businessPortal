// Light or dark before the first paint. In a file of its own, because the
// portal allows no script written inside a page (vercel.json).
(function () {
  try {
    // Light or dark is each person's own (see src/lib/look/store.js);
    // the older single switch is still read for whoever set it.
    var comfort = JSON.parse(localStorage.getItem('az-comfort') || 'null');
    var mode = comfort && comfort.mode ? comfort.mode
      : (JSON.parse(localStorage.getItem('az-dark-mode') || 'false') === true ? 'dark' : 'light');
    var dark = mode === 'dark' || (mode === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (dark) document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
  } catch (e) { /* light */ }
})();
