// Run independently of the versioned entry module, which may itself be missing.
(() => {
  const dialog = document.getElementById('load-error');
  const offerReload = () => {
    if (!dialog.open) dialog.showModal();
  };

  window.addEventListener('error', ({ target }) => {
    if (target instanceof HTMLScriptElement && target.type === 'module') offerReload();
  }, true);
  // Let the page's error boundary handle the failed import. Other open sheets
  // can still contain edits, so never reload them without an explicit choice.
  window.addEventListener('vite:preloadError', offerReload);
  document.getElementById('reload-page').addEventListener('click', () => window.location.reload());
})();
