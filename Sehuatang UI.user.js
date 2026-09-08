// ==UserScript==
// @name         Sehuatang UI
// @namespace    http://tampermonkey.net/
// @version      1.6.4
// @homepageURL  https://github.com/Unarmored7/sehuatang-helper
// @supportURL   https://github.com/Unarmored7/sehuatang-helper/issues
// @updateURL    https://raw.githubusercontent.com/Unarmored7/sehuatang-helper/main/Sehuatang%20UI.user.js
// @downloadURL  https://raw.githubusercontent.com/Unarmored7/sehuatang-helper/main/Sehuatang%20UI.user.js
// @description  Rebuild Sehuatang forum and thread pages into a focused dark UI
// @author       You
// @match        https://sehuatang.org/forum-103-*.html
// @match        https://www.sehuatang.org/forum-103-*.html
// @match        https://sehuatang.org/forum.php?*fid=103*
// @match        https://www.sehuatang.org/forum.php?*fid=103*
// @match        https://sehuatang.org/thread-*-*-*.html
// @match        https://www.sehuatang.org/thread-*-*-*.html
// @match        https://sehuatang.org/forum.php?mod=viewthread&*
// @match        https://www.sehuatang.org/forum.php?mod=viewthread&*
// @match        https://sehuatang.org/
// @match        https://www.sehuatang.org/
// @match        https://sehuatang.org/search.php*
// @match        https://www.sehuatang.org/search.php*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_addStyle
// @grant        GM_openInTab
// ==/UserScript==

