/* URROW Store loader — постоянная ссылка, всегда загружает актуальную версию магазина (ES5) */
(function () {
    'use strict';
    if (window.__urrow_loader) return;
    window.__urrow_loader = true;

    var VERSION_URL = 'https://raw.githubusercontent.com/k1run9/urrowstore/main/version.json';
    var FALLBACK_URL = 'https://cdn.jsdelivr.net/gh/k1run9/urrowstore@v4.5.0/store.js';
    var ALLOWED = /^https:\/\/cdn\.jsdelivr\.net\/gh\/k1run9\/urrowstore@[A-Za-z0-9._-]+\/store\.js$/i;

    var done = false;
    var timer = null;

    function loadScript(url, onError) {
        try {
            var s = document.createElement('script');
            s.type = 'text/javascript';
            s.async = true;
            s.src = url;
            s.onerror = function () { if (onError) onError(); };
            (document.head || document.body || document.documentElement).appendChild(s);
        } catch (e) {
            if (onError) onError();
        }
    }

    function loadStore(url) {
        if (url && ALLOWED.test(url)) {
            loadScript(url, function () {
                if (url !== FALLBACK_URL) loadScript(FALLBACK_URL);
            });
        } else {
            loadScript(FALLBACK_URL);
        }
    }

    function finish(url) {
        if (done) return;
        done = true;
        if (timer) { try { clearTimeout(timer); } catch (e) {} }
        loadStore(url);
    }

    timer = setTimeout(function () { finish(''); }, 7000);

    try {
        var xhr = new XMLHttpRequest();
        xhr.open('GET', VERSION_URL + '?t=' + new Date().getTime(), true);
        try { xhr.timeout = 6000; } catch (e0) {}
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            var url = '';
            if (xhr.status >= 200 && xhr.status < 300) {
                try {
                    var d = JSON.parse(xhr.responseText);
                    if (d && typeof d.url === 'string') url = d.url;
                } catch (e1) {}
            }
            finish(url);
        };
        xhr.onerror = function () { finish(''); };
        xhr.ontimeout = function () { finish(''); };
        xhr.send();
    } catch (e) {
        finish('');
    }
})();
