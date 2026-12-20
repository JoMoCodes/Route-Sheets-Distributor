// Points every "Download" link at the newest installer file, so people get the
// file straight away instead of landing on GitHub's release page.
// If GitHub can't be reached, the links keep going to the release page.
(function () {
  var RELEASE_API = 'https://api.github.com/repos/JoMoCodes/Route-Sheets-Distributor/releases/latest';

  function mb(bytes) { return Math.round(bytes / 1048576) + ' MB'; }

  function fill(release) {
    var assets = release.assets || [];
    var setup = assets.find(function (a) { return /-Setup-.*\.exe$/i.test(a.name); });
    var portable = assets.find(function (a) { return /-portable\.exe$/i.test(a.name); });
    var version = String(release.tag_name || '').replace(/^v/, '');

    document.querySelectorAll('[data-download="setup"]').forEach(function (el) {
      if (setup) el.href = setup.browser_download_url;
    });
    document.querySelectorAll('[data-download="portable"]').forEach(function (el) {
      if (portable) el.href = portable.browser_download_url;
    });
    document.querySelectorAll('[data-download-info]').forEach(function (el) {
      if (!setup) return;
      el.textContent = 'Version ' + version + ' · Windows 10 or 11 · ' + mb(setup.size);
    });
    document.querySelectorAll('[data-file-name="setup"]').forEach(function (el) {
      if (setup) el.textContent = setup.name;
    });
    document.querySelectorAll('[data-file-name="portable"]').forEach(function (el) {
      if (portable) el.textContent = portable.name;
    });
  }

  if (window.fetch) {
    fetch(RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (release) { if (release) fill(release); })
      .catch(function () { /* keep the release page links */ });
  }

  // Arrived from the home page's Download button.
  if (/[?&]downloaded=1/.test(window.location.search)) {
    var shown = document.getElementById('after-download');
    if (shown) shown.hidden = false;
  }

  // After someone clicks Download, show them what to do next.
  document.querySelectorAll('[data-download]').forEach(function (el) {
    el.addEventListener('click', function () {
      var next = document.getElementById('after-download');
      if (!next) {
        // On the home page: start the download, then open the guide at the install step.
        setTimeout(function () { window.location.href = '/start?downloaded=1#install'; }, 800);
        return;
      }
      next.hidden = false;
      setTimeout(function () {
        var target = document.getElementById(el.getAttribute('data-next') || 'install');
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 400);
    });
  });
})();
