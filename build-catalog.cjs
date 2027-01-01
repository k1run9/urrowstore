#!/usr/bin/env node
// === СКРИПТ СБОРКИ КАТАЛОГА ПЛАГИНОВ ===
// Читает sources.json, проверяет каждый плагин, генерирует catalog.json и plugins.json (согласованные)

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const CATALOG_PATH = path.join(__dirname, 'catalog.json');
const SOURCES_PATH = path.join(__dirname, 'sources.json');
const PLUGINS_PATH = path.join(__dirname, 'plugins.json');
const CHANGELOG_PATH = path.join(__dirname, 'CHANGELOG.md');
const RATINGS_PATH = path.join(__dirname, 'ratings.json');
const VERSION_PATH = path.join(__dirname, 'version.json');
const STABLE_URL = 'https://cdn.jsdelivr.net/gh/k1run9/urrowstore@v4.5.0/loader.js';

function loadJSON(filepath, fallback) {
    try { return JSON.parse(fs.readFileSync(filepath, 'utf8')); }
    catch (e) { return fallback; }
}
function saveJSON(filepath, data) {
    fs.writeFileSync(filepath, JSON.stringify(data, null, 2), 'utf8');
}

function semverToDigital(v) {
    if (v === null || typeof v === 'undefined') return null;
    var s = String(v).trim();
    if (s.indexOf('.') >= 0) {
        var parts = s.split('.');
        var n = '';
        for (var i = 0; i < parts.length; i++) {
            var p = String(parts[i]).replace(/[^0-9]/g, '');
            n += (p || '0');
        }
        var r = parseInt(n);
        return isNaN(r) ? null : r;
    }
    var nn = parseInt(s);
    return isNaN(nn) ? null : nn;
}

function normalizeSetup(v) {
    return (v === 'required' || v === 'optional') ? v : 'ready';
}
function normalizePricing(v) {
    return (v === 'paid' || v === 'freemium') ? v : 'free';
}
// pricing: free | paid | freemium (из sources.json; по умолчанию free)
function pickPricing(source, prev, meta) {
    if (source && (source.pricing === 'free' || source.pricing === 'paid' || source.pricing === 'freemium')) {
        return { pricing: source.pricing, pricing_note: String(source.pricing_note || '').trim() };
    }
    const p = (prev && prev.pricing) || (meta && meta.pricing);
    const n = (prev && prev.pricing_note) || (meta && meta.pricing_note) || '';
    return { pricing: normalizePricing(p), pricing_note: String(n).trim() };
}
// setup: ready | optional | required (из sources.json; если не указано — ready)
function pickSetup(source, prev, meta) {
    if (source && (source.setup === 'ready' || source.setup === 'optional' || source.setup === 'required')) {
        return { setup: source.setup, setup_note: String(source.setup_note || '').trim() };
    }
    const s = (prev && prev.setup) || (meta && meta.setup);
    const n = (prev && prev.setup_note) || (meta && meta.setup_note) || '';
    return { setup: normalizeSetup(s), setup_note: String(n).trim() };
}