(function () {
    'use strict';

    const UI_ENABLED_KEY = 'sth-ui-enabled';
    function readUiEnabled() {
        try {
            if (typeof GM_getValue === 'function') return GM_getValue(UI_ENABLED_KEY, true) !== false;
            return window.localStorage.getItem(UI_ENABLED_KEY) !== 'false';
        } catch (error) { return true; }
    }
    let UI_ENABLED = readUiEnabled();

    function installUiToggle() {
        if (document.getElementById('sth-ui-toggle')) return;
        const button = document.createElement('button');
        button.id = 'sth-ui-toggle';
        button.type = 'button';
        button.textContent = UI_ENABLED ? '停用增强' : '启用增强';
        button.title = UI_ENABLED ? '直接恢复原站界面，不刷新页面' : '直接启用脚本增强，不刷新页面';
        button.setAttribute('aria-label', button.title);
        button.addEventListener('click', function () {
            try {
                if (typeof GM_setValue === 'function') GM_setValue(UI_ENABLED_KEY, !UI_ENABLED);
                else window.localStorage.setItem(UI_ENABLED_KEY, String(!UI_ENABLED));
                UI_ENABLED = !UI_ENABLED;
                stopEnhancements();
                if (UI_ENABLED) {
                    appStopped = false;
                    startMainApp(true);
                }
                button.textContent = UI_ENABLED ? '停用增强' : '启用增强';
                button.title = UI_ENABLED ? '直接恢复原站界面，不刷新页面' : '直接启用脚本增强，不刷新页面';
                button.setAttribute('aria-label', button.title);
            } catch (error) {
                button.textContent = '保存失败，请重试';
            }
        });
        const style = document.createElement('style');
        style.textContent = '#sth-ui-toggle{display:block!important;visibility:visible!important;position:fixed!important;right:16px!important;bottom:48px!important;z-index:2147483647!important;margin:0!important;padding:10px 16px!important;height:auto!important;width:auto!important;border:1px solid #52617a!important;border-radius:999px!important;background:#182438!important;color:#edf3ff!important;font:14px/1.4 sans-serif!important;cursor:pointer!important;box-shadow:0 6px 24px #0005!important;opacity:1!important;}#sth-ui-toggle:focus-visible{outline:2px solid #7cc7ff!important;outline-offset:3px!important;}';
        (document.head || document.documentElement).appendChild(style);
        (document.body || document.documentElement).appendChild(button);
    }

    const DEBUG_KEY = 'debug-enabled';
    const AGE_GATE_TARGET_KEY = 'sth-age-gate-target';
    const DEBUG = typeof GM_getValue === 'function' ? !!GM_getValue(DEBUG_KEY, false) : false;
    const THREAD_WAIT_TIMEOUT = 20000;
    const THREAD_POLL_INTERVAL = 250;
    const AGE_GATE_CLICK_DELAY = 150;
    const AGE_GATE_TARGET_TTL = 30000;
    const isThreadPage = /thread-\d+-\d+-\d+\.html|forum\.php\?mod=viewthread/.test(location.href);
    const isForumPage = /forum-103-\d+\.html/.test(location.href) || /forum\.php\?.*\bfid=103\b/.test(location.href);
    const isHomePage = /^https?:\/\/(?:www\.)?sehuatang\.org\/?$/.test(location.href);

    if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('Sehuatang UI: Debug On', function () {
            if (typeof GM_setValue === 'function') GM_setValue(DEBUG_KEY, true);
            window.location.reload();
        });
        GM_registerMenuCommand('Sehuatang UI: Debug Off', function () {
            if (typeof GM_setValue === 'function') GM_setValue(DEBUG_KEY, false);
            window.location.reload();
        });
        GM_registerMenuCommand('Sehuatang UI: Debug Status = ' + (DEBUG ? 'ON' : 'OFF'), function () {});
    }

    function debugLog() {
        if (!DEBUG) return;
        const args = Array.prototype.slice.call(arguments);
        args.unshift('[Sehuatang UI]');
        console.log.apply(console, args);
    }

    function normalizeText(value) {
        return (value || '').replace(/\s+/g, ' ').trim();
    }

    function escapeHtml(value) {
        return String(value || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function getDateText(node) {
        if (!node) return '';
        const titledNode = node.matches && node.matches('[title]') ? node : node.querySelector('[title]');
        return normalizeText(titledNode ? titledNode.getAttribute('title') : node.textContent);
    }

    function isJavStyleTitle(titleText) {
        return /^[A-Z]{2,10}[\-_ ]?\d{2,5}\b/.test(titleText);
    }

    function extractActorAndTitle(rest) {
        const separatedMatch = rest.match(/^(.+?)(?:\s+|[,，!！?？。．、~～\-—]+)([^\s,，!！?？。．、~～\-—]{2,12})$/);
        if (separatedMatch) return { title: normalizeText(separatedMatch[1]), actor: normalizeText(separatedMatch[2]) };
        const attachedMatch = rest.match(/^(.+?)([ぁ-ゟァ-ヿ一-龥々]{2,8})$/);
        if (attachedMatch) return { title: normalizeText(attachedMatch[1]), actor: normalizeText(attachedMatch[2]) };
        return null;
    }

    function splitActorNames(actorText) {
        return normalizeText(actorText).split(/\s+and\s+/i).map(function (name) {
            return normalizeText(name);
        }).filter(Boolean);
    }

    function stripBracketNoise(text) {
        return normalizeText(text)
            .replace(/^\s*(?:\[?无码高清\]?\s*)+/g, '')
            .replace(/^\s*(?:\[?中文字幕\]?\s*)+/g, '')
            .replace(/^\s*(?:\[[^\]]*\]\s*)+/g, '')
            .replace(/\s*\[[^\]]*自译征用[^\]]*\]\s*/g, ' ')
            .trim();
    }

    function findChineseTitleIndex(text) {
        return text.search(/[《「『【\u4e00-\u9fff]/);
    }

    function looksLikeActorSegment(segment) {
        if (!segment || /[\u4e00-\u9fff]/.test(segment)) return false;
        const normalized = segment.replace(/\./g, ' ').trim();
        if (!normalized) return false;
        if (/\b(?:anal|obsessed|scene|part|chapter|episode)\b/i.test(normalized)) return false;
        return /^[A-Za-z][A-Za-z'\- ]*(?:\s+And\s+[A-Za-z][A-Za-z'\- ]*)*$/i.test(normalized);
    }

    function splitWesternPrefix(prefix) {
        const trimmed = normalizeText(prefix).replace(/\.+$/g, '');
        const rawTokens = trimmed ? trimmed.split('.').filter(Boolean) : [];
        if (!rawTokens.length) return { actorSegment: '', englishTitle: '' };
        let actorTokenCount = rawTokens.length;
        for (let i = 1; i <= rawTokens.length; i++) {
            const actorCandidate = rawTokens.slice(0, i).join(' ');
            if (looksLikeActorSegment(actorCandidate)) actorTokenCount = i;
        }
        return {
            actorSegment: rawTokens.slice(0, actorTokenCount).join(' '),
            englishTitle: rawTokens.slice(actorTokenCount).join(' ')
        };
    }

    function parseWesternSubtitleTitle(titleText) {
        const cleaned = stripBracketNoise(titleText);
        const matched = cleaned.match(/^([A-Za-z0-9][A-Za-z0-9]*(?:\.[A-Za-z0-9][A-Za-z0-9]*)*)\.(\d{2}\.\d{2}\.\d{2}|E\d+)\.(.+)$/i);
        if (!matched) return null;
        const studio = matched[1].replace(/\./g, ' ');
        const remainder = normalizeText(matched[3]);
        if (!remainder) return null;
        const chineseIndex = findChineseTitleIndex(remainder);
        const prefix = chineseIndex === -1 ? remainder : normalizeText(remainder.slice(0, chineseIndex));
        const chineseTitle = chineseIndex === -1 ? '' : normalizeText(remainder.slice(chineseIndex));
        const split = splitWesternPrefix(prefix);
        const actorSegment = normalizeText(split.actorSegment);
        const englishTitle = normalizeText(split.englishTitle);
        if (!looksLikeActorSegment(actorSegment)) return null;
        return { code: studio, actors: splitActorNames(actorSegment), title: chineseTitle || englishTitle || '' };
    }

    function parseFc2Title(titleText) {
        const normalized = normalizeText(titleText)
            .replace(/^\s*(?:\[?无码高清\]?\s*)+/g, '')
            .replace(/^\s*(?:\[?中文字幕\]?\s*)+/g, '')
            .replace(/\s*\[[^\]]*自译征用[^\]]*\]\s*/g, ' ')
            .trim();
        const matched = normalized.match(/(FC2PPV[-_ ]?\d+)/i);
        if (!matched) return null;
        const code = matched[1].replace(/[_ ]+/g, '-').toUpperCase();
        const rest = normalizeText(normalized.slice(matched.index + matched[1].length)).replace(/^【[^】]*】\s*/g, '');
        return { code: code, actors: [], title: rest };
    }

    function parseCodedJavTitle(titleText) {
        const stripped = stripBracketNoise(titleText);
        const matched = stripped.match(/^([A-Z]{2,10}[\-_ ]?\d{2,5})\s*(.*)$/);
        if (!matched) return null;
        const code = matched[1].replace(/\s+/g, '-');
        const rest = normalizeText(matched[2]).replace(/^(\[[^\]]+\]\s*)+/, '');
        if (!rest) return { code: code, actors: [], title: '' };
        const parsed = extractActorAndTitle(rest);
        if (!parsed || !parsed.actor || !parsed.title) return { code: code, actors: [], title: rest };
        return { code: code, actors: [parsed.actor], title: parsed.title };
    }

    function formatCodedJavTitle(titleText) {
        return parseCodedJavTitle(titleText);
    }

    function formatThreadTitle(rawTitle) {
        let formatted = null;
        if (/FC2PPV/i.test(rawTitle)) formatted = parseFc2Title(rawTitle);
        else if (rawTitle.indexOf('[中文字幕]') !== -1) formatted = parseWesternSubtitleTitle(rawTitle);
        else if (isJavStyleTitle(stripBracketNoise(rawTitle))) formatted = parseCodedJavTitle(rawTitle);
        return formatted || { code: '', actors: [], title: stripBracketNoise(rawTitle) || rawTitle };
    }

    function isAgeGatePage() {
        const entry = document.querySelector('a.enter-btn[href="./"], a.enter-btn');
        const text = normalizeText(document.body ? document.body.textContent : document.documentElement.textContent);
        return !!entry && /满18岁，请点此进入|if you are over 18|警告\s*\/\s*warning/i.test(text);
    }

    function saveAgeGateTarget() {
        try {
            window.sessionStorage.setItem(AGE_GATE_TARGET_KEY, JSON.stringify({
                href: location.href,
                savedAt: Date.now()
            }));
        } catch (error) {
            debugLog('failed to save age gate target', error);
        }
    }

    function consumeAgeGateTarget() {
        try {
            const raw = window.sessionStorage.getItem(AGE_GATE_TARGET_KEY);
            if (!raw) return '';
            window.sessionStorage.removeItem(AGE_GATE_TARGET_KEY);
            const parsed = JSON.parse(raw);
            if (!parsed || !parsed.href || Date.now() - parsed.savedAt > AGE_GATE_TARGET_TTL) return '';
            if (!/^https?:\/\/(?:www\.)?sehuatang\.org\//.test(parsed.href)) return '';
            return parsed.href;
        } catch (error) {
            debugLog('failed to consume age gate target', error);
            return '';
        }
    }

    function clickAgeGateEntry() {
        const entry = document.querySelector('a.enter-btn[href="./"], a.enter-btn');
        if (!entry) return false;
        saveAgeGateTarget();
        debugLog('age gate detected, auto click entry', { url: location.href, href: entry.href });
        enhancementTimeout(function () {
            if (UI_ENABLED && entry.isConnected && isAgeGatePage()) entry.click();
        }, AGE_GATE_CLICK_DELAY);
        return true;
    }

    let stopAgeGateWatch = null;
    function watchAgeGate(skipInitialClick) {
        if (stopAgeGateWatch) return;
        let lastEntry = skipInitialClick ? document.querySelector('a.enter-btn') : null;
        function check() {
            if (!UI_ENABLED) return;
            if (!isAgeGatePage()) { lastEntry = null; return; }
            const entry = document.querySelector('a.enter-btn[href="./"], a.enter-btn');
            if (entry === lastEntry) return;
            lastEntry = entry;
            clickAgeGateEntry();
        }
        // Polling also catches an existing gate revealed after an idle tab resumes.
        // Browsers may throttle background timers; pageshow/visibilitychange check immediately.
        const timer = enhancementInterval(check, 1000);
        window.addEventListener('pageshow', check);
        document.addEventListener('visibilitychange', check);
        stopAgeGateWatch = function () {
            window.clearInterval(timer);
            window.removeEventListener('pageshow', check);
            document.removeEventListener('visibilitychange', check);
            stopAgeGateWatch = null;
        };
        check();
    }

    function getMountTarget() {
        return document.body || document.documentElement;
    }

    function installDebugBadge() {
        const mountTarget = getMountTarget();
        if (!mountTarget || document.getElementById('sth-debug-badge')) return;
        if (typeof GM_addStyle === 'function') {
            GM_addStyle('#sth-debug-badge{position:fixed;right:12px;bottom:12px;z-index:2147483647;padding:6px 10px;border-radius:999px;background:' + (DEBUG ? '#173a2b' : '#3d2323') + ';color:#fff;font:12px/1.2 monospace;box-shadow:0 8px 24px rgba(0,0,0,.28);pointer-events:none;}');
        } else {
            const style = document.createElement('style');
            style.textContent = '#sth-debug-badge{position:fixed;right:12px;bottom:12px;z-index:2147483647;padding:6px 10px;border-radius:999px;background:' + (DEBUG ? '#173a2b' : '#3d2323') + ';color:#fff;font:12px/1.2 monospace;box-shadow:0 8px 24px rgba(0,0,0,.28);pointer-events:none;}';
            (document.head || mountTarget).appendChild(style);
        }
        const badge = document.createElement('div');
        badge.id = 'sth-debug-badge';
        badge.textContent = 'Sehuatang UI Debug: ' + (DEBUG ? 'ON' : 'OFF');
        mountTarget.appendChild(badge);
    }

    if (UI_ENABLED) installDebugBadge();

    let appStopped = false;
    const cleanupTasks = [];
    let enhancementGeneration = 0;
    const enhancementTimers = new Set();
    function enhancementTimeout(callback, delay) {
        const generation = enhancementGeneration;
        const timer = window.setTimeout(function () {
            enhancementTimers.delete(timer);
            if (generation === enhancementGeneration) callback();
        }, delay);
        enhancementTimers.add(timer);
        return timer;
    }
    function enhancementInterval(callback, delay) {
        const generation = enhancementGeneration;
        const timer = window.setInterval(function () {
            if (generation === enhancementGeneration) callback();
        }, delay);
        enhancementTimers.add(timer);
        return timer;
    }
    function enhancementLoad(callback, options) {
        const generation = enhancementGeneration;
        function onLoad(event) {
            if (generation === enhancementGeneration) callback(event);
        }
        window.addEventListener('load', onLoad, options);
        cleanupTasks.push(function () { window.removeEventListener('load', onLoad, options); });
    }
    function stopEnhancements() {
        if (stopAgeGateWatch) stopAgeGateWatch();
        appStopped = true;
        enhancementGeneration++;
        enhancementTimers.forEach(function (timer) {
            window.clearTimeout(timer);
            window.clearInterval(timer);
        });
        enhancementTimers.clear();
        cleanupTasks.splice(0).forEach(function (cleanup) { cleanup(); });
        document.documentElement.classList.remove('sth-loading', 'sth-ready', 'sth-thread-loading', 'sth-thread-ready', 'sth-results');
        ['sth-app', 'sth-thread-app', 'sth-app-style', 'sth-thread-style', 'sth-search-style',
            'sth-results-style', 'sth-results-toolbar', 'sth-results-empty', 'sth-debug-badge'].forEach(function (id) {
            const node = document.getElementById(id);
            if (node) node.remove();
        });
    }


    function revealOriginalPage(loadingClass, readyClass, appId) {
        appStopped = true;
        cleanupTasks.splice(0).forEach(function (cleanup) { cleanup(); });
        document.documentElement.classList.remove(loadingClass, readyClass);
        [appId, 'sth-thread-style', 'sth-app-style', 'sth-search-style'].forEach(function (id) {
            const node = document.getElementById(id);
            if (node) node.remove();
        });
        debugLog('restored original page', { url: location.href });
    }

    // Move the original nodes so Discuz handlers, hidden fields and form target survive.
    // Keep this panel outside .sth-shell, which is replaced during local filtering.
    function mountSiteSearch(root) {
        if (!root || root.querySelector('[data-site-search]')) return;
        const bar = document.getElementById('scbar');
        const form = document.getElementById('scbar_form');
        if (!bar || !form || !bar.contains(form)) return;
        const panel = document.createElement('section');
        panel.className = 'sth-site-search';
        panel.setAttribute('data-site-search', '1');
        panel.setAttribute('aria-label', '站内搜索');
        const label = document.createElement('label');
        label.htmlFor = 'scbar_txt';
        label.textContent = '搜索帖子';
        panel.appendChild(label);
        const searchFields = [
            { node: form.querySelector('input[name="mod"]'), value: 'forum' },
            { node: form.querySelector('input[name="srhfid"]'), value: '0' }
        ].filter(function (field) { return !!field.node; });
        searchFields.forEach(function (field) { field.originalValue = field.node.value; });
        function usePostSearch() {
            searchFields.forEach(function (field) { field.node.value = field.value; });
        }
        usePostSearch();
        form.addEventListener('submit', usePostSearch, true);
        cleanupTasks.push(function () {
            form.removeEventListener('submit', usePostSearch, true);
            searchFields.forEach(function (field) { field.node.value = field.originalValue; });
        });
        const originalParent = bar.parentNode;
        const originalNext = bar.nextSibling;
        const menu = document.getElementById('scbar_type_menu');
        const menuParent = menu && menu.parentNode;
        const menuNext = menu && menu.nextSibling;
        cleanupTasks.push(function () {
            originalParent.insertBefore(bar, originalNext && originalNext.parentNode === originalParent ? originalNext : null);
            if (menu && menuParent) {
                menu.style.display = 'none';
                menuParent.insertBefore(menu, menuNext && menuNext.parentNode === menuParent ? menuNext : null);
            }
        });
        panel.appendChild(bar);
        if (menu) panel.appendChild(menu);
        root.insertBefore(panel, root.firstChild);
        if (document.getElementById('sth-search-style')) return;
        const style = document.createElement('style');
        style.id = 'sth-search-style';
        style.textContent = [
            '.sth-site-search{margin-bottom:18px;padding:18px 24px;border:1px solid rgba(130,153,194,.18);border-radius:24px;background:#0c121e;color:#edf3ff;}',
            '.sth-site-search>label{display:block;margin-bottom:10px;font-size:14px;font-weight:700;}',
            '.sth-site-search #scbar{display:block!important;height:auto;margin:0;padding:0;overflow:visible;border:0;background:none;line-height:normal;}',
            '.sth-site-search #scbar_form table,.sth-site-search #scbar_form tbody{display:block;width:100%;}',
            '.sth-site-search #scbar_form tr{display:flex;align-items:center;gap:10px;}',
            '.sth-site-search #scbar_form td{display:block;height:auto;padding:0;background:none;border:0;}',
            '.sth-site-search #scbar_form .scbar_icon_td,.sth-site-search #scbar_form .scbar_hot_td,.sth-site-search #scbar_form .scbar_type_td{display:none;}',
            '.sth-site-search #scbar_form .scbar_txt_td{flex:1;min-width:0;width:auto;}',
            '.sth-site-search #scbar_form .scbar_type_td,.sth-site-search #scbar_form .scbar_btn_td{flex:0 0 auto;width:auto;white-space:nowrap;}',
            '.sth-site-search #scbar_txt{box-sizing:border-box;width:100%;height:42px;min-width:0;padding:0 14px;border:1px solid #35445f;border-radius:12px;background:#080e18;color:#edf3ff!important;font:inherit;}',
            '#scbar_type_menu{display:none!important;}',
            '.sth-site-search #scbar_btn{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;width:auto;min-width:72px;height:42px;line-height:1;white-space:nowrap;margin:0;padding:0 18px;border:1px solid #35445f;border-radius:12px;background:#253c58;color:#edf3ff;font:inherit;cursor:pointer;}',
            '.sth-site-search #scbar_btn strong{display:block;padding:0;line-height:1.2;font:inherit;font-weight:700;white-space:nowrap;color:inherit;}',
            '.sth-site-search input:focus-visible,.sth-site-search button:focus-visible,.sth-site-search a:focus-visible{outline:2px solid #7cc7ff;outline-offset:2px;}',
            'html.sth-ready body>#append_parent:has(#scbar_type_menu),html.sth-thread-ready body>#append_parent:has(#scbar_type_menu){display:block!important;}',
            '#scbar_type_menu{border-color:#35445f;background:#101c2d;color:#edf3ff;}',
            '#scbar_type_menu a{color:#edf3ff;border-color:#35445f;}',
            '#scbar_type_menu a:hover,#scbar_type_menu a.curtype{background:#253c58;}',
            '@media(max-width:600px){.sth-site-search{padding:16px;}.sth-site-search #scbar_form tr{gap:6px;}.sth-site-search #scbar_btn{padding:0 12px;}}'
        ].join('');
        document.head.appendChild(style);
    }

    function isSearchRestrictedTime(now) {
        // Discuz displays server time as GMT+8, independent of browser timezone.
        const date = new Date(now + 8 * 60 * 60 * 1000);
        const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
        return minutes >= 21 * 60 || minutes < 90;
    }

    function installSearchCooldown() {
        const key = 'sth-search-cooldown-until';
        let memoryDeadline = 0;
        function readDeadline() {
            try {
                const value = Number(window.localStorage.getItem(key));
                if (Number.isFinite(value)) memoryDeadline = value;
            } catch (error) { debugLog('search cooldown storage unavailable', error); }
            return memoryDeadline;
        }
        function saveDeadline(value) {
            memoryDeadline = value;
            try { window.localStorage.setItem(key, String(value)); } catch (error) {
                debugLog('search cooldown save failed', error);
            }
        }
        const message = normalizeText(document.body ? document.body.textContent : '');
        const limited = message.match(/搜索过于频繁[\s\S]{0,160}?限制搜索间隔\s*(\d+)\s*秒/);
        if (limited && readDeadline() <= Date.now()) {
            // The server does not reveal elapsed time; start a conservative wait once.
            saveDeadline(Date.now() + Number(limited[1]) * 1000);
        }
        const controls = ['scbar_btn', 'scform_submit'].map(function (id) {
            const button = document.getElementById(id);
            const form = button && button.closest('form');
            if (!form) return null;
            return { button: button, form: form, label: button.querySelector('strong') || button,
                text: (button.querySelector('strong') || button).textContent,
                disabled: button.disabled };
        }).filter(Boolean);
        if (!controls.length) return;
        const style = document.createElement('style');
        style.textContent = '#scbar_btn[data-sth-cooling],#scform_submit[data-sth-cooling]{width:auto!important;min-width:100px!important;background:#424853!important;border-color:#555e6d!important;color:#b5bac4!important;cursor:not-allowed!important;opacity:.7;}'+
            '#scbar_btn[data-sth-cooling] strong,#scform_submit[data-sth-cooling] strong{display:block!important;line-height:1.2!important;white-space:nowrap!important;color:inherit!important;}';
        document.head.appendChild(style);
        function remaining() { return Math.max(0, Math.ceil((readDeadline() - Date.now()) / 1000)); }
        function update() {
            const seconds = remaining();
            controls.forEach(function (control) {
                control.button.disabled = seconds > 0 || control.disabled;
                control.label.textContent = seconds ? '等待 ' + seconds + ' 秒' : control.text;
                if (seconds) control.button.setAttribute('data-sth-cooling', '1');
                else control.button.removeAttribute('data-sth-cooling');
            });
        }
        function block(event) {
            event.preventDefault();
            event.stopImmediatePropagation();
            update();
        }
        function onSearchSubmit(event) {
            if (!controls.some(function (control) { return control.form === event.target; })) return;
            if (remaining()) return block(event);
            const input = event.target.querySelector('input[name="srchtxt"]');
            if (!input || !normalizeText(input.value) || input.value === '请输入搜索内容') return;
            if (!isSearchRestrictedTime(Date.now())) return;
            saveDeadline(Date.now() + 120000);
            // Do not disable the submitter until the native form has serialized it.
            enhancementTimeout(update, 0);
        }
        function onSearchKeydown(event) {
            if (event.key !== 'Enter' || !remaining()) return;
            if (controls.some(function (control) { return control.form.contains(event.target); })) block(event);
        }
        document.addEventListener('submit', onSearchSubmit, true);
        document.addEventListener('keydown', onSearchKeydown, true);
        window.addEventListener('storage', update);
        window.addEventListener('pageshow', update);
        enhancementInterval(update, 1000);
        cleanupTasks.push(function () {
            document.removeEventListener('submit', onSearchSubmit, true);
            document.removeEventListener('keydown', onSearchKeydown, true);
            window.removeEventListener('storage', update);
            window.removeEventListener('pageshow', update);
            controls.forEach(function (control) {
                control.button.disabled = control.disabled;
                control.label.textContent = control.text;
                control.button.removeAttribute('data-sth-cooling');
            });
            style.remove();
        });
        update();
    }

    function isPreferredSearchForum(href) {
        try {
            const url = new URL(href, location.href);
            if (url.hostname !== location.hostname) return false;
            const match = url.pathname.match(/^\/forum-(\d+)-\d+\.html$/);
            const id = match ? match[1] : (url.pathname === '/forum.php' ? url.searchParams.get('fid') : '');
            return id === '103' || id === '37';
        } catch (error) { return false; }
    }

    function enhanceSearchResults() {
        const input = document.getElementById('scform_srchtxt');
        const content = document.getElementById('ct');
        if (!input || !content || document.getElementById('sth-results-toolbar')) return;
        const rows = Array.from(content.querySelectorAll('li.pbw')).filter(function (row) {
            return !!row.querySelector('h3 a');
        });
        rows.forEach(function (row) {
            const link = row.querySelector('h3 a');
            const originalHtml = link.innerHTML;
            const originalTooltip = link.getAttribute('title');
            cleanupTasks.push(function () {
                link.innerHTML = originalHtml;
                if (originalTooltip === null) link.removeAttribute('title');
                else link.setAttribute('title', originalTooltip);
                row.removeAttribute('data-sth-filtered');
            });
            const originalTitle = normalizeText(link.textContent);
            const title = formatThreadTitle(originalTitle);
            link.title = originalTitle;
            link.innerHTML = (title.code ? '<span class="sth-result-code">' + escapeHtml(title.code) + '</span>' : '') +
                title.actors.map(function (actor) { return '<span class="sth-result-actor">' + escapeHtml(actor) + '</span>'; }).join('') +
                '<span>' + escapeHtml(title.title) + '</span>';
        });
        const matches = rows.map(function (row) {
            return Array.from(row.querySelectorAll('p a[href]')).some(function (link) {
                return isPreferredSearchForum(link.href);
            });
        });
        const style = document.createElement('style');
        style.id = 'sth-results-style';
        style.textContent = [
            'html.sth-results,html.sth-results body{min-height:100vh!important;background:#080c14!important;}html.sth-results body{font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif!important;}',
            'html.sth-results{color-scheme:dark;}html.sth-results body{margin:0!important;background:radial-gradient(circle at top,#1d2942 0%,#0c1018 45%,#06080c 100%) fixed!important;color:#edf3ff!important;}',
            '.sth-results #ct{box-sizing:border-box;width:100%!important;max-width:1360px;margin:0 auto!important;padding:28px 20px 44px!important;}',
            '.sth-results #ct .tl,.sth-results #threadlist,.sth-results #threadlist>ul{box-sizing:border-box;width:100%!important;max-width:none!important;min-width:0!important;margin-left:0!important;margin-right:0!important;padding-left:0!important;padding-right:0!important;}',
            '.sth-results #ct .sttl{background:transparent!important;border:0!important;margin:0!important;padding:0!important;}',
            '.sth-results #scform_form,.sth-results #scform_form tbody,.sth-results #scform_form tr,.sth-results #scform_form td{background:none!important;border:0!important;}',
            '.sth-results #scform_submit{opacity:1!important;filter:none!important;visibility:visible!important;}.sth-results #scform_submit[data-sth-cooling]{opacity:.7!important;}',
            '.sth-results #ct li.pbw h3{font-size:17px!important;font-weight:500!important;line-height:1.75!important;margin:0!important;}',
            '.sth-results #ct li.pbw h3 a{text-decoration:none!important;color:#f4f8ff!important;}',
            '.sth-results #ct li.pbw p:not(:last-child){display:none!important;}.sth-results #ct li.pbw p:last-child{margin:10px 0 0!important;font-size:12px!important;}',
            '.sth-results #ct li.pbw p:last-child span,.sth-results #ct li.pbw p:last-child a{color:#9cacbf!important;text-decoration:none!important;}',
            '.sth-result-code,.sth-result-actor{display:inline-block;margin:0 6px 4px 0;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:800;line-height:1.5;vertical-align:middle;}',
            '.sth-result-code{background:#d5ebff;color:#0d4f8d;}.sth-result-actor{background:#ffe5cb;color:#8f4f12;}',
            '.sth-results #ct .mw{width:auto!important;min-width:0!important;max-width:none!important;}',
            '.sth-results #toptb,.sth-results #ft,.sth-results #scform_tb,.sth-results #quick_sch_menu,.sth-results #scform h1{display:none!important;}',
            '.sth-results .searchform{padding:22px 24px;margin-bottom:18px;border:1px solid #2b394e;border-radius:24px;background:rgba(12,18,30,.9);}',
            '.sth-results #scform,.sth-results #scform>tbody,.sth-results #scform>tbody>tr,.sth-results #scform>tbody>tr>td{display:block;width:100%!important;padding:0;margin:0;background:none;}',
            '.sth-results #scform_form,.sth-results #scform_form tbody{display:block;width:100%;}.sth-results #scform_form tr{display:flex;gap:12px;align-items:center;}',
            '.sth-results #scform_form td{display:block;width:auto;height:auto;padding:0;background:none;}.sth-results #scform_form .td_srchtxt{flex:1;min-width:0;}.sth-results #scform_form .td_srchbtn{flex:0 0 auto;}',
            '.sth-results #scform_srchtxt{box-sizing:border-box;width:100%!important;height:44px;padding:0 14px;border:1px solid #35445f;border-radius:12px;background:#080e18;color:#edf3ff!important;font:inherit;}',
            '.sth-results #scform_submit{display:flex;align-items:center;justify-content:center;box-sizing:border-box;width:auto;min-width:80px;height:44px;padding:0 16px;border:1px solid #35445f;border-radius:12px;background:#253c58;color:#edf3ff;font:inherit;cursor:pointer;}',
            '.sth-results #scform_submit strong{display:block;line-height:1.2;white-space:nowrap;color:inherit;}',
            '.sth-results #ct h2{padding:12px 0;border:0;background:none;color:#dce7fb;font-size:16px;}',
            '#sth-results-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:18px 0;color:#9cacbf;font-size:14px;}',
            '#sth-results-toolbar button,.sth-results .pg a,.sth-results .pg strong,.sth-results .pg label{display:inline-block;padding:9px 14px;border:1px solid #35445f;border-radius:18px;background:#182438;color:#edf3ff;font:inherit;cursor:pointer;}',
            '.sth-results #ct li.pbw{list-style:none;padding:20px 24px!important;margin:0 0 14px;border:1px solid #30435a;border-radius:22px;background:linear-gradient(180deg,#121f30,#0b1420);box-shadow:0 16px 40px #0003;}',
            '.sth-results #ct li.pbw[data-sth-filtered]{display:none!important;}.sth-results #ct li.pbw h3{margin:0 0 12px;font-size:18px;line-height:1.7;word-break:break-word;}',
            '.sth-results #ct a{color:#dce7fb;}.sth-results #ct li.pbw h3 font{color:#9bd5ff!important;}.sth-results #ct li.pbw p{color:#9cacbf;line-height:1.8;word-break:break-word;}',
            '#sth-results-empty{padding:32px 20px;border:1px dashed #35445f;border-radius:22px;color:#9cacbf;text-align:center;}',
            '.sth-results input:focus-visible,.sth-results button:focus-visible{outline:2px solid #7cc7ff;outline-offset:2px;}',
            '@media(max-width:600px){.sth-results #ct{padding:16px 12px!important;}.sth-results .searchform,.sth-results #ct li.pbw{padding:16px!important;}}'
        ].join('');
        const toolbar = document.createElement('div');
        toolbar.id = 'sth-results-toolbar';
        const summary = document.createElement('span');
        summary.setAttribute('role', 'status');
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toolbar.appendChild(summary);
        toolbar.appendChild(toggle);
        const empty = document.createElement('div');
        empty.id = 'sth-results-empty';
        empty.textContent = '本页没有符合条件的结果。可显示全部，或继续查看下一页。';
        const anchor = rows.length ? rows[0].parentNode : content.querySelector('h2');
        if (!anchor) return;
        anchor.parentNode.insertBefore(toolbar, anchor);
        anchor.parentNode.insertBefore(empty, anchor);
        let showAll = false;
        function updateResults() {
            let count = 0;
            rows.forEach(function (row, index) {
                const visible = showAll || matches[index];
                if (visible) { row.removeAttribute('data-sth-filtered'); count++; }
                else row.setAttribute('data-sth-filtered', '1');
            });
            summary.textContent = '本页显示 ' + count + ' / ' + rows.length + ' 条 · ' +
                (showAll ? '全部结果' : '高清中文字幕 / 亚洲有码原创');
            toggle.textContent = showAll ? '仅显示筛选结果' : '显示全部';
            toggle.setAttribute('aria-pressed', String(showAll));
            empty.hidden = count > 0;
        }
        toggle.addEventListener('click', function () { showAll = !showAll; updateResults(); });
        updateResults();
        const originalLabel = input.getAttribute('aria-label');
        cleanupTasks.push(function () {
            if (originalLabel === null) input.removeAttribute('aria-label');
            else input.setAttribute('aria-label', originalLabel);
        });
        input.setAttribute('aria-label', '搜索帖子');
        document.head.appendChild(style);
        document.documentElement.classList.add('sth-results');
    }

    function startMainApp(localToggle) {
        installUiToggle();
        if (!UI_ENABLED) return;
        watchAgeGate(localToggle === true);
        if (isAgeGatePage()) return;
        installSearchCooldown();
        if (location.pathname === '/search.php') {
            const searchUrl = new URL(location.href);
            if ((searchUrl.searchParams.get('mod') || 'forum') === 'forum' && searchUrl.searchParams.get('adv') !== 'yes') {
                enhanceSearchResults();
            }
            return;
        }
        if (isHomePage) {
            if (localToggle === true) return;
            const target = consumeAgeGateTarget();
            if (target && target !== location.href) {
                debugLog('redirect home page back to age gate target', { target: target });
                location.replace(target);
            }
            return;
        }
        if (!isThreadPage && !isForumPage) return;

        if (isThreadPage) {
const APP_ID = 'sth-thread-app';
    const STYLE_ID = 'sth-thread-style';

    function ensureStyles() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = [
            ':root { color-scheme: dark; }',
            'html.sth-thread-loading body > *:not(#sth-ui-toggle):not(#scbar_type_menu):not(#' + APP_ID + '), html.sth-thread-ready body > *:not(#sth-ui-toggle):not(#scbar_type_menu):not(#' + APP_ID + ') { display: none !important; }',
            '#' + APP_ID + ', #' + APP_ID + ' * { visibility: visible !important; }',
            'html, body { min-height: 100%; margin: 0; background: radial-gradient(circle at top, #1d2942 0%, #0c1018 45%, #06080c 100%) fixed !important; color: #edf3ff !important; }',
            '#toptb, #hd, #nv, #mu, #scbar, #pt, #ft, #wp > *:not(#ct), .sd, .drag, .bm.lk, .nav, .boardnav, .returnboard, .scrolltopa, #scrolltop, #scrolltopbottom { display: none !important; }',
            '#wp, #ct, .ct2, .mn { width: auto !important; margin: 0 !important; padding: 0 !important; background: transparent !important; border: 0 !important; }',
            '#postlist, .pl.bm, .pgs, .pgbtn, .pg, .pgs.mtm.mbm.cl, .pgs.cl.mbm { display: none !important; }',
            '#' + APP_ID + ' { max-width: 1320px; margin: 0 auto; padding: 28px 20px 44px; }',
            '.sth-shell { display: grid; gap: 18px; }',
            '.sth-hero { display: grid; gap: 16px; padding: 20px 24px; border: 1px solid rgba(130, 153, 194, 0.18); border-radius: 28px; background: linear-gradient(145deg, rgba(12, 18, 30, 0.9), rgba(8, 12, 20, 0.72)); box-shadow: 0 24px 60px rgba(0, 0, 0, 0.38); backdrop-filter: blur(12px); }',
            '.sth-topbar { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 14px; }',
            '.sth-brand { margin: 0; min-width: 0; font-size: clamp(24px, 3vw, 34px); line-height: 1.08; font-weight: 800; color: #f7fbff; word-break: break-word; }',
            '.sth-nav { display: flex; gap: 10px; flex-wrap: wrap; justify-self: end; }',
            '.sth-btn { display: inline-flex; align-items: center; justify-content: center; min-height: 40px; padding: 0 16px; border-radius: 999px; border: 1px solid rgba(120, 147, 196, 0.18); background: rgba(87, 112, 157, 0.14); color: #e3ecff; text-decoration: none; font: inherit; transition: transform .15s ease, background .15s ease; }',
            '.sth-btn:hover { transform: translateY(-1px); background: rgba(101, 129, 181, 0.2); }',
            '.sth-panel { padding: 22px 24px; border-radius: 24px; border: 1px solid rgba(120, 141, 181, 0.16); background: linear-gradient(180deg, rgba(12, 18, 30, 0.92), rgba(9, 13, 22, 0.78)); box-shadow: 0 16px 40px rgba(0, 0, 0, 0.24); }',
            '.sth-title { margin: 0; color: #f4f8ff; font-size: clamp(22px, 3vw, 32px); line-height: 1.45; word-break: break-word; }',
            '.sth-tag { display: inline-block; margin-right: 6px; margin-bottom: 6px; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 800; line-height: 1.5; vertical-align: middle; }',
            '.sth-tag-code { background: #d5ebff; color: #0d4f8d; }',
            '.sth-tag-actor { background: #ffe5cb; color: #8f4f12; }',
            '.sth-section-title { margin: 0 0 12px; color: #f6f9ff; font-size: 18px; }',
            '.sth-gallery { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; }',
            '.sth-gallery-item { display: block; overflow: hidden; border-radius: 20px; border: 1px solid rgba(120, 141, 181, 0.14); background: rgba(255, 255, 255, 0.02); }',
            '.sth-gallery-item img { display: block; width: 100%; height: auto; }',
            '.sth-magnet-list { display: grid; gap: 12px; }',
            '.sth-magnet { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: start; padding: 14px 16px; border-radius: 18px; background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(120, 141, 181, 0.1); }',
            '.sth-magnet-code { margin: 0; color: #d9e7ff; font-size: 13px; line-height: 1.7; word-break: break-all; white-space: pre-wrap; }',
            '.sth-copy { min-height: 36px; padding: 0 14px; border-radius: 999px; border: 1px solid rgba(120, 147, 196, 0.18); background: rgba(87, 112, 157, 0.14); color: #e3ecff; cursor: pointer; }',
            '.sth-copy:hover { background: rgba(101, 129, 181, 0.2); }',
            '.sth-empty { padding: 42px 18px; border-radius: 20px; border: 1px dashed rgba(125, 145, 186, 0.22); text-align: center; color: #8ea0bf; background: rgba(10, 14, 23, 0.55); }',
            '@media (max-width: 800px) { #' + APP_ID + ' { padding: 18px 12px 30px; } .sth-hero, .sth-panel { padding: 18px 16px; border-radius: 22px; } .sth-topbar { grid-template-columns: 1fr; align-items: start; } .sth-nav { justify-self: start; } .sth-magnet { grid-template-columns: 1fr; } }'
        ].join('');
        document.head.appendChild(style);
    }

    function ensureAppRoot() {
        let root = document.getElementById(APP_ID);
        if (root) {
            mountSiteSearch(root);
            return root;
        }
        root = document.createElement('div');
        root.id = APP_ID;
        root.innerHTML = '<div class="sth-shell"></div>';
        const mountTarget = getMountTarget();
        if (!mountTarget) return null;
        mountTarget.appendChild(root);
        mountSiteSearch(root);
        root.addEventListener('click', function (event) {
            const button = event.target.closest('[data-copy]');
            if (!button) return;
            const value = button.getAttribute('data-copy') || '';
            if (!value || !navigator.clipboard) return;
            navigator.clipboard.writeText(value).then(function () {
                button.textContent = '已复制';
                enhancementTimeout(function () { button.textContent = '复制'; }, 1200);
            });
        });
        return root;
    }

    function getThreadTitle() {
        const node = document.querySelector('#thread_subject, .ts');
        return normalizeText(node ? node.textContent : document.title.replace(/ - .*$/, ''));
    }

    function getFirstPageHref() {
        const url = new URL(window.location.href);
        const threadMatch = url.pathname.match(/thread-(\d+)-\d+-\d+\.html$/);
        if (threadMatch) return url.origin + '/thread-' + threadMatch[1] + '-1-1.html';
        url.searchParams.set('page', '1');
        return url.toString();
    }

    function isFirstThreadPage() {
        const url = new URL(window.location.href);
        const match = url.pathname.match(/^\/thread-\d+-(\d+)-\d+\.html$/);
        return Number(match ? match[1] : (url.searchParams.get('page') || '1')) === 1;
    }

    function getFirstPost() {
        return document.querySelector('#postlist > div[id^="post_"]');
    }

    function getPostContentNode(post) {
        return post ? post.querySelector('.t_f, td[id^="postmessage_"]') : null;
    }

    function getPostDate(post) {
        const node = post ? post.querySelector('.authi em span[title], .authi em span span[title], .authi em') : null;
        return getDateText(node);
    }

    function getPostTextWithBreaks(node) {
        return node ? normalizeText(node.innerText || node.textContent || '') : '';
    }

    function extractImages(node) {
        if (!node) return [];
        const seen = new Set();
        const images = [];
        const list = node.querySelectorAll('img');
        for (let i = 0; i < list.length; i++) {
            const img = list[i];
            const src = img.getAttribute('zoomfile') || img.getAttribute('file') || img.getAttribute('src') || '';
            if (!src || /static\/image\/common\/none\.gif/.test(src) || seen.has(src)) continue;
            seen.add(src);
            images.push(src);
        }
        return images;
    }

    function decodeHtmlEntities(value) {
        if (!value) return '';
        const textarea = document.createElement('textarea');
        textarea.innerHTML = value;
        return textarea.value;
    }

    function normalizeMagnetCandidate(value) {
        return String(value || '')
            .replace(/&amp;/gi, '&')
            .replace(/&#38;/gi, '&')
            .replace(/\u0026/gi, '&')
            .replace(/[\u200B-\u200D\uFEFF]/g, '')
            .replace(/magnet:\?\s*/gi, 'magnet:?')
            .replace(/\s*&\s*/g, '&')
            .replace(/(?:复制代码|复制链接|複製代碼|複製鏈接|复制|複製)+$/g, '')
            .replace(/\s+/g, '')
            .trim();
    }

    function collectMagnetMatches(source) {
        if (!source) return [];
        const decoded = normalizeMagnetCandidate(decodeHtmlEntities(source));
        return decoded.match(/magnet:\?[^\s"'<>]+/gi) || [];
    }

    function looksLikeImageUrl(url) {
        return /\.(?:jpg|jpeg|png|gif|webp|bmp)(?:[?#].*)?$/i.test(url || '');
    }

    function isHttpUrl(url) {
        return /^https?:\/\//i.test(url || '');
    }

    function isTorrentUrl(url) {
        return /\.torrent(?:[?#].*)?$/i.test(url || '');
    }

    function extractDownloadLinks(node) {
        if (!node) return [];
        const candidates = [];
        const seen = new Set();
        const links = node.querySelectorAll('a[href], a[data-href]');

        function push(url) {
            const value = normalizeMagnetCandidate(decodeHtmlEntities(url));
            if (!value || seen.has(value)) return;
            if (!/^magnet:\?|^https?:\/\//i.test(value)) return;
            if (looksLikeImageUrl(value)) return;
            seen.add(value);
            candidates.push(value);
        }

        for (let i = 0; i < links.length; i++) {
            push(links[i].getAttribute('href'));
            push(links[i].getAttribute('data-href'));
        }

        const magnets = candidates.filter(function (item) {
            return /^magnet:\?/i.test(item);
        });
        if (magnets.length) return [magnets[magnets.length - 1]];

        const httpLinks = candidates.filter(isHttpUrl);
        const preferredHttpLinks = httpLinks.filter(function (item) {
            return !isTorrentUrl(item);
        });
        if (preferredHttpLinks.length) return [preferredHttpLinks[preferredHttpLinks.length - 1]];
        if (httpLinks.length) return [httpLinks[httpLinks.length - 1]];
        return [];
    }

    function extractMagnets(node) {
        if (!node) return [];
        const collected = [];
        const seen = new Set();

        function pushMagnet(value) {
            const normalized = normalizeMagnetCandidate(value);
            if (!/^magnet:\?/i.test(normalized) || seen.has(normalized)) return;
            seen.add(normalized);
            collected.push(normalized);
        }

        const linkedNodes = node.querySelectorAll('a[href], a[data-href], input[value], textarea');
        for (let i = 0; i < linkedNodes.length; i++) {
            const current = linkedNodes[i];
            const directValues = [
                current.getAttribute('href'),
                current.getAttribute('data-href'),
                current.getAttribute('value'),
                current.value,
                current.textContent
            ];
            for (let j = 0; j < directValues.length; j++) {
                const matches = collectMagnetMatches(directValues[j]);
                for (let k = 0; k < matches.length; k++) pushMagnet(matches[k]);
            }
        }

        const sources = [node.innerHTML, node.innerText, node.textContent];
        for (let i = 0; i < sources.length; i++) {
            const matches = collectMagnetMatches(sources[i]);
            for (let j = 0; j < matches.length; j++) pushMagnet(matches[j]);
        }

        const unique = collected;
        return unique.length > 1 ? [unique[unique.length - 1]] : unique;
    }

    function renderTitle(title) {
        const parts = [];
        if (title.code) parts.push('<span class="sth-tag sth-tag-code">' + escapeHtml(title.code) + '</span>');
        for (let i = 0; i < title.actors.length; i++) {
            parts.push('<span class="sth-tag sth-tag-actor">' + escapeHtml(title.actors[i]) + '</span>');
        }
        parts.push('<span>' + escapeHtml(title.title) + '</span>');
        return parts.join('');
    }

    function renderGallery(images) {
        if (!images.length) return '<div class="sth-empty">未识别到预览图片</div>';
        return '<div class="sth-gallery">' + images.map(function (src) {
            return '<a class="sth-gallery-item" href="' + escapeHtml(src) + '" target="_blank" rel="noreferrer"><img src="' + escapeHtml(src) + '" loading="lazy"></a>';
        }).join('') + '</div>';
    }

    function renderMagnets(magnets) {
        if (!magnets.length) return '<div class="sth-empty">未识别到磁力链接</div>';
        return '<div class="sth-magnet-list">' + magnets.map(function (item) {
            return '<div class="sth-magnet"><pre class="sth-magnet-code">' + escapeHtml(item) + '</pre><button class="sth-copy" data-copy="' + escapeHtml(item) + '">复制</button></div>';
        }).join('') + '</div>';
    }

    function finishRender() {
        debugLog('thread render complete', { url: location.href });
        document.documentElement.classList.remove('sth-thread-loading');
        document.documentElement.classList.add('sth-thread-ready');
    }

    function failThreadRender() {
        debugLog('thread render failed, fallback to original page', { url: location.href });
        revealOriginalPage('sth-thread-loading', 'sth-thread-ready', APP_ID);
    }

    function retryThreadRender(attempt) {
        const nextAttempt = typeof attempt === 'number' ? attempt : 1;
        if (nextAttempt > 4) return renderApp(true);
        debugLog('retry thread render for magnet detection', { attempt: nextAttempt, url: location.href });
        enhancementTimeout(function () {
            renderApp(false, nextAttempt);
        }, nextAttempt * 500);
        return false;
    }

    function renderNoFirstPage() {
        if (appStopped) return;
        try {
            debugLog('thread no first post content', { url: location.href });
            const root = ensureAppRoot();
            if (!root) return failThreadRender();
            const shell = root.querySelector('.sth-shell');
            shell.innerHTML = '<section class="sth-hero"><div class="sth-topbar"><h1 class="sth-brand">' + escapeHtml(getThreadTitle()) + '</h1><div class="sth-nav"><a class="sth-btn" href="https://sehuatang.org/forum-103-1.html">返回列表</a><a class="sth-btn" href="' + escapeHtml(getFirstPageHref()) + '">前往帖子第一页</a></div></div></section><section class="sth-panel"><div class="sth-empty">当前页没有楼主一楼内容，请打开帖子第一页查看。</div></section>';
            finishRender();
        } catch (error) {
            debugLog('renderNoFirstPage exception', error);
            failThreadRender();
        }
    }

    function renderApp(forceRender, attempt) {
        if (appStopped) return false;
        try {
            const post = getFirstPost();
            const root = ensureAppRoot();
            if (!root) return false;
            const shell = root.querySelector('.sth-shell');
            if (!post || !getPostContentNode(post)) return renderNoFirstPage();
            const contentNode = getPostContentNode(post);
            const title = formatThreadTitle(getThreadTitle());
            const images = extractImages(contentNode);
            const magnets = extractMagnets(contentNode);
            const downloadLinks = magnets.length ? magnets : extractDownloadLinks(contentNode);
            if (!forceRender && !downloadLinks.length) return retryThreadRender((attempt || 0) + 1);
            debugLog('thread render start', { title: title, imageCount: images.length, magnetCount: magnets.length, downloadCount: downloadLinks.length, url: location.href });
            shell.innerHTML = [
                '<section class="sth-hero"><div class="sth-topbar"><h1 class="sth-brand">' + renderTitle(title) + '</h1><div class="sth-nav"><a class="sth-btn" href="https://sehuatang.org/forum-103-1.html">返回列表</a></div></div></section>',
                '<section class="sth-panel"><h3 class="sth-section-title">下载链接</h3>' + renderMagnets(downloadLinks) + '</section>',
                '<section class="sth-panel"><h3 class="sth-section-title">预览图片</h3>' + renderGallery(images) + '</section>'
            ].join('');
            finishRender();
            return true;
        } catch (error) {
            debugLog('thread render exception', error);
            failThreadRender();
            return false;
        }
    }

    function waitForThreadContent() {
        let settled = false;
        let fallbackTimer = 0;

        function finalizeWithoutContent() {
            if (settled || appStopped) return;
            settled = true;
            if (isFirstThreadPage()) {
                debugLog('thread first page content timeout, fallback to original page', { url: location.href });
                failThreadRender();
                return;
            }
            renderNoFirstPage();
        }

        function tryRender() {
            if (settled || appStopped) return;
            const post = getFirstPost();
            if (!post || !getPostContentNode(post)) {
                debugLog('thread content not ready yet', { hasPost: !!post, hasContent: !!getPostContentNode(post), url: location.href });
                return false;
            }
            settled = true;
            renderApp();
            return true;
        }

        if (!isFirstThreadPage()) {
            renderNoFirstPage();
            return;
        }
        if (tryRender()) return;

        const observer = new MutationObserver(function () {
            if (tryRender()) observer.disconnect();
        });

        cleanupTasks.push(function () {
            settled = true;
            observer.disconnect();
            window.clearInterval(pollTimer);
            window.clearTimeout(fallbackTimer);
        });
        observer.observe(document.documentElement, {
            childList: true,
            subtree: true
        });

        const pollTimer = enhancementInterval(function () {
            if (!tryRender()) return;
            observer.disconnect();
            window.clearInterval(pollTimer);
            window.clearTimeout(fallbackTimer);
        }, THREAD_POLL_INTERVAL);

        fallbackTimer = enhancementTimeout(function () {
            debugLog('thread content wait timeout', { url: location.href });
            observer.disconnect();
            window.clearInterval(pollTimer);
            finalizeWithoutContent();
        }, THREAD_WAIT_TIMEOUT);

        enhancementLoad( function () {
            if (tryRender()) {
                observer.disconnect();
                window.clearInterval(pollTimer);
                window.clearTimeout(fallbackTimer);
                return;
            }
            enhancementTimeout(function () {
                observer.disconnect();
                window.clearInterval(pollTimer);
                window.clearTimeout(fallbackTimer);
                finalizeWithoutContent();
            }, 1500);
        }, { once: true });
    }

    function bootstrap() {
        debugLog('thread bootstrap', { url: location.href });
        document.documentElement.classList.add('sth-thread-loading');
        ensureStyles();
        ensureAppRoot();
        enhancementTimeout(function () {
            if (!document.documentElement.classList.contains('sth-thread-ready')) {
                debugLog('thread final safety timeout', { url: location.href });
                failThreadRender();
            }
        }, THREAD_WAIT_TIMEOUT + 1000);
        waitForThreadContent();
    }

    bootstrap();
    } else {
const TABLE_ID = 'threadlisttableid';
    const APP_ID = 'sth-app';
    const STYLE_ID = 'sth-app-style';
    const SCAN_DELAY = 50;


    const state = {
        table: null,
        pageObserver: null,
        tableObserver: null,
        timer: 0,
        searchTimer: 0,
        searchComposing: false,
        activeFilter: 'all',
        searchText: '',
        renderedItems: [],
        lastRenderedUrl: '',
        lastRenderedSignature: ''
    };

    const DATE_ACCENTS = ['sth-accent-0', 'sth-accent-1', 'sth-accent-2', 'sth-accent-3', 'sth-accent-4'];

    function ensureStyles() {
        if (document.getElementById(STYLE_ID)) return;

        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = [
            ':root { color-scheme: dark; }',
            'html.sth-loading body > *:not(#sth-ui-toggle):not(#scbar_type_menu):not(#' + APP_ID + '), html.sth-ready body > *:not(#sth-ui-toggle):not(#scbar_type_menu):not(#' + APP_ID + ') { display: none !important; }',
            '#' + APP_ID + ', #' + APP_ID + ' * { visibility: visible !important; }',
            'html, body { min-height: 100%; margin: 0; background: radial-gradient(circle at top, #1d2942 0%, #0c1018 45%, #06080c 100%) fixed !important; color: #edf3ff !important; }',
            '#toptb, #hd, #nv, #mu, #scbar, #pt, #ft, #wp > *:not(#ct), .sd, .drag, .bm.lk, .nav, .boardnav, .returnboard, .scrolltopa, #scrolltop, #scrolltopbottom { display: none !important; }',
            '#wp, #ct, .ct2, .mn { width: auto !important; margin: 0 !important; padding: 0 !important; background: transparent !important; border: 0 !important; }',
            '#wp { display: block !important; }',
            '#ct { min-height: 0 !important; }',
            '#threadlisttableid, .tl, .bm, .bm_c { display: none !important; }',
            '#' + APP_ID + ' { max-width: 1320px; margin: 0 auto; padding: 28px 20px 44px; }',
            '.sth-shell { position: relative; }',
            '.sth-hero { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; padding: 20px 24px; border: 1px solid rgba(130, 153, 194, 0.18); border-radius: 28px; background: linear-gradient(145deg, rgba(12, 18, 30, 0.9), rgba(8, 12, 20, 0.72)); box-shadow: 0 24px 60px rgba(0, 0, 0, 0.38); backdrop-filter: blur(12px); }',
            '.sth-brand { margin: 0; font-size: clamp(24px, 3vw, 34px); line-height: 1.08; font-weight: 800; color: #f7fbff; }',
            '.sth-topbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px; }',
            '.sth-toolbar { display: flex; flex-wrap: wrap; gap: 10px; }',
            '.sth-search { flex: 1 1 260px; min-height: 42px; padding: 0 16px; border-radius: 999px; border: 1px solid rgba(120, 147, 196, 0.18); background: rgba(5, 9, 16, 0.42); color: #edf3ff; font: inherit; outline: none; }',
            '.sth-search::placeholder { color: #7f90ad; }',
            '.sth-search:focus { border-color: rgba(124, 199, 255, 0.46); box-shadow: 0 0 0 3px rgba(124, 199, 255, 0.12); }',
            '.sth-filter { display: inline-flex; align-items: center; gap: 8px; padding: 10px 16px; border-radius: 999px; border: 1px solid rgba(120, 147, 196, 0.18); background: rgba(87, 112, 157, 0.14); color: #e3ecff; font: inherit; cursor: pointer; transition: transform .15s ease, background .15s ease, border-color .15s ease; }',
            '.sth-filter:hover { transform: translateY(-1px); background: rgba(101, 129, 181, 0.2); }',
            '.sth-filter.is-active { background: linear-gradient(135deg, #7cc7ff 0%, #67e4c0 100%); border-color: transparent; color: #081018; box-shadow: 0 10px 24px rgba(103, 228, 192, 0.18); }',
            '.sth-pagination { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }',
            '.sth-page-btn, .sth-page-current { display: inline-flex; align-items: center; justify-content: center; min-height: 38px; padding: 0 14px; border-radius: 999px; font-size: 13px; }',
            '.sth-page-btn { border: 1px solid rgba(120, 147, 196, 0.18); background: rgba(87, 112, 157, 0.14); color: #e3ecff; text-decoration: none; transition: transform .15s ease, background .15s ease; }',
            '.sth-page-btn:hover { transform: translateY(-1px); background: rgba(101, 129, 181, 0.2); }',
            '.sth-page-current { color: #8ea0bf; background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(120, 147, 196, 0.1); }',
            '.sth-list { display: grid; gap: 18px; margin-top: 18px; }',
            '.sth-day-group { display: grid; gap: 14px; }',
            '.sth-day-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 4px 0; }',
            '.sth-day-label { color: #dce7fb; font-size: 14px; font-weight: 700; letter-spacing: 0.04em; }',
            '.sth-day-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }',
            '.sth-day-count { color: #8fa1bf; font-size: 12px; }',
            '.sth-open-day { display: inline-flex; align-items: center; justify-content: center; min-height: 34px; padding: 0 12px; border-radius: 999px; border: 1px solid rgba(120, 147, 196, 0.18); background: rgba(87, 112, 157, 0.14); color: #e3ecff; font: inherit; cursor: pointer; transition: transform .15s ease, background .15s ease; }',
            '.sth-open-day:hover { transform: translateY(-1px); background: rgba(101, 129, 181, 0.2); }',
            '.sth-footerbar { display: flex; justify-content: flex-end; margin-top: 18px; }',
            '.sth-card { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 16px; align-items: start; padding: 18px 20px; border-radius: 22px; border: 1px solid rgba(120, 141, 181, 0.16); background: linear-gradient(180deg, rgba(12, 18, 30, 0.92), rgba(9, 13, 22, 0.78)); box-shadow: 0 16px 40px rgba(0, 0, 0, 0.24); text-decoration: none; transition: transform .16s ease, border-color .16s ease, box-shadow .16s ease; }',
            '.sth-card:hover { transform: translateY(-2px); border-color: rgba(137, 170, 232, 0.32); box-shadow: 0 22px 44px rgba(0, 0, 0, 0.34); }',
            '.sth-card, .sth-card:hover, .sth-card:focus, .sth-card:active { text-decoration: none !important; }',
            '.sth-card.sth-accent-0 { background: linear-gradient(180deg, rgba(18, 31, 48, 0.95), rgba(11, 20, 32, 0.84)); border-color: rgba(124, 199, 255, 0.26); }',
            '.sth-card.sth-accent-1 { background: linear-gradient(180deg, rgba(16, 34, 36, 0.95), rgba(9, 21, 24, 0.84)); border-color: rgba(102, 228, 192, 0.24); }',
            '.sth-card.sth-accent-2 { background: linear-gradient(180deg, rgba(38, 31, 22, 0.95), rgba(22, 18, 13, 0.84)); border-color: rgba(255, 190, 118, 0.24); }',
            '.sth-card.sth-accent-3 { background: linear-gradient(180deg, rgba(30, 22, 40, 0.95), rgba(18, 13, 24, 0.84)); border-color: rgba(199, 146, 255, 0.24); }',
            '.sth-card.sth-accent-4 { background: linear-gradient(180deg, rgba(39, 22, 31, 0.95), rgba(22, 13, 18, 0.84)); border-color: rgba(255, 134, 167, 0.22); }',
            '.sth-card-title { color: #f4f8ff; font-size: 17px; line-height: 1.75; word-break: break-word; }',
            '.sth-card-title .sth-tag { margin-bottom: 6px; }',
            '.sth-card-meta { color: #8fa1bf; font-size: 12px; letter-spacing: 0.04em; white-space: nowrap; justify-self: end; align-self: start; padding-top: 4px; }',
            '.sth-tag { display: inline-block; margin-right: 6px; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 800; line-height: 1.5; vertical-align: middle; }',
            '.sth-tag-hot { background: #ffd9cf; color: #af2f1e; }',
            '.sth-tag-code { background: #d5ebff; color: #0d4f8d; }',
            '.sth-tag-actor { background: #ffe5cb; color: #8f4f12; }',
            '.sth-title-text { vertical-align: middle; }',
            '.sth-empty { padding: 42px 18px; border-radius: 20px; border: 1px dashed rgba(125, 145, 186, 0.22); text-align: center; color: #8ea0bf; background: rgba(10, 14, 23, 0.55); }',
            '@media (max-width: 720px) { #' + APP_ID + ' { padding: 18px 12px 30px; } .sth-hero { padding: 18px 16px; border-radius: 22px; } .sth-card { grid-template-columns: 1fr; padding: 16px 14px; border-radius: 18px; } .sth-card-title { font-size: 15px; line-height: 1.7; } .sth-card-meta { justify-self: start; padding-top: 0; text-align: left; } .sth-day-header { align-items: start; } }'
        ].join('');
        document.head.appendChild(style);
    }

    function ensureAppRoot() {
        let root = document.getElementById(APP_ID);
        if (root) {
            mountSiteSearch(root);
            return root;
        }

        root = document.createElement('div');
        root.id = APP_ID;
        root.innerHTML = '<div class="sth-shell"></div>';
        const mountTarget = getMountTarget();
        if (!mountTarget) return null;
        mountTarget.appendChild(root);
        mountSiteSearch(root);
        root.addEventListener('click', function (event) {
            const button = event.target.closest('[data-open-date]');
            if (!button) return;
            const date = button.getAttribute('data-open-date') || '';
            if (!date) return;
            const items = state.renderedItems.filter(function (item) {
                return item.date === date;
            });
            debugLog('open all posts for date', { date: date, count: items.length, url: location.href });
            for (let i = 0; i < items.length; i++) {
                if (typeof GM_openInTab === 'function') {
                    GM_openInTab(items[i].href, { active: i === 0, insert: true, setParent: true });
                } else {
                    window.open(items[i].href, '_blank', 'noopener,noreferrer');
                }
            }
        });
        root.addEventListener('input', function (event) {
            const input = event.target.closest('[data-search]');
            if (!input) return;
            state.searchText = normalizeText(input.value);
            if (state.searchComposing || event.isComposing) return;
            window.clearTimeout(state.searchTimer);
            state.searchTimer = enhancementTimeout(function () {
                state.searchTimer = 0;
                renderApp();
            }, 100);
        });
        root.addEventListener('compositionstart', function (event) {
            if (!event.target.closest('[data-search]')) return;
            state.searchComposing = true;
            window.clearTimeout(state.searchTimer);
        });
        root.addEventListener('compositionend', function (event) {
            const input = event.target.closest('[data-search]');
            if (!input) return;
            state.searchComposing = false;
            state.searchText = normalizeText(input.value);
            window.clearTimeout(state.searchTimer);
            state.searchTimer = enhancementTimeout(function () {
                state.searchTimer = 0;
                renderApp();
            }, 100);
        });
        root.addEventListener('keydown', function (event) {
            if (!event.target.closest('[data-search]')) return;
            if (event.key !== 'Enter') return;
            event.preventDefault();
            event.stopPropagation();
        });

        return root;
    }

    function isElement(node) {
        return !!node && node.nodeType === 1;
    }

    function isTbody(node) {
        return isElement(node) && node.tagName === 'TBODY';
    }

    function getTable() {
        return document.getElementById(TABLE_ID);
    }

    function getThreadTitleLink(tbody) {
        return tbody.querySelector('th a.xst');
    }

    function getThreadTypeText(tbody) {
        const typeLink = tbody.querySelector('th em a');
        return normalizeText(typeLink ? typeLink.textContent : '');
    }

    function getPaginationInfo() {
        const current = document.querySelector('.pg strong, .pgb strong');
        const prev = document.querySelector('.pg a.prev, .pgb a.prev');
        const next = document.querySelector('.pg a.nxt, .pgb a.nxt');
        const totalNode = document.querySelector('.pg label span');

        return {
            current: normalizeText(current ? current.textContent : ''),
            total: normalizeText(totalNode ? totalNode.textContent.replace(/[^\d]/g, '') : ''),
            prevHref: prev ? prev.href : '',
            nextHref: next ? next.href : ''
        };
    }

    function getCurrentPageNumber() {
        const current = getPaginationInfo().current;
        if (/^\d+$/.test(current)) return Number(current);

        const url = new URL(window.location.href);
        const pageParam = url.searchParams.get('page');
        if (pageParam && /^\d+$/.test(pageParam)) return Number(pageParam);

        const match = url.pathname.match(/forum-103-(\d+)\.html$/);
        if (match) return Number(match[1]);

        return 1;
    }

    function getExpectedForumPageNumber() {
        const url = new URL(window.location.href);
        const pageParam = url.searchParams.get('page');
        if (pageParam && /^\d+$/.test(pageParam)) return Number(pageParam);
        const match = url.pathname.match(/forum-103-(\d+)\.html$/);
        if (match) return Number(match[1]);
        return 1;
    }

    function getCurrentSection() {
        const url = new URL(window.location.href);
        const typeId = url.searchParams.get('typeid');
        if (typeId === '480') return 'coded';
        if (typeId === '481') return 'uncensored';
        return 'all';
    }

    function buildSectionHref(section) {
        const page = getCurrentPageNumber();
        if (section === 'all') {
            return page > 1
                ? ('https://sehuatang.org/forum-103-' + page + '.html')
                : 'https://sehuatang.org/forum-103-1.html';
        }

        const typeId = section === 'coded' ? '480' : '481';
        if (page > 1) {
            return 'https://sehuatang.org/forum.php?mod=forumdisplay&fid=103&typeid=' + typeId + '&filter=typeid&typeid=' + typeId + '&page=' + page;
        }

        return 'https://sehuatang.org/forum.php?mod=forumdisplay&fid=103&filter=typeid&typeid=' + typeId;
    }

    function getThreadTitleText(tbody) {
        const titleLink = getThreadTitleLink(tbody);
        return normalizeText(titleLink ? titleLink.textContent : '');
    }

    function getThreadDateText(tbody) {
        const byCells = tbody.querySelectorAll('td.by');
        const authorCell = byCells.length ? byCells[0] : null;
        const titledDate = getDateText(authorCell ? authorCell.querySelector('em span[title], em span span[title], span[title]') : null);
        if (titledDate) return titledDate;
        const authorText = normalizeText(authorCell ? authorCell.textContent : '');
        const matched = authorText.match(/\b\d{4}-\d{2}-\d{2}\b(?:\s+\d{2}:\d{2})?/);
        return matched ? matched[0] : '';
    }

    function getThreadViewCount(tbody) {
        const viewsNode = tbody.querySelector('td.num em');
        const text = normalizeText(viewsNode ? viewsNode.textContent : '');
        const value = Number(text.replace(/[^\d]/g, ''));
        return Number.isFinite(value) ? value : 0;
    }

    function isHotThread(tbody) {
        return !!tbody.querySelector('img[alt="heatlevel"], img[title^="热度:"]');
    }

    function isUncensoredCrackedJavThread(tbody) {
        if (tbody.id.indexOf('normalthread_') !== 0) return false;
        if (getThreadTypeText(tbody) !== '无码高清') return false;
        const titleText = getThreadTitleText(tbody);
        return isJavStyleTitle(titleText) && /无码破解/.test(titleText);
    }

    function shouldHideSourceRow(tbody) {
        const id = tbody.id || '';
        if (id === 'separatorline') return true;
        if (id.indexOf('stickthread_') === 0) return true;
        if (tbody.querySelector('img[src*="ann_icon"]')) return true;
        if (tbody.querySelector('td[colspan], .show-text, .show-text2')) return true;
        if (isUncensoredCrackedJavThread(tbody)) return true;
        const title = tbody.querySelector('th strong.xst');
        return !!title && normalizeText(title.textContent).indexOf('公告:') === 0;
    }

    function inferFilter(typeText) {
        if (typeText === '有码高清') return 'coded';
        if (typeText === '无码高清') return 'uncensored';
        return 'all';
    }

    function formatThreadItem(tbody) {
        const titleLink = getThreadTitleLink(tbody);
        if (!titleLink) return null;

        const originalTitle = normalizeText(titleLink.textContent);
        const typeText = getThreadTypeText(tbody);
        const hot = isHotThread(tbody);
        let formatted = null;

        if (typeText === '有码高清' && isJavStyleTitle(originalTitle)) {
            formatted = formatCodedJavTitle(originalTitle);
        } else if (typeText === '无码高清') {
            formatted = parseFc2Title(originalTitle);
        }

        if (!formatted && originalTitle.indexOf('[中文字幕]') !== -1) {
            formatted = parseWesternSubtitleTitle(originalTitle);
        }

        if (!formatted) formatted = { code: '', actors: [], title: originalTitle };

        return {
            href: titleLink.href,
            filter: inferFilter(typeText),
            hot: hot,
            date: getThreadDateText(tbody),
            views: getThreadViewCount(tbody),
            code: formatted.code || '',
            actors: Array.isArray(formatted.actors) ? formatted.actors : [],
            title: formatted.title || ''
        };
    }

    function renderTitle(item) {
        const pieces = [];
        if (item.hot) pieces.push('<span class="sth-tag sth-tag-hot">HOT</span>');
        if (item.code) pieces.push('<span class="sth-tag sth-tag-code">' + escapeHtml(item.code) + '</span>');
        for (let i = 0; i < item.actors.length; i++) {
            pieces.push('<span class="sth-tag sth-tag-actor">' + escapeHtml(item.actors[i]) + '</span>');
        }
        pieces.push('<span class="sth-title-text">' + escapeHtml(item.title) + '</span>');
        return pieces.join('');
    }

    function getSearchHaystack(item) {
        return normalizeText([
            item.code,
            item.actors.join(' '),
            item.title,
            item.date
        ].join(' ')).toLowerCase();
    }

    function filterItemsBySearch(items) {
        const query = normalizeText(state.searchText).toLowerCase();
        if (!query) return items;
        const tokens = query.split(/\s+/).filter(Boolean);
        if (!tokens.length) return items;
        return items.filter(function (item) {
            const haystack = getSearchHaystack(item);
            for (let i = 0; i < tokens.length; i++) {
                if (haystack.indexOf(tokens[i]) === -1) return false;
            }
            return true;
        });
    }

    function collectItems() {
        if (!state.table) return [];
        const items = [];
        const tbodies = state.table.tBodies;
        for (let i = 0; i < tbodies.length; i++) {
            const tbody = tbodies[i];
            if (!isTbody(tbody)) continue;
            if (tbody.id.indexOf('normalthread_') !== 0) continue;
            if (shouldHideSourceRow(tbody)) continue;
            const item = formatThreadItem(tbody);
            if (item) items.push(item);
        }
        return items;
    }

    function getItemsSignature(items) {
        return items.map(function (item) {
            return [item.href, item.filter, item.date].join('|');
        }).join('||');
    }

    function doesItemsMatchExpectedSection(items, expectedSection) {
        if (!items.length || expectedSection === 'all') return true;
        for (let i = 0; i < items.length; i++) {
            if (items[i].filter !== expectedSection) return false;
        }
        return true;
    }

    function isForumContentReady() {
        if (document.readyState !== 'complete') {
            debugLog('forum document not complete yet', { readyState: document.readyState, url: location.href });
            return false;
        }
        if (!state.table) return false;
        const expectedPage = getExpectedForumPageNumber();
        const expectedSection = getCurrentSection();
        const domPage = getCurrentPageNumber();
        const items = collectItems();
        if (!items.length) return false;
        if (expectedPage !== domPage) {
            debugLog('forum content not ready yet', { expectedPage: expectedPage, domPage: domPage, url: location.href });
            return false;
        }
        if (!doesItemsMatchExpectedSection(items, expectedSection)) {
            debugLog('forum section content not ready yet', { expectedSection: expectedSection, url: location.href });
            return false;
        }
        const signature = getItemsSignature(items);
        if (state.lastRenderedUrl && state.lastRenderedUrl !== location.href && signature === state.lastRenderedSignature) {
            debugLog('forum content signature still old', { url: location.href, previousUrl: state.lastRenderedUrl });
            return false;
        }
        return true;
    }

    function applyDateAccents(items) {
        const accentMap = new Map();
        let accentIndex = 0;

        for (let i = 0; i < items.length; i++) {
            const key = items[i].date || '__no_date__';
            if (!accentMap.has(key)) {
                accentMap.set(key, DATE_ACCENTS[accentIndex % DATE_ACCENTS.length]);
                accentIndex += 1;
            }
            items[i].accentClass = accentMap.get(key);
        }

        return items;
    }

    function renderFilterButton(key, label) {
        const activeClass = state.activeFilter === key ? ' is-active' : '';
        return '<a class="sth-filter' + activeClass + '" href="' + escapeHtml(buildSectionHref(key)) + '"><span>' + label + '</span></a>';
    }

    function renderPagination() {
        const page = getPaginationInfo();
        if (!page.prevHref && !page.nextHref && !page.current) return '';

        const currentLabel = page.current
            ? ('第 ' + page.current + (page.total ? (' / ' + page.total) : '') + ' 页')
            : '';

        return '<div class="sth-pagination">' +
            (page.prevHref ? '<a class="sth-page-btn" href="' + escapeHtml(page.prevHref) + '">上一页</a>' : '') +
            (currentLabel ? '<span class="sth-page-current">' + escapeHtml(currentLabel) + '</span>' : '') +
            (page.nextHref ? '<a class="sth-page-btn" href="' + escapeHtml(page.nextHref) + '">下一页</a>' : '') +
            '</div>';
    }

    function groupItemsByDate(items) {
        const groups = [];
        const map = new Map();
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const key = item.date || '未标注日期';
            if (!map.has(key)) {
                const group = { date: key, items: [] };
                map.set(key, group);
                groups.push(group);
            }
            map.get(key).items.push(item);
        }
        for (let i = 0; i < groups.length; i++) {
            groups[i].items.sort(function (a, b) {
                return (b.views || 0) - (a.views || 0);
            });
        }
        return groups;
    }

    function renderDayGroup(group) {
        return '<section class="sth-day-group">' +
            '<div class="sth-day-header">' +
            '<div class="sth-day-label">' + escapeHtml(group.date) + '</div>' +
            '<div class="sth-day-actions"><span class="sth-day-count">' + escapeHtml(String(group.items.length)) + ' 帖</span><button class="sth-open-day" data-open-date="' + escapeHtml(group.date) + '">打开当天全部</button></div>' +
            '</div>' +
            group.items.map(function (item) {
                return '<a class="sth-card ' + escapeHtml(item.accentClass || '') + '" href="' + escapeHtml(item.href) + '" target="_blank" rel="noreferrer"><div class="sth-card-title">' + renderTitle(item) + '</div>' +
                    '<div class="sth-card-meta">' + escapeHtml(item.date || '') + '</div></a>';
            }).join('') +
            '</section>';
    }

    function renderApp() {
        if (appStopped) return;
        try {
            const root = ensureAppRoot();
            if (!root) return;
            const shell = root.querySelector('.sth-shell');
            if (!shell) return;
            state.activeFilter = getCurrentSection();

            if (!isForumContentReady()) {
                scheduleRender();
                return;
            }

            const items = applyDateAccents(collectItems());
            const visibleItems = filterItemsBySearch(items);
            const groups = groupItemsByDate(visibleItems);
            state.renderedItems = visibleItems.slice();
            state.lastRenderedUrl = location.href;
            state.lastRenderedSignature = getItemsSignature(visibleItems);
            debugLog('forum render start', { itemCount: visibleItems.length, filter: state.activeFilter, url: location.href });
            const shouldRestoreSearchFocus = document.activeElement && document.activeElement.matches('#' + APP_ID + ' [data-search]');

            shell.innerHTML = [
                '<section class="sth-hero">',
                '<div class="sth-topbar">',
                '<h1 class="sth-brand">色花堂</h1>',
                renderPagination(),
                '</div>',
                '<div class="sth-toolbar">',
                renderFilterButton('all', '全部'),
                renderFilterButton('coded', '有码'),
                renderFilterButton('uncensored', '无码'),
                '<input class="sth-search" data-search="1" type="search" autocomplete="off" value="' + escapeHtml(state.searchText) + '" aria-label="本页筛选" placeholder="本页筛选：番号、标题">',
                '</div>',
                '</section>',
                '<section class="sth-list">',
                visibleItems.length ? groups.map(renderDayGroup).join('') : '<div class="sth-empty">当前筛选下没有匹配的帖子</div>',
                '</section>',
                '<div class="sth-footerbar">',
                renderPagination(),
                '</div>'
            ].join('');

            document.documentElement.classList.remove('sth-loading');
            document.documentElement.classList.add('sth-ready');
            if (shouldRestoreSearchFocus) {
                const searchInput = shell.querySelector('[data-search]');
                if (searchInput) {
                    searchInput.focus();
                    searchInput.setSelectionRange(searchInput.value.length, searchInput.value.length);
                }
            }
        } catch (error) {
            debugLog('forum render exception', error);
            revealOriginalPage('sth-loading', 'sth-ready', APP_ID);
        }
    }

    function scheduleRender() {
        if (appStopped || state.timer) return;
        state.timer = enhancementTimeout(function () {
            state.timer = 0;
            renderApp();
        }, SCAN_DELAY);
    }

    function observeTable(table) {
        if (state.tableObserver) state.tableObserver.disconnect();
        state.table = table;
        state.tableObserver = new MutationObserver(function () {
            scheduleRender();
        });
        state.tableObserver.observe(table, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class', 'style', 'id']
        });
        scheduleRender();
    }

    function connectTable() {
        if (appStopped) return false;
        const table = getTable();
        if (!table) {
            debugLog('forum table not ready', { url: location.href });
            return false;
        }
        if (table === state.table) return true;
        debugLog('forum table connected', { tbodyCount: table.tBodies ? table.tBodies.length : 0, url: location.href });
        observeTable(table);
        if (state.pageObserver) {
            state.pageObserver.disconnect();
            state.pageObserver = null;
        }
        return true;
    }

    function bootstrap() {
        cleanupTasks.push(function () {
            window.clearTimeout(state.timer);
            window.clearTimeout(state.searchTimer);
            if (state.tableObserver) state.tableObserver.disconnect();
            if (state.pageObserver) state.pageObserver.disconnect();
        });
        debugLog('forum bootstrap', { url: location.href });
        document.documentElement.classList.add('sth-loading');
        state.activeFilter = getCurrentSection();
        ensureStyles();
        ensureAppRoot();
        enhancementLoad( scheduleRender, { once: true });
        enhancementTimeout(function () {
            if (!document.documentElement.classList.contains('sth-ready')) {
                debugLog('forum final safety timeout', { url: location.href });
                revealOriginalPage('sth-loading', 'sth-ready', APP_ID);
            }
        }, 12000);
        if (connectTable()) return;
        state.pageObserver = new MutationObserver(function () {
            connectTable();
        });
        state.pageObserver.observe(document.documentElement, {
            childList: true,
            subtree: true
        });
    }

    bootstrap();
    }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', startMainApp, { once: true });
    } else {
        startMainApp();
    }
})();
