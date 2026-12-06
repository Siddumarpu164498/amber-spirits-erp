// Apply the saved theme before first paint to avoid a flash (loaded synchronously from index.html).
(function () {
  try {
    var t = localStorage.getItem('wsm-theme') || 'dark'; // brand default: dark, like amberspiritsindia.com
    var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    if (dark) document.documentElement.classList.add('dark');
  } catch {}
})();