async function checkPlugin(source, prevCatalog, prevPlugins) {
    const prev = prevCatalog.find(p => p.id === source.id) || {};
    const meta = (prevPlugins || []).find(p => p && (p.id === source.id || p.url === source.script_url)) || {};
    const setupInfo = pickSetup(source, prev, meta);
    const pricingInfo = pickPricing(source, prev, meta);
    const rawMin = source.min_version || meta.min_version || source.min_lampa_version || '3.0.0';
    const minVersion = (typeof rawMin === 'string' && rawMin.indexOf('.') >= 0 && parseInt(rawMin) < 100000) ? rawMin : '3.0.0';
    let minDigital = source.min_version ? semverToDigital(source.min_version) : (meta.min_version ? semverToDigital(meta.min_version) : null);
    if (minDigital === null && source.min_lampa_version) minDigital = semverToDigital(source.min_lampa_version);
    if (minDigital === null) minDigital = semverToDigital(minVersion);

    const result = {
        id: source.id,
        name: source.name || meta.name,
        description: meta.description || source.description || '',
        author: meta.author || source.author || '',
        url: source.script_url,
        version: prev.version || meta.version || '1.0.0',
        min_version: minVersion,
        min_version_digital: minDigital,
        max_version: source.max_lampa_version || source.max_version || meta.max_version || null,
        category: meta.category || source.category || 'other',
        tags: Array.isArray(meta.tags) ? meta.tags : (Array.isArray(source.tags) ? source.tags : []),
        icon: meta.icon || source.icon || '📦',
        dependencies: source.dependencies || meta.dependencies || [],
        permissions: source.permissions || meta.permissions || [],
        setup: setupInfo.setup,
        setup_note: setupInfo.setup_note,
        pricing: pricingInfo.pricing,
        pricing_note: pricingInfo.pricing_note,
        changelog: (prev && prev.changelog) ? prev.changelog : (meta && meta.changelog ? meta.changelog : (source.changelog || '')),
        preview: meta.preview || source.preview || '',
        enabled: (typeof source.enabled_override !== 'undefined') ? !!source.enabled_override : true,
        checksum: prev.checksum || '',
        last_checked: new Date().toISOString()
    };

    if (source.enabled === false) result.enabled = false;

    try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        const response = await fetch(source.script_url, { signal: controller.signal });
        clearTimeout(timeout);

        if (!response.ok) {
            result.enabled = false;
            console.log(`  ✗ ${source.id}: HTTP ${response.status}`);
            return result;
        }

        const text = await response.text();
        const normalized = text
            .replace(/\/\/.*$/gm, '')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\s+/g, ' ')
            .trim();
        const newChecksum = crypto.createHash('sha256').update(normalized).digest('hex');

        if (!/Lampa\./.test(text) && text.indexOf('window.Lampa') === -1) {
            result.enabled = false;
            console.log(`  ⚠ ${source.id}: не похоже на Lampa плагин (нет "Lampa.")`);
            return result;
        }

        if (prev.enabled === false && source.enabled !== false && typeof source.enabled_override === 'undefined') {
            result.enabled = true;
            console.log(`  ↩ ${source.id}: восстановлен disabled → enabled`);
        }

        if (prev.checksum && prev.checksum !== newChecksum) {
            const parts = result.version.split('.');
            parts[2] = parseInt(parts[2] || 0) + 1;
            result.version = parts.join('.');
            console.log(`  ↑ ${source.id}: обновлён v${result.version}`);
        }

        result.checksum = newChecksum;
        console.log(`  ✓ ${source.id}: OK v${result.version}`);

    } catch (e) {
        result.enabled = false;
        console.log(`  ✗ ${source.id}: ${e.message}`);
    }

    return result;
}

function updateChangelog(prevCatalog, newCatalog) {
    const lines = [`# CHANGELOG\n\n## ${new Date().toISOString().slice(0, 10)}\n\n`];
    let hasChanges = false;
    newCatalog.forEach(p => {
        if (p.id === 'urrowstore') return;
        const prev = prevCatalog.find(x => x.id === p.id);
        if (!prev) {
            lines.push(`- + **${p.name}** (${p.id}) — новый плагин\n`);
            hasChanges = true;
        } else if (prev.enabled !== p.enabled) {
            lines.push(`- ! **${p.name}** (${p.id}): ${prev.enabled ? 'enabled' : 'disabled'} → ${p.enabled ? 'enabled' : 'disabled'}\n`);
            hasChanges = true;
        } else if (prev.version !== p.version) {
            lines.push(`- ↑ **${p.name}** (${p.id}): v${prev.version} → v${p.version}\n`);
            hasChanges = true;
        }
    });
    if (!hasChanges) return;
    const existing = fs.existsSync(CHANGELOG_PATH) ? fs.readFileSync(CHANGELOG_PATH, 'utf8') : '';
    const day = new Date().toISOString().slice(0, 10);
    const head = `# CHANGELOG\n\n## ${day}\n\n`;
    const entries = lines.slice(1).join('');
    if (existing.startsWith(head)) {
        fs.writeFileSync(CHANGELOG_PATH, head + entries + existing.slice(head.length), 'utf8');
    } else {
        fs.writeFileSync(CHANGELOG_PATH, head + entries + '\n' + existing, 'utf8');
    }
}

