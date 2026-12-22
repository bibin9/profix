/* 22 Dec (UAT deep test: Low Stock opened as a blank white page). When a new version goes live, the page can arrive while its
 * main file is not there yet; nothing of the app has started then, so nothing in it can show a message. This small file,
 * outside the app, tries again by itself (after 2, 5 and 10 seconds, on the same screen), then leaves the Reload button. */
(function () {
  var KEY = 'profix:boot-tries', WAIT = [2000, 5000, 10000], done = false
  function tries() { try { var v = JSON.parse(sessionStorage.getItem(KEY) || 'null'); return v && Date.now() - v.at < 60000 ? v.n : 0 } catch (e) { return WAIT.length } }
  function failed() {
    if (done || !document.getElementById('boot')) return
    done = true
    document.getElementById('boot').classList.add('boot-now')
    var n = tries()
    if (n >= WAIT.length) return
    setTimeout(function () {
      try { sessionStorage.setItem(KEY, JSON.stringify({ n: n + 1, at: Date.now() })) } catch (e) { return }
      location.reload()
    }, WAIT[n])
  }
  // a script that cannot be loaded does not bubble its error, so it is caught on the way down
  window.addEventListener('error', function (e) { if (e.target && e.target.tagName === 'SCRIPT') failed() }, true)
  document.addEventListener('click', function (e) { if (e.target && e.target.id === 'boot-reload') { e.preventDefault(); location.reload() } })
})()
