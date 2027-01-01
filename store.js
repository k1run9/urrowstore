/* URROW Store Premium — менеджер плагинов для Lampa (ES5) */
(function () {
    'use strict';
    if (window.__urrow_store) return;
    window.__urrow_store = true;

    var PLUGINS_URL = 'https://raw.githubusercontent.com/k1run9/urrowstore/main/plugins.json';
    var CATALOG_URL = 'https://raw.githubusercontent.com/k1run9/urrowstore/main/catalog.json';
    var VERSION_URL = 'https://raw.githubusercontent.com/k1run9/urrowstore/main/version.json';
    var STABLE_URL = 'https://cdn.jsdelivr.net/gh/k1run9/urrowstore@v4.6.0/loader.js';
    var CACHE_KEY = 'urrow_catalog_cache';
    var CACHE_TIME_KEY = 'urrow_catalog_cache_time';
    var REGISTRY_KEY = 'urrow_registry';
    var CACHE_TTL = 3 * 3600 * 1000;
    var STORE_VERSION = '4.6.0';

    function log() { try { console.log.apply(console, ['[urrowstore]'].concat(Array.prototype.slice.call(arguments))); } catch (e) {} }
    function logErr() { try { console.error.apply(console, ['[urrowstore]'].concat(Array.prototype.slice.call(arguments))); } catch (e) {} }
    function notify(msg) { try { Lampa.Noty.show(msg); } catch (e) {} }

    function safePreview(url) {
        if (!url) return '';
        var u = String(url).replace(/^\s+|\s+$/g, '');
        return /^https?:\/\//i.test(u) ? u : '';
    }

    function esc(s) {
        if (s === null || typeof s === 'undefined') return '';
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function normalizeSetup(v) {
        return (v === 'required' || v === 'optional') ? v : 'ready';
    }

    function normalizePricing(v) {
        return (v === 'paid' || v === 'freemium') ? v : (v === 'free' ? 'free' : null);
    }
    function pricingOf(p) {
        var v = p && p.pricing;
        return (v === 'free' || v === 'paid' || v === 'freemium') ? v : null;
    }
    function pricingBadgeLabel(v) {
        if (v === 'free') return '🎁 Бесплатно';
        if (v === 'paid') return '💳 Платно';
        if (v === 'freemium') return '◐ Полубесплатно';
        return '';
    }
    function pricingBadgeHtml(p) {
        var v = pricingOf(p);
        if (!v) return '';
        return '<span class="us-pricing us-pricing--' + v + '">' + esc(pricingBadgeLabel(v)) + '</span>';
    }

    function storageGet(key, empty) {
        try { return Lampa.Storage.get(key, empty); } catch (e) { return empty; }
    }
    function storageSet(key, val) {
        try { Lampa.Storage.set(key, val); } catch (e) {}
    }

    function findContainer(selectors) {
        for (var i = 0; i < selectors.length; i++) {
            try {
                var el = $(selectors[i]);
                if (el && el.length) return el.eq(0);
            } catch (e) {}
        }
        return null;
    }

    function lampaDigital() {
        try {
            if (Lampa.Manifest && typeof Lampa.Manifest.app_digital !== 'undefined') {
                var d = parseInt(Lampa.Manifest.app_digital);
                if (!isNaN(d)) return d;
            }
        } catch (e) {}
        try {
            var v = Lampa.Manifest.app_version || '';
            return parseInt(String(v).replace(/\./g, '')) || 0;
        } catch (e) {}
        return 0;
    }

    function semverToDigital(v) {
        if (v === null || typeof v === 'undefined') return 0;
        var s = String(v).trim();
        if (s.indexOf('.') >= 0) {
            var parts = s.split('.');
            var n = '';
            for (var i = 0; i < parts.length; i++) {
                var p = String(parts[i]).replace(/[^0-9]/g, '');
                n += (p || '0');
            }
            var r = parseInt(n);
            return isNaN(r) ? 0 : r;
        }
        var nn = parseInt(s);
        return isNaN(nn) ? 0 : nn;
    }

    function isCompatible(p) {
        if (!p) return true;
        var cur = lampaDigital();
        if (!cur) return true;
        // min_version (semver or number)
        if (p.min_version) {
            var m = semverToDigital(p.min_version);
            if (m && m < 100000 && cur < m) return false;
        }
        if (p.min_version_digital) {
            var md = parseInt(p.min_version_digital) || 0;
            if (md && md < 100000 && cur < md) return false;
        }
        return true;
    }

    var BLACKLIST = ['lipp.xyz', 'llpp.xyz', 'scabrum.github.io', 'bylampa.github.io', 'tinyurl.com', 't.me/', '4pda.', 'teletype.in', 'yotube.com'];
    function isBlacklisted(url) {
        url = String(url || '').toLowerCase();
        for (var i = 0; i < BLACKLIST.length; i++) {
            if (url.indexOf(BLACKLIST[i]) >= 0) return true;
        }
        return false;
    }

    // === REGISTRY ===
    function loadRegistry() {
        try {
            var r = Lampa.Storage.get(REGISTRY_KEY, {});
            if (r && typeof r === 'object' && !Array.isArray(r)) return r;
        } catch (e) {}
        return {};
    }
    function saveRegistry(r) {
        try { Lampa.Storage.set(REGISTRY_KEY, r || {}); } catch (e) {}
    }

    // === STATE ===
    var State = {
        el: null,
        screen: 'home',
        cat: 'all',
        sort: 'name',
        search: '',
        pricingFilter: 'all',
        installedOnly: false,
        page: 0,
        focusNode: null,
        busy: false,
        catalog: null,
        plugins: [],
        registry: {},
        detailPlugin: null,
        detailFrom: 'catalog',
        loading: true,
        error: null
    };

    // === CATALOG MERGE ===
    function mergeCatalogs(pj, cj) {
        var pList = (pj && Array.isArray(pj.plugins)) ? pj.plugins : [];
        var cList = (cj && Array.isArray(cj.plugins)) ? cj.plugins : [];
        var cById = {};
        var cByUrl = {};
        cList.forEach(function (c) {
            if (c && c.id) cById[c.id] = c;
            if (c && c.url) cByUrl[c.url] = c;
        });
        var seen = {};
        var plugins = [];
        pList.forEach(function (p) {
            if (!p) return;
            var c = cById[p.id] || cByUrl[p.url];
            var m = {
                id: p.id,
                name: p.name,
                description: p.description,
                author: p.author,
                version: (c && c.version) ? c.version : (p.version || '1.0.0'),
                url: p.url,
                icon: p.icon || '📦',
                category: p.category || 'other',
                tags: Array.isArray(p.tags) ? p.tags : [],
                min_version: p.min_version || (c && c.min_version) || '3.0.0',
                min_version_digital: (c && c.min_version_digital) ? c.min_version_digital : null,
                max_version: p.max_version,
                dependencies: p.dependencies,
                permissions: p.permissions,
                setup: normalizeSetup((typeof p.setup !== 'undefined') ? p.setup : ((c && c.setup) || 'ready')),
                setup_note: p.setup_note || (c && c.setup_note) || '',
                pricing: (typeof p.pricing !== 'undefined') ? p.pricing : ((c && c.pricing) ? c.pricing : undefined),
                pricing_note: p.pricing_note || (c && c.pricing_note) || '',
                changelog: p.changelog,
                preview: p.preview || (c && c.preview) || '',
                enabled: (typeof p.enabled !== 'undefined') ? p.enabled : ((c && typeof c.enabled !== 'undefined') ? c.enabled : true),
                checksum: (c && c.checksum) ? c.checksum : '',
                last_checked: (c && c.last_checked) ? c.last_checked : ''
            };
            if (c && c.min_version && !p.min_version) m.min_version = c.min_version;
            if (c && c.min_version_digital) m.min_version_digital = c.min_version_digital;
            plugins.push(m);
            seen[p.id] = true;
            if (p.url) seen['u:' + p.url] = true;
        });
        cList.forEach(function (c) {
            if (!c) return;
            if (seen[c.id] || (c.url && seen['u:' + c.url])) return;
            var m = {
                id: c.id,
                name: c.name,
                description: c.description,
                author: c.author,
                version: c.version || '1.0.0',
                url: c.url,
                icon: c.icon || '📦',
                category: c.category || 'other',
                tags: Array.isArray(c.tags) ? c.tags : [],
                min_version: c.min_version || '3.0.0',
                min_version_digital: c.min_version_digital || null,
                setup: normalizeSetup(c.setup),
                setup_note: c.setup_note || '',
                pricing: c.pricing,
                pricing_note: c.pricing_note || '',
                preview: c.preview || '',
                enabled: (typeof c.enabled !== 'undefined') ? c.enabled : true,
                checksum: c.checksum || '',
                last_checked: c.last_checked || ''
            };
            plugins.push(m);
        });
        return {
            version: (cj && cj.version) || (pj && pj.version) || '1.0.0',
            updated: (cj && cj.updated) || (pj && pj.updated) || '',
            plugins: plugins
        };
    }

    function xhrGet(url, timeoutMs, cb) {
        var done = false;
        var timer = null;
        var xhr = null;
        function finish(err, text) {
            if (done) return;
            done = true;
            if (timer) { try { clearTimeout(timer); } catch (e) {} }
            cb(err, text);
        }
        try { xhr = new XMLHttpRequest(); } catch (e0) { finish(e0, null); return; }
        timer = setTimeout(function () { finish(new Error('timeout'), null); try { xhr.abort(); } catch (e1) {} }, timeoutMs);
        try {
            xhr.open('GET', url, true);
            xhr.timeout = timeoutMs;
            xhr.onreadystatechange = function () {
                if (xhr.readyState !== 4) return;
                if (xhr.status >= 200 && xhr.status < 300) finish(null, xhr.responseText);
                else finish(new Error('HTTP ' + xhr.status), null);
            };
            xhr.onerror = function () { finish(new Error('network'), null); };
            xhr.ontimeout = function () { finish(new Error('timeout'), null); };
            xhr.send();
        } catch (e2) { finish(e2, null); }
    }

    function fetchJson(url, cb) {
        xhrGet(url + (url.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now(), 15000, function (err, text) {
            if (err) { cb(err, null); return; }
            var d;
            try { d = JSON.parse(text); } catch (e) { cb(e, null); return; }
            cb(null, d);
        });
    }

    function fetchCatalog(force, cb) {
        var now = Date.now();
        var ct = parseInt(storageGet(CACHE_TIME_KEY, '0')) || 0;
        var cached = storageGet(CACHE_KEY, null);
        if (!force && cached && (now - ct) < CACHE_TTL) { cb(cached, null); return; }
        var st = { done: 0, pj: null, cj: null };
        function finish() {
            if (st.done < 2) return;
            if (st.pj || st.cj) {
                var merged = mergeCatalogs(st.pj || { plugins: [] }, st.cj || { plugins: [] });
                storageSet(CACHE_KEY, merged);
                storageSet(CACHE_TIME_KEY, String(now));
                cb(merged, null);
            } else if (cached) {
                cb(cached, 'cache');
            } else {
                cb({ version: '0', plugins: [] }, 'network');
            }
        }
        fetchJson(PLUGINS_URL, function (e, d) { st.pj = d; st.done++; finish(); });
        fetchJson(CATALOG_URL, function (e, d) { st.cj = d; st.done++; finish(); });
    }

    function checkScript(url, cb) {
        xhrGet(url + (url.indexOf('?') < 0 ? '?' : '&') + '_t=' + Date.now(), 15000, function (err, text) {
            if (err) { cb(false, (err && err.message) || 'error'); return; }
            if (typeof text !== 'string') { cb(false, 'empty'); return; }
            if (!/Lampa\./.test(text) && text.indexOf('window.Lampa') < 0) cb(false, 'not_lampa');
            else cb(true, '');
        });
    }

    // === LAMPA PLUGINS WRAPPER ===
    function normalizeInstalled(item) {
        if (typeof item === 'string') return { url: item, name: item, author: '', status: 1 };
        var o = { url: item.url || item.link || '', name: item.name || '', author: item.author || '', status: (typeof item.status === 'undefined' ? 1 : item.status) };
        return o;
    }
    function getInstalled() {
        try {
            var e = Lampa.Plugins.get();
            if (!Array.isArray(e)) e = [];
            return e.map(normalizeInstalled);
        } catch (x) { return []; }
    }
    function findInstalledRaw(url) {
        try {
            var list = Lampa.Plugins.get();
            if (!Array.isArray(list)) return null;
            var fallback = null;
            for (var i = 0; i < list.length; i++) {
                var it = list[i];
                var u = (typeof it === 'string') ? it : (it && (it.url || it.link));
                if (u === url) return it;
                if (!fallback && u && isStoreUrl(url) && isStoreUrl(u)) fallback = it;
            }
            return fallback;
        } catch (e) {}
        return null;
    }
    function findInstalled(url) { return !!findInstalledRaw(url); }
    function regOf(url) {
        if (!url) return null;
        if (State.registry[url]) return State.registry[url];
        if (isStoreUrl(url)) {
            for (var k in State.registry) {
                if (State.registry.hasOwnProperty(k) && (State.registry[k].id === 'urrowstore' || isStoreUrl(k))) return State.registry[k];
            }
        }
        return null;
    }
    function removePluginScript(url) {
        try {
            var list = document.querySelectorAll('script[data-urrow-plugin]');
            for (var i = 0; i < list.length; i++) {
                if (list[i].getAttribute('data-urrow-plugin') === url && list[i].parentNode) { list[i].parentNode.removeChild(list[i]); return; }
            }
        } catch (e) {}
    }

    function compareVersions(a, b) {
        var pa = String(a || '').split('.');
        var pb = String(b || '').split('.');
        for (var i = 0; i < 3; i++) {
            var x = parseInt(pa[i] || '0') || 0;
            var y = parseInt(pb[i] || '0') || 0;
            if (x > y) return 1;
            if (x < y) return -1;
        }
        return 0;
    }

    function updateAvailable(p) {
        if (!p) return false;
        var reg = regOf(p.url);
        var inst = findInstalledRaw(p.url);
        if (!inst || !reg) return false;
        if (reg.version && p.version && compareVersions(p.version, reg.version) > 0) return true;
        if (reg.checksum && p.checksum && reg.checksum !== p.checksum) return true;
        return false;
    }

    function statusOf(p) {
        if (!p) return 'not_installed';
        var inst = findInstalledRaw(p.url);
        if (!inst) {
            if (!isCompatible(p)) return 'incompatible';
            return 'not_installed';
        }
        if (inst.status === 0 || inst.status === '0') return 'installed_disabled';
        if (updateAvailable(p)) return 'update_available';
        var errs = [];
        try { errs = Lampa.Plugins.errors() || []; } catch (e) {}
        for (var i = 0; i < errs.length; i++) {
            if (String(errs[i]).indexOf(p.url) >= 0) return 'error';
        }
        if (!regOf(p.url)) return 'manual';
        return 'installed_active';
    }

    function statusLabel(s) {
        var map = { not_installed: 'Не установлен', installed_active: 'Активен', installed_disabled: 'Отключён', update_available: 'Есть обновление', error: 'Ошибка', incompatible: 'Несовместим', manual: 'Установлен вручную' };
        return map[s] || s;
    }

    // === SETUP STATUS (готов к использованию / требует настройки) ===
    function setupOf(p) {
        return normalizeSetup(p && p.setup);
    }
    function setupBadgeLabel(p) {
        return setupOf(p) === 'required' ? '⚙ Требует настройки' : '✓ Готов к использованию';
    }
    function setupBadgeHtml(p) {
        var s = setupOf(p);
        return '<span class="us-setup us-setup--' + (s === 'required' ? 'required' : 'ready') + '">' + esc(setupBadgeLabel(p)) + '</span>';
    }
    function setupBlockHtml(p) {
        var s = setupOf(p);
        var note = (p && p.setup_note) ? String(p.setup_note) : '';
        if (s === 'required') {
            return '<div class="us-setupbox us-setupbox--required">' +
                '<div class="us-setupbox__title">⚙ Требует настройки</div>' +
                '<div class="us-setupbox__text">Чтобы плагин работал, нужно: ' + esc(note || 'загляните в настройки плагина после установки.') + '</div>' +
                '</div>';
        }
        var text = (s === 'optional' && note)
            ? ('Обязательных настроек нет. Дополнительно: ' + note)
            : 'Устанавливайте и пользуйтесь — настраивать ничего не нужно.';
        return '<div class="us-setupbox us-setupbox--ready">' +
            '<div class="us-setupbox__title">✅ Готов к использованию</div>' +
            '<div class="us-setupbox__text">' + esc(text) + '</div>' +
            '</div>';
    }

    function categoryLabel(c) {
        if (!c) return 'Прочее';
        var map = { utility: 'Утилиты', ui: 'Интерфейс', content: 'Контент', online: 'Онлайн', ai: 'ИИ', music: 'Музыка', system: 'Система' };
        if (map[c]) return map[c];
        return c;
    }
    function normalizeSearch(s) {
        return String(s === null || typeof s === 'undefined' ? '' : s).trim().toLowerCase().replace(/ё/g, 'е');
    }
    // === HELPERS UI ===
    function getCategories() {
        var set = {};
        State.plugins.forEach(function (p) { if (p && p.category) set[p.category] = true; });
        var keys = Object.keys(set);
        keys.sort(function (a, b) { return categoryLabel(a).localeCompare(categoryLabel(b)); });
        return keys;
    }
    function getCategoriesWithCounts() {
        var counts = {};
        State.plugins.forEach(function (p) {
            if (!p || p.enabled === false) return;
            var c = p.category || 'other';
            counts[c] = (counts[c] || 0) + 1;
        });
        var res = [];
        Object.keys(counts).forEach(function (c) { res.push({ name: c, count: counts[c] }); });
        res.sort(function (a, b) { return categoryLabel(a.name).localeCompare(categoryLabel(b.name)); });
        return res;
    }
    function findPluginById(id) {
        for (var i = 0; i < State.plugins.length; i++) {
            if (State.plugins[i] && State.plugins[i].id === id) return State.plugins[i];
        }
        return null;
    }
    function makePseudo(ip) {
        return { id: ip.url, name: ip.name || ip.url, description: '', author: ip.author || '', version: '?', url: ip.url, icon: '📦', category: 'other', tags: [], min_version: '3.0.0', enabled: true, setup: 'ready', setup_note: '', checksum: '', last_checked: '' };
    }
    function findPluginByUrl(url) {
        for (var i = 0; i < State.plugins.length; i++) {
            if (State.plugins[i] && State.plugins[i].url === url) return State.plugins[i];
        }
        return null;
    }
    function sortLabel(s) {
        if (s === 'name') return 'Название';
        if (s === 'category') return 'Категория';
        if (s === 'status') return 'Статус';
        return s;
    }

    function pricingFilterLabel(s) {
        if (s === 'free') return 'Бесплатно';
        if (s === 'paid') return 'Платно';
        if (s === 'freemium') return 'Полубесплатно';
        return 'Все';
    }

    function getFilteredSorted() {
        var q = normalizeSearch(State.search);
        var list = State.plugins.filter(function (p) {
            if (!p) return false;
            if (State.installedOnly) {
                var _st = statusOf(p);
                if (_st === 'not_installed' || _st === 'incompatible') return false;
            }
            if (State.cat !== 'all' && p.category !== State.cat) return false;
            if (State.pricingFilter && State.pricingFilter !== 'all') {
                if (pricingOf(p) !== State.pricingFilter) return false;
            }
            if (q) {
                var hay = normalizeSearch((p.name || '') + ' ' + (p.description || '') + ' ' + (p.tags || []).join(' ') + ' ' + (p.author || ''));
                if (hay.indexOf(q) < 0) return false;
            }
            return true;
        });
        list.sort(function (a, b) {
            if (State.sort === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
            if (State.sort === 'category') return categoryLabel(a.category || '').localeCompare(categoryLabel(b.category || ''));
            if (State.sort === 'status') return String(statusOf(a)).localeCompare(String(statusOf(b)));
            return 0;
        });
        return list;
    }

    // === MODALS / CONFIRM ===
    function showReloadPrompt(prevCtrl) {
        var prev = prevCtrl || (Lampa.Controller.enabled() && Lampa.Controller.enabled().name) || 'content';
        if (prev === 'modal' || prev === 'select') prev = 'content';
        try {
            Lampa.Modal.open({
                title: 'Требуется перезапуск',
                html: $('<div>').text('Изменения применятся после перезапуска Lampa.'),
                buttons: [
                    { name: 'Перезапустить', onSelect: function () { try { window.location.reload(); } catch (e) {} } },
                    { name: 'Позже', onSelect: function () { Lampa.Modal.close(); Lampa.Controller.toggle(prev); } }
                ],
                onBack: function () { Lampa.Modal.close(); Lampa.Controller.toggle(prev); }
            });
        } catch (e) { Lampa.Controller.toggle(prev); }
    }

    // === INSTALL / TOGGLE / UNINSTALL / UPDATE CORE ===
    function doInstall(p, onDone) {
        try {
            var raw = findInstalledRaw(p.url);
            if (!raw) {
                Lampa.Plugins.add({ url: p.url, name: p.name, author: p.author, status: 1 });
            } else {
                raw.status = 1;
                try { Lampa.Plugins.save(); } catch (e) {}
            }
            State.registry[p.url] = { id: p.id, version: p.version, checksum: p.checksum, installed_at: new Date().toISOString(), source: 'urrow' };
            saveRegistry(State.registry);
            var errs = [];
            try { errs = Lampa.Plugins.errors() || []; } catch (e) {}
            var hasErr = false;
            for (var i = 0; i < errs.length; i++) { if (String(errs[i]).indexOf(p.url) >= 0) hasErr = true; }
            notify(p.name + (hasErr ? ' (ошибка загрузки)' : ' ✓'));
            if (hasErr) notify('Требуется перезапуск Lampa');
            if (onDone) onDone(!hasErr);
        } catch (e) { logErr(e); notify('Ошибка установки'); if (onDone) onDone(false); }
    }

    function installPlugin(p, onDone) {
        if (!p || !p.url) { notify('URL плагина не задан'); if (onDone) onDone(false); return; }
        if (State.busy) return;
        State.busy = true;
        if (isBlacklisted(p.url)) { State.busy = false; notify('Источник в чёрном списке'); if (onDone) onDone(false); return; }
        if (p.enabled === false) { State.busy = false; notify('Плагин отключён в каталоге'); if (onDone) onDone(false); return; }
        var prev = (Lampa.Controller.enabled() && Lampa.Controller.enabled().name) || 'content';

        function proceedCompat() {
            if (!isCompatible(p)) {
                State.busy = false;
                try {
                    Lampa.Modal.open({
                        title: 'Несовместимость',
                        html: $('<div>').text(p.name + ': требуется Lampa ' + (p.min_version || '') + ', у вас ' + (Lampa.Manifest.app_version || '')),
                        buttons: [
                            { name: 'Всё равно установить', onSelect: function () { Lampa.Modal.close(); Lampa.Controller.toggle(prev); State.busy = true; proceedScript(); } },
                            { name: 'Отмена', onSelect: function () { Lampa.Modal.close(); State.busy = false; if (onDone) onDone(false); Lampa.Controller.toggle(prev); } }
                        ],
                        onBack: function () { Lampa.Modal.close(); State.busy = false; if (onDone) onDone(false); Lampa.Controller.toggle(prev); }
                    });
                } catch (e) { State.busy = false; }
                return;
            }
            proceedScript();
        }
        function proceedScript() {
            checkScript(p.url, function (ok, msg) {
                if (!ok) { State.busy = false; notify('Скрипт не прошёл проверку: ' + msg); if (onDone) onDone(false); return; }
                try {
                    var confirmHtml = '<div>' + esc('Установить «' + p.name + '» от ' + (p.author || 'неизвестного автора') + '?') + '</div>';
                    if (setupOf(p) === 'required') {
                        confirmHtml += '<div class="us-modal-warn">⚙ После установки потребуется настройка. ' + esc(p.setup_note || 'Загляните в настройки плагина.') + '</div>';
                    }
                    Lampa.Modal.open({
                        title: 'Установка',
                        html: $('<div>').html(confirmHtml),
                        buttons: [
                            { name: 'Установить', onSelect: function () { Lampa.Modal.close(); Lampa.Controller.toggle(prev); doInstall(p, function (success) { State.busy = false; if (onDone) onDone(success); renderCurrent(); }); } },
                            { name: 'Отмена', onSelect: function () { Lampa.Modal.close(); State.busy = false; if (onDone) onDone(false); Lampa.Controller.toggle(prev); } }
                        ],
                        onBack: function () { Lampa.Modal.close(); State.busy = false; if (onDone) onDone(false); Lampa.Controller.toggle(prev); }
                    });
                } catch (e) { State.busy = false; }
            });
        }
        var isHttps = /^https:\/\//i.test(p.url);
        if (!isHttps) {
            State.busy = false;
            try {
                Lampa.Modal.open({
                    title: 'Небезопасный источник',
                    html: $('<div>').text('URL использует HTTP. Продолжить установку?'),
                    buttons: [
                        { name: 'Продолжить', onSelect: function () { Lampa.Modal.close(); Lampa.Controller.toggle(prev); State.busy = true; proceedCompat(); } },
                        { name: 'Отмена', onSelect: function () { Lampa.Modal.close(); State.busy = false; if (onDone) onDone(false); Lampa.Controller.toggle(prev); } }
                    ],
                    onBack: function () { Lampa.Modal.close(); State.busy = false; if (onDone) onDone(false); Lampa.Controller.toggle(prev); }
                });
            } catch (e) { State.busy = false; }
        } else {
            proceedCompat();
        }
    }

    function togglePlugin(p, enable, onDone) {
        if (!p || !p.url) { if (onDone) onDone(false); return; }
        var raw = findInstalledRaw(p.url);
        if (!raw) { notify('Плагин не установлен'); if (onDone) onDone(false); return; }
        raw.status = enable ? 1 : 0;
        try { Lampa.Plugins.save(); } catch (e) {}
        if (!State.registry[p.url]) State.registry[p.url] = { id: p.id, version: p.version, checksum: p.checksum, installed_at: new Date().toISOString(), source: 'urrow' };
        State.registry[p.url].status = raw.status;
        saveRegistry(State.registry);
        notify((enable ? 'Включён' : 'Отключён') + ': ' + p.name + '. Требуется перезапуск.');
        showReloadPrompt();
        if (onDone) onDone(true);
        renderCurrent();
    }

    function uninstallPlugin(p, onDone) {
        if (!p || !p.url) { if (onDone) onDone(false); return; }
        var prev = (Lampa.Controller.enabled() && Lampa.Controller.enabled().name) || 'content';
        try {
            Lampa.Modal.open({
                title: 'Удаление',
                html: $('<div>').text('Удалить «' + p.name + '»? Настройки плагина сохранятся.'),
                buttons: [
                    {
                        name: 'Удалить', onSelect: function () {
                            Lampa.Modal.close();
                            try {
                                var raw = findInstalledRaw(p.url);
                                if (raw && Lampa.Plugins && Lampa.Plugins.remove) Lampa.Plugins.remove(raw);
                                else if (Lampa.Plugins && Lampa.Plugins.remove) Lampa.Plugins.remove({ url: p.url });
                            } catch (e) {}
                            removePluginScript(p.url);
                            if (State.registry[p.url]) delete State.registry[p.url];
                            saveRegistry(State.registry);
                            notify(p.name + ' удалён. Требуется перезапуск.');
                            if (onDone) onDone(true);
                            renderCurrent();
                            showReloadPrompt(prev);
                        }
                    },
                    { name: 'Отмена', onSelect: function () { Lampa.Modal.close(); if (onDone) onDone(false); Lampa.Controller.toggle(prev); } }
                ],
                onBack: function () { Lampa.Modal.close(); if (onDone) onDone(false); Lampa.Controller.toggle(prev); }
            });
        } catch (e) { if (onDone) onDone(false); }
    }

    function updatePluginCore(p, cb) {
        if (!p || !p.url) { if (cb) cb(false); return; }
        try {
            var raw = findInstalledRaw(p.url);
            if (raw && Lampa.Plugins && Lampa.Plugins.remove) Lampa.Plugins.remove(raw);
            try { var s = document.querySelector('script[data-urrow-plugin="' + p.url + '"]'); if (s && s.parentNode) s.parentNode.removeChild(s); } catch (e) {}
        } catch (e) {}
        var addErr = false;
        try { Lampa.Plugins.add({ url: p.url, name: p.name, author: p.author, status: 1 }); } catch (e) { addErr = true; }
        if (!addErr) {
            try {
                var errs = Lampa.Plugins.errors() || [];
                for (var i = 0; i < errs.length; i++) { if (String(errs[i]).indexOf(p.url) >= 0) addErr = true; }
            } catch (e2) {}
        }
        if (addErr) { notify('Ошибка обновления: ' + p.name); if (cb) cb(false); return; }
        State.registry[p.url] = { id: p.id, version: p.version, checksum: p.checksum, installed_at: new Date().toISOString(), source: 'urrow' };
        saveRegistry(State.registry);
        notify(p.name + ' обновлён. Требуется перезапуск.');
        if (cb) cb(true);
    }

    function updatePlugin(p, onDone) {
        if (!p || !p.url) { if (onDone) onDone(false); return; }
        var prev = (Lampa.Controller.enabled() && Lampa.Controller.enabled().name) || 'content';
        try {
            Lampa.Modal.open({
                title: 'Обновление',
                html: $('<div>').text('Обновить «' + p.name + '» до v' + p.version + '?'),
                buttons: [
                    { name: 'Обновить', onSelect: function () { Lampa.Modal.close(); Lampa.Controller.toggle(prev); updatePluginCore(p, function (ok) { if (onDone) onDone(ok); renderCurrent(); if (ok) showReloadPrompt(prev); }); } },
                    { name: 'Отмена', onSelect: function () { Lampa.Modal.close(); if (onDone) onDone(false); Lampa.Controller.toggle(prev); } }
                ],
                onBack: function () { Lampa.Modal.close(); if (onDone) onDone(false); Lampa.Controller.toggle(prev); }
            });
        } catch (e) { if (onDone) onDone(false); }
    }

    function updateAll(list, onDone) {
        if (!Array.isArray(list) || !list.length) { if (onDone) onDone(); return; }
        var i = 0, total = list.length;
        function next() {
            if (i >= total) { notify('Обновления завершены'); if (onDone) onDone(); renderCurrent(); return; }
            var p = list[i++];
            notify('Обновление ' + i + '/' + total + ': ' + p.name);
            updatePluginCore(p, function (ok) {
                if (!ok) { notify('Обновление прервано из-за ошибки: ' + p.name); if (onDone) onDone(false); renderCurrent(); return; }
                next();
            });
        }
        next();
    }

    function checkUpdates() {
        fetchCatalog(true, function (c) {
            State.catalog = c;
            State.plugins = c.plugins || [];
            State.loading = false;
            State.error = null;
            renderCurrent();
            var n = State.plugins.filter(function (p) { return statusOf(p) === 'update_available'; }).length;
            notify(n ? ('Доступно обновлений: ' + n) : 'Обновлений нет');
        });
    }

    // === RENDERING ===
    function renderSidebar() {
        var items = [
            { id: 'home', label: 'Главная', icon: '🏠' },
            { id: 'catalog', label: 'Каталог', icon: '🗂' },
            { id: 'installed', label: 'Установленные', icon: '📦' },
            { id: 'updates', label: 'Обновления', icon: '⬆' },
            { id: 'categories', label: 'Категории', icon: '🏷' },
            { id: 'settings', label: 'Настройки', icon: '⚙' }
        ];
        var h = '<aside class="us-sidebar"><div class="us-sidebar__inner">';
        items.forEach(function (it) {
            var on = (State.screen === it.id) || (State.screen === 'detail' && it.id === 'catalog');
            h += '<div class="selector us-nav' + (on ? ' us-nav--on' : '') + '" data-screen="' + esc(it.id) + '">';
            h += '<span class="us-nav__ico">' + esc(it.icon) + '</span>';
            h += '<span class="us-nav__lbl">' + esc(it.label) + '</span>';
            h += '</div>';
        });
        h += '</div></aside>';
        return h;
    }

    function cardGrid(list) {
        if (!list || !list.length) return '';
        var h = '<div class="us-grid">';
        list.forEach(function (p) {
            var st = statusOf(p);
            var _installed = (st !== 'not_installed' && st !== 'incompatible');
            var _cardCls = 'selector us-card' + (_installed ? ' us-card--installed' : '');
            h += '<div class="' + _cardCls + '" data-pid="' + esc(p.id) + '">';
            h += '<div class="us-card__icon">' + esc(p.icon || '📦') + '</div>';
            h += '<div class="us-card__body">';
            var _badge = '';
            if (_installed) {
                _badge = (st === 'manual') ? '✓ Установлен вручную' : '✓ Установлен';
                h += '<div class="us-card__name">' + esc(p.name) + ' <span class="us-installed">' + esc(_badge) + '</span></div>';
            } else {
                h += '<div class="us-card__name">' + esc(p.name) + '</div>';
            }
            h += '<div class="us-card__meta">' + esc(p.author || '') + ' · v' + esc(p.version || '') + '</div>';
            h += '<div class="us-card__desc">' + esc(p.description || '') + '</div>';
            h += '<div class="us-card__foot">';
            h += setupBadgeHtml(p);
            var _pb = pricingBadgeHtml(p);
            if (_pb) h += _pb;
            h += '<span class="us-status us-status--' + esc(st) + '">' + esc(statusLabel(st)) + '</span>';
            if (p.category) h += '<span class="us-tag">' + esc(categoryLabel(p.category)) + '</span>';
            var _st = statusOf(p);
            if (_st === 'update_available') {
                var _reg = regOf(p.url);
                if (_reg && _reg.version && _reg.version !== p.version) {
                    h += '<div class="us-hint">v' + esc(_reg.version) + ' → v' + esc(p.version) + '</div>';
                }
                if (p.changelog) {
                    var _cl = String(p.changelog).split('\n');
                    var _clh = _cl.map(function (l) { return esc(l); }).join('<br>');
                    h += '<div class="us-hint">Что нового: ' + _clh + '</div>';
                }
            }
            h += '</div></div></div>';
        });
        h += '</div>';
        return h;
    }

    function getRecommended() {
        var candidates = State.plugins.filter(function (p) {
            return p && p.id !== 'urrowstore' && p.enabled !== false;
        });
        if (!candidates.length) {
            return State.plugins.filter(function (p) { return p && p.id !== 'urrowstore'; }).slice(0, 6);
        }
        function score(p) {
            var s = 0;
            if (p.setup === 'ready') s += 3;
            else if (p.setup === 'optional') s += 1;
            if (p.pricing === 'free') s += 2;
            if (safePreview(p.preview)) s += 1;
            return s;
        }
        candidates.sort(function (a, b) {
            var sa = score(a), sb = score(b);
            if (sb !== sa) return sb - sa;
            return String(a.name || '').localeCompare(String(b.name || ''));
        });
        var picked = [];
        var usedCats = {};
        for (var i = 0; i < candidates.length && picked.length < 6; i++) {
            var p = candidates[i];
            var c = p.category || '';
            if (!usedCats[c]) {
                picked.push(p);
                usedCats[c] = true;
            }
        }
        for (var j = 0; j < candidates.length && picked.length < 6; j++) {
            var p2 = candidates[j];
            var found = false;
            for (var k = 0; k < picked.length; k++) { if (picked[k] === p2) { found = true; break; } }
            if (!found) picked.push(p2);
        }
        if (!picked.length) picked = State.plugins.slice(0, 6);
        return picked.slice(0, 6);
    }

    function renderHome() {
        var installed = getInstalled().length;
        var updates = State.plugins.filter(function (p) { return statusOf(p) === 'update_available'; }).length;
        var recent = getRecommended();
        var h = '<div class="us-screen">';
        h += '<h1 class="us-title">URROW Store</h1>';
        h += '<p class="us-sub">Менеджер плагинов для Lampa</p>';
        h += '<div class="us-stats">';
        h += '<div class="us-stat"><span class="us-stat__v">' + installed + '</span> установлено</div>';
        h += '<div class="us-stat"><span class="us-stat__v">' + updates + '</span> обновлений</div>';
        h += '<div class="us-stat"><span class="us-stat__v">' + State.plugins.length + '</span> в каталоге</div>';
        h += '</div>';
        h += '<div class="us-actions">';
        h += '<div class="selector us-btn" data-screen="catalog">Открыть каталог</div>';
        h += '<div class="selector us-btn us-btn--ghost" data-do="check-updates">Проверить обновления</div>';
        h += '</div>';
        h += '<h2 class="us-h2">Рекомендуемые</h2>';
        h += cardGrid(recent);
        h += '<div class="us-sys">';
        h += '<div>Версия Lampa: ' + esc(Lampa.Manifest.app_version || '') + ' (' + lampaDigital() + ')</div>';
        h += '<div>Каталог: v' + esc(State.catalog ? State.catalog.version : '') + ' · обновлён ' + esc(State.catalog ? State.catalog.updated : '') + '</div>';
        h += '</div>';
        h += '</div>';
        return h;
    }

    function renderCatalog() {
        var filtered = getFilteredSorted();
        var perPage = 24;
        var page = State.page || 0;
        var total = filtered.length;
        var pages = Math.max(1, Math.ceil(total / perPage));
        if (page > pages - 1) page = pages - 1;
        var list = filtered.slice(page * perPage, (page + 1) * perPage);
        var h = '<div class="us-screen">';
        h += '<h1 class="us-title">Каталог</h1>';
        h += '<div class="us-toolbar">';
        h += '<div class="selector us-btn" data-do="search">🔍 Поиск' + (State.search ? ': ' + esc(State.search) : '') + '</div>';
        if (State.search) h += '<div class="selector us-btn us-btn--ghost" data-do="clear-search">Сбросить поиск</div>';
        h += '<div class="selector us-btn us-btn--ghost" data-do="sort">Сортировка: ' + esc(sortLabel(State.sort)) + '</div>';
        h += '<div class="selector us-btn us-btn--ghost" data-do="pricing-filter">Стоимость: ' + esc(pricingFilterLabel(State.pricingFilter)) + '</div>';
        h += '</div>';
        h += '<div class="us-tabs">';
        h += '<div class="selector us-tab' + (State.cat === 'all' ? ' us-tab--on' : '') + '" data-cat="all">Все</div>';
        var _instCount = State.plugins.filter(function (p) { var _s = statusOf(p); return _s !== 'not_installed' && _s !== 'incompatible'; }).length;
        h += '<div class="selector us-tab' + (State.installedOnly ? ' us-tab--on' : '') + '" data-installed="1">Установленные (' + _instCount + ')</div>';
        getCategories().forEach(function (c) {
            h += '<div class="selector us-tab' + (State.cat === c ? ' us-tab--on' : '') + '" data-cat="' + esc(c) + '">' + esc(categoryLabel(c)) + '</div>';
        });
        h += '</div>';
        if (!State.loading && !State.error && State.plugins.length) {
            var _hasFilter = (State.search || State.cat !== 'all' || (State.pricingFilter && State.pricingFilter !== 'all') || State.installedOnly);
            if (_hasFilter) h += '<div class="us-hint">Найдено: ' + total + '</div>';
        }
        if (State.loading) {
            h += '<div class="us-load"><div class="us-spin"></div><div>Загрузка каталога…</div></div>';
        } else if (State.error) {
            h += '<div class="us-error">Ошибка загрузки каталога<div class="selector us-btn" data-do="retry">Повторить</div></div>';
        } else if (!State.plugins.length) {
            h += '<div class="us-empty">Каталог пуст</div>';
        } else if (!total) {
            h += '<div class="us-empty">Ничего не найдено</div>';
        } else {
            h += cardGrid(list);
        }
        if (page < pages - 1) h += '<div class="selector us-more" data-do="more">Показать ещё (' + (total - (page + 1) * perPage) + ')</div>';
        h += '</div>';
        return h;
    }

    function renderInstalled() {
        // installed = Lampa plugins merged with catalog metadata
        var inst = getInstalled();
        var list = [];
        inst.forEach(function (ip) {
            var p = findPluginByUrl(ip.url);
            if (!p) p = makePseudo(ip);
            list.push(p);
        });
        var h = '<div class="us-screen">';
        h += '<h1 class="us-title">Установленные</h1>';
        if (!list.length) {
            h += '<div class="us-empty">Нет установленных плагинов</div>';
        } else {
            h += cardGrid(list);
            h += '<div class="us-hint">Действия — на странице плагина (Enter)</div>';
        }
        h += '</div>';
        return h;
    }

    function renderUpdates() {
        var list = State.plugins.filter(function (p) { return statusOf(p) === 'update_available'; });
        var h = '<div class="us-screen">';
        h += '<h1 class="us-title">Обновления</h1>';
        if (!list.length) {
            h += '<div class="us-empty">Нет доступных обновлений</div>';
        } else {
            h += '<div class="us-actions"><div class="selector us-btn" data-do="update-all">Обновить всё (' + list.length + ')</div></div>';
            h += cardGrid(list);
        }
        h += '</div>';
        return h;
    }

    function renderCategories() {
        var cats = getCategoriesWithCounts();
        var h = '<div class="us-screen">';
        h += '<h1 class="us-title">Категории</h1>';
        h += '<div class="us-catgrid">';
        cats.forEach(function (c) {
            h += '<div class="selector us-catcard" data-cat="' + esc(c.name) + '">';
            h += '<div class="us-catcard__name">' + esc(categoryLabel(c.name)) + '</div>';
            h += '<div class="us-catcard__count">' + c.count + ' плагинов</div>';
            h += '</div>';
        });
        h += '</div>';
        h += '</div>';
        return h;
    }

    function renderSettings() {
        var h = '<div class="us-screen">';
        h += '<h1 class="us-title">Настройки</h1>';
        h += '<div class="us-settings">';
        h += '<div class="us-setting"><div class="us-setting__label">Версия менеджера</div><div class="us-setting__value">' + esc(STORE_VERSION) + '</div></div>';
        h += '<div class="us-setting"><div class="us-setting__label">Версия Lampa</div><div class="us-setting__value">' + esc(Lampa.Manifest.app_version || '') + ' (' + lampaDigital() + ')</div></div>';
        h += '<div class="us-setting"><div class="us-setting__label">Обновление магазина</div><div class="selector us-btn" data-do="check-store-update">Проверить обновление</div></div>';
        h += '<div class="us-setting"><div class="us-setting__label">Кэш каталога</div><div class="selector us-btn" data-do="clear-cache">Очистить кэш</div></div>';
        h += '<div class="us-setting"><div class="us-setting__label">Перезагрузка</div><div class="selector us-btn" data-do="reload">Перезагрузить страницу</div></div>';
        h += '</div>';
        h += '</div>';
        return h;
    }

    function renderDetail() {
        var p = State.detailPlugin;
        if (!p) { State.screen = 'catalog'; return renderCatalog(); }
        var st = statusOf(p);
        var inst = findInstalledRaw(p.url);
        var h = '<div class="us-screen us-detail">';
        h += '<div class="selector us-btn us-btn--ghost" data-do="back">← Назад</div>';
        h += '<div class="us-detail__head">';
        h += '<div class="us-detail__icon">' + esc(p.icon || '📦') + '</div>';
        h += '<div>';
        h += '<h1 class="us-title">' + esc(p.name) + '</h1>';
        h += '<div class="us-detail__meta">' + esc(p.author || '') + ' · v' + esc(p.version || '') + ' · ' + esc(categoryLabel(p.category || '')) + '</div>';
        h += '<div class="us-status us-status--' + esc(st) + '">' + esc(statusLabel(st)) + '</div>';
        h += '</div></div>';
        var pv = safePreview(p.preview);
        if (pv) {
            h += '<div class="us-detail__preview-wrap"><img class="us-detail__preview" src="' + esc(pv) + '" alt="Превью ' + esc(p.name) + '" loading="lazy"></div>';
        }
        h += '<p class="us-detail__desc">' + esc(p.description || '') + '</p>';
        h += setupBlockHtml(p);
        var _pv = pricingOf(p);
        if (_pv) {
            var _pnote = (p && p.pricing_note) ? String(p.pricing_note) : '';
            h += '<div class="us-detail__pricing">' + pricingBadgeHtml(p) + (_pnote ? ' <span class="us-hint">' + esc(_pnote) + '</span>' : '') + '</div>';
        }
        if (p.tags && p.tags.length) {
            h += '<div class="us-tags">' + p.tags.map(function (t) { return '<span class="us-tag">' + esc(t) + '</span>'; }).join('') + '</div>';
        }
        if (p.changelog) {
            var _dcl = String(p.changelog).split('\n');
            var _dclh = _dcl.map(function (l) { return esc(l); }).join('<br>');
            h += '<div class="us-detail__info"><div>Что нового</div><div>' + _dclh + '</div></div>';
        }
        h += '<div class="us-detail__info">';
        h += '<div>Минимальная версия Lampa: ' + esc(p.min_version || '—') + '</div>';
        h += '<div>Совместимость: ' + (isCompatible(p) ? 'да' : 'нет') + '</div>';
        h += '<div>Защищённое соединение: ' + (/^https:\/\//i.test(p.url) ? 'да' : 'нет') + '</div>';
        h += '<div>Контрольная сумма: ' + (p.checksum ? 'проверена' : 'не указана') + '</div>';
        if (p.last_checked) h += '<div>Проверен: ' + esc(p.last_checked) + '</div>';
        var regInfo = regOf(p.url);
        if (regInfo) h += '<div>Установлен: ' + esc(regInfo.installed_at) + '</div>';
        h += '</div>';
        h += '<div class="us-actions">';
        if (st === 'not_installed' || st === 'incompatible') {
            h += '<div class="selector us-btn" data-do="install">Установить</div>';
        }
        if (st === 'installed_disabled') {
            h += '<div class="selector us-btn" data-do="enable">Включить</div>';
        }
        if (st === 'installed_active' || st === 'manual' || st === 'error') {
            h += '<div class="selector us-btn us-btn--ghost" data-do="disable">Отключить</div>';
        }
        if (st === 'update_available') {
            h += '<div class="selector us-btn" data-do="update">Обновить</div>';
        }
        if (inst) {
            h += '<div class="selector us-btn us-btn--danger" data-do="uninstall">Удалить</div>';
        }
        h += '</div>';
        h += '</div>';
        return h;
    }

    function renderCurrent() {
        if (!State.el) return;
        var prevKey = focusKey(State.focusNode);
        var prevScreen = State._renderedScreen || '';
        var sameScreen = (prevScreen === State.screen);
        var h = '<div class="us-layout">';
        h += renderSidebar();
        h += '<div class="us-main"><div class="us-main__inner">';
        if (State.screen === 'home') h += renderHome();
        else if (State.screen === 'catalog') h += renderCatalog();
        else if (State.screen === 'installed') h += renderInstalled();
        else if (State.screen === 'updates') h += renderUpdates();
        else if (State.screen === 'categories') h += renderCategories();
        else if (State.screen === 'settings') h += renderSettings();
        else if (State.screen === 'detail') h += renderDetail();
        else h += renderHome();
        h += '</div></div></div>';
        State.el.innerHTML = h;
        bindEvents();
        State._renderedScreen = State.screen;
        var mainEl = State.el.querySelector('.us-main');
        if (mainEl) {
            if (!sameScreen) mainEl._usScrollTop = 0;
            setScrollTop(mainEl, mainEl._usScrollTop || 0);
        }
        var sideEl = State.el.querySelector('.us-sidebar');
        if (sideEl) setScrollTop(sideEl, sideEl._usScrollTop || 0);
        restoreFocus(prevKey);
    }

    function focusKey(node) {
        if (!node || !node.getAttribute) return '';
        try {
            if (hasClass(node, 'us-nav')) {
                var ns = node.getAttribute('data-screen');
                if (ns) return 'nav:' + ns;
            }
            var pid = node.getAttribute('data-pid'); if (pid) return 'pid:' + pid;
            var scr = node.getAttribute('data-screen'); if (scr) return 'screen:' + scr;
            var act = node.getAttribute('data-action'); if (act) return 'action:' + act;
            var d = node.getAttribute('data-do'); if (d) return 'do:' + d;
            var cat = node.getAttribute('data-cat'); if (cat) return 'cat:' + cat;
            var inst = node.getAttribute('data-installed'); if (inst) return 'inst:' + inst;
        } catch (e) {}
        return '';
    }

    function findFocusByKey(key) {
        if (!key || !State.el) return null;
        var idx = key.indexOf(':');
        if (idx < 1) return null;
        var kind = key.slice(0, idx), val = key.slice(idx + 1);
        var attr = kind === 'pid' ? 'data-pid' : (kind === 'nav' || kind === 'screen') ? 'data-screen' : kind === 'action' ? 'data-action' : kind === 'do' ? 'data-do' : kind === 'cat' ? 'data-cat' : kind === 'inst' ? 'data-installed' : '';
        if (!attr) return null;
        var nodes = State.el.querySelectorAll('[' + attr + ']');
        for (var i = 0; i < nodes.length; i++) {
            if (nodes[i].getAttribute(attr) !== val) continue;
            if (kind === 'nav' && !hasClass(nodes[i], 'us-nav')) continue;
            if (kind === 'screen' && hasClass(nodes[i], 'us-nav')) continue;
            return nodes[i];
        }
        return null;
    }

    function restoreFocus(prevKey) {
        try {
            if (!Lampa.Controller || !Lampa.Controller.enabled) return;
            var en = Lampa.Controller.enabled();
            if (!en || en.name !== 'content') return;
            var target = null;
            if (State.restorePid) {
                target = findFocusByKey('pid:' + State.restorePid);
                State.restorePid = '';
            }
            if (!target && prevKey) target = findFocusByKey(prevKey);
            if (!target) {
                var mainEl = State.el.querySelector('.us-main');
                if (mainEl) target = mainEl.querySelector('.selector');
            }
            if (!target) target = State.el.querySelector('.selector');
            if (!target) return;
            Lampa.Controller.collectionSet(State.el, false, true);
            Lampa.Controller.collectionFocus(target, State.el);
            State.focusNode = target;
            ensureVisible(target);
        } catch (e) {}
    }

    function hasClass(el, cls) {
        try { return (' ' + (el.className || '') + ' ').indexOf(' ' + cls + ' ') >= 0; } catch (e) { return false; }
    }

    function getScrollerFor(node) {
        var p = node;
        while (p && p !== State.el) {
            if (hasClass(p, 'us-main') || hasClass(p, 'us-sidebar')) return p;
            p = p.parentNode;
        }
        return null;
    }

    function getScrollInner(scroller) {
        if (!scroller) return null;
        return scroller.querySelector(hasClass(scroller, 'us-sidebar') ? '.us-sidebar__inner' : '.us-main__inner');
    }

    function getScrollTop(scroller) {
        return (scroller && scroller._usScrollTop) || 0;
    }

    function getMaxScroll(scroller) {
        var inner = getScrollInner(scroller);
        if (!inner || !scroller) return 0;
        var h = inner.scrollHeight || inner.offsetHeight || 0;
        var ch = scroller.clientHeight || 0;
        return Math.max(0, h - ch);
    }

    function setScrollTop(scroller, val) {
        if (!scroller) return;
        var max = getMaxScroll(scroller);
        if (val < 0) val = 0;
        if (val > max) val = max;
        scroller._usScrollTop = val;
        var inner = getScrollInner(scroller);
        if (inner) inner.style.transform = 'translate3d(0,' + (-Math.round(val)) + 'px,0)';
    }

    function ensureVisible(node) {
        if (!node || !State.el) return;
        var scroller = getScrollerFor(node) || State.el.querySelector('.us-main');
        if (!scroller) return;
        var cRect, nRect;
        try { cRect = scroller.getBoundingClientRect(); nRect = node.getBoundingClientRect(); } catch (e) { return; }
        if (!cRect || !cRect.height) return;
        var pad = 24;
        var top = getScrollTop(scroller);
        var delta = 0;
        if (nRect.height > cRect.height - pad * 2) {
            delta = nRect.top - (cRect.top + pad);
        } else if (nRect.top < cRect.top + pad) {
            delta = nRect.top - (cRect.top + pad);
        } else if (nRect.bottom > cRect.bottom - pad) {
            delta = nRect.bottom - (cRect.bottom - pad);
        }
        if (delta) setScrollTop(scroller, top + delta);
    }

    function scrollStep(scroller, dir, focusNode) {
        if (!scroller) return false;
        var top = getScrollTop(scroller);
        var max = getMaxScroll(scroller);
        var ch = scroller.clientHeight || 400;
        var step = Math.max(80, Math.round(ch * 0.45));
        if (dir === 'down' && top < max - 1) {
            var next = Math.min(max, top + step);
            if (focusNode) {
                try {
                    var cRect = scroller.getBoundingClientRect();
                    var nRect = focusNode.getBoundingClientRect();
                    var limit = Math.max(0, Math.floor(nRect.bottom - (cRect.top + 24)));
                    if (next - top > limit) next = top + limit;
                } catch (e) {}
            }
            if (next > top + 1) { setScrollTop(scroller, next); return true; }
        }
        if (dir === 'up' && top > 1) {
            var next2 = Math.max(0, top - step);
            if (focusNode) {
                try {
                    var cRect2 = scroller.getBoundingClientRect();
                    var nRect2 = focusNode.getBoundingClientRect();
                    var limit2 = Math.max(0, Math.floor((cRect2.bottom - 24) - nRect2.top));
                    if (top - next2 > limit2) next2 = top - limit2;
                } catch (e2) {}
            }
            if (next2 < top - 1) { setScrollTop(scroller, next2); return true; }
        }
        return false;
    }

    function fitRoot(el) {
        if (!el) return;
        try {
            var vh = window.innerHeight || document.documentElement.clientHeight || 720;
            var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
            var top = r ? r.top : 0;
            var head = document.querySelector('.head');
            var hb = 0;
            try { if (head) hb = head.getBoundingClientRect().bottom; } catch (e1) {}
            var padTop = (top < hb) ? Math.ceil(hb - top) : 0;
            var avail = Math.floor(vh - top);
            if (avail < 240) avail = 240;
            el.style.height = avail + 'px';
            el.style.maxHeight = avail + 'px';
            el.style.paddingTop = padTop + 'px';
        } catch (e) {}
    }

    function bindEvents() {
        if (!State.el) return;
        var i, nodes;
        nodes = State.el.querySelectorAll('[data-screen]');
        for (i = 0; i < nodes.length; i++) {
            (function (n) {
                n.addEventListener('hover:enter', function () {
                    var sc = n.getAttribute('data-screen');
                    if (sc) { State.screen = sc; State.page = 0; if (sc !== 'detail') State.detailPlugin = null; renderCurrent(); }
                });
            })(nodes[i]);
        }
        nodes = State.el.querySelectorAll('.us-card');
        for (i = 0; i < nodes.length; i++) {
            (function (card) {
                card.addEventListener('hover:enter', function () {
                    var pid = card.getAttribute('data-pid');
                    var p = findPluginById(pid);
                    if (!p) {
                        var inst = getInstalled();
                        for (var k = 0; k < inst.length; k++) { if (inst[k].url === pid) { p = makePseudo(inst[k]); break; } }
                    }
                    if (p) { State.detailFrom = (State.screen && State.screen !== 'detail') ? State.screen : (State.detailFrom || 'catalog'); State.detailPlugin = p; State.screen = 'detail'; renderCurrent(); }
                });
            })(nodes[i]);
        }
        nodes = State.el.querySelectorAll('.us-catcard');
        for (i = 0; i < nodes.length; i++) {
            (function (card) {
                card.addEventListener('hover:enter', function () {
                    var c = card.getAttribute('data-cat');
                    if (c) { State.cat = c; State.screen = 'catalog'; State.page = 0; renderCurrent(); }
                });
            })(nodes[i]);
        }
        nodes = State.el.querySelectorAll('[data-cat]');
        for (i = 0; i < nodes.length; i++) {
            (function (b) {
                if (!hasClass(b, 'us-tab')) return;
                b.addEventListener('hover:enter', function () {
                    State.cat = b.getAttribute('data-cat');
                    State.page = 0;
                    renderCurrent();
                });
            })(nodes[i]);
        }
        nodes = State.el.querySelectorAll('[data-installed]');
        for (i = 0; i < nodes.length; i++) {
            (function (b) {
                if (!hasClass(b, 'us-tab')) return;
                b.addEventListener('hover:enter', function () {
                    State.installedOnly = !State.installedOnly;
                    State.page = 0;
                    renderCurrent();
                });
            })(nodes[i]);
        }
        nodes = State.el.querySelectorAll('[data-do]');
        for (i = 0; i < nodes.length; i++) {
            (function (b) {
                b.addEventListener('hover:enter', function () { handleDo(b.getAttribute('data-do')); });
            })(nodes[i]);
        }
        nodes = State.el.querySelectorAll('[data-action]');
        for (i = 0; i < nodes.length; i++) {
            (function (b) {
                b.addEventListener('hover:enter', function () { handleAction(b.getAttribute('data-action')); });
            })(nodes[i]);
        }
        nodes = State.el.querySelectorAll('.selector');
        for (i = 0; i < nodes.length; i++) {
            (function (s) {
                s.addEventListener('hover:focus', function () {
                    State.focusNode = s;
                    ensureVisible(s);
                });
            })(nodes[i]);
        }
    }

    function handleDo(d) {
        if (d === 'search') openSearch();
        else if (d === 'sort') openSort();
        else if (d === 'pricing-filter') openPricingFilter();
        else if (d === 'clear-search') { State.search = ''; State.page = 0; renderCurrent(); }
        else if (d === 'more') { State.page++; var fl = getFilteredSorted(); var first = fl[State.page * 24]; if (first) State.restorePid = first.id; renderCurrent(); }
        else if (d === 'retry') { State.error = null; State.loading = true; renderCurrent(); fetchCatalog(true, onCatalog); }
        else if (d === 'check-updates') checkUpdates();
        else if (d === 'update-all') {
            var list = State.plugins.filter(function (p) { return statusOf(p) === 'update_available'; });
            updateAll(list, function () { renderCurrent(); });
        }
        else if (d === 'check-store-update') checkUpdate(true);
        else if (d === 'clear-cache') clearCache();
        else if (d === 'reload') { try { window.location.reload(); } catch (e) {} }
        else if (d === 'back') { State.restorePid = State.detailPlugin ? State.detailPlugin.id : ''; State.screen = State.detailFrom || 'catalog'; State.detailPlugin = null; renderCurrent(); }
        else if (d === 'install') {
            var p = State.detailPlugin;
            if (p) installPlugin(p, function () { renderCurrent(); });
        }
        else if (d === 'uninstall') {
            var p2 = State.detailPlugin;
            if (p2) uninstallPlugin(p2, function () { State.screen = 'catalog'; State.detailPlugin = null; renderCurrent(); });
        }
        else if (d === 'enable') {
            var p3 = State.detailPlugin;
            if (p3) togglePlugin(p3, true, function () { renderCurrent(); });
        }
        else if (d === 'disable') {
            var p4 = State.detailPlugin;
            if (p4) togglePlugin(p4, false, function () { renderCurrent(); });
        }
        else if (d === 'update') {
            var p5 = State.detailPlugin;
            if (p5) updatePlugin(p5, function () { renderCurrent(); });
        }
    }
    function handleAction(a) { handleDo(a); }

    function openSearch() {
        var prev = (Lampa.Controller.enabled() && Lampa.Controller.enabled().name) || 'content';
        try {
            Lampa.Input.edit({ title: 'Поиск по названию, описанию и тегам', value: State.search }, function (val) {
                State.search = String(val || '').trim();
                State.page = 0;
                renderCurrent();
            });
        } catch (e) { Lampa.Controller.toggle(prev); }
    }

    function openSort() {
        var prev = (Lampa.Controller.enabled() && Lampa.Controller.enabled().name) || 'content';
        var items = [
            { title: 'По названию', onSelect: function () { State.sort = 'name'; renderCurrent(); Lampa.Controller.toggle(prev); } },
            { title: 'По категории', onSelect: function () { State.sort = 'category'; renderCurrent(); Lampa.Controller.toggle(prev); } },
            { title: 'По статусу', onSelect: function () { State.sort = 'status'; renderCurrent(); Lampa.Controller.toggle(prev); } }
        ];
        try { Lampa.Select.show({ title: 'Сортировка', items: items, onBack: function () { Lampa.Controller.toggle(prev); } }); }
        catch (e) { Lampa.Controller.toggle(prev); }
    }

    function openPricingFilter() {
        var prev = (Lampa.Controller.enabled() && Lampa.Controller.enabled().name) || 'content';
        var items = [
            { title: 'Все', onSelect: function () { State.pricingFilter = 'all'; State.page = 0; renderCurrent(); Lampa.Controller.toggle(prev); } },
            { title: 'Бесплатно', onSelect: function () { State.pricingFilter = 'free'; State.page = 0; renderCurrent(); Lampa.Controller.toggle(prev); } },
            { title: 'Платно', onSelect: function () { State.pricingFilter = 'paid'; State.page = 0; renderCurrent(); Lampa.Controller.toggle(prev); } },
            { title: 'Полубесплатно', onSelect: function () { State.pricingFilter = 'freemium'; State.page = 0; renderCurrent(); Lampa.Controller.toggle(prev); } }
        ];
        try { Lampa.Select.show({ title: 'Стоимость', items: items, onBack: function () { Lampa.Controller.toggle(prev); } }); }
        catch (e) { Lampa.Controller.toggle(prev); }
    }

    function clearCache() {
        try { Lampa.Storage.erase(CACHE_KEY); Lampa.Storage.erase(CACHE_TIME_KEY); } catch (e) {}
        State.catalog = null; State.plugins = []; State.loading = true; State.error = null;
        notify('Кэш очищен');
        fetchCatalog(true, onCatalog);
    }

    function onCatalog(c, err) {
        State.catalog = c || { version: '0', plugins: [] };
        State.plugins = (c && Array.isArray(c.plugins)) ? c.plugins : [];
        State.loading = false;
        State.error = (State.plugins.length === 0 && err === 'network') ? 'network' : null;
        State.registry = loadRegistry();
        // sync registry with installed: add manual
        var inst = getInstalled();
        inst.forEach(function (ip) {
            if (!State.registry[ip.url]) {
                // leave unregistered (manual) — registry only for urrow installs
            }
        });
        renderCurrent();
    }

    // === COMPONENT ===
    function UrrowStoreComp(obj) {
        var self = this;
        var el = null;
        var _registered = false;

        self.create = function () {
            injectCSS();
            el = document.createElement('div');
            el.className = 'us-root';
            State.el = el;
            State.loading = true;
            State.screen = 'home';
            State.registry = loadRegistry();
            el.innerHTML = '<div class="us-load"><div class="us-spin"></div><div>Загрузка…</div></div>';
            fetchCatalog(false, onCatalog);
            return el;
        };
        self.render = function () { return el; };

        function visibleSelectors() {
            var arr = [];
            if (!el) return arr;
            var nodes = el.querySelectorAll('.selector');
            for (var i = 0; i < nodes.length; i++) {
                try {
                    var r = nodes[i].getBoundingClientRect();
                    if (r && r.width > 0 && r.height > 0) arr.push(nodes[i]);
                } catch (e) {}
            }
            return arr;
        }

        function moveFocus(dir) {
            try {
                var items = visibleSelectors();
                if (!items.length) return;
                var cur = State.focusNode;
                if (!cur || items.indexOf(cur) === -1) {
                    var f = el.querySelector('.selector.focus');
                    if (f && items.indexOf(f) !== -1) cur = f;
                    else cur = items[0];
                }
                if (items.indexOf(cur) === -1) cur = items[0];
                var cr = cur.getBoundingClientRect();
                var cx = cr.left + cr.width / 2;
                var cy = cr.top + cr.height / 2;
                if (dir === 'left' || dir === 'right') {
                    var cands = [];
                    for (var i = 0; i < items.length; i++) {
                        var it = items[i];
                        if (it === cur) continue;
                        var r = it.getBoundingClientRect();
                        var ix = r.left + r.width / 2;
                        if (r.top < cr.bottom && r.bottom > cr.top) {
                            if (dir === 'right' && ix > cx) cands.push({ el: it, dist: ix - cx });
                            if (dir === 'left' && ix < cx) cands.push({ el: it, dist: cx - ix });
                        }
                    }
                    if (cands.length) {
                        cands.sort(function (a, b) { return a.dist - b.dist; });
                        var target = cands[0].el;
                        Lampa.Controller.collectionSet(el, false, true);
                        Lampa.Controller.collectionFocus(target, el);
                        State.focusNode = target;
                        ensureVisible(target);
                        return;
                    }
                    if (dir === 'left') {
                        try { Lampa.Controller.toggle('menu'); } catch (e) {}
                    }
                    return;
                }
                var cands2 = [];
                for (var j = 0; j < items.length; j++) {
                    var it2 = items[j];
                    if (it2 === cur) continue;
                    var r2 = it2.getBoundingClientRect();
                    var verticalOk = (dir === 'down') ? (r2.top >= cr.bottom - 2) : (r2.bottom <= cr.top + 2);
                    if (!verticalOk) continue;
                    var horizOverlap = (r2.left < cr.right && r2.right > cr.left);
                    var dist = (dir === 'down') ? (r2.top - cr.bottom) : (cr.top - r2.bottom);
                    var hx = Math.abs(cx - (r2.left + r2.width / 2));
                    cands2.push({ el: it2, dist: dist, overlap: horizOverlap, hx: hx });
                }
                var pool = cands2.filter(function (c) { return c.overlap; });
                if (!pool.length) pool = cands2;
                if (pool.length) {
                    pool.sort(function (a, b) { if (a.dist !== b.dist) return a.dist - b.dist; return a.hx - b.hx; });
                    var target2 = pool[0].el;
                    Lampa.Controller.collectionSet(el, false, true);
                    Lampa.Controller.collectionFocus(target2, el);
                    State.focusNode = target2;
                    ensureVisible(target2);
                    return;
                }
                if (dir === 'down' || dir === 'up') {
                    var sc = getScrollerFor(cur) || el.querySelector('.us-main');
                    if (scrollStep(sc, dir, cur)) return;
                }
                if (dir === 'up') {
                    try { Lampa.Controller.toggle('head'); } catch (e) {}
                }
                return;
            } catch (e) {}
        }

        function contentToggle() {
            try {
                if (!el) return;
                Lampa.Controller.collectionSet(el, false, true);
                var items = visibleSelectors();
                var target = (State.focusNode && items.indexOf(State.focusNode) !== -1) ? State.focusNode : (items.length ? items[0] : null);
                if (target) {
                    Lampa.Controller.collectionFocus(target, el);
                    State.focusNode = target;
                    ensureVisible(target);
                }
            } catch (e) {}
        }

        self.start = function () {
            if (!el) return;
            fitRoot(el);
            try {
                if (!_registered) {
                    Lampa.Controller.add('content', {
                        link: self,
                        toggle: contentToggle,
                        left: function () { moveFocus('left'); },
                        right: function () { moveFocus('right'); },
                        up: function () { moveFocus('up'); },
                        down: function () { moveFocus('down'); },
                        back: self.back
                    });
                    _registered = true;
                }
                Lampa.Controller.toggle('content');
                var items = visibleSelectors();
                if (items.length) {
                    Lampa.Controller.collectionSet(el, false, true);
                    var target = (State.focusNode && items.indexOf(State.focusNode) !== -1) ? State.focusNode : items[0];
                    Lampa.Controller.collectionFocus(target, el);
                    State.focusNode = target;
                    ensureVisible(target);
                }
            } catch (e) {}
        };
        self.back = function () {
            try { Lampa.Activity.backward(); } catch (e) {}
            return true;
        };
        self.destroy = function () {
            try { if (el) $(el).remove(); } catch (e) {}
            try { if (Lampa.Select && Lampa.Select.close) Lampa.Select.close(); } catch (e) {}
            try { if (Lampa.Modal && Lampa.Modal.closeAll) Lampa.Modal.closeAll(); } catch (e) {}
            State.el = null;
            el = null;
        };
    }

    // === AUTO-UPDATE ===
    function isStoreUrl(u) {
        u = String(u || '');
        return /k1run9\/urrowstore/i.test(u) || /urrowstore\/store\.js/i.test(u);
    }

    // Переводит запись магазина на постоянную ссылку-загрузчик и убирает дубли.
    // Благодаря этому ссылку в Lampa больше не нужно менять вручную.
    function migrateStoreUrl() {
        var changed = false;
        try {
            var list = Lampa.Plugins.get();
            if (!Array.isArray(list)) list = [];
            var kept = false, extras = [];
            for (var i = 0; i < list.length; i++) {
                var it = list[i];
                var u = (typeof it === 'string') ? it : (it && (it.url || it.link));
                if (!u || !isStoreUrl(u)) continue;
                if (!kept) {
                    if (typeof it === 'string') {
                        try { Lampa.Plugins.remove(it); } catch (e1) {}
                        try { Lampa.Plugins.add({ url: STABLE_URL, name: 'URROW Store', author: 'urrow', status: 1 }); } catch (e2) {}
                        changed = true;
                    } else if (it.url !== STABLE_URL) {
                        it.url = STABLE_URL;
                        if (typeof it.status === 'undefined') it.status = 1;
                        changed = true;
                    }
                    kept = true;
                } else {
                    extras.push(it);
                }
            }
            for (var r = 0; r < extras.length; r++) {
                try { Lampa.Plugins.remove(extras[r]); } catch (e3) {}
                changed = true;
            }
            if (changed) { try { Lampa.Plugins.save(); } catch (e5) {} }
        } catch (e) {}
        try {
            var reg = loadRegistry();
            var regChanged = false;
            var merged = null;
            for (var k in reg) {
                if (reg.hasOwnProperty(k) && (reg[k].id === 'urrowstore' || isStoreUrl(k))) {
                    if (k !== STABLE_URL) {
                        if (!merged) merged = reg[k];
                        delete reg[k];
                        regChanged = true;
                    }
                }
            }
            if (!reg[STABLE_URL]) {
                reg[STABLE_URL] = merged || { id: 'urrowstore', version: STORE_VERSION, checksum: '', installed_at: new Date().toISOString(), source: 'urrow' };
                regChanged = true;
            }
            if (reg[STABLE_URL].id !== 'urrowstore') { reg[STABLE_URL].id = 'urrowstore'; regChanged = true; }
            if (reg[STABLE_URL].version !== STORE_VERSION) { reg[STABLE_URL].version = STORE_VERSION; regChanged = true; }
            if (regChanged) saveRegistry(reg);
        } catch (e6) {}
        return changed;
    }

    function applyStoreUpdate(version, url, cb) {
        if (!url || !/^https:\/\//i.test(url)) { if (cb) cb(false); return; }
        xhrGet(url + (url.indexOf('?') < 0 ? '?' : '&') + '_t=' + Date.now(), 15000, function (err, text) {
            if (err || typeof text !== 'string' || text.indexOf('Lampa.') < 0 || text.indexOf("STORE_VERSION = '" + version + "'") < 0) {
                if (cb) cb(false);
                return;
            }
            var ok = false;
            try {
                migrateStoreUrl();
                var list = Lampa.Plugins.get();
                var kept = false;
                if (Array.isArray(list)) {
                    for (var i = 0; i < list.length; i++) {
                        var it = list[i];
                        var u = (typeof it === 'string') ? it : (it && (it.url || it.link));
                        if (u === STABLE_URL) { kept = true; break; }
                    }
                }
                if (!kept) {
                    try { Lampa.Plugins.add({ url: STABLE_URL, name: 'URROW Store', author: 'urrow', status: 1 }); kept = true; } catch (e4) {}
                }
                try { Lampa.Plugins.save(); } catch (e5) {}
                try {
                    var reg = loadRegistry();
                    var prev = reg[STABLE_URL] || {};
                    reg[STABLE_URL] = { id: 'urrowstore', version: version, checksum: prev.checksum || '', installed_at: prev.installed_at || new Date().toISOString(), source: 'urrow' };
                    saveRegistry(reg);
                } catch (e6) {}
                ok = kept;
            } catch (e) { ok = false; }
            if (cb) cb(ok);
        });
    }

    function checkUpdate(force) {
        try {
            xhrGet(VERSION_URL + '?t=' + Date.now(), 6000, function (err, text) {
                if (err || !text) {
                    if (force) notify('Не удалось проверить обновление');
                    return;
                }
                var d;
                try { d = JSON.parse(text); } catch (e) { return; }
                if (!d || !d.version) return;
                if (compareVersions(d.version, STORE_VERSION) <= 0) {
                    if (force) notify('У вас последняя версия ' + STORE_VERSION);
                    return;
                }
                if (!d.url) {
                    notify('📦 Доступна версия ' + d.version + '. Обновите Lampa.');
                    return;
                }
                var tried = '';
                try { tried = Lampa.Storage.get('urrowstore_update_try', ''); } catch (e1) {}
                if (!force && tried === d.version) {
                    notify('📦 Доступна версия ' + d.version + '. Перезапустите Lampa.');
                    return;
                }
                applyStoreUpdate(d.version, d.url, function (ok) {
                    if (!ok) {
                        notify('📦 Доступна версия ' + d.version + '. Не удалось скачать обновление.');
                        return;
                    }
                    try {
                        Lampa.Storage.set('urrowstore_update_try', d.version);
                        Lampa.Storage.set('urrowstore_ver', d.version);
                    } catch (e2) {}
                    notify('URROW Store обновлён до ' + d.version + '. Перезапуск…');
                    setTimeout(function () { try { window.location.reload(); } catch (e3) {} }, 1500);
                });
            });
        } catch (e) {}
    }

    // === CSS ===
    function injectCSS() {
        if (document.getElementById('urrow-store-css')) return;
        var s = document.createElement('style');
        s.id = 'urrow-store-css';
        s.textContent = CSS_TEXT;
        try { document.head.appendChild(s); } catch (e) { try { document.body.appendChild(s); } catch (x) {} }
    }

    // CSS injected below via variable
    var CSS_TEXT = ':root{--us-bg:#101116;--us-surface:#1B1D25;--us-surface-2:#252936;--us-accent:#6595FF;--us-text:#FFFFFF;--us-text-2:#B8BCC9;--us-error:#FF5C65;--us-success:#49C98B;--us-warn:#F5B942}\n.us-root{position:relative;font-family:Inter,Roboto,Arial,sans-serif;color:var(--us-text);background:var(--us-bg);width:100%;height:100vh;max-height:100vh;overflow:hidden;box-sizing:border-box}\n.us-layout{position:relative;padding:16px;box-sizing:border-box;height:100%;min-height:0;overflow:hidden}\n.us-sidebar{position:absolute;left:16px;top:16px;bottom:16px;width:220px;overflow:hidden;padding-right:2px;box-sizing:border-box}\n.us-sidebar__inner{display:flex;flex-direction:column;gap:6px;will-change:transform}\n.us-nav{display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:10px;border:2px solid transparent;cursor:pointer;transition:transform .16s ease,border-color .16s ease,background .16s ease;background:var(--us-surface);font-size:18px}\n.us-nav--on{background:var(--us-surface-2);border-color:var(--us-accent)}\n.us-nav.selector.focus{transform:scale(1.04);border-color:var(--us-accent);box-shadow:0 0 14px rgba(101,149,255,.45);background:var(--us-surface-2)}\n.us-nav__ico{font-size:20px}\n.us-nav__lbl{font-size:17px}\n.us-main{position:absolute;left:252px;right:16px;top:16px;bottom:16px;overflow:hidden;padding-right:4px;box-sizing:border-box}\n.us-main__inner{will-change:transform}\n.us-screen{padding:4px 0 32px}\n.us-title{font-size:34px;font-weight:700;margin:0 0 6px}\n.us-sub{color:var(--us-text-2);font-size:18px;margin:0 0 16px}\n.us-h2{font-size:22px;margin:18px 0 10px}\n.us-stats{display:flex;gap:16px;flex-wrap:wrap;margin:12px 0}\n.us-stat{background:var(--us-surface);padding:10px 16px;border-radius:10px;font-size:16px}\n.us-stat__v{font-size:24px;font-weight:700;color:var(--us-accent);margin-right:6px}\n.us-actions{display:flex;gap:10px;flex-wrap:wrap;margin:12px 0}\n.us-btn{display:inline-flex;align-items:center;gap:6px;padding:10px 18px;border-radius:10px;border:2px solid transparent;background:var(--us-accent);color:#fff;font-size:19px;font-weight:600;cursor:pointer;transition:transform .15s ease}\n.us-btn--ghost{background:var(--us-surface);color:var(--us-text)}\n.us-btn--danger{background:var(--us-error);color:#fff}\n.us-more{margin:16px auto 0;padding:12px 22px;border-radius:10px;background:var(--us-surface-2);color:var(--us-text);font-size:19px;font-weight:600;text-align:center;cursor:pointer;border:2px solid transparent;transition:transform .15s ease,border-color .15s ease}\n.us-more.selector.focus{transform:scale(1.03);border-color:var(--us-accent);box-shadow:0 0 14px rgba(101,149,255,.45)}\n.us-btn.selector.focus{transform:scale(1.05);box-shadow:0 0 16px rgba(101,149,255,.5);border-color:#fff}\n.us-toolbar{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px}\n.us-tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}\n.us-tab{padding:8px 14px;border-radius:20px;border:2px solid rgba(255,255,255,.12);background:transparent;color:var(--us-text-2);font-size:16px;cursor:pointer;transition:background .16s ease,border-color .16s ease,color .16s ease}\n.us-tab--on{background:var(--us-accent);border-color:transparent;color:#fff}\n.us-tab.selector.focus{transform:scale(1.04);border-color:var(--us-accent);color:#fff}\n.us-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px}\n.us-card{display:flex;gap:12px;padding:14px;border-radius:12px;border:2px solid rgba(255,255,255,.06);background:var(--us-surface);cursor:pointer;transition:transform .16s ease,border-color .16s ease}\n.us-card.selector.focus{transform:scale(1.03);border-color:var(--us-accent);box-shadow:0 0 18px rgba(101,149,255,.4)}\n.us-card--installed{border-color:rgba(73,201,139,.55);background:rgba(73,201,139,.06)}\n.us-installed{background:rgba(73,201,139,.18);color:var(--us-success);font-size:14px;padding:2px 8px;border-radius:6px;font-weight:600;margin-left:6px;white-space:nowrap}\n.us-card__icon{font-size:30px;width:44px;height:44px;display:flex;align-items:center;justify-content:center;background:var(--us-surface-2);border-radius:10px;flex-shrink:0}\n.us-card__body{flex:1;min-width:0}\n.us-card__name{font-size:20px;font-weight:700}\n.us-card__meta{font-size:16px;color:var(--us-text-2);margin:2px 0 6px}\n.us-card__desc{font-size:16px;color:var(--us-text-2);line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}\n.us-card__foot{display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap}\n.us-status{font-size:14px;padding:3px 8px;border-radius:6px;font-weight:600}\n.us-status--not_installed{background:rgba(255,255,255,.06);color:var(--us-text-2)}\n.us-status--installed_active{background:rgba(73,201,139,.15);color:var(--us-success)}\n.us-status--installed_disabled{background:rgba(245,185,66,.15);color:var(--us-warn)}\n.us-status--update_available{background:rgba(245,185,66,.15);color:var(--us-warn)}\n.us-status--error{background:rgba(255,92,101,.15);color:var(--us-error)}\n.us-status--incompatible{background:rgba(255,92,101,.15);color:var(--us-error)}\n.us-status--manual{background:rgba(101,149,255,.15);color:var(--us-accent)}\n.us-setup{font-size:14px;padding:3px 8px;border-radius:6px;font-weight:600}\n.us-setup--ready{background:rgba(73,201,139,.15);color:var(--us-success)}\n.us-setup--required{background:rgba(245,185,66,.18);color:var(--us-warn)}\n.us-setupbox{padding:12px 16px;border-radius:10px;margin:12px 0;border-left:4px solid var(--us-success);background:rgba(73,201,139,.10)}\n.us-setupbox--required{border-left-color:var(--us-warn);background:rgba(245,185,66,.12)}\n.us-setupbox__title{font-size:18px;font-weight:700;margin-bottom:4px}\n.us-setupbox--ready .us-setupbox__title{color:var(--us-success)}\n.us-setupbox--required .us-setupbox__title{color:var(--us-warn)}\n.us-setupbox__text{font-size:16px;line-height:1.45;color:var(--us-text)}\n.us-modal-warn{margin-top:10px;padding:8px 12px;border-radius:8px;background:rgba(245,185,66,.15);color:#F5B942;font-size:15px;line-height:1.4}\n.us-tag{font-size:14px;padding:2px 6px;border-radius:4px;background:var(--us-surface-2);color:var(--us-text-2)}\n.us-catgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px}\n.us-catcard{padding:16px;border-radius:12px;border:2px solid rgba(255,255,255,.06);background:var(--us-surface);cursor:pointer;transition:transform .16s ease,border-color .16s ease}\n.us-catcard.selector.focus{transform:scale(1.04);border-color:var(--us-accent)}\n.us-catcard__name{font-size:20px;font-weight:700;text-transform:capitalize}\n.us-catcard__count{font-size:14px;color:var(--us-text-2);margin-top:4px}\n.us-detail__head{display:flex;gap:16px;align-items:center;margin:12px 0}\n.us-detail__icon{font-size:48px;width:72px;height:72px;display:flex;align-items:center;justify-content:center;background:var(--us-surface);border-radius:14px}\n.us-detail__meta{color:var(--us-text-2);font-size:17px;margin:4px 0 8px}.us-detail__preview-wrap{margin:12px 0;display:flex;justify-content:center;background:var(--us-surface);border-radius:12px;padding:8px}.us-detail__preview{max-width:100%;max-height:360px;border-radius:8px;object-fit:contain;display:block}\n.us-detail__desc{font-size:18px;line-height:1.5;margin:12px 0;color:var(--us-text)}\n.us-detail__info{background:var(--us-surface);padding:12px 16px;border-radius:10px;font-size:16px;color:var(--us-text-2);margin:12px 0;line-height:1.6}\n.us-tags{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}\n.us-settings{display:flex;flex-direction:column;gap:12px}\n.us-setting{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;background:var(--us-surface);border-radius:10px}\n.us-setting__label{font-size:18px}\n.us-setting__value{color:var(--us-text-2);font-size:16px}\n.us-load{display:flex;flex-direction:column;align-items:center;gap:10px;padding:40px;color:var(--us-text-2);font-size:18px}\n.us-spin{width:36px;height:36px;border:3px solid rgba(255,255,255,.1);border-top-color:var(--us-accent);border-radius:50%;animation:us-spin .8s linear infinite}\n@keyframes us-spin{to{transform:rotate(360deg)}}\n.us-empty{padding:40px;text-align:center;color:var(--us-text-2);font-size:18px}\n.us-error{padding:20px;color:var(--us-error);font-size:18px;display:flex;flex-direction:column;gap:10px;align-items:flex-start}\n.us-hint{color:var(--us-text-2);font-size:15px;margin-top:8px}\n.us-sys{margin-top:16px;padding:10px 14px;background:var(--us-surface);border-radius:10px;font-size:14px;color:var(--us-text-2);line-height:1.6}\n@media (max-width:1280px){.us-title{font-size:28px}.us-nav__lbl{font-size:15px}.us-card__name{font-size:18px}.us-card__meta{font-size:16px}.us-card__desc{font-size:16px}}\n@media (min-width:2160px){.us-title{font-size:44px}.us-card__name{font-size:26px}.us-card__meta{font-size:18px}.us-card__desc{font-size:18px}.us-btn{font-size:21px;padding:12px 24px}.us-nav__lbl{font-size:19px}.us-detail__meta{font-size:19px}.us-detail__info{font-size:18px}}\n.us-root .selector.focus{outline:2px solid #fff;box-shadow:0 0 0 2px #fff,0 0 16px rgba(101,149,255,.55)}\n@media (prefers-reduced-motion:reduce){.us-root *{transition:none !important;animation:none !important}}\n.us-pricing{font-size:14px;padding:3px 8px;border-radius:6px;font-weight:600}\n.us-pricing--free{background:rgba(73,201,139,.15);color:var(--us-success)}\n.us-pricing--freemium{background:rgba(245,185,66,.18);color:var(--us-warn)}\n.us-pricing--paid{background:rgba(255,122,69,.18);color:#FF7A45}\n.us-detail__pricing{margin:8px 0;display:flex;align-items:center;gap:8px;flex-wrap:wrap}\n';
    // === LAMPA EXTENSIONS STALE-CONTROLLER GUARD ===
    // В некоторых сборках Lampa после выхода из раздела «Плагины» остаётся
    // активным контроллер extensions_line от уже удалённой страницы.
    // Следующее нажатие пульта вызывает ошибку в app.min.js. Чиним до вызова.
    var _extGuard = false;
    function isStaleExtensionsController() {
        try {
            if (!Lampa.Controller || !Lampa.Controller.enabled) return false;
            var c = Lampa.Controller.enabled();
            var n = c && c.name;
            if (n !== 'extensions_line' && n !== 'extensions') return false;
            if (document.querySelector && document.querySelector('.extensions')) return false;
            return true;
        } catch (e) { return false; }
    }
    function repairStaleExtensions() {
        if (!isStaleExtensionsController()) return false;
        try {
            var body = document.body;
            var cls = body ? (' ' + (body.className || '') + ' ') : '';
            var target = cls.indexOf(' settings--open ') >= 0 ? 'settings' : 'content';
            Lampa.Controller.toggle(target);
            return true;
        } catch (e) { return false; }
    }
    function installExtensionsGuard() {
        if (_extGuard) return;
        _extGuard = true;
        try {
            if (!Lampa.Controller) return;
            var names = ['move', 'enter', 'back', 'long', 'trigger'];
            for (var i = 0; i < names.length; i++) {
                (function (name) {
                    var orig = Lampa.Controller[name];
                    if (typeof orig !== 'function' || orig.__urrow_guarded) return;
                    var wrapped = function () {
                        repairStaleExtensions();
                        return orig.apply(this, arguments);
                    };
                    wrapped.__urrow_guarded = true;
                    Lampa.Controller[name] = wrapped;
                })(names[i]);
            }
            if (Lampa.Extensions && Lampa.Extensions.listener && Lampa.Extensions.listener.follow) {
                Lampa.Extensions.listener.follow('close', function () {
                    setTimeout(function () { repairStaleExtensions(); }, 0);
                });
            }
        } catch (e) {}
    }

    // === NAVIGATOR GUARD ===
    // Некоторые плагины (оформление карточки фильма и др.) добавляют в список
    // фокуса Lampa пустые/некорректные элементы (например, пустую jQuery-выборку).
    // При следующем перемещении фокуса Lampa падает с ошибкой
    // "element.toggleClass is not a function". Фильтруем такие элементы.
    var _navGuard = false;
    function installNavigatorGuard() {
        if (_navGuard) return;
        _navGuard = true;
        try {
            var nav = window.Navigator;
            if (!nav || typeof nav.multiAdd !== 'function' || nav.__urrow_guarded) return;
            var origMultiAdd = nav.multiAdd;
            function cleanList(list) {
                var arr;
                try {
                    if (list && typeof list.length === 'number') arr = Array.prototype.slice.call(list);
                    else if (list) arr = [list];
                    else arr = [];
                } catch (e) { return list; }
                var out = [];
                for (var i = 0; i < arr.length; i++) {
                    var el = arr[i];
                    if (el && typeof el.toggleClass === 'function') out.push(el);
                }
                return out;
            }
            nav.multiAdd = function (elements) {
                try { return origMultiAdd.call(this, cleanList(elements)); }
                catch (e) { return origMultiAdd.apply(this, arguments); }
            };
            nav.__urrow_guarded = true;
        } catch (e) {}
    }

    // === INIT ===
    var _opening = false;
    function openStore() {
        if (_opening) return;
        _opening = true;
        setTimeout(function () { _opening = false; }, 2000);
        try { Lampa.Activity.push({ url: 'urrowstore', component: 'urrowstore_main', title: 'URROW Store' }); } catch (e) {}
    }

    function init() {
        log('init v=' + lampaDigital());
        installExtensionsGuard();
        installNavigatorGuard();
        migrateStoreUrl();
        try {
            // Сброс старого кэша каталога после обновления: в нём ещё нет статусов готовности (setup).
            var catalogSchema = Lampa.Storage.get('urrow_catalog_schema', '');
            if (catalogSchema !== '2') {
                Lampa.Storage.erase(CACHE_KEY);
                Lampa.Storage.erase(CACHE_TIME_KEY);
                Lampa.Storage.set('urrow_catalog_schema', '2');
            }
        } catch (e0) {}
        try { Lampa.Storage.set('urrowstore_ver', STORE_VERSION); } catch (e) {}
        try {
            window.addEventListener('resize', function () { if (State.el) fitRoot(State.el); });
        } catch (e) {}
        try { Lampa.Component.add('urrowstore_main', UrrowStoreComp); } catch (e) { logErr(e); }

        try {
            var headSvg = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 12h8M12 8v8"/></svg>';
            var headBtn = $('<div class="head__action selector" title="URROW Store">' + headSvg + '</div>');
            headBtn.on('hover:enter', openStore);
            var headActions = findContainer(['.head__actions', '.head .actions', '.head__action']);
            if (headActions) headActions.prepend(headBtn);
        } catch (e) {}

        try {
            var menuSvg = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 12h8M12 8v8"/></svg>';
            var menuItem = $('<li data-action="urrowstore" class="menu__item selector"><div class="menu__ico">' + menuSvg + '</div><div class="menu__text">URROW Store</div></li>');
            menuItem.on('hover:enter', openStore);
            var menuList = findContainer(['.menu .menu__list', '.menu__list', '.menu-list']);
            if (menuList) menuList.append(menuItem);
        } catch (e) {}

        try {
            if (Lampa.SettingsApi) {
                Lampa.SettingsApi.addComponent({ component: 'urrowstore', icon: '📦', name: 'URROW Store' });
                Lampa.SettingsApi.addParam({ component: 'urrowstore', param: { name: 'urrowstore_ver', type: 'static' }, field: { name: 'Версия', description: STORE_VERSION } });
            }
        } catch (e) {}

        checkUpdate();
        log('ready');
    }

    if (window.appready) init();
    else Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') init(); });
})();