async function main() {
    console.log('=== URROW Store: сборка каталога ===\n');

    const sources = loadJSON(SOURCES_PATH, []);
    const prevCatalog = loadJSON(CATALOG_PATH, { version: '1.0.0', updated: '', plugins: [] });
    const ratings = loadJSON(RATINGS_PATH, {});

    console.log(`Источников: ${sources.length}`);
    console.log(`Предыдущий каталог: ${prevCatalog.plugins.length} плагинов\n`);

    const prevPlugins = loadJSON(PLUGINS_PATH, { version: '1.0.0', updated: '', store_url: STABLE_URL, plugins: [] });
    const prevPluginList = Array.isArray(prevPlugins.plugins) ? prevPlugins.plugins : [];
    const newPlugins = [];
    const covered = {};
    for (const source of sources) {
        if (!source.id || !source.name || !source.script_url) {
            console.error(`  ✗ SKIP: missing required field(s) — ${JSON.stringify({id: source.id, name: source.name, script_url: source.script_url})}`);
            continue;
        }
        const plugin = await checkPlugin(source, prevCatalog.plugins, prevPluginList);
        if (ratings[plugin.id]) plugin.rating = ratings[plugin.id];
        newPlugins.push(plugin);
        covered['id:' + plugin.id] = true;
        covered['url:' + plugin.url] = true;
    }
    // keep plugins that exist only in plugins.json (e.g. URROW Store itself)
    for (const meta of prevPluginList) {
        if (!meta || covered['id:' + meta.id] || covered['url:' + meta.url]) continue;
        const kept = Object.assign({}, meta);
        const keptSetup = pickSetup({}, null, meta);
        kept.setup = keptSetup.setup;
        kept.setup_note = keptSetup.setup_note;
        const keptPricing = pickPricing({}, null, meta);
        kept.pricing = keptPricing.pricing;
        kept.pricing_note = keptPricing.pricing_note;
        newPlugins.push(kept);
        covered['id:' + meta.id] = true;
        covered['url:' + meta.url] = true;
    }

    const versionInfo = loadJSON(VERSION_PATH, {});
    if (versionInfo && versionInfo.version) {
        for (const p of newPlugins) {
            if (p && p.id === 'urrowstore') {
                p.version = versionInfo.version;
                p.url = STABLE_URL;
            }
        }
    }

    const _today = new Date().toISOString().slice(0, 10);
    newPlugins.forEach(function (p) {
        const prev = (prevCatalog.plugins || []).find(function (x) { return x && x.id === p.id; });
        if (!prev) {
            if (!p.changelog) p.changelog = 'Добавлен в каталог (' + _today + ')';
            return;
        }
        if (prev.version !== p.version) {
            var entry = 'v' + prev.version + ' → v' + p.version + ' (' + _today + ')';
            var lines = [entry];
            if (prev.changelog) {
                var pl = String(prev.changelog).split('\n');
                for (var i = 0; i < pl.length; i++) { if (pl[i].trim()) lines.push(pl[i]); }
            }
            p.changelog = lines.slice(0, 3).join('\n');
        } else {
            p.changelog = prev.changelog || p.changelog || '';
        }
    });

    const newCatalog = {
        version: prevCatalog.version || '1.0.0',
        updated: new Date().toISOString(),
        plugins: newPlugins
    };

    updateChangelog(prevCatalog.plugins, newPlugins);
    saveJSON(CATALOG_PATH, newCatalog);

    // sync plugins.json (all records with rich UI fields, plus store_url)
    const newPluginsFile = {
        version: prevPlugins.version || newCatalog.version,
        updated: newCatalog.updated,
        store_url: STABLE_URL,
        plugins: newPlugins
    };
    saveJSON(PLUGINS_PATH, newPluginsFile);

    console.log(`\nКаталог сохранён: ${newPlugins.length} плагинов`);
    const broken = newPlugins.filter(p => p.enabled === false);
    if (broken.length) console.log(`\n⚠ Отключённые плагины: ${broken.map(p => p.id).join(', ')}`);

    // syntax check store.js if possible
    try {
        execSync('node --check ' + path.join(__dirname, 'store.js'), { stdio: 'inherit' });
        console.log('node --check store.js: OK');
    } catch (e) {
        console.log('node --check store.js: skipped/failed');
    }
}

main().catch(e => { console.error('Ошибка:', e); process.exit(1); });
