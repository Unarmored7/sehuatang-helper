// ==UserScript==
// @name         Sehuatang UI
// @namespace    http://tampermonkey.net/
// @version      2.13.0
// @homepageURL  https://github.com/Unarmored7/sehuatang-helper
// @supportURL   https://github.com/Unarmored7/sehuatang-helper/issues
// @updateURL    https://raw.githubusercontent.com/Unarmored7/sehuatang-helper/main/Sehuatang%20UI.user.js
// @downloadURL  https://raw.githubusercontent.com/Unarmored7/sehuatang-helper/main/Sehuatang%20UI.user.js
// @description  Rebuild Sehuatang forum, thread, and search pages into a focused dark UI with tag/keyword filtering, official-author filtering, optional local library matching, read tracking, and lightbox preview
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
// @grant        GM_setClipboard
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        GM_xmlhttpRequest
// @connect      *
// ==/UserScript==

(function () {
    'use strict';

    const UI_ENABLED_KEY = 'sth-ui-enabled';
    const TAG_FILTER_KEY = 'sth-tag-filters';
    const LIST_PREFS_KEY = 'sth-list-prefs';
    const VISITED_THREADS_KEY = 'sth-visited-threads';
    const DEBUG_KEY = 'debug-enabled';
    const AGE_GATE_TARGET_KEY = 'sth-age-gate-target';
    const OFFICIAL_ACCOUNTS_KEY = 'sth-official-accounts';
    const LOCAL_LIB_KEY = 'sth-local-lib';

    const THREAD_WAIT_TIMEOUT = 20000;
    const THREAD_POLL_INTERVAL = 250;
    const AGE_GATE_CLICK_DELAY = 150;
    const AGE_GATE_TARGET_TTL = 30000;
    const TAG_BAR_COLLAPSE_LIMIT = 14;
    const MAX_VISITED_THREADS = 2000;
    const OFFICIAL_LIST_TTL = 24 * 60 * 60 * 1000;
    const AUTHOR_ROLE_TTL = 7 * 24 * 60 * 60 * 1000;
    const AUTHOR_LOOKUP_CONCURRENCY = 4;
    // Discuz usergroups: 1 = 管理员, 2 = 超级版主, 3 = 版主, 43 = 发帖组 (官方内容发布组).
    const STAFF_GROUP_IDS = ['1', '2', '3', '43'];
    // Author link colors in forum/search rows: 版主/超级版主 and 管理员.
    const STAFF_AUTHOR_COLORS = ['#0033ff', '#ffcc00'];
    // 自提字幕区 / 自译字幕区 / 字幕分享区 (subtitle files only, not video boards).
    const SUBTITLE_FORUM_IDS = ['121', '145', '146'];
    // 原创BT电影 + 在线视频区 boards: every thread here is an official release, even when
    // posted by a legacy uploader account that is no longer in a staff group.
    const OFFICIAL_BOARD_IDS = ['2', '36', '37', '38', '39', '41', '42', '43', '44', '45', '46', '103', '104', '106', '107', '109', '148', '149', '151', '152', '160'];
    // Bump when official-account rules change so cached author roles are discarded.
    const OFFICIAL_RULES_VERSION = 3;
    const AGE_GATE_SELECTOR = 'a.enter-btn[href="./"], a.enter-btn, .enter-btn';

    const DEBUG = typeof GM_getValue === 'function' ? !!GM_getValue(DEBUG_KEY, false) : false;
    const isThreadPage = /thread-\d+-\d+-\d+\.html|forum\.php\?mod=viewthread/.test(location.href);
    const isForumPage = /forum-103-\d+\.html/.test(location.href) || /forum\.php\?.*\bfid=103\b/.test(location.href);
    const isHomePage = /^https?:\/\/(?:www\.)?sehuatang\.org\/?$/.test(location.href);

    function debugLog() {
        if (!DEBUG) return;
        const args = Array.prototype.slice.call(arguments);
        args.unshift('[Sehuatang UI]');
        console.log.apply(console, args);
    }

    function readStoredValue(key, fallback) {
        try {
            if (typeof GM_getValue === 'function') return GM_getValue(key, fallback);
            if (window.localStorage) {
                const raw = window.localStorage.getItem(key);
                return raw === null ? fallback : raw;
            }
        } catch (error) {
            debugLog('storage read failed', { key: key, error: error });
        }
        return fallback;
    }

    function writeStoredValue(key, value) {
        try {
            if (typeof GM_setValue === 'function') {
                GM_setValue(key, value);
                return true;
            }
            if (window.localStorage) {
                window.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
                return true;
            }
        } catch (error) {
            debugLog('storage write failed', { key: key, error: error });
        }
        return false;
    }

    function readUiEnabled() {
        const stored = readStoredValue(UI_ENABLED_KEY, true);
        return stored !== false && stored !== 'false';
    }

    let UI_ENABLED = readUiEnabled();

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
        const currentLocalLib = readLocalLibConfig();
        GM_registerMenuCommand('Sehuatang UI: 本地库设置（' + (currentLocalLib.enabled && currentLocalLib.url ? currentLocalLib.url : '未启用') + '）', function () {
            promptLocalLibConfig();
        });
        if (currentLocalLib.enabled && currentLocalLib.url) {
            GM_registerMenuCommand('Sehuatang UI: 打开本地库管理面板', function () {
                if (typeof GM_openInTab === 'function') GM_openInTab(currentLocalLib.url, { active: true });
                else window.open(currentLocalLib.url, '_blank', 'noopener,noreferrer');
            });
        }
    }

    // -------------------------------------------------------------------------
    // Core Pure Helpers
    // -------------------------------------------------------------------------

    function normalizeText(value) {
        return String(value || '').replace(/\s+/g, ' ').trim();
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
        const titledNode = node.matches && node.matches('[title]') ? node : (node.querySelector ? node.querySelector('[title]') : null);
        return normalizeText(titledNode ? titledNode.getAttribute('title') : node.textContent);
    }

    function getSiteOrigin() {
        try {
            if (location.origin && /^https?:\/\//i.test(location.origin)) return location.origin;
            return new URL(location.href).origin;
        } catch (error) {
            return 'https://sehuatang.org';
        }
    }

    function getForumListUrl() {
        return getSiteOrigin() + '/forum-103-1.html';
    }

    function extractThreadId(href) {
        if (!href) return '';
        const htmlMatch = String(href).match(/thread-(\d+)-\d+-\d+\.html/i);
        if (htmlMatch) return htmlMatch[1];
        try {
            const url = new URL(href, getSiteOrigin());
            const tid = url.searchParams.get('tid');
            return tid && /^\d+$/.test(tid) ? tid : '';
        } catch (error) {
            const queryMatch = String(href).match(/[?&]tid=(\d+)/i);
            return queryMatch ? queryMatch[1] : '';
        }
    }

    function extractForumId(href) {
        if (!href) return '';
        try {
            const url = new URL(href, getSiteOrigin());
            const pathMatch = url.pathname.match(/^\/forum-(\d+)-\d+\.html$/);
            if (pathMatch) return pathMatch[1];
            if (url.pathname === '/forum.php') return url.searchParams.get('fid') || '';
            return '';
        } catch (error) {
            const match = String(href).match(/[?&]fid=(\d+)/);
            return match ? match[1] : '';
        }
    }

    function isSubtitleForumHref(href) {
        const id = extractForumId(href);
        return !!id && SUBTITLE_FORUM_IDS.indexOf(id) !== -1;
    }

    function isOfficialBoardId(fid) {
        return !!fid && OFFICIAL_BOARD_IDS.indexOf(String(fid)) !== -1;
    }

    function isOfficialBoardHref(href) {
        return isOfficialBoardId(extractForumId(href));
    }

    function isVrText(text) {
        const raw = normalizeText(text);
        if (!raw) return false;
        return /(?:^|[^A-Za-z])(?:8K|4K|2K|3D)?VR(?:$|[^A-Za-z])|【[^】]*VR[^】]*】|\[[^\]]*VR[^\]]*\]/i.test(raw);
    }

    function isVrCode(code) {
        const raw = normalizeText(code);
        if (!raw) return false;
        return /^(?:[A-Z0-9]*VR(?:SS)?|VR[A-Z]{1,4})-\d/i.test(raw);
    }

    function isVrPost(item, localMatch) {
        if (localMatch && localMatch.catalog && localMatch.catalog.workType === 'vr') return true;
        if (!item || typeof item !== 'object') return false;
        if (item.vrBoard) return true;
        if (isVrCode(item.code)) return true;
        if (isVrText(item.category) || isVrText(item.originalTitle) || isVrText(item.titleText) || isVrText(item.title)) return true;
        if (Array.isArray(item.tags)) {
            for (let i = 0; i < item.tags.length; i++) {
                if (isVrText(item.tags[i])) return true;
            }
        }
        return false;
    }

    // Release classification & ranking aligned with user preference:
    // Tier 1: native 有码中字 (prefer newest)
    // Tier 2: 二次加工中字 (fallback ONLY when no Tier 1 exists for that code)
    // Tier 3: 有码无中字
    // Tier 4: 无字二次加工 / 无码破解
    function classifySearchRelease(item) {
        const boardId = String((item && item.boardId) || '');
        const boardName = normalizeText(item && item.boardName);
        const title = normalizeText(item && item.originalTitle);
        const tagsText = Array.isArray(item && item.tags) ? item.tags.join(' ') : '';
        const text = (title + ' ' + tagsText).trim();

        const hasSub = boardId === '103' ||
            /中文字幕|中字/.test(boardName) ||
            /中文字幕|中字|內嵌|内嵌|繁中|简中/.test(text);

        const isProcessed = boardId === '36' ||
            /无码|無碼/.test(boardName) ||
            /无码破解|無碼破解|无码流出|無碼流出|破解|流出|LTX|AI修复|AI修復|AI增强|AI增強|AI重制|AI重製|60fps|60帧|60幀|补帧|補幀|去码|去碼|步兵/i.test(text);

        let tier = 3;
        let label = '无中字';
        if (hasSub && !isProcessed) {
            tier = 1;
            label = '有码中字';
        } else if (hasSub && isProcessed) {
            tier = 2;
            label = '二次加工中字';
        } else if (!hasSub && isProcessed) {
            tier = 4;
            label = '无字破解/加工';
        }
        return { tier: tier, hasSub: hasSub, isProcessed: isProcessed, label: label };
    }

    function compareSearchCandidates(a, b) {
        const ra = a.release || classifySearchRelease(a);
        const rb = b.release || classifySearchRelease(b);
        if (ra.tier !== rb.tier) return ra.tier - rb.tier;
        const da = String(a.postDate || '');
        const db = String(b.postDate || '');
        if (da !== db) return db.localeCompare(da);
        return (a.domIndex || 0) - (b.domIndex || 0);
    }

    function computeSearchRecommendations(entries) {
        const picks = new Map();
        const groups = new Map();
        (entries || []).forEach(function (entry) {
            if (!entry.code) return;
            const key = 'code:' + entry.code;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(entry);
        });
        groups.forEach(function (group) {
            const sorted = group.slice().sort(compareSearchCandidates);
            const best = sorted[0];
            const bestRel = best && (best.release || classifySearchRelease(best));
            const bestTier = bestRel ? bestRel.tier : 4;

            sorted.forEach(function (entry, idx) {
                const rel = entry.release || classifySearchRelease(entry);
                if (idx === 0) {
                    if (bestTier === 1) {
                        picks.set(entry, {
                            state: 'best',
                            badge: '★ 推荐首选 · 有码中字',
                            reason: '符合首选标准：官方原生有码中字' + (group.length > 1 ? '（同番号最优/最新）' : '')
                        });
                    } else if (bestTier === 2) {
                        picks.set(entry, {
                            state: 'fallback',
                            badge: '兜底推荐 · 二次加工中字',
                            reason: '本页未见原生有码中字，按规则兜底推荐带中字的二次加工版'
                        });
                    } else if (bestTier === 3) {
                        picks.set(entry, {
                            state: 'fallback',
                            badge: '本页最优 · 无中字',
                            reason: '本页暂无中文字幕版本，此帖为当前页最新/最优的有码原版'
                        });
                    } else {
                        picks.set(entry, {
                            state: 'fallback',
                            badge: '本页仅有 · 无字破解/加工',
                            reason: '本页暂无中文字幕或原生有码版本，此帖为当前页最新候选'
                        });
                    }
                } else if (rel.tier === 1) {
                    picks.set(entry, {
                        state: 'alt',
                        badge: '旧版有码中字',
                        reason: '同番号已有更新的官方原生有码中字版本'
                    });
                } else if (rel.tier === 2) {
                    picks.set(entry, {
                        state: 'dim',
                        badge: bestTier === 1 ? '二次加工中字' : '旧版二次加工中字',
                        reason: bestTier === 1 ? '同番号已有原生有码中字，不建议选二次加工版' : '同番号已有更新的兜底版本'
                    });
                } else if (rel.tier === 3) {
                    picks.set(entry, {
                        state: 'dim',
                        badge: bestTier === 3 ? '旧版无中字' : '无中字',
                        reason: bestTier === 3 ? '同番号本页已有更新的无中字版本' : '无中文字幕（非目标版本）'
                    });
                } else {
                    picks.set(entry, {
                        state: 'dim',
                        badge: rel.label,
                        reason: '无中文字幕（非目标版本）'
                    });
                }
            });
        });
        return picks;
    }

    function formatViewCount(views) {
        const count = Number(views) || 0;
        if (count <= 0) return '';
        if (count >= 10000) return (count / 10000).toFixed(count >= 100000 ? 0 : 1).replace(/\.0$/, '') + '万 阅';
        if (count >= 1000) return (count / 1000).toFixed(1).replace(/\.0$/, '') + 'k 阅';
        return count + ' 阅';
    }

    function formatThreadTitle(rawTitle) {
        const originalTitle = normalizeText(rawTitle);
        const tags = [];
        const cleaned = normalizeText(originalTitle.replace(/\[([^\[\]]+)\]|【([^【】]+)】/g, function (match, square, fullwidth) {
            const label = normalizeText(square || fullwidth);
            if (!label) return match;
            if (label === '自提征用' || label === '自译征用') return ' ';
            if (tags.indexOf(label) === -1) tags.push(label);
            return ' ';
        }));
        const fc2 = cleaned.match(/^FC2[-_ ]*PPV[-_ ]*(\d{2,10})(?![A-Za-z0-9])/i);
        const mgsNum = fc2 ? null : cleaned.match(/^(\d{2,3}[A-Z]{2,8})[-_ ](\d{2,5})(?![A-Za-z0-9])/i);
        const coded = (fc2 || mgsNum) ? null : cleaned.match(/^([A-Z]{2,10})[-_ ]?(\d{2,5})(?![A-Za-z0-9])/i);
        const matched = fc2 || mgsNum || coded;
        return {
            code: fc2 ? 'FC2PPV-' + fc2[1] : mgsNum ? mgsNum[1].toUpperCase() + '-' + mgsNum[2] : coded ? coded[1].toUpperCase() + '-' + coded[2] : '',
            tags: tags,
            title: matched ? normalizeText(cleaned.slice(matched[0].length)) : cleaned,
            originalTitle: originalTitle
        };
    }

    function renderMetadataTags(tags, className, options) {
        const opts = options || {};
        const interactive = !!opts.interactive;
        const includeSet = opts.includeSet || null;
        return (tags || []).map(function (tag) {
            const label = normalizeText(tag);
            if (!label) return '';
            const included = interactive && includeSet && includeSet.has(normalizeTagKey(label));
            const fullClass = className + (interactive ? ' sth-card-tag' : '') + (included ? ' is-included' : '');
            if (!interactive) {
                return '<span class="' + fullClass + '">' + escapeHtml(label) + '</span>';
            }
            const mainTitle = included
                ? ('取消仅看「' + label + '」')
                : ('点击仅看「' + label + '」');
            const excludeTitle = '点击排除「' + label + '」';
            return '<span class="' + fullClass + '" data-card-tag="' + escapeHtml(label) + '" title="' + escapeHtml(mainTitle) + '">' +
                '<span class="sth-card-tag-label">' + escapeHtml(label) + '</span>' +
                '<span class="sth-card-tag-x" data-card-tag-action="exclude" data-card-tag="' + escapeHtml(label) + '" title="' + escapeHtml(excludeTitle) + '" aria-label="' + escapeHtml(excludeTitle) + '">×</span>' +
                '</span>';
        }).join('');
    }

    function captureInputDraft(container, selector) {
        if (!container || !container.querySelector) return null;
        const input = container.querySelector(selector);
        if (!input) return null;
        const focused = typeof document !== 'undefined' && document.activeElement === input;
        const value = typeof input.value === 'string' ? input.value : '';
        if (!focused && !value) return null;
        return {
            value: value,
            focused: focused,
            start: typeof input.selectionStart === 'number' ? input.selectionStart : value.length,
            end: typeof input.selectionEnd === 'number' ? input.selectionEnd : value.length
        };
    }

    function restoreInputDraft(container, selector, draft) {
        if (!draft || !container || !container.querySelector) return;
        const input = container.querySelector(selector);
        if (!input) return;
        if (typeof draft.value === 'string') input.value = draft.value;
        if (draft.focused && typeof input.focus === 'function') {
            input.focus();
            if (typeof input.setSelectionRange === 'function') {
                const len = input.value.length;
                input.setSelectionRange(Math.min(draft.start, len), Math.min(draft.end, len));
            }
        }
    }

    function copyTextWithFallback(text) {
        if (!text) return Promise.resolve(false);
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            return navigator.clipboard.writeText(text).then(function () {
                return true;
            }).catch(function () {
                return fallbackCopyText(text);
            });
        }
        return Promise.resolve(fallbackCopyText(text));
    }

    function fallbackCopyText(text) {
        try {
            if (typeof GM_setClipboard === 'function') {
                GM_setClipboard(text, 'text');
                return true;
            }
        } catch (error) {
            debugLog('GM_setClipboard failed', error);
        }
        try {
            if (!document.body || typeof document.execCommand !== 'function') return false;
            const textarea = document.createElement('textarea');
            textarea.value = text;
            textarea.setAttribute('readonly', 'readonly');
            textarea.style.position = 'fixed';
            textarea.style.opacity = '0';
            textarea.style.pointerEvents = 'none';
            document.body.appendChild(textarea);
            textarea.select();
            const ok = document.execCommand('copy');
            textarea.remove();
            return !!ok;
        } catch (error) {
            debugLog('execCommand copy failed', error);
            return false;
        }
    }

    function isEditableTarget(target) {
        if (!target) return false;
        const tag = target.tagName ? String(target.tagName).toUpperCase() : '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
        return !!target.isContentEditable;
    }

    // -------------------------------------------------------------------------
    // Official Maintainer vs Private Author Identity
    // -------------------------------------------------------------------------

    function normalizeAuthorName(value) {
        return normalizeText(value).toLowerCase();
    }

    function normalizeAuthorUid(value) {
        const match = String(value || '').match(/(\d+)/);
        return match ? match[1] : '';
    }

    function extractAuthorColor(style) {
        const source = String(style || '').trim();
        if (/^#[0-9a-fA-F]{3,8}$/.test(source)) return source.toLowerCase();
        const match = source.match(/color\s*:\s*(#[0-9a-fA-F]{3,8})/i);
        return match ? match[1].toLowerCase() : '';
    }

    function parseOfficialAccounts(raw) {
        let value = raw;
        if (typeof value === 'string') {
            try { value = JSON.parse(value); } catch (error) { value = null; }
        }
        const accounts = { moderators: [], updatedAt: 0, authors: {}, rulesVersion: 0 };
        if (!value || typeof value !== 'object') return accounts;
        if (Array.isArray(value.moderators)) {
            accounts.moderators = value.moderators.map(normalizeText).filter(Boolean);
        }
        accounts.updatedAt = Number(value.updatedAt) || 0;
        accounts.rulesVersion = Number(value.rulesVersion) || 0;
        if (accounts.rulesVersion === OFFICIAL_RULES_VERSION && value.authors && typeof value.authors === 'object') {
            Object.keys(value.authors).forEach(function (uid) {
                const entry = value.authors[uid] || {};
                accounts.authors[String(uid)] = {
                    name: normalizeText(entry.name),
                    staff: entry.staff === true,
                    group: normalizeText(entry.group),
                    checkedAt: Number(entry.checkedAt) || 0
                };
            });
        }
        return accounts;
    }

    function readOfficialAccounts() {
        return parseOfficialAccounts(readStoredValue(OFFICIAL_ACCOUNTS_KEY, null));
    }

    function saveOfficialAccounts(accounts) {
        writeStoredValue(OFFICIAL_ACCOUNTS_KEY, JSON.stringify({
            rulesVersion: OFFICIAL_RULES_VERSION,
            updatedAt: Number(accounts.updatedAt) || 0,
            moderators: Array.isArray(accounts.moderators) ? accounts.moderators : [],
            authors: accounts.authors && typeof accounts.authors === 'object' ? accounts.authors : {}
        }));
    }

    function getFreshAuthorRole(accounts, uid, now) {
        const record = uid ? accounts.authors[uid] : null;
        if (!record) return null;
        const checkedAt = Number(record.checkedAt) || 0;
        if (!checkedAt || (now || Date.now()) - checkedAt > AUTHOR_ROLE_TTL) return null;
        return record;
    }

    function parseModeratorsFromForumHtml(html) {
        const names = [];
        const source = String(html || '');
        const blockRe = /<span class="y">\s*分区版主:([\s\S]*?)<\/span>/g;
        let block;
        while ((block = blockRe.exec(source))) {
            const anchorRe = /<a\b[^>]*href="[^"]*space-username-([^"]+)\.html"[^>]*>([\s\S]*?)<\/a>/g;
            let anchor;
            while ((anchor = anchorRe.exec(block[1]))) {
                let name = normalizeText(anchor[2].replace(/<[^>]*>/g, ''));
                if (!name) {
                    try { name = decodeURIComponent(anchor[1]); } catch (error) { name = anchor[1]; }
                }
                if (name && names.indexOf(name) === -1) names.push(name);
            }
        }
        return names;
    }

    function parseUserGroupsFromProfileHtml(html) {
        const groups = [];
        const source = String(html || '');
        const anchorRe = /<a\b[^>]*href="[^"]*ac=usergroup(?:&amp;|&)gid=(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
        let match;
        while ((match = anchorRe.exec(source))) {
            const label = normalizeText(match[2].replace(/<[^>]*>/g, ''));
            if (!label) continue;
            if (groups.some(function (group) { return group.gid === match[1] && group.label === label; })) continue;
            groups.push({ gid: match[1], label: label });
        }
        return groups;
    }

    function isStaffGroupLabel(label) {
        return /管理员|超级版主|版主|发帖组/.test(String(label || ''));
    }

    function isStaffGroup(groups) {
        return (groups || []).some(function (group) {
            return STAFF_GROUP_IDS.indexOf(String(group.gid)) !== -1 || isStaffGroupLabel(group.label);
        });
    }

    function isStaffProfileHtml(html) {
        const source = String(html || '');
        if (isStaffGroup(parseUserGroupsFromProfileHtml(source))) return true;
        return /<em class="xg1">\s*管理组/.test(source);
    }

    function isSiteChallengeHtml(html) {
        return /<script>\s*var\s+safeid\s*=/.test(String(html || ''));
    }

    // Returns null for challenge/error pages so they are never cached as a private author.
    function parseAuthorRoleFromProfileHtml(html) {
        const source = String(html || '');
        if (!source || isSiteChallengeHtml(source)) return null;
        const groups = parseUserGroupsFromProfileHtml(source);
        const hasManagement = /<em class="xg1">\s*管理组/.test(source);
        if (!groups.length && !hasManagement) return null;
        const staffGroup = groups.find(function (group) {
            return STAFF_GROUP_IDS.indexOf(String(group.gid)) !== -1 || isStaffGroupLabel(group.label);
        });
        return {
            staff: isStaffGroup(groups) || (!groups.length && hasManagement),
            group: staffGroup ? staffGroup.label : (groups[0] ? groups[0].label : '')
        };
    }

    function isOfficialAuthor(author, accounts) {
        if (!author) return false;
        const uid = normalizeAuthorUid(author.uid);
        const name = normalizeAuthorName(author.name);
        if (uid === '1' || name === 'admin') return true;
        const color = extractAuthorColor(author.color || author.style);
        if (color && STAFF_AUTHOR_COLORS.indexOf(color) !== -1) return true;
        const data = accounts || readOfficialAccounts();
        if (name && data.moderators.some(function (moderator) {
            return normalizeAuthorName(moderator) === name;
        })) return true;
        const record = getFreshAuthorRole(data, uid, Date.now());
        if (record) return record.staff === true;
        return false;
    }

    // Official content is decided by the board first. Author identity is only a fallback
    // when a row has no board link, so staff submissions in discussion boards stay out.
    function isOfficialEntry(entry) {
        if (!entry) return false;
        const boardId = String(entry.boardId || '');
        if (boardId) return isOfficialBoardId(boardId);
        return isOfficialAuthor(entry.author);
    }

    function rememberAuthorRole(uid, name, staff, group) {
        const id = normalizeAuthorUid(uid);
        if (!id) return;
        const accounts = readOfficialAccounts();
        accounts.authors[id] = {
            name: normalizeText(name),
            staff: staff === true,
            group: normalizeText(group),
            checkedAt: Date.now()
        };
        saveOfficialAccounts(accounts);
    }

    let moderatorListRequest = null;
    const authorRoleRequests = {};

    function ensureOfficialAccountsFresh() {
        const accounts = readOfficialAccounts();
        if (accounts.updatedAt && Date.now() - accounts.updatedAt < OFFICIAL_LIST_TTL) {
            return Promise.resolve({ accounts: accounts, changed: false });
        }
        if (typeof fetch !== 'function') return Promise.resolve({ accounts: accounts, changed: false });
        if (moderatorListRequest) return moderatorListRequest;
        moderatorListRequest = fetch(getSiteOrigin() + '/forum.php', { credentials: 'include' })
            .then(function (response) {
                if (!response || !response.ok) return null;
                return response.text();
            })
            .then(function (html) {
                const names = parseModeratorsFromForumHtml(html);
                if (!names.length) return { accounts: accounts, changed: false };
                const latest = readOfficialAccounts();
                latest.moderators = names;
                latest.updatedAt = Date.now();
                saveOfficialAccounts(latest);
                debugLog('official moderator list refreshed', { count: names.length });
                return { accounts: latest, changed: true };
            })
            .catch(function (error) {
                debugLog('moderator list refresh failed', error);
                return { accounts: accounts, changed: false };
            })
            .then(function (result) {
                moderatorListRequest = null;
                return result;
            });
        return moderatorListRequest;
    }

    function fetchAuthorRole(uid) {
        const id = normalizeAuthorUid(uid);
        if (!id) return Promise.resolve(null);
        if (id === '1') return Promise.resolve({ uid: id, staff: true, group: '管理员' });
        if (authorRoleRequests[id]) return authorRoleRequests[id];
        if (typeof fetch !== 'function') return Promise.resolve(null);
        const request = fetch(getSiteOrigin() + '/space-uid-' + encodeURIComponent(id) + '.html', { credentials: 'include' })
            .then(function (response) {
                if (!response || !response.ok) return null;
                return response.text();
            })
            .then(function (html) {
                const role = parseAuthorRoleFromProfileHtml(html);
                if (!role) {
                    debugLog('author profile lookup returned challenge or unknown page', { uid: id });
                    return null;
                }
                return {
                    uid: id,
                    staff: role.staff,
                    group: role.group
                };
            })
            .catch(function (error) {
                debugLog('author profile lookup failed', { uid: id, error: error });
                return null;
            })
            .then(function (result) {
                delete authorRoleRequests[id];
                return result;
            });
        authorRoleRequests[id] = request;
        return request;
    }

    function resolveAuthorRoles(authors, onResolved) {
        const queue = [];
        const queued = {};
        const accounts = readOfficialAccounts();
        (authors || []).forEach(function (author) {
            const uid = normalizeAuthorUid(author && author.uid);
            if (!uid || queued[uid]) return;
            if (isOfficialAuthor(author, accounts)) return;
            if (getFreshAuthorRole(accounts, uid, Date.now())) return;
            queued[uid] = true;
            queue.push(author);
        });
        let active = 0;
        function pump() {
            while (active < AUTHOR_LOOKUP_CONCURRENCY && queue.length) {
                const author = queue.shift();
                active += 1;
                fetchAuthorRole(author.uid).then(function (result) {
                    active -= 1;
                    if (result) {
                        rememberAuthorRole(author.uid, author.name, result.staff, result.group);
                        if (typeof onResolved === 'function') onResolved(author, result);
                    }
                    pump();
                });
            }
        }
        pump();
    }

    function getSearchRowAuthor(row) {
        if (!row || !row.querySelectorAll) return null;
        const paragraphs = row.querySelectorAll('p');
        const meta = paragraphs && paragraphs.length ? paragraphs[paragraphs.length - 1] : row;
        const links = meta && meta.querySelectorAll ? meta.querySelectorAll('a[href*="space-uid-"]') : [];
        const link = links && links.length ? links[links.length - 1] : null;
        if (!link) return null;
        return {
            name: normalizeText(link.textContent),
            uid: normalizeAuthorUid(link.getAttribute ? link.getAttribute('href') : ''),
            color: ''
        };
    }

    // -------------------------------------------------------------------------
    // Age Gate / Visit Confirmation Watcher
    // -------------------------------------------------------------------------

    function isAgeGatePage() {
        const entry = document.querySelector(AGE_GATE_SELECTOR);
        if (!entry) return false;
        const text = normalizeText(document.body ? document.body.textContent : document.documentElement.textContent);
        const entryText = normalizeText(entry.textContent);
        const isLegacyGate = /满18岁，请点此进入|if you are over 18|警告\s*\/\s*warning/i.test(text);
        const isVisitGate = /您即将访问\s*\/\s*you are about to visit/i.test(text) || /确认访问\s*\/\s*continue/i.test(entryText);
        return isLegacyGate || isVisitGate;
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

    function clearAgeGateTargetIfMatched() {
        try {
            const raw = window.sessionStorage.getItem(AGE_GATE_TARGET_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (!parsed || !parsed.href || parsed.href === location.href || Date.now() - parsed.savedAt > AGE_GATE_TARGET_TTL) {
                window.sessionStorage.removeItem(AGE_GATE_TARGET_KEY);
            }
        } catch (error) {
            debugLog('failed to clear age gate target', error);
        }
    }

    function clickAgeGateEntry() {
        const entry = document.querySelector(AGE_GATE_SELECTOR);
        if (!entry) return false;
        saveAgeGateTarget();
        debugLog('age gate detected, auto click entry', {
            url: location.href,
            href: entry.href || (typeof entry.getAttribute === 'function' ? entry.getAttribute('href') : '') || ''
        });
        enhancementTimeout(function () {
            if (UI_ENABLED && entry.isConnected && isAgeGatePage()) entry.click();
        }, AGE_GATE_CLICK_DELAY);
        return true;
    }

    let stopAgeGateWatch = null;
    function watchAgeGate(skipInitialClick) {
        if (stopAgeGateWatch) return;
        let lastEntry = skipInitialClick ? document.querySelector(AGE_GATE_SELECTOR) : null;
        function check() {
            if (!UI_ENABLED) return;
            if (!isAgeGatePage()) { lastEntry = null; return; }
            const entry = document.querySelector(AGE_GATE_SELECTOR);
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

    // -------------------------------------------------------------------------
    // Lifecycle, Toggle & Cross-Tab Storage Sync
    // -------------------------------------------------------------------------

    function getMountTarget() {
        return document.body || document.documentElement;
    }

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
        const toggleBottom = DEBUG ? '48px' : '16px';
        const style = document.createElement('style');
        style.id = 'sth-ui-toggle-style';
        style.textContent = '#sth-ui-toggle{display:block!important;visibility:visible!important;position:fixed!important;right:16px!important;bottom:' + toggleBottom + '!important;z-index:2147483647!important;margin:0!important;padding:10px 16px!important;height:auto!important;width:auto!important;border:1px solid #52617a!important;border-radius:999px!important;background:#182438!important;color:#edf3ff!important;font:14px/1.4 sans-serif!important;cursor:pointer!important;box-shadow:0 6px 24px #0005!important;opacity:1!important;}#sth-ui-toggle:focus-visible{outline:2px solid #7cc7ff!important;outline-offset:3px!important;}';
        (document.head || document.documentElement).appendChild(style);
        (document.body || document.documentElement).appendChild(button);
    }

    function installDebugBadge() {
        if (!DEBUG) return;
        const mountTarget = getMountTarget();
        if (!mountTarget || document.getElementById('sth-debug-badge')) return;
        const css = '#sth-debug-badge{position:fixed;right:16px;bottom:12px;z-index:2147483647;padding:5px 10px;border-radius:999px;background:#173a2b;color:#fff;font:12px/1.2 monospace;box-shadow:0 8px 24px rgba(0,0,0,.28);pointer-events:none;}';
        if (typeof GM_addStyle === 'function') {
            GM_addStyle(css);
        } else {
            const style = document.createElement('style');
            style.id = 'sth-debug-style';
            style.textContent = css;
            (document.head || mountTarget).appendChild(style);
        }
        const badge = document.createElement('div');
        badge.id = 'sth-debug-badge';
        badge.textContent = 'Sehuatang UI Debug: ON';
        mountTarget.appendChild(badge);
    }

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

    function watchStoredKey(key, callback) {
        const generation = enhancementGeneration;
        function invoke() {
            if (generation === enhancementGeneration && !appStopped) callback();
        }
        let gmListenerId = null;
        if (typeof GM_addValueChangeListener === 'function') {
            try {
                gmListenerId = GM_addValueChangeListener(key, function (_name, _oldValue, _newValue, remote) {
                    if (remote) invoke();
                });
            } catch (error) {
                debugLog('GM_addValueChangeListener failed', error);
            }
        }
        function onStorage(event) {
            if (!event || !event.key || event.key === key) invoke();
        }
        window.addEventListener('storage', onStorage);
        cleanupTasks.push(function () {
            window.removeEventListener('storage', onStorage);
            if (gmListenerId !== null && typeof GM_removeValueChangeListener === 'function') {
                try { GM_removeValueChangeListener(gmListenerId); } catch (error) {}
            }
        });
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
            'sth-results-style', 'sth-results-toolbar', 'sth-results-catalog', 'sth-results-tagbar', 'sth-results-empty',
            'sth-lightbox', 'sth-debug-badge', 'sth-debug-style'].forEach(function (id) {
            const node = document.getElementById(id);
            if (node) node.remove();
        });
    }

    function revealOriginalPage(loadingClass, readyClass, appId) {
        appStopped = true;
        cleanupTasks.splice(0).forEach(function (cleanup) { cleanup(); });
        document.documentElement.classList.remove(loadingClass, readyClass);
        [appId, 'sth-thread-style', 'sth-app-style', 'sth-search-style', 'sth-lightbox'].forEach(function (id) {
            const node = document.getElementById(id);
            if (node) node.remove();
        });
        debugLog('restored original page', { url: location.href });
    }

    // -------------------------------------------------------------------------
    // Tag & Keyword Filtering (Shared by Forum List & Search Results)
    // -------------------------------------------------------------------------

    const TAG_BAR_STYLES = [
        '.sth-tagbar { flex: 1 0 100%; display: grid; gap: 10px; padding-top: 14px; border-top: 1px solid rgba(120, 147, 196, 0.14); }',
        '.sth-tagbar-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }',
        '.sth-tagbar-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; color: #9cacbf; }',
        '.sth-tagbar-label { color: #dce7fb; font-size: 13px; font-weight: 700; }',
        '.sth-tagbar-hint { color: #8fa1bf; }',
        '.sth-tagbar-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }',
        '.sth-tag-list { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }',
        '.sth-tag-chip { display: inline-flex; align-items: stretch; border-radius: 999px; border: 1px solid rgba(120, 147, 196, 0.22); background: rgba(87, 112, 157, 0.14); overflow: hidden; transition: border-color .15s ease, background .15s ease; }',
        '.sth-tag-chip:hover { border-color: rgba(137, 170, 232, 0.42); }',
        '.sth-tag-chip.is-included { background: rgba(56, 189, 152, 0.22); border-color: rgba(103, 228, 192, 0.62); }',
        '.sth-tag-chip.is-excluded { background: rgba(235, 87, 114, 0.18); border-color: rgba(255, 125, 148, 0.56); }',
        '.sth-tag-main, .sth-tag-exclude { display: inline-flex; align-items: center; gap: 5px; margin: 0; border: 0; background: transparent; color: #e3ecff; font: inherit; font-size: 12px; line-height: 1.4; cursor: pointer; }',
        '.sth-tag-main { padding: 5px 9px 5px 11px; }',
        '.sth-tag-main:hover { background: rgba(255, 255, 255, 0.06); }',
        '.sth-tag-exclude { padding: 5px 10px 5px 8px; border-left: 1px solid rgba(120, 147, 196, 0.18); color: #9cacbf; font-weight: 700; }',
        '.sth-tag-exclude:hover { background: rgba(255, 125, 148, 0.26); color: #ffe0e6; }',
        '.sth-tag-chip.is-included .sth-tag-main { color: #d8fff3; font-weight: 700; }',
        '.sth-tag-chip.is-included .sth-tag-exclude { border-left-color: rgba(103, 228, 192, 0.28); color: #9cefd7; }',
        '.sth-tag-chip.is-excluded .sth-tag-main { color: #ffd6dd; }',
        '.sth-tag-chip.is-excluded .sth-tag-name { text-decoration: line-through; opacity: 0.9; }',
        '.sth-tag-chip.is-excluded .sth-tag-exclude { border-left-color: rgba(255, 125, 148, 0.34); background: rgba(255, 125, 148, 0.24); color: #fff; }',
        '.sth-tag-state { font-size: 11px; font-weight: 800; }',
        '.sth-tag-count { padding: 0 5px; border-radius: 999px; background: rgba(255, 255, 255, 0.08); color: #a7b8d4; font-size: 11px; font-weight: 600; }',
        '.sth-tag-chip.is-included .sth-tag-count { background: rgba(103, 228, 192, 0.22); color: #dffef4; }',
        '.sth-tag-chip.is-excluded .sth-tag-count { background: rgba(255, 125, 148, 0.22); color: #ffe0e6; }',
        '.sth-tag-action { display: inline-flex; align-items: center; justify-content: center; padding: 5px 11px; border-radius: 999px; border: 1px solid rgba(120, 147, 196, 0.22); background: rgba(87, 112, 157, 0.14); color: #dce7fb; font: inherit; font-size: 12px; line-height: 1.4; cursor: pointer; transition: background .15s ease, border-color .15s ease; }',
        '.sth-tag-action:hover { background: rgba(101, 129, 181, 0.24); border-color: rgba(137, 170, 232, 0.4); }',
        '.sth-tag-clear { border-color: rgba(255, 125, 148, 0.36); color: #ffd6dd; }',
        '.sth-tag-clear:hover { background: rgba(235, 87, 114, 0.22); border-color: rgba(255, 125, 148, 0.56); }',
        '.sth-kw-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }',
        '.sth-kw-form { display: inline-flex; align-items: center; gap: 6px; }',
        '.sth-kw-input { width: 210px; max-width: 100%; height: 30px; padding: 0 11px; border-radius: 999px; border: 1px solid rgba(120, 147, 196, 0.22); background: rgba(5, 9, 16, 0.45); color: #edf3ff; font: inherit; font-size: 12px; outline: none; }',
        '.sth-kw-input::placeholder { color: #7f90ad; }',
        '.sth-kw-input:focus { border-color: rgba(255, 125, 148, 0.52); box-shadow: 0 0 0 2px rgba(255, 125, 148, 0.14); }',
        '.sth-kw-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; border: 1px solid rgba(255, 125, 148, 0.46); background: rgba(235, 87, 114, 0.18); color: #ffd6dd; font-size: 12px; line-height: 1.4; }',
        '.sth-kw-count { padding: 0 5px; border-radius: 999px; background: rgba(255, 125, 148, 0.22); color: #ffe0e6; font-size: 11px; font-weight: 600; }',
        '.sth-kw-count.is-zero { background: rgba(255, 255, 255, 0.08); color: #c79ea7; }',
        '.sth-kw-remove { padding: 0 2px; border: 0; background: transparent; color: #ffd6dd; font: inherit; font-weight: 800; cursor: pointer; line-height: 1; }',
        '.sth-kw-remove:hover { color: #fff; }',
        '.sth-card-tag { display: inline-flex; align-items: center; gap: 3px; cursor: pointer; transition: background .15s ease, border-color .15s ease, color .15s ease; }',
        '.sth-card-tag:hover { background: rgba(124, 199, 255, 0.24); border-color: rgba(124, 199, 255, 0.56); color: #f4f9ff; }',
        '.sth-card-tag.is-included { background: rgba(56, 189, 152, 0.24); border-color: rgba(103, 228, 192, 0.62); color: #d8fff3; }',
        '.sth-card-tag-x { display: inline-flex; align-items: center; justify-content: center; margin-left: 2px; padding: 0 3px; border-radius: 999px; color: #9cacbf; font-weight: 800; line-height: 1.2; opacity: 0.72; }',
        '.sth-card-tag-x:hover { background: rgba(255, 125, 148, 0.34); color: #fff; opacity: 1; }',
        '.sth-empty-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 14px; }'
    ].join('');

    function normalizeTagKey(tag) {
        return normalizeText(tag).toLowerCase();
    }

    function parseBlockedKeywordInput(raw) {
        const parts = String(raw || '').split(/[,，;；\s]+/);
        const seen = new Set();
        const result = [];
        for (let i = 0; i < parts.length; i++) {
            const label = normalizeText(parts[i]);
            const key = normalizeTagKey(label);
            if (!key || seen.has(key)) continue;
            seen.add(key);
            result.push(label);
        }
        return result;
    }

    function countBlockedKeywordHits(items, blockedKeywords) {
        const counts = {};
        const keywords = (blockedKeywords || []).map(function (kw) {
            return { key: normalizeTagKey(kw) };
        }).filter(function (entry) { return !!entry.key; });
        keywords.forEach(function (entry) { counts[entry.key] = 0; });
        if (!keywords.length || !Array.isArray(items) || !items.length) return counts;
        items.forEach(function (item) {
            const tags = item && Array.isArray(item.tags) ? item.tags : [];
            const tagText = tags.map(normalizeTagKey).filter(Boolean).join(' ');
            const haystack = (tagText + ' ' + normalizeTagKey(item && item.originalTitle ? item.originalTitle : '')).trim();
            if (!haystack) return;
            for (let i = 0; i < keywords.length; i++) {
                if (haystack.indexOf(keywords[i].key) !== -1) {
                    counts[keywords[i].key] += 1;
                }
            }
        });
        return counts;
    }

    function normalizeTagFilterState(raw) {
        const result = { include: [], exclude: [], blockedKeywords: [], mode: 'any' };
        if (!raw || typeof raw !== 'object') return result;
        const excludeKeys = new Set();
        const includeKeys = new Set();
        const keywordKeys = new Set();
        if (Array.isArray(raw.exclude)) {
            raw.exclude.forEach(function (item) {
                const label = normalizeText(item);
                const key = normalizeTagKey(label);
                if (!key || excludeKeys.has(key)) return;
                excludeKeys.add(key);
                result.exclude.push(label);
            });
        }
        if (Array.isArray(raw.include)) {
            raw.include.forEach(function (item) {
                const label = normalizeText(item);
                const key = normalizeTagKey(label);
                if (!key || excludeKeys.has(key) || includeKeys.has(key)) return;
                includeKeys.add(key);
                result.include.push(label);
            });
        }
        if (Array.isArray(raw.blockedKeywords)) {
            raw.blockedKeywords.forEach(function (item) {
                const label = normalizeText(item);
                const key = normalizeTagKey(label);
                if (!key || keywordKeys.has(key)) return;
                keywordKeys.add(key);
                result.blockedKeywords.push(label);
            });
        }
        result.mode = raw.mode === 'all' ? 'all' : 'any';
        return result;
    }

    function readTagFilters() {
        try {
            let raw = readStoredValue(TAG_FILTER_KEY, null);
            if (typeof raw === 'string') raw = JSON.parse(raw);
            return normalizeTagFilterState(raw);
        } catch (error) {
            debugLog('failed to read tag filters', error);
            return { include: [], exclude: [], blockedKeywords: [], mode: 'any' };
        }
    }

    function saveTagFilters(filters) {
        const normalized = normalizeTagFilterState(filters);
        writeStoredValue(TAG_FILTER_KEY, JSON.stringify(normalized));
        return normalized;
    }

    function toggleTagFilterState(current, value, action) {
        const next = normalizeTagFilterState(current);
        if (action === 'clear') return { include: [], exclude: [], blockedKeywords: [], mode: 'any' };
        if (action === 'mode') {
            next.mode = next.mode === 'all' ? 'any' : 'all';
            return next;
        }
        const label = normalizeText(value);
        const key = normalizeTagKey(label);
        if (!key) return next;
        const removeKey = function (list) {
            return list.filter(function (item) { return normalizeTagKey(item) !== key; });
        };
        const hasKey = function (list) {
            return list.some(function (item) { return normalizeTagKey(item) === key; });
        };
        if (action === 'include') {
            if (hasKey(next.include)) {
                next.include = removeKey(next.include);
            } else {
                next.exclude = removeKey(next.exclude);
                next.include.push(label);
            }
        } else if (action === 'exclude') {
            if (hasKey(next.exclude)) {
                next.exclude = removeKey(next.exclude);
            } else {
                next.include = removeKey(next.include);
                next.exclude.push(label);
            }
        } else if (action === 'add-keyword') {
            parseBlockedKeywordInput(value).forEach(function (kw) {
                const kwKey = normalizeTagKey(kw);
                if (!next.blockedKeywords.some(function (item) { return normalizeTagKey(item) === kwKey; })) {
                    next.blockedKeywords.push(kw);
                }
            });
        } else if (action === 'remove-keyword') {
            next.blockedKeywords = removeKey(next.blockedKeywords);
        }
        return next;
    }

    function buildSearchEffectiveTagFilters(savedFilters, localInclude, localMode) {
        const saved = normalizeTagFilterState(savedFilters);
        return normalizeTagFilterState({
            include: Array.isArray(localInclude) ? localInclude : [],
            exclude: saved.exclude,
            blockedKeywords: saved.blockedKeywords,
            mode: localMode === 'all' ? 'all' : 'any'
        });
    }

    function applySearchTagFilterAction(savedFilters, localState, value, action) {
        const saved = normalizeTagFilterState(savedFilters);
        const local = {
            include: Array.isArray(localState && localState.include) ? localState.include.slice() : [],
            mode: localState && localState.mode === 'all' ? 'all' : 'any'
        };
        if (action === 'clear') {
            return {
                saved: { include: saved.include, exclude: [], blockedKeywords: [], mode: saved.mode },
                local: { include: [], mode: 'any' },
                saveGlobal: saved.exclude.length > 0 || saved.blockedKeywords.length > 0
            };
        }
        if (action === 'mode') {
            local.mode = local.mode === 'all' ? 'any' : 'all';
            return { saved: saved, local: local, saveGlobal: false };
        }
        if (action === 'include') {
            const label = normalizeText(value);
            const key = normalizeTagKey(label);
            if (!key) return { saved: saved, local: local, saveGlobal: false };
            const hasLocal = local.include.some(function (item) { return normalizeTagKey(item) === key; });
            if (hasLocal) {
                local.include = local.include.filter(function (item) { return normalizeTagKey(item) !== key; });
                return { saved: saved, local: local, saveGlobal: false };
            }
            const hadExcluded = saved.exclude.some(function (item) { return normalizeTagKey(item) === key; });
            if (hadExcluded) {
                saved.exclude = saved.exclude.filter(function (item) { return normalizeTagKey(item) !== key; });
            }
            local.include.push(label);
            return { saved: saved, local: local, saveGlobal: hadExcluded };
        }
        if (action === 'exclude') {
            const label = normalizeText(value);
            const key = normalizeTagKey(label);
            if (!key) return { saved: saved, local: local, saveGlobal: false };
            const nextSaved = toggleTagFilterState(saved, label, 'exclude');
            local.include = local.include.filter(function (item) { return normalizeTagKey(item) !== key; });
            return { saved: nextSaved, local: local, saveGlobal: true };
        }
        if (action === 'add-keyword' || action === 'remove-keyword') {
            return {
                saved: toggleTagFilterState(saved, value, action),
                local: local,
                saveGlobal: true
            };
        }
        return { saved: saved, local: local, saveGlobal: false };
    }

    function hasActiveTagFilters(filters) {
        const normalized = normalizeTagFilterState(filters);
        return normalized.include.length > 0 || normalized.exclude.length > 0 || normalized.blockedKeywords.length > 0;
    }

    function matchesTagFilters(itemTags, filters, itemText) {
        const normalized = normalizeTagFilterState(filters);
        if (!normalized.include.length && !normalized.exclude.length && !normalized.blockedKeywords.length) return true;
        const keys = new Set();
        const tagTextParts = [];
        (itemTags || []).forEach(function (tag) {
            const key = normalizeTagKey(tag);
            if (!key) return;
            keys.add(key);
            tagTextParts.push(key);
        });
        for (let i = 0; i < normalized.exclude.length; i++) {
            if (keys.has(normalizeTagKey(normalized.exclude[i]))) return false;
        }
        if (normalized.blockedKeywords.length) {
            const haystack = (tagTextParts.join(' ') + ' ' + normalizeTagKey(itemText || '')).trim();
            for (let i = 0; i < normalized.blockedKeywords.length; i++) {
                const kw = normalizeTagKey(normalized.blockedKeywords[i]);
                if (kw && haystack.indexOf(kw) !== -1) return false;
            }
        }
        if (!normalized.include.length) return true;
        if (normalized.mode === 'all') {
            for (let i = 0; i < normalized.include.length; i++) {
                if (!keys.has(normalizeTagKey(normalized.include[i]))) return false;
            }
            return true;
        }
        for (let i = 0; i < normalized.include.length; i++) {
            if (keys.has(normalizeTagKey(normalized.include[i]))) return true;
        }
        return false;
    }

    function collectTagSummary(tagLists, filters) {
        const normalized = normalizeTagFilterState(filters);
        const includeSet = new Set(normalized.include.map(normalizeTagKey));
        const excludeSet = new Set(normalized.exclude.map(normalizeTagKey));
        const map = new Map();
        (tagLists || []).forEach(function (tags) {
            const seenInItem = new Set();
            (tags || []).forEach(function (tag) {
                const label = normalizeText(tag);
                const key = normalizeTagKey(label);
                if (!key || seenInItem.has(key)) return;
                seenInItem.add(key);
                if (!map.has(key)) {
                    map.set(key, { key: key, label: label, count: 0 });
                }
                map.get(key).count += 1;
            });
        });
        normalized.include.concat(normalized.exclude).forEach(function (label) {
            const key = normalizeTagKey(label);
            if (key && !map.has(key)) {
                map.set(key, { key: key, label: label, count: 0 });
            }
        });
        const entries = Array.from(map.values()).map(function (entry) {
            entry.state = excludeSet.has(entry.key) ? 'exclude' : (includeSet.has(entry.key) ? 'include' : 'none');
            return entry;
        });
        entries.sort(function (a, b) {
            if (b.count !== a.count) return b.count - a.count;
            return a.label.localeCompare(b.label, 'zh-Hans-CN');
        });
        return entries;
    }

    function renderTagFilterBar(tagLists, filters, options) {
        const opts = options || {};
        const normalized = normalizeTagFilterState(filters);
        const entries = collectTagSummary(tagLists, normalized);
        if (!entries.length && !normalized.blockedKeywords.length && !opts.alwaysShowKeywordInput) return '';
        const expanded = !!opts.expanded;
        const visibleEntries = [];
        if (expanded || entries.length <= TAG_BAR_COLLAPSE_LIMIT) {
            for (let i = 0; i < entries.length; i++) visibleEntries.push(entries[i]);
        } else {
            const activeEntries = entries.filter(function (entry) { return entry.state !== 'none'; });
            const remainingBudget = Math.max(0, TAG_BAR_COLLAPSE_LIMIT - activeEntries.length);
            let inactiveUsed = 0;
            for (let i = 0; i < entries.length; i++) {
                const entry = entries[i];
                if (entry.state !== 'none') {
                    visibleEntries.push(entry);
                } else if (inactiveUsed < remainingBudget) {
                    visibleEntries.push(entry);
                    inactiveUsed += 1;
                }
            }
        }
        const hiddenTagCount = entries.length - visibleEntries.length;
        const summaryParts = [];
        if (normalized.include.length) summaryParts.push('仅看 ' + normalized.include.length);
        if (normalized.exclude.length) summaryParts.push('排除 ' + normalized.exclude.length);
        if (normalized.blockedKeywords.length) summaryParts.push('屏蔽词 ' + normalized.blockedKeywords.length);
        if (summaryParts.length && typeof opts.visibleCount === 'number' && typeof opts.totalCount === 'number') {
            summaryParts.push('显示 ' + opts.visibleCount + ' / ' + opts.totalCount + ' 帖');
        }
        const chipsHtml = visibleEntries.map(function (entry) {
            const chipClass = entry.state === 'include'
                ? ' is-included'
                : (entry.state === 'exclude' ? ' is-excluded' : '');
            const stateMark = entry.state === 'include'
                ? '<span class="sth-tag-state" aria-hidden="true">✓</span>'
                : (entry.state === 'exclude' ? '<span class="sth-tag-state" aria-hidden="true">✕</span>' : '');
            const mainTitle = entry.state === 'include'
                ? ('取消仅看「' + entry.label + '」')
                : (entry.state === 'exclude'
                    ? ('当前已排除「' + entry.label + '」；点击切换为仅看，点右侧 × 取消排除')
                    : ('点击仅看含「' + entry.label + '」的帖子'));
            const excludeTitle = entry.state === 'exclude'
                ? ('取消排除「' + entry.label + '」')
                : ('点击排除含「' + entry.label + '」的帖子');
            return '<span class="sth-tag-chip' + chipClass + '">' +
                '<button type="button" class="sth-tag-main" data-tag-action="include" data-tag="' + escapeHtml(entry.label) + '" aria-pressed="' + (entry.state === 'include' ? 'true' : 'false') + '" title="' + escapeHtml(mainTitle) + '">' +
                stateMark +
                '<span class="sth-tag-name">' + escapeHtml(entry.label) + '</span>' +
                '<span class="sth-tag-count">' + escapeHtml(String(entry.count)) + '</span>' +
                '</button>' +
                '<button type="button" class="sth-tag-exclude" data-tag-action="exclude" data-tag="' + escapeHtml(entry.label) + '" aria-pressed="' + (entry.state === 'exclude' ? 'true' : 'false') + '" title="' + escapeHtml(excludeTitle) + '" aria-label="' + escapeHtml(excludeTitle) + '">×</button>' +
                '</span>';
        }).join('');
        const expandButton = hiddenTagCount > 0
            ? '<button type="button" class="sth-tag-action" data-tag-action="expand">展开其余 ' + hiddenTagCount + ' 个</button>'
            : (expanded && entries.length > TAG_BAR_COLLAPSE_LIMIT
                ? '<button type="button" class="sth-tag-action" data-tag-action="expand">收起标签</button>'
                : '');
        const controlsHtml = [
            normalized.include.length >= 2
                ? '<button type="button" class="sth-tag-action" data-tag-action="mode" title="切换多个仅看标签的匹配方式">仅看匹配：' + (normalized.mode === 'all' ? '全部' : '任一') + '</button>'
                : '',
            summaryParts.length
                ? '<button type="button" class="sth-tag-action sth-tag-clear" data-tag-action="clear">清空筛选</button>'
                : ''
        ].join('');
        const keywordHitCounts = Array.isArray(opts.keywordItems)
            ? countBlockedKeywordHits(opts.keywordItems, normalized.blockedKeywords)
            : null;
        const keywordChipsHtml = normalized.blockedKeywords.map(function (kw) {
            const hitCount = keywordHitCounts ? (keywordHitCounts[normalizeTagKey(kw)] || 0) : null;
            const hitBadge = hitCount !== null
                ? '<span class="sth-kw-count' + (hitCount === 0 ? ' is-zero' : '') + '" title="本页命中 ' + hitCount + ' 帖">' + hitCount + '</span>'
                : '';
            return '<span class="sth-kw-chip"><span>屏蔽词：' + escapeHtml(kw) + '</span>' +
                hitBadge +
                '<button type="button" class="sth-kw-remove" data-tag-action="remove-keyword" data-tag="' + escapeHtml(kw) + '" aria-label="移除屏蔽词 ' + escapeHtml(kw) + '" title="移除屏蔽词">×</button></span>';
        }).join('');
        const keywordRowHtml = '<div class="sth-kw-row">' +
            '<span class="sth-kw-form">' +
            '<input class="sth-kw-input" data-block-kw-input="1" type="text" autocomplete="off" placeholder="+ 持久屏蔽词（空格/逗号分隔）" aria-label="添加持久屏蔽词">' +
            '<button type="button" class="sth-tag-action" data-tag-action="add-keyword">屏蔽</button>' +
            '</span>' +
            keywordChipsHtml +
            '</div>';
        const defaultHint = opts.hintText || '点标签仅看 · 点 × 排除 · 卡片标签可直接点选 · 屏蔽词跨页同步';
        return '<div class="sth-tagbar" data-tagbar="1">' +
            '<div class="sth-tagbar-head">' +
            '<div class="sth-tagbar-meta"><span class="sth-tagbar-label">标签与屏蔽</span><span class="sth-tagbar-hint">' +
            escapeHtml(summaryParts.length ? summaryParts.join(' · ') : defaultHint) +
            '</span></div>' +
            (controlsHtml ? '<div class="sth-tagbar-controls">' + controlsHtml + '</div>' : '') +
            '</div>' +
            (chipsHtml || expandButton ? '<div class="sth-tag-list">' + chipsHtml + expandButton + '</div>' : '') +
            keywordRowHtml +
            '</div>';
    }

    // -------------------------------------------------------------------------
    // Visited Thread Tracking & List Preferences
    // -------------------------------------------------------------------------

    function normalizeVisitedList(raw) {
        const list = [];
        const seen = new Set();
        if (!Array.isArray(raw)) return list;
        for (let i = 0; i < raw.length; i++) {
            const id = String(raw[i] || '').trim();
            if (!/^\d+$/.test(id) || seen.has(id)) continue;
            seen.add(id);
            list.push(id);
        }
        return list.length > MAX_VISITED_THREADS ? list.slice(list.length - MAX_VISITED_THREADS) : list;
    }

    function readVisitedThreads() {
        try {
            let raw = readStoredValue(VISITED_THREADS_KEY, null);
            if (typeof raw === 'string') raw = JSON.parse(raw);
            return new Set(normalizeVisitedList(raw));
        } catch (error) {
            debugLog('failed to read visited threads', error);
            return new Set();
        }
    }

    function markThreadsVisited(ids) {
        const input = Array.isArray(ids) ? ids : [ids];
        const valid = input.map(function (id) { return String(id || '').trim(); }).filter(function (id) { return /^\d+$/.test(id); });
        if (!valid.length) return readVisitedThreads();
        const existing = Array.from(readVisitedThreads());
        const set = new Set(existing);
        let changed = false;
        for (let i = 0; i < valid.length; i++) {
            if (!set.has(valid[i])) {
                set.add(valid[i]);
                existing.push(valid[i]);
                changed = true;
            }
        }
        if (changed) {
            const trimmed = existing.length > MAX_VISITED_THREADS
                ? existing.slice(existing.length - MAX_VISITED_THREADS)
                : existing;
            writeStoredValue(VISITED_THREADS_KEY, JSON.stringify(trimmed));
            return new Set(trimmed);
        }
        return set;
    }

    function normalizeListPrefs(raw) {
        const prefs = { sortMode: 'views', hideVisited: false, hideOwned: false, hideNonSolo: false };
        if (!raw || typeof raw !== 'object') return prefs;
        prefs.sortMode = raw.sortMode === 'default' ? 'default' : 'views';
        prefs.hideVisited = !!raw.hideVisited;
        prefs.hideOwned = !!raw.hideOwned;
        prefs.hideNonSolo = !!raw.hideNonSolo;
        return prefs;
    }

    function readListPrefs() {
        try {
            let raw = readStoredValue(LIST_PREFS_KEY, null);
            if (typeof raw === 'string') raw = JSON.parse(raw);
            return normalizeListPrefs(raw);
        } catch (error) {
            return { sortMode: 'views', hideVisited: false, hideOwned: false, hideNonSolo: false };
        }
    }

    function saveListPrefs(prefs) {
        const normalized = normalizeListPrefs(prefs);
        writeStoredValue(LIST_PREFS_KEY, JSON.stringify(normalized));
        return normalized;
    }

    // -------------------------------------------------------------------------
    // Optional Local Library Integration (jav-library)
    // -------------------------------------------------------------------------

    const LOCAL_LIB_STYLES = [
        '.sth-tag-local { display: inline-block; margin-right: 6px; padding: 1px 8px; border-radius: 999px; font-size: 12px; font-weight: 800; line-height: 1.5; vertical-align: middle; }',
        '.sth-tag-local-owned { background: rgba(56, 189, 152, 0.22); color: #bdfbe7; border: 1px solid rgba(103, 228, 192, 0.48); }',
        '.sth-tag-local-upgrade { background: rgba(255, 190, 118, 0.24); color: #ffe3bf; border: 1px solid rgba(255, 190, 118, 0.62); }',
        '.sth-tag-local-wanted { background: rgba(235, 87, 114, 0.24); color: #ffd9e0; border: 1px solid rgba(255, 125, 148, 0.66); }',
        '.sth-tag-local-downloading { background: rgba(56, 189, 248, 0.22); color: #d5f3ff; border: 1px solid rgba(124, 199, 255, 0.62); }',
        '.sth-tag-local-missing { background: rgba(143, 161, 191, 0.14); color: #a9bbd8; border: 1px solid rgba(143, 161, 191, 0.3); }',
        '.sth-tag-local-ignored { background: rgba(100, 116, 139, 0.18); color: #8c9db5; border: 1px solid rgba(100, 116, 139, 0.35); }',
        '.sth-tag-local-type { background: rgba(199, 146, 255, 0.2); color: #e9d5ff; border: 1px solid rgba(199, 146, 255, 0.45); font-weight: 700; }',
        '.sth-tag-local-catalog { background: rgba(124, 199, 255, 0.16); color: #cdeaff; border: 1px solid rgba(124, 199, 255, 0.36); font-weight: 700; }',
        '.sth-local-slot { display: inline; }',
        '.sth-local-link { color: #7cc7ff; text-decoration: none; }',
        '.sth-local-link:hover { text-decoration: underline; }',
        '.sth-local-banner { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 14px; padding: 12px 16px; border-radius: 16px; border: 1px solid rgba(120, 147, 196, 0.22); background: rgba(255, 255, 255, 0.03); font-size: 13px; color: #dce7fb; }',
        '.sth-local-banner.is-owned { border-color: rgba(103, 228, 192, 0.45); background: rgba(56, 189, 152, 0.08); }',
        '.sth-local-banner.is-upgrade { border-color: rgba(255, 190, 118, 0.55); background: rgba(255, 190, 118, 0.09); }',
        '.sth-local-banner.is-wanted { border-color: rgba(255, 125, 148, 0.55); background: rgba(235, 87, 114, 0.09); }',
        '.sth-local-banner.is-downloading { border-color: rgba(124, 199, 255, 0.58); background: rgba(56, 189, 248, 0.1); }',
        '.sth-push-xunlei { border-color: rgba(103, 228, 192, 0.45); background: linear-gradient(135deg, rgba(124, 199, 255, 0.24), rgba(103, 228, 192, 0.24)); color: #ecfff9; font-weight: 700; }',
        '.sth-push-xunlei:hover:not(:disabled) { border-color: rgba(103, 228, 192, 0.78); background: linear-gradient(135deg, rgba(124, 199, 255, 0.36), rgba(103, 228, 192, 0.36)); }',
        '.sth-push-xunlei:disabled { opacity: 0.72; cursor: wait; }',
        '.sth-push-xunlei.is-done { border-color: rgba(103, 228, 192, 0.72); background: rgba(56, 189, 152, 0.26); color: #c8fff0; cursor: default; }',
        '.sth-push-xunlei.is-err { border-color: rgba(255, 125, 148, 0.62); background: rgba(235, 87, 114, 0.22); color: #ffd6dd; }',
        '.sth-push-msg { grid-column: 1 / -1; margin-top: 2px; font-size: 12px; color: #9cefd7; word-break: break-word; }',
        '.sth-push-msg.is-err { color: #ffb3c1; }',
        '.sth-push-msg[hidden], .sth-push-xunlei[hidden], .sth-push-bt[hidden] { display: none !important; }',
        '.sth-push-bt { border-color: rgba(124, 199, 255, 0.5); background: rgba(56, 148, 248, 0.2); color: #e2f2ff; font-weight: 700; }',
        '.sth-push-bt:hover:not(:disabled) { border-color: rgba(124, 199, 255, 0.82); background: rgba(56, 148, 248, 0.34); }',
        '.sth-push-bt:disabled { opacity: 0.72; cursor: wait; }',
        '.sth-push-bt.is-done { border-color: rgba(103, 228, 192, 0.72); background: rgba(56, 189, 152, 0.26); color: #c8fff0; cursor: default; }',
        '.sth-push-bt.is-err { border-color: rgba(255, 125, 148, 0.62); background: rgba(235, 87, 114, 0.22); color: #ffd6dd; }',
        '.sth-local-banner-files { color: #9cacbf; font-size: 12px; margin-top: 4px; word-break: break-all; }',
        '.sth-local-banner-cat { color: #c7dcf8; font-size: 12px; margin-top: 5px; }',
        '#sth-thread-local[hidden], #sth-results-catalog[hidden], #sth-results-toolbar button[hidden] { display: none !important; }',
        '.sth-local-btn-ok { border-color: rgba(103, 228, 192, 0.52) !important; background: rgba(56, 189, 152, 0.16) !important; color: #c8fff0 !important; }',
        '.sth-local-btn-err { border-color: rgba(255, 125, 148, 0.56) !important; background: rgba(235, 87, 114, 0.18) !important; color: #ffd6dd !important; }',
        '#sth-results-catalog { margin: 0 0 18px; padding: 14px 18px; border: 1px solid rgba(124, 199, 255, 0.34); border-radius: 20px; background: linear-gradient(145deg, rgba(16, 28, 46, 0.94), rgba(10, 16, 28, 0.9)); display: grid; gap: 12px; }',
        '.sth-cat-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }',
        '.sth-cat-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; color: #c7d6ee; }',
        '.sth-cat-title { font-weight: 800; color: #f4f8ff; }',
        '.sth-cat-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }',
        '.sth-cat-miss-list { display: flex; flex-wrap: wrap; gap: 7px; padding-top: 10px; border-top: 1px solid rgba(120, 147, 196, 0.16); max-height: 220px; overflow: auto; }',
        '.sth-cat-miss-chip { display: inline-flex; align-items: stretch; border-radius: 999px; border: 1px solid rgba(255, 125, 148, 0.42); background: rgba(235, 87, 114, 0.14); overflow: hidden; }',
        '.sth-cat-miss-main, .sth-cat-miss-x { display: inline-flex; align-items: center; gap: 5px; margin: 0; border: 0; background: transparent; color: #ffe3e8; font: inherit; font-size: 12px; line-height: 1.4; cursor: pointer; }',
        '.sth-cat-miss-main { padding: 4px 8px 4px 10px; font-weight: 700; }',
        '.sth-cat-miss-main:hover { background: rgba(255, 255, 255, 0.08); }',
        '.sth-cat-miss-meta { color: #f7b8c4; font-size: 11px; font-weight: 600; }',
        '.sth-cat-miss-x { padding: 4px 8px 4px 6px; border-left: 1px solid rgba(255, 125, 148, 0.26); color: #f3a8b6; font-weight: 800; }',
        '.sth-cat-miss-x:hover { background: rgba(255, 125, 148, 0.3); color: #fff; }'
    ].join('');

    function normalizeLocalLibConfig(raw) {
        const cfg = { enabled: false, url: '', token: '' };
        if (!raw || typeof raw !== 'object') return cfg;
        const url = normalizeText(raw.url).replace(/\/+$/, '');
        if (/^https?:\/\/.+/i.test(url)) {
            cfg.url = url;
            cfg.enabled = raw.enabled !== false;
        }
        cfg.token = normalizeText(raw.token);
        return cfg;
    }

    function readLocalLibConfig() {
        try {
            let raw = readStoredValue(LOCAL_LIB_KEY, null);
            if (typeof raw === 'string') raw = JSON.parse(raw);
            return normalizeLocalLibConfig(raw);
        } catch (error) {
            return { enabled: false, url: '', token: '' };
        }
    }

    function saveLocalLibConfig(config) {
        const normalized = normalizeLocalLibConfig(config);
        writeStoredValue(LOCAL_LIB_KEY, JSON.stringify(normalized));
        return normalized;
    }

    function promptLocalLibConfig() {
        const cfg = readLocalLibConfig();
        const nextUrl = window.prompt('输入本地媒体库服务地址（例如 http://192.168.1.10:8765，留空停用）：', cfg.url || '');
        if (nextUrl === null) return false;
        const trimmed = normalizeText(nextUrl).replace(/\/+$/, '');
        if (!trimmed) {
            saveLocalLibConfig({ enabled: false, url: '', token: '' });
            window.location.reload();
            return true;
        }
        const nextToken = window.prompt('输入 API Token（未设置请直接点确定留空）：', cfg.token || '');
        if (nextToken === null) return false;
        saveLocalLibConfig({ enabled: true, url: trimmed, token: normalizeText(nextToken) });
        window.location.reload();
        return true;
    }

    function extractPendingSearchQuery(hash) {
        const raw = String(hash || '');
        const match = raw.match(/(?:^|[#&])sth_q=([^&]+)/);
        if (!match) return '';
        try { return normalizeText(decodeURIComponent(match[1].replace(/\+/g, ' '))); }
        catch (error) { return normalizeText(match[1]); }
    }

    function formatLocalBytes(bytes) {
        const value = Number(bytes) || 0;
        if (value <= 0) return '';
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        let num = value;
        let idx = 0;
        while (num >= 1024 && idx < units.length - 1) {
            num /= 1024;
            idx += 1;
        }
        return num.toFixed(idx >= 3 ? 2 : 1) + ' ' + units[idx];
    }

    function formatCatalogMetaLine(cat) {
        if (!cat) return '';
        const parts = [];
        if (cat.catalogName) parts.push(cat.catalogName);
        if (cat.workTypeLabel) parts.push(cat.workTypeLabel);
        if (cat.releaseDate) parts.push('发售 ' + cat.releaseDate);
        if (cat.durationMin) parts.push(cat.durationMin + ' 分钟');
        if (typeof cat.rating === 'number') parts.push('★ ' + cat.rating.toFixed(1) + (cat.reviewCount ? ' (' + cat.reviewCount + '评)' : ''));
        if (cat.wishCount) parts.push('心愿 ' + cat.wishCount);
        if (cat.series) parts.push('系列：' + cat.series);
        return parts.join(' · ');
    }

    function formatLocalLibTooltip(match) {
        if (!match) return '';
        const lines = [];
        if (match.reason) lines.push(match.reason);
        if (match.catalog) {
            const metaLine = formatCatalogMetaLine(match.catalog);
            if (metaLine) lines.push('官方目录：' + metaLine);
            if (match.catalog.title) lines.push('原题：' + match.catalog.title);
        }
        if (Array.isArray(match.entries) && match.entries.length) {
            match.entries.forEach(function (entry) {
                const bits = [entry.editionLabel || '', entry.resolution || '', formatLocalBytes(entry.sizeBytes)].filter(Boolean);
                lines.push((entry.relPath || entry.fileName || '') + (bits.length ? ' [' + bits.join(' · ') + ']' : ''));
            });
        }
        return lines.join('\n');
    }

    function renderLocalStatusBadge(match) {
        if (!match || !match.status || !match.badge) return '';
        const cat = match.catalog || null;
        const isDownloading = match.badge === '下载中' || match.badge === '待刮削';
        const isWantedSolo = !isDownloading && match.status === 'missing' && !!cat && cat.workType === 'solo';
        const status = isDownloading
            ? 'downloading'
            : (isWantedSolo
                ? 'wanted'
                : (match.status === 'owned' || match.status === 'upgrade' || match.status === 'ignored' ? match.status : 'missing'));
        const tooltip = formatLocalLibTooltip(match);
        const parts = [];
        parts.push('<span class="sth-tag-local sth-tag-local-' + status + '"' +
            (tooltip ? ' title="' + escapeHtml(tooltip) + '"' : '') + '>' +
            escapeHtml(match.badge) + '</span>');
        if (cat) {
            if (cat.workType && cat.workType !== 'solo' && cat.workTypeLabel) {
                parts.push('<span class="sth-tag-local sth-tag-local-type"' +
                    (tooltip ? ' title="' + escapeHtml(tooltip) + '"' : '') + '>' +
                    escapeHtml(cat.workTypeLabel) + '</span>');
            }
            const catPillText = [
                cat.catalogName || '',
                typeof cat.rating === 'number' ? ('★' + cat.rating.toFixed(1)) : ''
            ].filter(Boolean).join(' ');
            if (catPillText) {
                parts.push('<span class="sth-tag-local sth-tag-local-catalog"' +
                    (tooltip ? ' title="' + escapeHtml(tooltip) + '"' : '') + '>' +
                    escapeHtml(catPillText) + '</span>');
            }
        }
        return parts.join('');
    }

    function shouldHideByLocalStatus(match, hideOwned, hideNonSolo) {
        if (!match) return false;
        if (hideOwned && (match.status === 'owned' || match.status === 'ignored')) return true;
        if (hideNonSolo && match.catalog && (match.catalog.workType === 'compilation' || match.catalog.workType === 'vr')) return true;
        return false;
    }

    function renderMatchedCatalogPanel(matchedCatalog, expanded, localLibUrl) {
        if (!matchedCatalog || !matchedCatalog.summary) return '';
        const s = matchedCatalog.summary;
        const missing = Array.isArray(matchedCatalog.missingSolo) ? matchedCatalog.missingSolo : [];
        const chipsHtml = expanded && missing.length
            ? '<div class="sth-cat-miss-list">' + missing.map(function (w) {
                const tip = [
                    '点击填入搜索框',
                    w.effectiveDate || '',
                    typeof w.rating === 'number' ? ('★' + w.rating.toFixed(1)) : '',
                    w.durationMin ? (w.durationMin + '分钟') : '',
                    w.title || ''
                ].filter(Boolean).join(' · ');
                const meta = typeof w.rating === 'number' ? ('★' + w.rating.toFixed(1)) : (w.effectiveDate || '');
                return '<span class="sth-cat-miss-chip">' +
                    '<button type="button" class="sth-cat-miss-main" data-catalog-fill-code="' + escapeHtml(w.code) + '" title="' + escapeHtml(tip) + '">' +
                    escapeHtml(w.code) +
                    (meta ? '<span class="sth-cat-miss-meta">' + escapeHtml(meta) + '</span>' : '') +
                    '</button>' +
                    '<button type="button" class="sth-cat-miss-x" data-catalog-ignore="' + escapeHtml(w.code) + '" title="标记忽略 ' + escapeHtml(w.code) + '" aria-label="忽略 ' + escapeHtml(w.code) + '">×</button>' +
                    '</span>';
            }).join('') + '</div>'
            : '';
        const toggleBtn = missing.length
            ? '<button type="button" class="sth-tag-action" data-catalog-toggle="1">' +
                (expanded ? '收起缺失清单' : '展开缺失单体 (' + missing.length + ')') + '</button>'
            : '';
        const panelLink = localLibUrl
            ? '<a class="sth-tag-action" href="' + escapeHtml(localLibUrl) + '" target="_blank" rel="noreferrer" style="text-decoration:none">打开目录面板</a>'
            : '';
        return '<div class="sth-cat-head">' +
            '<div class="sth-cat-meta">' +
            '<span class="sth-cat-title">追更目录：' + escapeHtml(s.name) + '</span>' +
            '<span class="sth-tag-local sth-tag-local-owned">单体已收 ' + s.soloOwned + ' / ' + s.soloTotal + '</span>' +
            '<span class="sth-tag-local ' + (missing.length ? 'sth-tag-local-wanted' : 'sth-tag-local-owned') + '">缺失 ' + missing.length + '</span>' +
            '<span>合集 ' + (s.compilationCount || 0) + ' · 共演 ' + (s.collabCount || 0) + ' · VR ' + (s.vrCount || 0) + '</span>' +
            '</div>' +
            '<div class="sth-cat-actions">' + toggleBtn + panelLink + '</div>' +
            '</div>' + chipsHtml;
    }

    function localLibRequestDetailed(method, path, body, config, timeoutMs) {
        const cfg = normalizeLocalLibConfig(config || readLocalLibConfig());
        if (!cfg.enabled || !cfg.url) return Promise.resolve({ ok: false, status: 0, data: null, error: '未配置本地媒体库' });
        const url = cfg.url + path;
        const headers = { 'Accept': 'application/json' };
        if (body !== undefined && body !== null) headers['Content-Type'] = 'application/json';
        if (cfg.token) headers['X-API-Token'] = cfg.token;
        const data = body !== undefined && body !== null ? JSON.stringify(body) : undefined;
        const timeout = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 6000;

        function parseErrorText(text, status) {
            try {
                const parsed = JSON.parse(text || '{}');
                if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) return parsed.error.trim();
            } catch (err) {}
            return 'HTTP ' + status;
        }

        if (typeof GM_xmlhttpRequest === 'function') {
            return new Promise(function (resolve) {
                try {
                    GM_xmlhttpRequest({
                        method: method,
                        url: url,
                        headers: headers,
                        data: data,
                        timeout: timeout,
                        onload: function (resp) {
                            if (resp.status >= 200 && resp.status < 300) {
                                try { resolve({ ok: true, status: resp.status, data: JSON.parse(resp.responseText || 'null'), error: '' }); }
                                catch (err) { resolve({ ok: false, status: resp.status, data: null, error: '响应 JSON 解析失败' }); }
                            } else {
                                debugLog('local library HTTP error', { status: resp.status, url: url });
                                resolve({ ok: false, status: resp.status, data: null, error: parseErrorText(resp.responseText, resp.status) });
                            }
                        },
                        onerror: function () { resolve({ ok: false, status: 0, data: null, error: '无法连接到本地媒体库服务' }); },
                        ontimeout: function () { resolve({ ok: false, status: 0, data: null, error: '请求超时，请检查本地服务或迅雷状态' }); }
                    });
                } catch (error) {
                    debugLog('local library GM_xmlhttpRequest error', error);
                    resolve({ ok: false, status: 0, data: null, error: '请求发起失败' });
                }
            });
        }
        if (typeof fetch === 'function') {
            return fetch(url, { method: method, headers: headers, body: data })
                .then(function (resp) {
                    return resp.text().then(function (text) {
                        if (resp.ok) {
                            try { return { ok: true, status: resp.status, data: JSON.parse(text || 'null'), error: '' }; }
                            catch (err) { return { ok: false, status: resp.status, data: null, error: '响应 JSON 解析失败' }; }
                        }
                        return { ok: false, status: resp.status, data: null, error: parseErrorText(text, resp.status) };
                    });
                })
                .catch(function () { return { ok: false, status: 0, data: null, error: '无法连接到本地媒体库服务' }; });
        }
        return Promise.resolve({ ok: false, status: 0, data: null, error: '当前环境不支持跨域请求' });
    }

    function localLibRequest(method, path, body, config) {
        return localLibRequestDetailed(method, path, body, config, 6000).then(function (res) {
            return res && res.ok ? res.data : null;
        });
    }

    function pushMagnetToXunlei(payload, config) {
        const body = {
            code: payload && payload.code ? payload.code : '',
            magnet: payload && payload.magnet ? payload.magnet : '',
            threadUrl: payload && payload.threadUrl ? payload.threadUrl : '',
            threadTitle: payload && payload.threadTitle ? payload.threadTitle : ''
        };
        if (!body.magnet) return Promise.resolve({ ok: false, status: 0, data: null, error: '缺少下载链接' });
        return localLibRequestDetailed('POST', '/api/v1/xunlei/push', body, config, 45000);
    }

    function pushMagnetToBT(payload, config) {
        const body = {
            code: payload && payload.code ? payload.code : '',
            magnet: payload && payload.magnet ? payload.magnet : '',
            threadUrl: payload && payload.threadUrl ? payload.threadUrl : '',
            threadTitle: payload && payload.threadTitle ? payload.threadTitle : ''
        };
        if (!body.magnet) return Promise.resolve({ ok: false, status: 0, data: null, error: '缺少磁力链接' });
        return localLibRequestDetailed('POST', '/api/v1/bt/push', body, config, 20000);
    }

    function lookupLocalLibrary(items, config, query) {
        const valid = (items || []).filter(function (item) { return item && item.code; }).map(function (item) {
            return {
                code: item.code,
                category: item.category || '',
                tags: Array.isArray(item.tags) ? item.tags : [],
                title: item.title || ''
            };
        });
        const trimmedQuery = normalizeText(query || '');
        if (!valid.length && !trimmedQuery) return Promise.resolve(null);
        return localLibRequest('POST', '/api/v1/lookup', { query: trimmedQuery, items: valid }, config);
    }

    function setLocalCodeIgnored(code, ignored, config) {
        if (!code) return Promise.resolve(null);
        if (ignored) {
            return localLibRequest('POST', '/api/v1/ignored', { code: code, reason: '色花堂帖子页标记跳过' }, config);
        }
        return localLibRequest('DELETE', '/api/v1/ignored/' + encodeURIComponent(code), null, config);
    }

    // -------------------------------------------------------------------------
    // Native Site Search & Cooldown
    // -------------------------------------------------------------------------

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
            if (value > Date.now()) {
                localLibRequest('POST', '/api/v1/search-cooldown', { until: value });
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
            return {
                button: button,
                form: form,
                label: button.querySelector('strong') || button,
                text: (button.querySelector('strong') || button).textContent,
                disabled: button.disabled
            };
        }).filter(Boolean);
        if (!controls.length) return;
        const style = document.createElement('style');
        style.textContent = '#scbar_btn[data-sth-cooling],#scform_submit[data-sth-cooling]{width:auto!important;min-width:100px!important;background:#424853!important;border-color:#555e6d!important;color:#b5bac4!important;cursor:not-allowed!important;opacity:.7;}' +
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

    // -------------------------------------------------------------------------
    // Search Results Page Enhancement
    // -------------------------------------------------------------------------

    function handlePendingSearchQuery() {
        const pendingQuery = extractPendingSearchQuery(location.hash);
        if (!pendingQuery) return false;
        const input = document.getElementById('scform_srchtxt') || document.querySelector('input[name="srchtxt"]');
        if (!input) return false;
        try {
            if (window.history && typeof window.history.replaceState === 'function') {
                window.history.replaceState(null, '', location.pathname + location.search);
            }
        } catch (error) {}
        input.value = pendingQuery;
        if (input.classList && typeof input.classList.remove === 'function') {
            input.classList.remove('xg1');
        }
        enhancementTimeout(function () {
            input.value = pendingQuery;
            const form = input.closest ? input.closest('form') : null;
            const submitBtn = document.getElementById('scform_submit') ||
                (form && form.querySelector ? form.querySelector('button[type="submit"], input[type="submit"]') : null);
            if (submitBtn && !submitBtn.disabled && !submitBtn.hasAttribute('data-sth-cooling')) {
                submitBtn.click();
            } else if (typeof input.focus === 'function') {
                input.focus();
                if (typeof input.select === 'function') input.select();
            }
        }, 80);
        return true;
    }

    function enhanceSearchResults() {
        const input = document.getElementById('scform_srchtxt');
        const content = document.getElementById('ct');
        if (!input || !content || document.getElementById('sth-results-toolbar')) return;
        const rows = Array.from(content.querySelectorAll('li.pbw')).filter(function (row) {
            return !!row.querySelector('h3 a');
        });
        let visitedSet = readVisitedThreads();
        let tagsExpanded = false;
        let savedTagFilters = readTagFilters();
        let localTagState = { include: [], mode: 'any' };
        let lastTagbarHtml = '';
        const localLibConfig = readLocalLibConfig();
        const initialPrefs = readListPrefs();
        let hideOwned = localLibConfig.enabled && !!initialPrefs.hideOwned;
        let hideNonSolo = localLibConfig.enabled && !!initialPrefs.hideNonSolo;
        let localMatches = {};
        let localMeta = null;
        let matchedCatalog = null;
        let catalogExpanded = false;
        function getEffectiveTagFilters() {
            return buildSearchEffectiveTagFilters(savedTagFilters, localTagState.include, localTagState.mode);
        }
        function handleTagAction(value, action) {
            const next = applySearchTagFilterAction(savedTagFilters, localTagState, value, action);
            savedTagFilters = next.saveGlobal ? saveTagFilters(next.saved) : next.saved;
            localTagState = next.local;
            updateResults();
        }
        const rowData = rows.map(function (row, domIndex) {
            const link = row.querySelector('h3 a');
            const originalHtml = link.innerHTML;
            const originalTooltip = link.getAttribute('title');
            const threadId = extractThreadId(link.href);
            const author = getSearchRowAuthor(row);
            const paragraphs = row.querySelectorAll('p');
            const meta = paragraphs && paragraphs.length ? paragraphs[paragraphs.length - 1] : row;
            const metaLinks = (meta && meta.querySelectorAll) ? Array.from(meta.querySelectorAll('a[href]')) : [];
            let boardId = '';
            let boardName = '';
            const subtitleBoard = metaLinks.some(function (anchor) {
                return isSubtitleForumHref(anchor.href || anchor.getAttribute('href'));
            });
            const vrBoard = metaLinks.some(function (anchor) {
                const fid = extractForumId(anchor.href || anchor.getAttribute('href'));
                if (fid && !boardId) {
                    boardId = fid;
                    boardName = normalizeText(anchor.textContent);
                }
                return !!fid && isVrText(anchor.textContent);
            });
            const metaText = normalizeText(meta ? meta.textContent : '');
            const dateMatch = metaText.match(/\b(\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?)\b/);
            const postDate = dateMatch ? dateMatch[1] : '';
            function onRowClick(event) {
                const cardTag = event && event.target && event.target.closest ? event.target.closest('[data-card-tag]') : null;
                if (cardTag) {
                    event.preventDefault();
                    event.stopPropagation();
                    const tag = cardTag.getAttribute('data-card-tag') || '';
                    const action = cardTag.getAttribute('data-card-tag-action') || (event.altKey ? 'exclude' : 'include');
                    handleTagAction(tag, action);
                    return;
                }
                if (!threadId) return;
                visitedSet = markThreadsVisited(threadId);
                row.setAttribute('data-sth-visited', '1');
            }
            link.addEventListener('click', onRowClick);
            cleanupTasks.push(function () {
                link.removeEventListener('click', onRowClick);
                link.innerHTML = originalHtml;
                if (originalTooltip === null) link.removeAttribute('title');
                else link.setAttribute('title', originalTooltip);
                row.removeAttribute('data-sth-filtered');
                row.removeAttribute('data-sth-visited');
                row.removeAttribute('data-sth-pick');
            });
            const originalTitle = normalizeText(link.textContent);
            const title = formatThreadTitle(originalTitle);
            link.title = originalTitle;
            link.innerHTML = (title.code ? '<span class="sth-result-code">' + escapeHtml(title.code) + '</span>' : '') +
                '<span class="sth-pick-slot"></span>' +
                '<span class="sth-local-slot"></span>' +
                renderMetadataTags(title.tags, 'sth-result-tag', { interactive: true }) +
                '<span>' + escapeHtml(title.title) + '</span>';
            const entry = {
                domIndex: domIndex,
                row: row,
                link: link,
                threadId: threadId,
                author: author,
                boardId: boardId,
                boardName: boardName,
                postDate: postDate,
                subtitleBoard: subtitleBoard,
                vrBoard: vrBoard,
                code: title.code || '',
                titleText: title.title || '',
                tags: title.tags || [],
                originalTitle: originalTitle
            };
            entry.release = classifySearchRelease(entry);
            return entry;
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
            '.sth-results #ct li.pbw[data-sth-visited]{opacity:.68;}',
            '.sth-results #ct li.pbw[data-sth-visited] h3 a::after{content:"已读";display:inline-block;margin-left:8px;padding:1px 7px;border-radius:999px;background:rgba(143,161,191,.18);color:#9cacbf;font-size:11px;font-weight:700;vertical-align:middle;}',
            '.sth-results #ct li.pbw p:not(:last-child){display:none!important;}.sth-results #ct li.pbw p:last-child{margin:10px 0 0!important;font-size:12px!important;}',
            '.sth-results #ct li.pbw p:last-child span,.sth-results #ct li.pbw p:last-child a{color:#9cacbf!important;text-decoration:none!important;}',
            '.sth-result-code{display:inline-block;margin:0 6px 4px 0;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:800;line-height:1.5;vertical-align:middle;background:#d5ebff;color:#0d4f8d;}',
            '.sth-result-tag{margin:0 6px 4px 0;padding:1px 8px;border-radius:999px;border:1px solid rgba(137,170,232,.28);background:rgba(124,152,206,.2);color:#d6e4ff;font-size:12px;font-weight:700;line-height:1.5;vertical-align:middle;}',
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
            '.sth-results-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}',
            '#sth-results-toolbar button,.sth-results .pg a,.sth-results .pg strong,.sth-results .pg label{display:inline-block;padding:9px 14px;border:1px solid #35445f;border-radius:18px;background:#182438;color:#edf3ff;font:inherit;cursor:pointer;}',
            '#sth-results-toolbar button.is-subtle-active{border-color:rgba(124,199,255,.56);background:rgba(124,199,255,.2);color:#e6f4ff;font-weight:700;}',
            '.sth-results #ct li.pbw{list-style:none;padding:20px 24px!important;margin:0 0 14px;border:1px solid #30435a;border-radius:22px;background:linear-gradient(180deg,#121f30,#0b1420);box-shadow:0 16px 40px #0003;transition:opacity .15s ease,border-color .15s ease;}',
            '.sth-results #ct li.pbw[data-sth-pick="best"]{border-color:rgba(103,228,192,.72)!important;background:linear-gradient(145deg,rgba(18,44,50,.95),rgba(11,22,34,.92))!important;box-shadow:inset 4px 0 0 #67e4c0,0 18px 44px rgba(103,228,192,.14)!important;}',
            '.sth-results #ct li.pbw[data-sth-pick="fallback"]{border-color:rgba(255,190,118,.68)!important;box-shadow:inset 4px 0 0 #ffbe76,0 16px 40px rgba(255,190,118,.12)!important;}',
            '.sth-results #ct li.pbw[data-sth-pick="dim"]{opacity:.56;}',
            '.sth-results #ct li.pbw[data-sth-pick="dim"]:hover{opacity:.94;}',
            '.sth-pick-slot{display:inline;}',
            '.sth-tag-pick{display:inline-block;margin:0 6px 4px 0;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:800;line-height:1.5;vertical-align:middle;}',
            '.sth-tag-pick-best{background:linear-gradient(135deg,#7cc7ff 0%,#67e4c0 100%);color:#06131c;}',
            '.sth-tag-pick-fallback{background:rgba(255,190,118,.24);color:#ffe4c2;border:1px solid rgba(255,190,118,.62);}',
            '.sth-tag-pick-alt{background:rgba(103,228,192,.14);color:#b7f3df;border:1px solid rgba(103,228,192,.36);}',
            '.sth-tag-pick-dim{background:rgba(100,116,139,.2);color:#98aac2;border:1px solid rgba(120,141,181,.3);font-weight:700;}',
            '.sth-results #ct li.pbw[data-sth-filtered]{display:none!important;}.sth-results #ct li.pbw h3{margin:0 0 12px;font-size:18px;line-height:1.7;word-break:break-word;}',
            '.sth-results #ct a{color:#dce7fb;}.sth-results #ct li.pbw h3 font{color:#9bd5ff!important;}.sth-results #ct li.pbw p{color:#9cacbf;line-height:1.8;word-break:break-word;}',
            '#sth-results-tagbar{margin:0 0 18px;padding:14px 18px;border:1px solid #2b394e;border-radius:20px;background:rgba(12,18,30,.9);}',
            '#sth-results-tagbar .sth-tagbar{padding-top:0;border-top:0;}',
            '#sth-results-empty{padding:32px 20px;border:1px dashed #35445f;border-radius:22px;color:#9cacbf;text-align:center;}',
            TAG_BAR_STYLES,
            LOCAL_LIB_STYLES,
            '.sth-results input:focus-visible,.sth-results button:focus-visible{outline:2px solid #7cc7ff;outline-offset:2px;}',
            '@media(max-width:600px){.sth-results #ct{padding:16px 12px!important;}.sth-results .searchform,.sth-results #ct li.pbw{padding:16px!important;}}'
        ].join('');
        const toolbar = document.createElement('div');
        toolbar.id = 'sth-results-toolbar';
        const summary = document.createElement('span');
        summary.setAttribute('role', 'status');
        const toolbarActions = document.createElement('div');
        toolbarActions.className = 'sth-results-actions';
        const localConfigBtn = document.createElement('button');
        localConfigBtn.type = 'button';
        const hideOwnedBtn = document.createElement('button');
        hideOwnedBtn.type = 'button';
        hideOwnedBtn.hidden = !(localLibConfig.enabled && localLibConfig.url);
        const hideNonSoloBtn = document.createElement('button');
        hideNonSoloBtn.type = 'button';
        hideNonSoloBtn.hidden = !(localLibConfig.enabled && localLibConfig.url);
        toolbarActions.appendChild(localConfigBtn);
        toolbarActions.appendChild(hideOwnedBtn);
        toolbarActions.appendChild(hideNonSoloBtn);
        toolbar.appendChild(summary);
        toolbar.appendChild(toolbarActions);
        const catalogPanel = document.createElement('div');
        catalogPanel.id = 'sth-results-catalog';
        catalogPanel.hidden = true;
        const tagbar = document.createElement('div');
        tagbar.id = 'sth-results-tagbar';
        const empty = document.createElement('div');
        empty.id = 'sth-results-empty';
        const anchor = rows.length ? rows[0].parentNode : content.querySelector('h2');
        if (!anchor) return;
        anchor.parentNode.insertBefore(toolbar, anchor);
        anchor.parentNode.insertBefore(catalogPanel, anchor);
        anchor.parentNode.insertBefore(tagbar, anchor);
        anchor.parentNode.insertBefore(empty, anchor);
        function renderCatalogBanner() {
            const html = renderMatchedCatalogPanel(matchedCatalog, catalogExpanded, localLibConfig.url);
            catalogPanel.innerHTML = html;
            catalogPanel.hidden = !html;
        }
        function updateResults() {
            const effectiveFilters = getEffectiveTagFilters();
            const includeSet = new Set(effectiveFilters.include.map(normalizeTagKey));
            let count = 0;
            let privateCount = 0;
            let subtitleCount = 0;
            let vrCount = 0;
            let hiddenOwnedCount = 0;
            let hiddenNonSoloCount = 0;
            const scopedItems = [];
            const visibleEntries = [];
            rowData.forEach(function (entry) {
                if (entry.threadId && visitedSet.has(entry.threadId)) entry.row.setAttribute('data-sth-visited', '1');
                else entry.row.removeAttribute('data-sth-visited');
                if (entry.link && entry.link.querySelectorAll) {
                    const tagNodes = entry.link.querySelectorAll('.sth-card-tag[data-card-tag]');
                    for (let i = 0; i < tagNodes.length; i++) {
                        const key = normalizeTagKey(tagNodes[i].getAttribute('data-card-tag'));
                        if (includeSet.has(key)) tagNodes[i].classList.add('is-included');
                        else tagNodes[i].classList.remove('is-included');
                    }
                    const slot = entry.link.querySelector ? entry.link.querySelector('.sth-local-slot') : null;
                    if (slot) {
                        const match = entry.code ? localMatches[entry.code] : null;
                        slot.innerHTML = renderLocalStatusBadge(match);
                    }
                }
                const localMatch = entry.code ? localMatches[entry.code] : null;
                const official = isOfficialEntry(entry);
                const vrPost = isVrPost(entry, localMatch);
                if (!official) privateCount += 1;
                else if (entry.subtitleBoard) subtitleCount += 1;
                else if (vrPost) vrCount += 1;
                const candidate = official && !entry.subtitleBoard && !vrPost;
                if (candidate) scopedItems.push(entry);
                const hiddenByOwned = localLibConfig.enabled && shouldHideByLocalStatus(localMatch, hideOwned, false);
                const hiddenByNonSolo = localLibConfig.enabled && !hiddenByOwned && shouldHideByLocalStatus(localMatch, false, hideNonSolo);
                if (candidate && hiddenByOwned) hiddenOwnedCount += 1;
                if (candidate && hiddenByNonSolo) hiddenNonSoloCount += 1;
                const visible = candidate && !hiddenByOwned && !hiddenByNonSolo && matchesTagFilters(entry.tags, effectiveFilters, entry.originalTitle);
                if (visible) {
                    entry.row.removeAttribute('data-sth-filtered');
                    visibleEntries.push(entry);
                    count++;
                } else {
                    entry.row.setAttribute('data-sth-filtered', '1');
                    entry.row.removeAttribute('data-sth-pick');
                }
            });
            const pickMap = computeSearchRecommendations(visibleEntries);
            visibleEntries.forEach(function (entry) {
                const pick = pickMap.get(entry);
                const pickSlot = entry.link && entry.link.querySelector ? entry.link.querySelector('.sth-pick-slot') : null;
                if (pick) {
                    entry.row.setAttribute('data-sth-pick', pick.state);
                    if (pickSlot) {
                        pickSlot.innerHTML = '<span class="sth-tag-pick sth-tag-pick-' + escapeHtml(pick.state) + '" title="' + escapeHtml(pick.reason) + '">' + escapeHtml(pick.badge) + '</span>';
                    }
                } else {
                    entry.row.removeAttribute('data-sth-pick');
                    if (pickSlot) pickSlot.innerHTML = '';
                }
            });
            const queryCode = formatThreadTitle(normalizeText(input ? input.value : '')).code;
            if (queryCode && visibleEntries.length > 1) {
                const listParent = visibleEntries[0].row && visibleEntries[0].row.parentNode;
                if (listParent && typeof listParent.appendChild === 'function') {
                    const ordered = visibleEntries.slice().sort(compareSearchCandidates);
                    ordered.forEach(function (entry) {
                        if (entry.row && entry.row.parentNode === listParent) listParent.appendChild(entry.row);
                    });
                }
            }
            const tagbarHtml = renderTagFilterBar(scopedItems.map(function (item) { return item.tags; }), effectiveFilters, {
                expanded: tagsExpanded,
                visibleCount: count,
                totalCount: scopedItems.length,
                keywordItems: scopedItems,
                alwaysShowKeywordInput: rows.length > 0,
                hintText: '点标签仅看（仅本搜索页）· 卡片标签可直接点选 · 点 × 排除与屏蔽词跨页同步'
            });
            if (tagbarHtml !== lastTagbarHtml) {
                const kwDraft = captureInputDraft(tagbar, '[data-block-kw-input]');
                tagbar.innerHTML = tagbarHtml;
                lastTagbarHtml = tagbarHtml;
                restoreInputDraft(tagbar, '[data-block-kw-input]', kwDraft);
            }
            tagbar.hidden = !tagbarHtml;
            renderCatalogBanner();
            const hasTagFilter = hasActiveTagFilters(effectiveFilters);
            const localSummary = localLibConfig.enabled && localLibConfig.url
                ? (localMeta && localMeta.error
                    ? ' · 本地库未连接'
                    : (localMeta ? (' · 本地库 ' + localMeta.totalVideos + ' 部') : ''))
                : '';
            summary.textContent = '本页显示 ' + count + ' / ' + rows.length + ' 条' +
                (privateCount ? ' · 已屏蔽 ' + privateCount + ' 条私人发布' : '') +
                (subtitleCount ? ' · 已屏蔽 ' + subtitleCount + ' 条字幕区帖' : '') +
                (vrCount ? ' · 已屏蔽 ' + vrCount + ' 条 VR' : '') +
                (hiddenOwnedCount ? ' · 已隐藏 ' + hiddenOwnedCount + ' 条已入库' : '') +
                (hiddenNonSoloCount ? ' · 已隐藏 ' + hiddenNonSoloCount + ' 条合集' : '') +
                (hasTagFilter ? ' · 已启用标签筛选' : '') + localSummary;
            hideOwnedBtn.textContent = hideOwned ? '显示已入库' : '隐藏已入库';
            hideOwnedBtn.className = hideOwned ? 'is-subtle-active' : '';
            hideOwnedBtn.setAttribute('aria-pressed', String(hideOwned));
            hideNonSoloBtn.textContent = hideNonSolo ? '显示合集' : '隐藏合集';
            hideNonSoloBtn.className = hideNonSolo ? 'is-subtle-active' : '';
            hideNonSoloBtn.setAttribute('aria-pressed', String(hideNonSolo));
            if (!(localLibConfig.enabled && localLibConfig.url)) {
                localConfigBtn.textContent = '连接本地库';
                localConfigBtn.className = '';
                localConfigBtn.title = '配置本地 jav-library 服务地址以启用实时查重与追更目录联动';
            } else if (localMeta && localMeta.error) {
                localConfigBtn.textContent = '本地库未连接';
                localConfigBtn.className = 'sth-local-btn-err';
                localConfigBtn.title = '无法连接 ' + localLibConfig.url + '，点击修改地址或检查 Tampermonkey 跨域允许';
            } else {
                localConfigBtn.textContent = localMeta ? ('本地库 (' + localMeta.totalVideos + ')') : '本地库连接中';
                localConfigBtn.className = localMeta ? 'sth-local-btn-ok' : '';
                localConfigBtn.title = '已连接 ' + localLibConfig.url + ' · 点击打开管理面板，Alt+点击修改配置';
            }
            if (count === 0) {
                const blockedCount = privateCount + subtitleCount + vrCount;
                const blockedReasons = [
                    privateCount ? ('私人发布 ' + privateCount + ' 条') : '',
                    subtitleCount ? ('字幕区 ' + subtitleCount + ' 条') : '',
                    vrCount ? ('VR ' + vrCount + ' 条') : ''
                ].filter(Boolean).join('、');
                const emptyText = scopedItems.length === 0 && blockedCount > 0
                    ? '本页结果均被屏蔽（' + blockedReasons + '）。可继续查看下一页。'
                    : '本页没有符合条件的官方发布。可调整筛选条件或继续查看下一页。';
                const emptyButtons = [
                    hiddenOwnedCount > 0
                        ? '<button type="button" class="sth-tag-action" data-empty-action="show-owned">显示已入库 (' + hiddenOwnedCount + ')</button>'
                        : '',
                    hiddenNonSoloCount > 0
                        ? '<button type="button" class="sth-tag-action" data-empty-action="show-non-solo">显示合集 (' + hiddenNonSoloCount + ')</button>'
                        : '',
                    hasTagFilter
                        ? '<button type="button" class="sth-tag-action sth-tag-clear" data-empty-action="clear-tags">清空标签与屏蔽</button>'
                        : ''
                ].filter(Boolean).join('');
                empty.innerHTML = '<div>' + escapeHtml(emptyText) + '</div>' +
                    (emptyButtons ? '<div class="sth-empty-actions">' + emptyButtons + '</div>' : '');
            }
            empty.hidden = count > 0;
        }
        function addKeywordFromInput() {
            const kwInput = tagbar.querySelector('[data-block-kw-input]');
            const value = normalizeText(kwInput ? kwInput.value : '');
            if (!value) return;
            if (kwInput) kwInput.value = '';
            handleTagAction(value, 'add-keyword');
        }
        tagbar.addEventListener('click', function (event) {
            const actionNode = event.target.closest('[data-tag-action]');
            if (!actionNode) return;
            const action = actionNode.getAttribute('data-tag-action');
            if (action === 'expand') {
                tagsExpanded = !tagsExpanded;
                updateResults();
                return;
            }
            if (action === 'add-keyword') {
                addKeywordFromInput();
                return;
            }
            handleTagAction(actionNode.getAttribute('data-tag') || '', action);
        });
        tagbar.addEventListener('keydown', function (event) {
            if (event.key !== 'Enter' || !event.target.closest('[data-block-kw-input]')) return;
            event.preventDefault();
            addKeywordFromInput();
        });
        empty.addEventListener('click', function (event) {
            const actionNode = event.target.closest('[data-empty-action]');
            if (!actionNode) return;
            const action = actionNode.getAttribute('data-empty-action');
            if (action === 'show-owned') {
                hideOwned = false;
                updateResults();
            } else if (action === 'show-non-solo') {
                hideNonSolo = false;
                updateResults();
            } else if (action === 'clear-tags') {
                handleTagAction('', 'clear');
            }
        });
        catalogPanel.addEventListener('click', function (event) {
            if (event.target.closest('[data-catalog-toggle]')) {
                catalogExpanded = !catalogExpanded;
                renderCatalogBanner();
                return;
            }
            const fillBtn = event.target.closest('[data-catalog-fill-code]');
            if (fillBtn) {
                const code = fillBtn.getAttribute('data-catalog-fill-code') || '';
                if (code && input) {
                    input.value = code;
                    const submitBtn = document.getElementById('scform_submit');
                    if (submitBtn && !submitBtn.disabled && !submitBtn.hasAttribute('data-sth-cooling')) {
                        submitBtn.click();
                    } else {
                        if (typeof input.focus === 'function') input.focus();
                        if (typeof input.select === 'function') input.select();
                    }
                }
                return;
            }
            const ignoreBtn = event.target.closest('[data-catalog-ignore]');
            if (ignoreBtn) {
                const code = ignoreBtn.getAttribute('data-catalog-ignore') || '';
                if (!code) return;
                setLocalCodeIgnored(code, true, localLibConfig).then(function () {
                    if (appStopped || !matchedCatalog) return;
                    matchedCatalog.missingSolo = (matchedCatalog.missingSolo || []).filter(function (w) { return w.code !== code; });
                    if (matchedCatalog.summary) {
                        matchedCatalog.summary.soloMissing = matchedCatalog.missingSolo.length;
                    }
                    if (localMatches[code]) {
                        localMatches[code] = Object.assign({}, localMatches[code], { status: 'ignored', badge: '已忽略', ignored: true });
                    }
                    updateResults();
                });
            }
        });
        localConfigBtn.addEventListener('click', function (event) {
            if (!(localLibConfig.enabled && localLibConfig.url) || (localMeta && localMeta.error) || event.altKey) {
                promptLocalLibConfig();
                return;
            }
            if (typeof GM_openInTab === 'function') GM_openInTab(localLibConfig.url, { active: true });
            else window.open(localLibConfig.url, '_blank', 'noopener,noreferrer');
        });
        hideOwnedBtn.addEventListener('click', function () {
            hideOwned = !hideOwned;
            const prefs = readListPrefs();
            saveListPrefs({ sortMode: prefs.sortMode, hideVisited: prefs.hideVisited, hideOwned: hideOwned, hideNonSolo: hideNonSolo });
            updateResults();
        });
        hideNonSoloBtn.addEventListener('click', function () {
            hideNonSolo = !hideNonSolo;
            const prefs = readListPrefs();
            saveListPrefs({ sortMode: prefs.sortMode, hideVisited: prefs.hideVisited, hideOwned: hideOwned, hideNonSolo: hideNonSolo });
            updateResults();
        });
        watchStoredKey(TAG_FILTER_KEY, function () {
            savedTagFilters = readTagFilters();
            updateResults();
        });
        watchStoredKey(VISITED_THREADS_KEY, function () {
            visitedSet = readVisitedThreads();
            updateResults();
        });
        updateResults();
        if (localLibConfig.enabled && localLibConfig.url) {
            const searchQueryText = normalizeText(input ? input.value : '');
            lookupLocalLibrary(rowData.map(function (entry) {
                return { code: entry.code, tags: entry.tags, title: entry.titleText };
            }), localLibConfig, searchQueryText).then(function (resp) {
                if (appStopped) return;
                if (resp && resp.results) {
                    localMatches = resp.results;
                    matchedCatalog = resp.matchedCatalog || null;
                    localMeta = { totalVideos: resp.totalVideos || 0, totalCodes: resp.totalCodes || 0 };
                } else {
                    localMeta = { error: true };
                }
                updateResults();
            });
        }
        const fallbackRows = rowData.filter(function (entry) { return !entry.boardId; });
        if (fallbackRows.length) {
            ensureOfficialAccountsFresh().then(function (result) {
                if (appStopped) return;
                if (result && result.changed) updateResults();
                resolveAuthorRoles(fallbackRows.map(function (entry) { return entry.author; }), function () {
                    if (!appStopped) updateResults();
                });
            });
        }
        const originalLabel = input.getAttribute('aria-label');
        cleanupTasks.push(function () {
            if (originalLabel === null) input.removeAttribute('aria-label');
            else input.setAttribute('aria-label', originalLabel);
        });
        input.setAttribute('aria-label', '搜索帖子');
        document.head.appendChild(style);
        document.documentElement.classList.add('sth-results');
    }

    // -------------------------------------------------------------------------
    // Thread Page Parsing & Helpers
    // -------------------------------------------------------------------------

    function decodeHtmlEntities(value) {
        if (!value) return '';
        if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
            const textarea = document.createElement('textarea');
            textarea.innerHTML = value;
            if (typeof textarea.value === 'string') return textarea.value;
        }
        return String(value)
            .replace(/&amp;/gi, '&')
            .replace(/&#38;/gi, '&')
            .replace(/&lt;/gi, '<')
            .replace(/&gt;/gi, '>')
            .replace(/&quot;/gi, '"')
            .replace(/&#39;/gi, "'");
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
            .replace(/[.,;)\]]+$/g, '')
            .replace(/\s+/g, '')
            .trim();
    }

    function extractMagnetInfoHash(magnet) {
        const match = String(magnet || '').match(/xt=urn:btih:([a-z0-9]{32,40})/i);
        return match ? match[1].toLowerCase() : '';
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

    function extractMagnets(node) {
        if (!node) return [];
        const order = [];
        const byKey = new Map();

        function pushMagnet(value) {
            const normalized = normalizeMagnetCandidate(value);
            if (!/^magnet:\?/i.test(normalized)) return;
            const hash = extractMagnetInfoHash(normalized);
            const key = hash ? ('btih:' + hash) : normalized.toLowerCase();
            if (!byKey.has(key)) {
                order.push(key);
                byKey.set(key, normalized);
            } else if (normalized.length > byKey.get(key).length) {
                byKey.set(key, normalized);
            }
        }

        const linkedNodes = node.querySelectorAll ? node.querySelectorAll('a[href], a[data-href], input[value], textarea') : [];
        for (let i = 0; i < linkedNodes.length; i++) {
            const current = linkedNodes[i];
            const directValues = [
                current.getAttribute ? current.getAttribute('href') : '',
                current.getAttribute ? current.getAttribute('data-href') : '',
                current.getAttribute ? current.getAttribute('value') : '',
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

        return order.map(function (key) { return byKey.get(key); });
    }

    function extractDownloadLinks(node) {
        if (!node) return [];
        const candidates = [];
        const seen = new Set();
        const links = node.querySelectorAll ? node.querySelectorAll('a[href], a[data-href]') : [];

        function push(url) {
            const value = normalizeMagnetCandidate(decodeHtmlEntities(url));
            if (!value || seen.has(value)) return;
            if (!/^magnet:\?|^https?:\/\//i.test(value)) return;
            if (looksLikeImageUrl(value)) return;
            if (/^https?:\/\/(?:www\.)?sehuatang\.org\/(?:forum|thread|home|space|member|misc|search)/i.test(value)) return;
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
        if (magnets.length) return magnets;

        const httpLinks = candidates.filter(isHttpUrl);
        const preferredHttpLinks = httpLinks.filter(function (item) {
            return !isTorrentUrl(item);
        });
        return preferredHttpLinks.length ? preferredHttpLinks : httpLinks;
    }

    function extractPostSummaryLines(contentNode, rawTitle) {
        if (!contentNode) return [];
        let rawText = '';
        try {
            if (typeof contentNode.cloneNode === 'function') {
                const clone = contentNode.cloneNode(true);
                if (clone.querySelectorAll) {
                    const noise = clone.querySelectorAll('script, style, .blockcode, .tip, .aimg_tip, .attach_nopermission, .pstatus, ignore_js_op');
                    for (let i = 0; i < noise.length; i++) {
                        if (noise[i].remove) noise[i].remove();
                    }
                }
                rawText = clone.innerText || clone.textContent || '';
            } else {
                rawText = contentNode.innerText || contentNode.textContent || '';
            }
        } catch (error) {
            rawText = contentNode.innerText || contentNode.textContent || '';
        }
        const titleKey = normalizeText(rawTitle).toLowerCase();
        const seen = new Set();
        const lines = [];
        let totalChars = 0;
        const parts = String(rawText).split(/\r?\n/);
        for (let i = 0; i < parts.length; i++) {
            const line = normalizeText(parts[i]);
            if (!line || line.length < 2) continue;
            if (/^magnet:\?/i.test(line) || /^https?:\/\/\S+$/i.test(line)) continue;
            if (/^(?:复制代码|复制链接|下载附件|保存到相册|上传|本帖最后由|影片预览|预览图|下载地址|磁力链接)[：:]*$/i.test(line)) continue;
            if (/\d+(?:\.\d+)?\s*(?:KB|MB|GB)\s*,\s*下载次数/i.test(line)) continue;
            const key = line.toLowerCase();
            if (key === titleKey || seen.has(key)) continue;
            seen.add(key);
            const clipped = line.length > 180 ? line.slice(0, 179) + '…' : line;
            if (totalChars + clipped.length > 600 || lines.length >= 8) break;
            lines.push(clipped);
            totalChars += clipped.length;
        }
        return lines;
    }

    // -------------------------------------------------------------------------
    // Thread Page App
    // -------------------------------------------------------------------------

    function initThreadPage() {
        const APP_ID = 'sth-thread-app';
        const STYLE_ID = 'sth-thread-style';
        let currentImages = [];
        let lightboxIndex = -1;
        let currentThreadContext = { code: '', originalTitle: '', refreshLocal: null };

        function ensureStyles() {
            if (document.getElementById(STYLE_ID)) return;
            const style = document.createElement('style');
            style.id = STYLE_ID;
            style.textContent = [
                ':root { color-scheme: dark; }',
                'html.sth-thread-loading body > *:not(#sth-ui-toggle):not(#scbar_type_menu):not(#sth-lightbox):not(#' + APP_ID + '), html.sth-thread-ready body > *:not(#sth-ui-toggle):not(#scbar_type_menu):not(#sth-lightbox):not(#' + APP_ID + ') { display: none !important; }',
                '#' + APP_ID + ', #' + APP_ID + ' *, #sth-lightbox, #sth-lightbox * { visibility: visible !important; }',
                'html, body { min-height: 100%; margin: 0; background: radial-gradient(circle at top, #1d2942 0%, #0c1018 45%, #06080c 100%) fixed !important; color: #edf3ff !important; }',
                '#toptb, #hd, #nv, #mu, #scbar, #pt, #ft, #wp > *:not(#ct), .sd, .drag, .bm.lk, .nav, .boardnav, .returnboard, .scrolltopa, #scrolltop, #scrolltopbottom { display: none !important; }',
                '#wp, #ct, .ct2, .mn { width: auto !important; margin: 0 !important; padding: 0 !important; background: transparent !important; border: 0 !important; }',
                '#postlist, .pl.bm, .pgs, .pgbtn, .pg, .pgs.mtm.mbm.cl, .pgs.cl.mbm { display: none !important; }',
                '#' + APP_ID + ' { max-width: 1320px; margin: 0 auto; padding: 28px 20px 44px; }',
                '.sth-shell { display: grid; gap: 18px; }',
                '.sth-hero { display: grid; gap: 14px; padding: 20px 24px; border: 1px solid rgba(130, 153, 194, 0.18); border-radius: 28px; background: linear-gradient(145deg, rgba(12, 18, 30, 0.9), rgba(8, 12, 20, 0.72)); box-shadow: 0 24px 60px rgba(0, 0, 0, 0.38); backdrop-filter: blur(12px); }',
                '.sth-topbar { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 14px; }',
                '.sth-brand { margin: 0; min-width: 0; font-size: clamp(22px, 2.8vw, 32px); line-height: 1.35; font-weight: 800; color: #f7fbff; word-break: break-word; }',
                '.sth-thread-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; color: #8fa1bf; font-size: 13px; }',
                '.sth-nav { display: flex; gap: 10px; flex-wrap: wrap; justify-self: end; }',
                '.sth-btn { display: inline-flex; align-items: center; justify-content: center; min-height: 40px; padding: 0 16px; border-radius: 999px; border: 1px solid rgba(120, 147, 196, 0.18); background: rgba(87, 112, 157, 0.14); color: #e3ecff; text-decoration: none; font: inherit; cursor: pointer; transition: transform .15s ease, background .15s ease; }',
                '.sth-btn:hover { transform: translateY(-1px); background: rgba(101, 129, 181, 0.2); }',
                '.sth-panel { padding: 22px 24px; border-radius: 24px; border: 1px solid rgba(120, 141, 181, 0.16); background: linear-gradient(180deg, rgba(12, 18, 30, 0.92), rgba(9, 13, 22, 0.78)); box-shadow: 0 16px 40px rgba(0, 0, 0, 0.24); }',
                '.sth-panel-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; }',
                '.sth-section-title { margin: 0; color: #f6f9ff; font-size: 18px; }',
                '.sth-tag { display: inline-block; margin-right: 6px; margin-bottom: 6px; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 800; line-height: 1.5; vertical-align: middle; }',
                '.sth-tag-code { background: #d5ebff; color: #0d4f8d; }',
                '.sth-tag-meta { background: rgba(124, 152, 206, 0.2); color: #d6e4ff; border: 1px solid rgba(137, 170, 232, 0.28); font-weight: 700; }',
                '.sth-tag-copy { border: 0; cursor: pointer; transition: transform .12s ease, background .15s ease; }',
                '.sth-tag-copy:hover { transform: translateY(-1px); background: #bae0ff; }',
                '.sth-info-list { margin: 0; padding: 0; list-style: none; display: grid; gap: 6px; color: #c7d6ee; font-size: 14px; line-height: 1.65; }',
                '.sth-gallery { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; }',
                '.sth-gallery-item { display: block; padding: 0; overflow: hidden; border-radius: 20px; border: 1px solid rgba(120, 141, 181, 0.14); background: rgba(255, 255, 255, 0.02); cursor: zoom-in; transition: transform .16s ease, border-color .16s ease; }',
                '.sth-gallery-item:hover { transform: translateY(-2px); border-color: rgba(124, 199, 255, 0.42); }',
                '.sth-gallery-item img { display: block; width: 100%; height: auto; }',
                '.sth-magnet-list { display: grid; gap: 12px; }',
                '.sth-magnet { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 14px 16px; border-radius: 18px; background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(120, 141, 181, 0.1); }',
                '.sth-magnet-code { margin: 0; color: #d9e7ff; font-size: 13px; line-height: 1.7; word-break: break-all; white-space: pre-wrap; }',
                '.sth-magnet-actions { display: flex; flex-wrap: wrap; gap: 8px; }',
                '.sth-copy { display: inline-flex; align-items: center; justify-content: center; min-height: 36px; padding: 0 14px; border-radius: 999px; border: 1px solid rgba(120, 147, 196, 0.2); background: rgba(87, 112, 157, 0.16); color: #e3ecff; text-decoration: none; font: inherit; font-size: 13px; cursor: pointer; transition: background .15s ease; }',
                '.sth-copy:hover { background: rgba(101, 129, 181, 0.28); }',
                '.sth-empty { padding: 42px 18px; border-radius: 20px; border: 1px dashed rgba(125, 145, 186, 0.22); text-align: center; color: #8ea0bf; background: rgba(10, 14, 23, 0.55); }',
                '#sth-lightbox { position: fixed; inset: 0; z-index: 2147483646; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; padding: 24px; background: rgba(5, 8, 14, 0.92); backdrop-filter: blur(8px); }',
                '#sth-lightbox[hidden] { display: none !important; }',
                '.sth-lb-stage { position: relative; display: flex; align-items: center; justify-content: center; width: 100%; max-width: 92vw; max-height: 80vh; }',
                '.sth-lb-img { max-width: 100%; max-height: 80vh; border-radius: 14px; box-shadow: 0 24px 64px rgba(0, 0, 0, 0.6); object-fit: contain; }',
                '.sth-lb-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 10px; color: #dce7fb; font-size: 13px; }',
                LOCAL_LIB_STYLES,
                '@media (max-width: 800px) { #' + APP_ID + ' { padding: 18px 12px 30px; } .sth-hero, .sth-panel { padding: 18px 16px; border-radius: 22px; } .sth-topbar { grid-template-columns: 1fr; align-items: start; } .sth-nav { justify-self: start; } .sth-magnet { grid-template-columns: 1fr; } }'
            ].join('');
            document.head.appendChild(style);
        }

        function closeLightbox() {
            lightboxIndex = -1;
            const box = document.getElementById('sth-lightbox');
            if (box) box.hidden = true;
        }

        function renderLightbox() {
            if (lightboxIndex < 0 || lightboxIndex >= currentImages.length) {
                closeLightbox();
                return;
            }
            let box = document.getElementById('sth-lightbox');
            if (!box) {
                box = document.createElement('div');
                box.id = 'sth-lightbox';
                box.setAttribute('role', 'dialog');
                box.setAttribute('aria-modal', 'true');
                box.setAttribute('aria-label', '图片预览');
                box.addEventListener('click', function (event) {
                    if (event.target === box) { closeLightbox(); return; }
                    const actionNode = event.target.closest('[data-lb-action]');
                    if (!actionNode) return;
                    const action = actionNode.getAttribute('data-lb-action');
                    if (action === 'close') closeLightbox();
                    else if (action === 'prev') openLightbox((lightboxIndex - 1 + currentImages.length) % currentImages.length);
                    else if (action === 'next') openLightbox((lightboxIndex + 1) % currentImages.length);
                });
                const mountTarget = getMountTarget();
                if (!mountTarget) return;
                mountTarget.appendChild(box);
            }
            const src = currentImages[lightboxIndex];
            box.innerHTML = '<div class="sth-lb-stage"><img class="sth-lb-img" src="' + escapeHtml(src) + '" alt="预览图 ' + (lightboxIndex + 1) + '"></div>' +
                '<div class="sth-lb-bar">' +
                (currentImages.length > 1 ? '<button type="button" class="sth-copy" data-lb-action="prev">← 上一张</button>' : '') +
                '<span>' + (lightboxIndex + 1) + ' / ' + currentImages.length + '</span>' +
                (currentImages.length > 1 ? '<button type="button" class="sth-copy" data-lb-action="next">下一张 →</button>' : '') +
                '<a class="sth-copy" href="' + escapeHtml(src) + '" target="_blank" rel="noreferrer">新标签打开原图</a>' +
                '<button type="button" class="sth-copy" data-lb-action="close">关闭 (Esc)</button>' +
                '</div>';
            box.hidden = false;
        }

        function openLightbox(index) {
            if (!currentImages.length) return;
            lightboxIndex = Math.max(0, Math.min(currentImages.length - 1, index));
            renderLightbox();
        }

        function onThreadKeydown(event) {
            if (lightboxIndex < 0) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                closeLightbox();
            } else if (event.key === 'ArrowLeft' && currentImages.length > 1) {
                event.preventDefault();
                openLightbox((lightboxIndex - 1 + currentImages.length) % currentImages.length);
            } else if (event.key === 'ArrowRight' && currentImages.length > 1) {
                event.preventDefault();
                openLightbox((lightboxIndex + 1) % currentImages.length);
            }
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
                const copyButton = event.target.closest('[data-copy]');
                if (copyButton) {
                    const value = copyButton.getAttribute('data-copy') || '';
                    if (!value) return;
                    const originalText = copyButton.getAttribute('data-copy-label') || copyButton.textContent;
                    copyButton.setAttribute('data-copy-label', originalText);
                    copyTextWithFallback(value).then(function (ok) {
                        copyButton.textContent = ok ? '已复制' : '复制失败';
                        enhancementTimeout(function () { copyButton.textContent = originalText; }, 1200);
                    });
                    return;
                }
                const localCfgBtn = event.target.closest('[data-thread-local-config]');
                if (localCfgBtn) {
                    promptLocalLibConfig();
                    return;
                }
                const pushBtButton = event.target.closest('[data-push-bt]');
                if (pushBtButton) {
                    if (pushBtButton.disabled || pushBtButton.classList.contains('is-done')) return;
                    const magnet = pushBtButton.getAttribute('data-push-bt') || '';
                    if (!magnet) return;
                    const card = pushBtButton.closest('.sth-magnet');
                    const msgNode = card ? card.querySelector('.sth-push-msg') : null;
                    pushBtButton.disabled = true;
                    pushBtButton.classList.remove('is-err');
                    pushBtButton.textContent = '推送 qB 中...';
                    if (msgNode) {
                        msgNode.hidden = true;
                        msgNode.classList.remove('is-err');
                        msgNode.textContent = '';
                    }
                    pushMagnetToBT({
                        code: currentThreadContext.code,
                        magnet: magnet,
                        threadUrl: location.href,
                        threadTitle: currentThreadContext.originalTitle
                    }).then(function (res) {
                        if (appStopped) return;
                        if (res && res.ok) {
                            const name = res.data && res.data.torrent && res.data.torrent.name ? res.data.torrent.name : (currentThreadContext.code || '任务');
                            pushBtButton.textContent = '已推 qB ✓';
                            pushBtButton.classList.add('is-done');
                            pushBtButton.title = '已推送至 jav-qb：' + name;
                            if (msgNode) {
                                msgNode.textContent = '已推送至 jav-qb（IPv4/IPv6 直连 + 自动去广告）：' + name;
                                msgNode.hidden = false;
                            }
                            if (typeof currentThreadContext.refreshLocal === 'function') {
                                currentThreadContext.refreshLocal();
                            }
                        } else {
                            const errMsg = (res && res.error) ? res.error : '推送失败';
                            pushBtButton.disabled = false;
                            pushBtButton.classList.add('is-err');
                            pushBtButton.textContent = 'qB 失败（重试）';
                            pushBtButton.title = errMsg;
                            if (msgNode) {
                                msgNode.textContent = '推送 jav-qb 失败：' + errMsg;
                                msgNode.classList.add('is-err');
                                msgNode.hidden = false;
                            }
                        }
                    });
                    return;
                }
                const pushButton = event.target.closest('[data-push-xunlei]');
                if (pushButton) {
                    if (pushButton.disabled || pushButton.classList.contains('is-done')) return;
                    const magnet = pushButton.getAttribute('data-push-xunlei') || '';
                    if (!magnet) return;
                    const card = pushButton.closest('.sth-magnet');
                    const msgNode = card ? card.querySelector('.sth-push-msg') : null;
                    pushButton.disabled = true;
                    pushButton.classList.remove('is-err');
                    pushButton.textContent = '校验推送中...';
                    if (msgNode) {
                        msgNode.hidden = true;
                        msgNode.classList.remove('is-err');
                        msgNode.textContent = '';
                    }
                    pushMagnetToXunlei({
                        code: currentThreadContext.code,
                        magnet: magnet,
                        threadUrl: location.href,
                        threadTitle: currentThreadContext.originalTitle
                    }).then(function (res) {
                        if (appStopped) return;
                        if (res && res.ok) {
                            const devName = res.data && res.data.device && res.data.device.name ? res.data.device.name : '在线设备';
                            const fileName = res.data && res.data.check && res.data.check.fileName ? res.data.check.fileName : (currentThreadContext.code || '任务');
                            pushButton.textContent = '已推迅雷 ✓';
                            pushButton.classList.add('is-done');
                            pushButton.title = '已推送至 ' + devName + '：' + fileName;
                            if (msgNode) {
                                msgNode.textContent = '已推送至迅雷（' + devName + '）：' + fileName;
                                msgNode.hidden = false;
                            }
                            if (typeof currentThreadContext.refreshLocal === 'function') {
                                currentThreadContext.refreshLocal();
                            }
                        } else {
                            const errMsg = (res && res.error) ? res.error : '推送失败';
                            pushButton.disabled = false;
                            pushButton.classList.add('is-err');
                            pushButton.textContent = '推送失败（重试）';
                            pushButton.title = errMsg;
                            if (msgNode) {
                                msgNode.textContent = '推送失败：' + errMsg;
                                msgNode.classList.add('is-err');
                                msgNode.hidden = false;
                            }
                        }
                    });
                    return;
                }
                const galleryItem = event.target.closest('[data-gallery-index]');
                if (galleryItem) {
                    event.preventDefault();
                    const idx = Number(galleryItem.getAttribute('data-gallery-index'));
                    if (Number.isFinite(idx)) openLightbox(idx);
                }
            });
            document.addEventListener('keydown', onThreadKeydown);
            cleanupTasks.push(function () {
                document.removeEventListener('keydown', onThreadKeydown);
                closeLightbox();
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
            return getDateText(node).replace(/^发表于\s*/, '');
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

        function renderTitle(title) {
            const parts = [];
            if (title.code) {
                parts.push('<button type="button" class="sth-tag sth-tag-code sth-tag-copy" data-copy="' + escapeHtml(title.code) + '" title="点击复制番号 ' + escapeHtml(title.code) + '">' + escapeHtml(title.code) + '</button>');
            }
            parts.push(renderMetadataTags(title.tags, 'sth-tag sth-tag-meta'));
            parts.push('<span>' + escapeHtml(title.title) + '</span>');
            return parts.join('');
        }

        function renderGallery(images) {
            if (!images.length) return '<div class="sth-empty">未识别到预览图片</div>';
            return '<div class="sth-gallery">' + images.map(function (src, index) {
                return '<a class="sth-gallery-item" data-gallery-index="' + index + '" href="' + escapeHtml(src) + '" target="_blank" rel="noreferrer" title="点击灯箱放大预览"><img src="' + escapeHtml(src) + '" loading="lazy"></a>';
            }).join('') + '</div>';
        }

        function renderDownloads(links, showXunlei) {
            if (!links.length) return '<div class="sth-empty">未识别到磁力或下载链接</div>';
            return '<div class="sth-magnet-list">' + links.map(function (item) {
                const isMagnet = /^magnet:\?/i.test(item);
                const openAttr = isMagnet ? '' : ' target="_blank" rel="noreferrer"';
                const canPush = showXunlei && /^(?:magnet:|https?:\/\/|ed2k:\/\/|thunder:\/\/)/i.test(item);
                const canPushBT = showXunlei && /^magnet:\?/i.test(item);
                const pushBtBtn = canPushBT
                    ? '<button type="button" class="sth-copy sth-push-bt" data-push-bt="' + escapeHtml(item) + '" title="推送到 NAS 独立 jav-qb（直连 + IPv6 + 自动去广告，无迅雷屏蔽）">推送 qB</button>'
                    : '';
                const pushBtn = canPush
                    ? '<button type="button" class="sth-copy sth-push-xunlei" data-push-xunlei="' + escapeHtml(item) + '" title="通过本地媒体库服务校验并推送到迅雷远程下载">推送迅雷</button>'
                    : '';
                return '<div class="sth-magnet">' +
                    '<pre class="sth-magnet-code">' + escapeHtml(item) + '</pre>' +
                    '<div class="sth-magnet-actions">' +
                    pushBtBtn +
                    pushBtn +
                    '<button type="button" class="sth-copy" data-copy="' + escapeHtml(item) + '">复制</button>' +
                    '<a class="sth-copy" href="' + escapeHtml(item) + '"' + openAttr + '>打开</a>' +
                    '</div>' +
                    (canPush ? '<div class="sth-push-msg" hidden></div>' : '') +
                    '</div>';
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
                shell.innerHTML = '<section class="sth-hero"><div class="sth-topbar"><h1 class="sth-brand">' + escapeHtml(getThreadTitle()) + '</h1><div class="sth-nav"><a class="sth-btn" href="' + escapeHtml(getForumListUrl()) + '">返回列表</a><a class="sth-btn" href="' + escapeHtml(getFirstPageHref()) + '">前往帖子第一页</a></div></div></section><section class="sth-panel"><div class="sth-empty">当前页没有楼主一楼内容，请打开帖子第一页查看。</div></section>';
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
                const rawTitle = getThreadTitle();
                const title = formatThreadTitle(rawTitle);
                const images = extractImages(contentNode);
                const magnets = extractMagnets(contentNode);
                const downloadLinks = magnets.length ? magnets : extractDownloadLinks(contentNode);
                if (!forceRender && !downloadLinks.length) return retryThreadRender((attempt || 0) + 1);
                const postDate = getPostDate(post);
                const summaryLines = extractPostSummaryLines(contentNode, rawTitle);
                currentImages = images.slice();
                const threadId = extractThreadId(location.href);
                if (threadId) markThreadsVisited(threadId);
                debugLog('thread render start', { title: title, imageCount: images.length, magnetCount: magnets.length, downloadCount: downloadLinks.length, url: location.href });
                const copyAllButton = downloadLinks.length > 1
                    ? '<button type="button" class="sth-copy" data-copy="' + escapeHtml(downloadLinks.join('\n')) + '">复制全部 (' + downloadLinks.length + ')</button>'
                    : '';
                const infoPanel = summaryLines.length
                    ? '<section class="sth-panel"><div class="sth-panel-head"><h3 class="sth-section-title">帖子简介</h3></div><ul class="sth-info-list">' +
                        summaryLines.map(function (line) { return '<li>' + escapeHtml(line) + '</li>'; }).join('') +
                        '</ul></section>'
                    : '';
                const metaParts = [];
                if (postDate) metaParts.push('发布时间：' + postDate);
                if (images.length) metaParts.push('预览图 ' + images.length + ' 张（点击可放大）');
                if (title.code) metaParts.push('点击番号可一键复制');
                const localLibConfig = readLocalLibConfig();
                const hasLocalLib = !!(localLibConfig.enabled && localLibConfig.url);
                const navLocalBtn = hasLocalLib
                    ? ''
                    : '<button type="button" class="sth-btn" data-thread-local-config="1" title="配置本地媒体库后可查看入库状态与一键推送迅雷">连接本地库</button>';
                currentThreadContext = { code: title.code || '', originalTitle: title.originalTitle || rawTitle, refreshLocal: null };
                shell.innerHTML = [
                    '<section class="sth-hero"><div class="sth-topbar"><h1 class="sth-brand" title="' + escapeHtml(title.originalTitle) + '">' + renderTitle(title) + '</h1><div class="sth-nav">' + navLocalBtn + '<a class="sth-btn" href="' + escapeHtml(getForumListUrl()) + '">返回列表</a></div></div>' +
                    (metaParts.length ? '<div class="sth-thread-meta">' + escapeHtml(metaParts.join(' · ')) + '</div>' : '') +
                    '<div id="sth-thread-local" hidden></div>' +
                    '</section>',
                    infoPanel,
                    '<section class="sth-panel"><div class="sth-panel-head"><h3 class="sth-section-title">下载链接</h3>' + copyAllButton + '</div>' + renderDownloads(downloadLinks, hasLocalLib) + '</section>',
                    '<section class="sth-panel"><div class="sth-panel-head"><h3 class="sth-section-title">预览图片</h3></div>' + renderGallery(images) + '</section>'
                ].join('');
                finishRender();
                if (hasLocalLib && title.code) {
                    const localBanner = shell.querySelector('#sth-thread-local');
                    const refreshThreadLocal = function () {
                        lookupLocalLibrary([{ code: title.code, tags: title.tags, title: title.title }], localLibConfig).then(function (resp) {
                            if (appStopped || !localBanner || !resp || !resp.results) return;
                            if (resp.xunleiEnabled === false) {
                                shell.querySelectorAll('[data-push-xunlei]').forEach(function (node) { node.hidden = true; });
                            }
                            if (resp.btEnabled === false) {
                                shell.querySelectorAll('[data-push-bt]').forEach(function (node) { node.hidden = true; });
                            }
                            const match = resp.results[title.code];
                            if (!match) return;
                            const isDownloading = match.badge === '下载中' || match.badge === '待刮削';
                            const isWanted = !isDownloading && match.status === 'missing' && match.catalog && match.catalog.workType === 'solo';
                            const cls = isDownloading
                                ? ' is-downloading'
                                : (match.status === 'owned' ? ' is-owned' : (match.status === 'upgrade' ? ' is-upgrade' : (isWanted ? ' is-wanted' : '')));
                            const catalogMetaLine = match.catalog ? formatCatalogMetaLine(match.catalog) : '';
                            const catalogHtml = catalogMetaLine
                                ? '<div class="sth-local-banner-cat">官方目录：' + escapeHtml(catalogMetaLine) + '</div>'
                                : '';
                            const filesHtml = Array.isArray(match.entries) && match.entries.length
                                ? '<div class="sth-local-banner-files">本地文件：' + match.entries.map(function (entry) {
                                    const bits = [entry.editionLabel || '', entry.resolution || '', formatLocalBytes(entry.sizeBytes)].filter(Boolean);
                                    return escapeHtml((entry.relPath || entry.fileName || '') + (bits.length ? '（' + bits.join(' · ') + '）' : ''));
                                }).join('<br>') + '</div>'
                                : '';
                            const ignoreBtn = match.status === 'missing'
                                ? '<button type="button" class="sth-copy" data-local-ignore="1">标记忽略</button>'
                                : (match.status === 'ignored'
                                    ? '<button type="button" class="sth-copy" data-local-ignore="0">取消忽略</button>'
                                    : '');
                            const officialLink = match.catalog && match.catalog.url
                                ? '<a class="sth-copy" href="' + escapeHtml(match.catalog.url) + '" target="_blank" rel="noreferrer">官网详情</a>'
                                : '';
                            localBanner.className = 'sth-local-banner' + cls;
                            localBanner.innerHTML = '<div><div>' + renderLocalStatusBadge(match) + '<span>' + escapeHtml(match.reason || '') + '</span></div>' + catalogHtml + filesHtml + '</div>' +
                                '<div class="sth-magnet-actions">' + ignoreBtn + officialLink +
                                '<a class="sth-copy" href="' + escapeHtml(localLibConfig.url) + '" target="_blank" rel="noreferrer">打开本地库</a></div>';
                            localBanner.hidden = false;
                            const btn = localBanner.querySelector('[data-local-ignore]');
                            if (btn) {
                                btn.addEventListener('click', function () {
                                    const nextIgnored = btn.getAttribute('data-local-ignore') === '1';
                                    setLocalCodeIgnored(title.code, nextIgnored, localLibConfig).then(function () {
                                        if (!appStopped) refreshThreadLocal();
                                    });
                                });
                            }
                        });
                    };
                    currentThreadContext.refreshLocal = refreshThreadLocal;
                    refreshThreadLocal();
                }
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
                if (settled || appStopped) return false;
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

            enhancementLoad(function () {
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

    // -------------------------------------------------------------------------
    // Forum List Page Helpers & App
    // -------------------------------------------------------------------------

    function shouldHideSourceRow(tbody) {
        const id = tbody.id || '';
        if (id === 'separatorline') return true;
        if (id.indexOf('stickthread_') === 0) return true;
        if (tbody.querySelector('img[src*="ann_icon"]')) return true;
        if (tbody.querySelector('td[colspan], .show-text, .show-text2')) return true;
        const title = tbody.querySelector('th strong.xst');
        return !!title && normalizeText(title.textContent).indexOf('公告:') === 0;
    }

    function inferFilter(typeText) {
        if (typeText === '有码高清') return 'coded';
        if (typeText === '无码高清') return 'uncensored';
        return 'all';
    }

    function getSearchHaystack(item) {
        return normalizeText([
            item.category,
            (item.tags || []).join(' '),
            item.code,
            item.title,
            item.date
        ].join(' ')).toLowerCase();
    }

    function filterItemsBySearchText(items, searchText) {
        const query = normalizeText(searchText).toLowerCase();
        if (!query) return items;
        const tokens = query.split(/\s+/).filter(Boolean);
        if (!tokens.length) return items;
        return items.filter(function (item) {
            const haystack = getSearchHaystack(item);
            for (let i = 0; i < tokens.length; i++) {
                const token = tokens[i];
                if (token.length > 1 && token.charAt(0) === '-') {
                    if (haystack.indexOf(token.slice(1)) !== -1) return false;
                } else if (haystack.indexOf(token) === -1) {
                    return false;
                }
            }
            return true;
        });
    }

    function buildForumSectionHref(section, page, origin) {
        const baseOrigin = origin || getSiteOrigin();
        const pageNum = Number(page) > 1 ? Number(page) : 1;
        if (section === 'all') {
            return baseOrigin + '/forum-103-' + pageNum + '.html';
        }
        const typeId = section === 'coded' ? '480' : '481';
        if (pageNum > 1) {
            return baseOrigin + '/forum.php?mod=forumdisplay&fid=103&filter=typeid&typeid=' + typeId + '&page=' + pageNum;
        }
        return baseOrigin + '/forum.php?mod=forumdisplay&fid=103&filter=typeid&typeid=' + typeId;
    }

    function initForumPage() {
        const TABLE_ID = 'threadlisttableid';
        const APP_ID = 'sth-app';
        const STYLE_ID = 'sth-app-style';
        const SCAN_DELAY = 50;
        const DATE_ACCENTS = ['sth-accent-0', 'sth-accent-1', 'sth-accent-2', 'sth-accent-3', 'sth-accent-4'];

        const state = {
            table: null,
            pageObserver: null,
            tableObserver: null,
            timer: 0,
            searchTimer: 0,
            searchComposing: false,
            activeFilter: 'all',
            searchText: '',
            tagFilters: readTagFilters(),
            listPrefs: readListPrefs(),
            visitedSet: readVisitedThreads(),
            localLib: readLocalLibConfig(),
            localMatches: {},
            localMeta: null,
            localLookupSig: '',
            tagsExpanded: false,
            authorLookupStarted: false,
            renderedItems: [],
            lastRenderedUrl: '',
            lastRenderedSignature: '',
            lastRenderKey: ''
        };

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
                '.sth-topbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px; flex: 1 0 100%; }',
                '.sth-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; flex: 1 0 100%; }',
                '.sth-search { flex: 1 1 240px; min-height: 42px; padding: 0 16px; border-radius: 999px; border: 1px solid rgba(120, 147, 196, 0.18); background: rgba(5, 9, 16, 0.42); color: #edf3ff; font: inherit; outline: none; }',
                '.sth-search::placeholder { color: #7f90ad; }',
                '.sth-search:focus { border-color: rgba(124, 199, 255, 0.46); box-shadow: 0 0 0 3px rgba(124, 199, 255, 0.12); }',
                '.sth-filter { display: inline-flex; align-items: center; gap: 8px; padding: 9px 15px; border-radius: 999px; border: 1px solid rgba(120, 147, 196, 0.18); background: rgba(87, 112, 157, 0.14); color: #e3ecff; font: inherit; font-size: 13px; text-decoration: none; cursor: pointer; transition: transform .15s ease, background .15s ease, border-color .15s ease; }',
                '.sth-filter:hover { transform: translateY(-1px); background: rgba(101, 129, 181, 0.2); }',
                '.sth-filter.is-active { background: linear-gradient(135deg, #7cc7ff 0%, #67e4c0 100%); border-color: transparent; color: #081018; font-weight: 700; box-shadow: 0 10px 24px rgba(103, 228, 192, 0.18); }',
                '.sth-filter.is-subtle-active { border-color: rgba(124, 199, 255, 0.56); background: rgba(124, 199, 255, 0.2); color: #e6f4ff; font-weight: 700; }',
                '.sth-pagination { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }',
                '.sth-page-btn, .sth-page-current { display: inline-flex; align-items: center; justify-content: center; min-height: 38px; padding: 0 14px; border-radius: 999px; font-size: 13px; }',
                '.sth-page-btn { border: 1px solid rgba(120, 147, 196, 0.18); background: rgba(87, 112, 157, 0.14); color: #e3ecff; text-decoration: none; transition: transform .15s ease, background .15s ease; }',
                '.sth-page-btn:hover { transform: translateY(-1px); background: rgba(101, 129, 181, 0.2); }',
                '.sth-page-current { color: #8ea0bf; background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(120, 147, 196, 0.1); }',
                '.sth-list { display: grid; gap: 18px; margin-top: 18px; }',
                '.sth-day-group { display: grid; gap: 14px; }',
                '.sth-day-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 4px 0; }',
                '.sth-day-label { color: #dce7fb; font-size: 14px; font-weight: 700; letter-spacing: 0.04em; }',
                '.sth-day-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }',
                '.sth-day-count { color: #8fa1bf; font-size: 12px; }',
                '.sth-open-day { display: inline-flex; align-items: center; justify-content: center; min-height: 34px; padding: 0 12px; border-radius: 999px; border: 1px solid rgba(120, 147, 196, 0.18); background: rgba(87, 112, 157, 0.14); color: #e3ecff; font: inherit; font-size: 13px; cursor: pointer; transition: transform .15s ease, background .15s ease; }',
                '.sth-open-day:hover { transform: translateY(-1px); background: rgba(101, 129, 181, 0.2); }',
                '.sth-open-day-muted { color: #a7b8d4; background: rgba(255, 255, 255, 0.04); }',
                '.sth-footerbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-top: 18px; }',
                '.sth-shortcut-hint { color: #7f90ad; font-size: 12px; }',
                '.sth-card { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 16px; align-items: start; padding: 18px 20px; border-radius: 22px; border: 1px solid rgba(120, 141, 181, 0.16); background: linear-gradient(180deg, rgba(12, 18, 30, 0.92), rgba(9, 13, 22, 0.78)); box-shadow: 0 16px 40px rgba(0, 0, 0, 0.24); text-decoration: none; transition: transform .16s ease, border-color .16s ease, box-shadow .16s ease, opacity .16s ease; }',
                '.sth-card:hover { transform: translateY(-2px); border-color: rgba(137, 170, 232, 0.32); box-shadow: 0 22px 44px rgba(0, 0, 0, 0.34); }',
                '.sth-card, .sth-card:hover, .sth-card:focus, .sth-card:active { text-decoration: none !important; }',
                '.sth-card.sth-accent-0 { background: linear-gradient(180deg, rgba(18, 31, 48, 0.95), rgba(11, 20, 32, 0.84)); border-color: rgba(124, 199, 255, 0.26); }',
                '.sth-card.sth-accent-1 { background: linear-gradient(180deg, rgba(16, 34, 36, 0.95), rgba(9, 21, 24, 0.84)); border-color: rgba(102, 228, 192, 0.24); }',
                '.sth-card.sth-accent-2 { background: linear-gradient(180deg, rgba(38, 31, 22, 0.95), rgba(22, 18, 13, 0.84)); border-color: rgba(255, 190, 118, 0.24); }',
                '.sth-card.sth-accent-3 { background: linear-gradient(180deg, rgba(30, 22, 40, 0.95), rgba(18, 13, 24, 0.84)); border-color: rgba(199, 146, 255, 0.24); }',
                '.sth-card.sth-accent-4 { background: linear-gradient(180deg, rgba(39, 22, 31, 0.95), rgba(22, 13, 18, 0.84)); border-color: rgba(255, 134, 167, 0.22); }',
                '.sth-card.is-visited { opacity: 0.62; }',
                '.sth-card.is-visited:hover { opacity: 0.92; }',
                '.sth-card-title { color: #f4f8ff; font-size: 17px; line-height: 1.75; word-break: break-word; }',
                '.sth-card:visited .sth-title-text { color: #a8b7ce; }',
                '.sth-card-title .sth-tag { margin-bottom: 6px; }',
                '.sth-card-meta { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; color: #8fa1bf; font-size: 12px; letter-spacing: 0.04em; white-space: nowrap; justify-self: end; align-self: start; padding-top: 4px; }',
                '.sth-card-views { color: #7e96b8; font-size: 11px; }',
                '.sth-tag { display: inline-block; margin-right: 6px; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 800; line-height: 1.5; vertical-align: middle; }',
                '.sth-tag-category { background: #e2e8f0; color: #334155; }',
                '.sth-tag-category-coded { background: #c7f1e2; color: #145540; }',
                '.sth-tag-category-uncensored { background: #e8d8ff; color: #613599; }',
                '.sth-tag-hot { background: #ffd9cf; color: #af2f1e; }',
                '.sth-tag-code { background: #d5ebff; color: #0d4f8d; }',
                '.sth-tag-meta { background: rgba(124, 152, 206, 0.2); color: #d6e4ff; border: 1px solid rgba(137, 170, 232, 0.28); font-weight: 700; padding: 1px 8px; }',
                '.sth-tag-visited { background: rgba(143, 161, 191, 0.22); color: #b7c7df; }',
                '.sth-title-text { vertical-align: middle; }',
                '.sth-empty { padding: 42px 18px; border-radius: 20px; border: 1px dashed rgba(125, 145, 186, 0.22); text-align: center; color: #8ea0bf; background: rgba(10, 14, 23, 0.55); }',
                TAG_BAR_STYLES,
                LOCAL_LIB_STYLES,
                '@media (max-width: 720px) { #' + APP_ID + ' { padding: 18px 12px 30px; } .sth-hero { padding: 18px 16px; border-radius: 22px; } .sth-card { grid-template-columns: 1fr; padding: 16px 14px; border-radius: 18px; } .sth-card-title { font-size: 15px; line-height: 1.7; } .sth-card-meta { flex-direction: row; gap: 10px; justify-self: start; padding-top: 0; text-align: left; } .sth-day-header { align-items: start; } .sth-shortcut-hint { display: none; } }'
            ].join('');
            document.head.appendChild(style);
        }

        function addBlockedKeywordFromRoot(root) {
            const kwInput = root.querySelector('[data-block-kw-input]');
            const value = normalizeText(kwInput ? kwInput.value : '');
            if (!value) return;
            if (kwInput) kwInput.value = '';
            state.tagFilters = saveTagFilters(toggleTagFilterState(state.tagFilters, value, 'add-keyword'));
            renderApp(true);
        }

        function openBatchItems(items) {
            const ids = [];
            for (let i = 0; i < items.length; i++) {
                if (items[i].threadId) ids.push(items[i].threadId);
                if (typeof GM_openInTab === 'function') {
                    GM_openInTab(items[i].href, { active: i === 0, insert: true, setParent: true });
                } else {
                    window.open(items[i].href, '_blank', 'noopener,noreferrer');
                }
            }
            if (ids.length) {
                state.visitedSet = markThreadsVisited(ids);
                renderApp(true);
            }
        }

        function onForumKeydown(event) {
            if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
            if (isEditableTarget(event.target)) return;
            if (event.key === '/') {
                const searchInput = document.querySelector('#' + APP_ID + ' [data-search]');
                if (searchInput) {
                    event.preventDefault();
                    searchInput.focus();
                    searchInput.select();
                }
                return;
            }
            if (event.key === 'ArrowLeft') {
                const prevHref = getPaginationInfo().prevHref;
                if (prevHref) {
                    event.preventDefault();
                    location.href = prevHref;
                }
            } else if (event.key === 'ArrowRight') {
                const nextHref = getPaginationInfo().nextHref;
                if (nextHref) {
                    event.preventDefault();
                    location.href = nextHref;
                }
            }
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
                const cardTag = event.target.closest('[data-card-tag]');
                if (cardTag) {
                    event.preventDefault();
                    event.stopPropagation();
                    const tag = cardTag.getAttribute('data-card-tag') || '';
                    const action = cardTag.getAttribute('data-card-tag-action') || (event.altKey ? 'exclude' : 'include');
                    state.tagFilters = saveTagFilters(toggleTagFilterState(state.tagFilters, tag, action));
                    renderApp(true);
                    return;
                }
                const card = event.target.closest('a.sth-card[data-thread-id]');
                if (card) {
                    const tid = card.getAttribute('data-thread-id');
                    if (tid) {
                        state.visitedSet = markThreadsVisited(tid);
                        card.classList.add('is-visited');
                        if (state.listPrefs.hideVisited) renderApp(true);
                    }
                    return;
                }
                const clearAll = event.target.closest('[data-clear-all-filters]');
                if (clearAll) {
                    state.searchText = '';
                    state.tagFilters = saveTagFilters({ include: [], exclude: [], blockedKeywords: [], mode: 'any' });
                    if (state.listPrefs.hideVisited || state.listPrefs.hideOwned || state.listPrefs.hideNonSolo) {
                        state.listPrefs = saveListPrefs({ sortMode: state.listPrefs.sortMode, hideVisited: false, hideOwned: false, hideNonSolo: false });
                    }
                    renderApp(true);
                    return;
                }
                const prefAction = event.target.closest('[data-list-pref]');
                if (prefAction) {
                    const pref = prefAction.getAttribute('data-list-pref');
                    if (pref === 'sort') {
                        state.listPrefs = saveListPrefs({
                            sortMode: state.listPrefs.sortMode === 'views' ? 'default' : 'views',
                            hideVisited: state.listPrefs.hideVisited,
                            hideOwned: state.listPrefs.hideOwned,
                            hideNonSolo: state.listPrefs.hideNonSolo
                        });
                        renderApp(true);
                    } else if (pref === 'hide-visited') {
                        state.listPrefs = saveListPrefs({
                            sortMode: state.listPrefs.sortMode,
                            hideVisited: !state.listPrefs.hideVisited,
                            hideOwned: state.listPrefs.hideOwned,
                            hideNonSolo: state.listPrefs.hideNonSolo
                        });
                        renderApp(true);
                    } else if (pref === 'hide-owned') {
                        state.listPrefs = saveListPrefs({
                            sortMode: state.listPrefs.sortMode,
                            hideVisited: state.listPrefs.hideVisited,
                            hideOwned: !state.listPrefs.hideOwned,
                            hideNonSolo: state.listPrefs.hideNonSolo
                        });
                        renderApp(true);
                    } else if (pref === 'hide-non-solo') {
                        state.listPrefs = saveListPrefs({
                            sortMode: state.listPrefs.sortMode,
                            hideVisited: state.listPrefs.hideVisited,
                            hideOwned: state.listPrefs.hideOwned,
                            hideNonSolo: !state.listPrefs.hideNonSolo
                        });
                        renderApp(true);
                    } else if (pref === 'local-config') {
                        if (!state.localLib.enabled || !state.localLib.url || (state.localMeta && state.localMeta.error) || event.altKey) {
                            promptLocalLibConfig();
                        } else if (typeof GM_openInTab === 'function') {
                            GM_openInTab(state.localLib.url, { active: true });
                        } else {
                            window.open(state.localLib.url, '_blank', 'noopener,noreferrer');
                        }
                    }
                    return;
                }
                const tagAction = event.target.closest('[data-tag-action]');
                if (tagAction) {
                    const action = tagAction.getAttribute('data-tag-action');
                    if (action === 'expand') {
                        state.tagsExpanded = !state.tagsExpanded;
                        renderApp(true);
                        return;
                    }
                    if (action === 'add-keyword') {
                        addBlockedKeywordFromRoot(root);
                        return;
                    }
                    state.tagFilters = saveTagFilters(toggleTagFilterState(state.tagFilters, tagAction.getAttribute('data-tag') || '', action));
                    renderApp(true);
                    return;
                }
                const openButton = event.target.closest('[data-open-date]');
                if (!openButton) return;
                const date = openButton.getAttribute('data-open-date') || '';
                if (!date) return;
                const unreadOnly = openButton.getAttribute('data-open-mode') === 'unread';
                const items = state.renderedItems.filter(function (item) {
                    if (item.date !== date) return false;
                    if (unreadOnly && item.threadId && state.visitedSet.has(item.threadId)) return false;
                    return true;
                });
                debugLog('open posts for date', { date: date, unreadOnly: unreadOnly, count: items.length, url: location.href });
                openBatchItems(items);
            });
            root.addEventListener('input', function (event) {
                const input = event.target.closest('[data-search]');
                if (!input) return;
                state.searchText = normalizeText(input.value);
                if (state.searchComposing || event.isComposing) return;
                window.clearTimeout(state.searchTimer);
                state.searchTimer = enhancementTimeout(function () {
                    state.searchTimer = 0;
                    renderApp(true);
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
                    renderApp(true);
                }, 100);
            });
            root.addEventListener('keydown', function (event) {
                if (event.key === 'Enter' && event.target.closest('[data-block-kw-input]')) {
                    event.preventDefault();
                    event.stopPropagation();
                    addBlockedKeywordFromRoot(root);
                    return;
                }
                if (!event.target.closest('[data-search]')) return;
                if (event.key !== 'Enter') return;
                event.preventDefault();
                event.stopPropagation();
            });
            document.addEventListener('keydown', onForumKeydown);
            cleanupTasks.push(function () {
                document.removeEventListener('keydown', onForumKeydown);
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

        function getThreadAuthor(tbody) {
            const authorLink = tbody.querySelector('td.by cite a');
            if (!authorLink) return null;
            return {
                name: normalizeText(authorLink.textContent),
                uid: normalizeAuthorUid(authorLink.getAttribute('href')),
                color: extractAuthorColor(authorLink.getAttribute('style'))
            };
        }

        function isHotThread(tbody) {
            return !!tbody.querySelector('img[alt="heatlevel"], img[title^="热度:"]');
        }

        function formatThreadItem(tbody) {
            const titleLink = getThreadTitleLink(tbody);
            if (!titleLink) return null;
            const originalTitle = normalizeText(titleLink.textContent);
            const typeText = getThreadTypeText(tbody);
            const hot = isHotThread(tbody);
            const author = getThreadAuthor(tbody);
            const formatted = formatThreadTitle(originalTitle);
            return {
                href: titleLink.href,
                threadId: extractThreadId(titleLink.href),
                originalTitle: originalTitle,
                filter: inferFilter(typeText),
                category: typeText,
                hot: hot,
                author: author,
                official: isOfficialAuthor(author) || isOfficialBoardHref(location.href),
                date: getThreadDateText(tbody),
                views: getThreadViewCount(tbody),
                code: formatted.code || '',
                tags: formatted.tags,
                title: formatted.title || ''
            };
        }

        function renderTitle(item, isVisited, includeSet) {
            const pieces = [];
            if (item.category) pieces.push('<span class="sth-tag sth-tag-category sth-tag-category-' + escapeHtml(item.filter) + '">' + escapeHtml(item.category) + '</span>');
            if (item.hot) pieces.push('<span class="sth-tag sth-tag-hot">HOT</span>');
            if (item.code) pieces.push('<span class="sth-tag sth-tag-code">' + escapeHtml(item.code) + '</span>');
            if (item.code && state.localMatches[item.code]) pieces.push(renderLocalStatusBadge(state.localMatches[item.code]));
            pieces.push(renderMetadataTags(item.tags, 'sth-tag sth-tag-meta', { interactive: true, includeSet: includeSet }));
            if (isVisited) pieces.push('<span class="sth-tag sth-tag-visited">已读</span>');
            pieces.push('<span class="sth-title-text">' + escapeHtml(item.title) + '</span>');
            return pieces.join('');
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
                return [item.href, item.filter, item.category, item.date, item.views].join('|');
            }).join('||');
        }

        function doesItemsMatchExpectedSection(items, expectedSection) {
            if (!items.length || expectedSection === 'all') return true;
            for (let i = 0; i < items.length; i++) {
                if (items[i].filter !== expectedSection) return false;
            }
            return true;
        }

        function isForumContentReady(items) {
            if (document.readyState !== 'complete') {
                debugLog('forum document not complete yet', { readyState: document.readyState, url: location.href });
                return false;
            }
            if (!state.table || !items.length) return false;
            const expectedPage = getExpectedForumPageNumber();
            const expectedSection = getCurrentSection();
            const domPage = getCurrentPageNumber();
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
            const href = buildForumSectionHref(key, getCurrentPageNumber());
            return '<a class="sth-filter' + activeClass + '" href="' + escapeHtml(href) + '"><span>' + label + '</span></a>';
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
            if (state.listPrefs.sortMode === 'views') {
                for (let i = 0; i < groups.length; i++) {
                    groups[i].items.sort(function (a, b) {
                        return (b.views || 0) - (a.views || 0);
                    });
                }
            }
            return groups;
        }

        function renderDayGroup(group, includeSet) {
            let unreadCount = 0;
            for (let i = 0; i < group.items.length; i++) {
                const tid = group.items[i].threadId;
                if (!tid || !state.visitedSet.has(tid)) unreadCount += 1;
            }
            const openButtons = unreadCount > 0 && unreadCount < group.items.length
                ? '<button type="button" class="sth-open-day" data-open-date="' + escapeHtml(group.date) + '" data-open-mode="unread">打开未读 (' + unreadCount + ')</button>' +
                  '<button type="button" class="sth-open-day sth-open-day-muted" data-open-date="' + escapeHtml(group.date) + '" data-open-mode="all">全部</button>'
                : '<button type="button" class="sth-open-day" data-open-date="' + escapeHtml(group.date) + '" data-open-mode="all">' +
                  (unreadCount === 0 ? '重开当天全部' : '打开当天全部') + '</button>';
            return '<section class="sth-day-group">' +
                '<div class="sth-day-header">' +
                '<div class="sth-day-label">' + escapeHtml(group.date) + '</div>' +
                '<div class="sth-day-actions"><span class="sth-day-count">' + escapeHtml(String(group.items.length)) + ' 帖' +
                (unreadCount < group.items.length ? (' · 未读 ' + unreadCount) : '') +
                '</span>' + openButtons + '</div>' +
                '</div>' +
                group.items.map(function (item) {
                    const isVisited = !!item.threadId && state.visitedSet.has(item.threadId);
                    const viewsLabel = formatViewCount(item.views);
                    return '<a class="sth-card ' + escapeHtml(item.accentClass || '') + (isVisited ? ' is-visited' : '') + '"' +
                        (item.threadId ? ' data-thread-id="' + escapeHtml(item.threadId) + '"' : '') +
                        ' title="' + escapeHtml(item.originalTitle) + '" href="' + escapeHtml(item.href) + '" target="_blank" rel="noreferrer">' +
                        '<div class="sth-card-title">' + renderTitle(item, isVisited, includeSet) + '</div>' +
                        '<div class="sth-card-meta"><span>' + escapeHtml(item.date || '') + '</span>' +
                        (viewsLabel ? '<span class="sth-card-views">' + escapeHtml(viewsLabel) + '</span>' : '') +
                        '</div></a>';
                }).join('') +
                '</section>';
        }

        function buildRenderKey(rawSignature, items) {
            const visitedFlags = items.map(function (item) {
                return item.threadId && state.visitedSet.has(item.threadId) ? '1' : '0';
            }).join('');
            return JSON.stringify([
                location.href,
                state.activeFilter,
                rawSignature,
                state.searchText,
                state.tagFilters,
                state.listPrefs,
                state.tagsExpanded,
                visitedFlags,
                state.localLookupSig,
                Object.keys(state.localMatches).length
            ]);
        }

        function ensureLocalLookup(rawSignature, officialItems) {
            if (!state.localLib.enabled || !state.localLib.url) return;
            if (rawSignature === state.localLookupSig) return;
            state.localLookupSig = rawSignature;
            const queryItems = officialItems.filter(function (item) { return !!item.code; });
            if (!queryItems.length) return;
            lookupLocalLibrary(queryItems, state.localLib).then(function (resp) {
                if (appStopped || state.localLookupSig !== rawSignature) return;
                if (resp && resp.results) {
                    state.localMatches = resp.results;
                    state.localMeta = { totalVideos: resp.totalVideos || 0, totalCodes: resp.totalCodes || 0 };
                } else {
                    state.localMeta = { error: true };
                }
                renderApp(true);
            });
        }

        function renderApp(force) {
            if (appStopped) return;
            try {
                const root = ensureAppRoot();
                if (!root) return;
                const shell = root.querySelector('.sth-shell');
                if (!shell) return;
                state.activeFilter = getCurrentSection();

                const rawItems = collectItems();
                if (!isForumContentReady(rawItems)) {
                    scheduleRender();
                    return;
                }

                const rawSignature = getItemsSignature(rawItems);
                const renderKey = buildRenderKey(rawSignature, rawItems);
                if (!force && renderKey === state.lastRenderKey && document.documentElement.classList.contains('sth-ready')) {
                    return;
                }

                const items = applyDateAccents(rawItems);
                const allOfficialItems = items.filter(function (item) { return item.official === true; });
                ensureLocalLookup(rawSignature, allOfficialItems);
                const privateCount = items.length - allOfficialItems.length;
                let vrCount = 0;
                const officialItems = allOfficialItems.filter(function (item) {
                    const match = item.code ? state.localMatches[item.code] : null;
                    if (isVrPost(item, match)) {
                        vrCount += 1;
                        return false;
                    }
                    return true;
                });
                const localEnabled = state.localLib.enabled && !!state.localLib.url;
                let hiddenOwnedCount = 0;
                let hiddenNonSoloCount = 0;
                const tagFilteredItems = officialItems.filter(function (item) {
                    if (state.listPrefs.hideVisited && item.threadId && state.visitedSet.has(item.threadId)) return false;
                    const match = item.code ? state.localMatches[item.code] : null;
                    if (localEnabled && shouldHideByLocalStatus(match, state.listPrefs.hideOwned, false)) {
                        hiddenOwnedCount += 1;
                        return false;
                    }
                    if (localEnabled && shouldHideByLocalStatus(match, false, state.listPrefs.hideNonSolo)) {
                        hiddenNonSoloCount += 1;
                        return false;
                    }
                    return matchesTagFilters(item.tags, state.tagFilters, item.originalTitle);
                });
                const visibleItems = filterItemsBySearchText(tagFilteredItems, state.searchText);
                const groups = groupItemsByDate(visibleItems);
                const includeSet = new Set(state.tagFilters.include.map(normalizeTagKey));
                const tagBarHtml = renderTagFilterBar(officialItems.map(function (item) { return item.tags; }), state.tagFilters, {
                    expanded: state.tagsExpanded,
                    visibleCount: visibleItems.length,
                    totalCount: officialItems.length,
                    keywordItems: officialItems,
                    alwaysShowKeywordInput: true
                });
                const hasLocalFilter = !!normalizeText(state.searchText) || hasActiveTagFilters(state.tagFilters) || state.listPrefs.hideVisited || (localEnabled && (state.listPrefs.hideOwned || state.listPrefs.hideNonSolo));
                const blockedHintParts = [
                    privateCount ? (privateCount + ' 条私人发布') : '',
                    vrCount ? (vrCount + ' 条 VR') : ''
                ].filter(Boolean);
                const emptyMessage = officialItems.length
                    ? '当前筛选下没有匹配的帖子' + (blockedHintParts.length ? '（另有 ' + blockedHintParts.join('、') + '已屏蔽）' : '')
                    : (blockedHintParts.length ? '本页帖子已全部屏蔽（' + blockedHintParts.join('、') + '）' : '当前筛选下没有匹配的帖子');
                const emptyHtml = '<div class="sth-empty">' + emptyMessage +
                    (hasLocalFilter ? '<div class="sth-empty-actions"><button type="button" class="sth-tag-action sth-tag-clear" data-clear-all-filters="1">清空全部筛选</button></div>' : '') +
                    '</div>';
                state.renderedItems = visibleItems.slice();
                state.lastRenderedUrl = location.href;
                state.lastRenderedSignature = rawSignature;
                state.lastRenderKey = renderKey;
                debugLog('forum render start', { itemCount: visibleItems.length, totalCount: items.length, filter: state.activeFilter, url: location.href });
                const searchDraft = captureInputDraft(shell, '[data-search]');
                const kwDraft = captureInputDraft(shell, '[data-block-kw-input]');
                const sortLabel = state.listPrefs.sortMode === 'views' ? '排序：按热度' : '排序：按原序';
                const localStatusButton = !localEnabled
                    ? '<button type="button" class="sth-filter" data-list-pref="local-config" title="配置本地 jav-library 服务地址以启用实时查重与追更目录联动">连接本地库</button>'
                    : (state.localMeta && state.localMeta.error
                        ? '<button type="button" class="sth-filter sth-local-btn-err" data-list-pref="local-config" title="无法连接 ' + escapeHtml(state.localLib.url) + '，点击修改地址或检查 Tampermonkey 跨域允许">本地库未连接</button>'
                        : '<button type="button" class="sth-filter' + (state.localMeta ? ' sth-local-btn-ok' : '') + '" data-list-pref="local-config" title="已连接 ' + escapeHtml(state.localLib.url) + ' · 点击打开管理面板，Alt+点击修改配置">' +
                            (state.localMeta ? ('本地库 (' + state.localMeta.totalVideos + ')') : '本地库连接中') + '</button>');
                const hideOwnedButton = localStatusButton + (localEnabled
                    ? '<button type="button" class="sth-filter' + (state.listPrefs.hideOwned ? ' is-subtle-active' : '') + '" data-list-pref="hide-owned" aria-pressed="' + (state.listPrefs.hideOwned ? 'true' : 'false') + '">隐藏已入库</button>' +
                      '<button type="button" class="sth-filter' + (state.listPrefs.hideNonSolo ? ' is-subtle-active' : '') + '" data-list-pref="hide-non-solo" aria-pressed="' + (state.listPrefs.hideNonSolo ? 'true' : 'false') + '">隐藏合集</button>'
                    : '');
                const localFooterHtml = localEnabled
                    ? (state.localMeta && state.localMeta.error
                        ? ' · 本地库未连接'
                        : ' · <a class="sth-local-link" href="' + escapeHtml(state.localLib.url) + '" target="_blank" rel="noreferrer">本地库' +
                            (state.localMeta ? ' (' + state.localMeta.totalVideos + ' 部)' : '连接中') + '</a>' +
                            (hiddenOwnedCount ? ' · 已隐藏 ' + hiddenOwnedCount + ' 条已入库' : '') +
                            (hiddenNonSoloCount ? ' · 已隐藏 ' + hiddenNonSoloCount + ' 条合集' : ''))
                    : '';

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
                    '<button type="button" class="sth-filter" data-list-pref="sort" title="切换同日内排序方式">' + sortLabel + '</button>',
                    '<button type="button" class="sth-filter' + (state.listPrefs.hideVisited ? ' is-subtle-active' : '') + '" data-list-pref="hide-visited" aria-pressed="' + (state.listPrefs.hideVisited ? 'true' : 'false') + '">隐藏已读</button>',
                    hideOwnedButton,
                    '<input class="sth-search" data-search="1" type="search" autocomplete="off" value="' + escapeHtml(state.searchText) + '" aria-label="本页筛选" placeholder="本页筛选：番号、标题、标签（-词排除，按 / 聚焦）">',
                    '</div>',
                    tagBarHtml,
                    '</section>',
                    '<section class="sth-list">',
                    visibleItems.length ? groups.map(function (group) { return renderDayGroup(group, includeSet); }).join('') : emptyHtml,
                    '</section>',
                    '<div class="sth-footerbar">',
                    '<span class="sth-shortcut-hint">快捷键：← / → 翻页 · / 本页筛选' +
                    (privateCount ? ' · 已屏蔽 ' + privateCount + ' 条私人发布' : '') +
                    (vrCount ? ' · 已屏蔽 ' + vrCount + ' 条 VR' : '') + localFooterHtml + '</span>',
                    renderPagination(),
                    '</div>'
                ].join('');

                document.documentElement.classList.remove('sth-loading');
                document.documentElement.classList.add('sth-ready');
                if (searchDraft && searchDraft.focused) {
                    const searchInput = shell.querySelector('[data-search]');
                    if (searchInput && typeof searchInput.focus === 'function') {
                        searchInput.focus();
                        if (typeof searchInput.setSelectionRange === 'function') {
                            const len = searchInput.value.length;
                            searchInput.setSelectionRange(Math.min(searchDraft.start, len), Math.min(searchDraft.end, len));
                        }
                    }
                }
                restoreInputDraft(shell, '[data-block-kw-input]', kwDraft);
                if (!state.authorLookupStarted && typeof fetch === 'function' && !isOfficialBoardHref(location.href)) {
                    state.authorLookupStarted = true;
                    resolveAuthorRoles(rawItems.map(function (item) { return item.author; }), function () {
                        if (!appStopped) renderApp(true);
                    });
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
                renderApp(false);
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

        cleanupTasks.push(function () {
            window.clearTimeout(state.timer);
            window.clearTimeout(state.searchTimer);
            if (state.tableObserver) state.tableObserver.disconnect();
            if (state.pageObserver) state.pageObserver.disconnect();
        });
        watchStoredKey(TAG_FILTER_KEY, function () {
            state.tagFilters = readTagFilters();
            renderApp(true);
        });
        watchStoredKey(LIST_PREFS_KEY, function () {
            state.listPrefs = readListPrefs();
            renderApp(true);
        });
        watchStoredKey(VISITED_THREADS_KEY, function () {
            state.visitedSet = readVisitedThreads();
            renderApp(true);
        });
        debugLog('forum bootstrap', { url: location.href });
        document.documentElement.classList.add('sth-loading');
        state.activeFilter = getCurrentSection();
        ensureStyles();
        ensureAppRoot();
        enhancementLoad(function () { renderApp(false); }, { once: true });
        enhancementTimeout(function () {
            if (!document.documentElement.classList.contains('sth-ready')) {
                debugLog('forum final safety timeout', { url: location.href });
                revealOriginalPage('sth-loading', 'sth-ready', APP_ID);
            }
        }, 12000);
        if (typeof fetch === 'function' && !isOfficialBoardHref(location.href)) {
            ensureOfficialAccountsFresh().then(function (result) {
                if (result && result.changed && !appStopped) renderApp(true);
            });
        }
        if (connectTable()) return;
        state.pageObserver = new MutationObserver(function () {
            connectTable();
        });
        state.pageObserver.observe(document.documentElement, {
            childList: true,
            subtree: true
        });
    }

    // -------------------------------------------------------------------------
    // Main Entrypoint & Optional Test Hook
    // -------------------------------------------------------------------------

    function startMainApp(localToggle) {
        installUiToggle();
        if (!UI_ENABLED) return;
        installDebugBadge();
        watchAgeGate(localToggle === true);
        if (isAgeGatePage()) return;
        if (!isHomePage) clearAgeGateTargetIfMatched();
        installSearchCooldown();
        if (location.pathname === '/search.php') {
            const searchUrl = new URL(location.href);
            if ((searchUrl.searchParams.get('mod') || 'forum') === 'forum' && searchUrl.searchParams.get('adv') !== 'yes') {
                handlePendingSearchQuery();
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
        if (isThreadPage) {
            initThreadPage();
        } else if (isForumPage) {
            initForumPage();
        }
    }

    if (typeof __STH_TEST_EXPORTS__ !== 'undefined' && __STH_TEST_EXPORTS__ && typeof __STH_TEST_EXPORTS__ === 'object') {
        Object.assign(__STH_TEST_EXPORTS__, {
            normalizeText: normalizeText,
            escapeHtml: escapeHtml,
            extractThreadId: extractThreadId,
            extractForumId: extractForumId,
            isSubtitleForumHref: isSubtitleForumHref,
            isOfficialBoardId: isOfficialBoardId,
            isOfficialBoardHref: isOfficialBoardHref,
            isVrText: isVrText,
            isVrCode: isVrCode,
            isVrPost: isVrPost,
            classifySearchRelease: classifySearchRelease,
            compareSearchCandidates: compareSearchCandidates,
            computeSearchRecommendations: computeSearchRecommendations,
            formatViewCount: formatViewCount,
            formatThreadTitle: formatThreadTitle,
            renderMetadataTags: renderMetadataTags,
            captureInputDraft: captureInputDraft,
            restoreInputDraft: restoreInputDraft,
            parseBlockedKeywordInput: parseBlockedKeywordInput,
            countBlockedKeywordHits: countBlockedKeywordHits,
            buildSearchEffectiveTagFilters: buildSearchEffectiveTagFilters,
            applySearchTagFilterAction: applySearchTagFilterAction,
            normalizeAuthorUid: normalizeAuthorUid,
            extractAuthorColor: extractAuthorColor,
            parseOfficialAccounts: parseOfficialAccounts,
            parseModeratorsFromForumHtml: parseModeratorsFromForumHtml,
            parseUserGroupsFromProfileHtml: parseUserGroupsFromProfileHtml,
            isStaffGroup: isStaffGroup,
            isStaffProfileHtml: isStaffProfileHtml,
            isSiteChallengeHtml: isSiteChallengeHtml,
            parseAuthorRoleFromProfileHtml: parseAuthorRoleFromProfileHtml,
            isOfficialAuthor: isOfficialAuthor,
            isOfficialEntry: isOfficialEntry,
            getSearchRowAuthor: getSearchRowAuthor,
            isAgeGatePage: isAgeGatePage,
            saveAgeGateTarget: saveAgeGateTarget,
            consumeAgeGateTarget: consumeAgeGateTarget,
            clearAgeGateTargetIfMatched: clearAgeGateTargetIfMatched,
            clickAgeGateEntry: clickAgeGateEntry,
            watchAgeGate: watchAgeGate,
            stopAgeGateWatch: function () { if (stopAgeGateWatch) stopAgeGateWatch(); },
            normalizeTagFilterState: normalizeTagFilterState,
            readTagFilters: readTagFilters,
            saveTagFilters: saveTagFilters,
            toggleTagFilterState: toggleTagFilterState,
            hasActiveTagFilters: hasActiveTagFilters,
            matchesTagFilters: matchesTagFilters,
            collectTagSummary: collectTagSummary,
            renderTagFilterBar: renderTagFilterBar,
            readVisitedThreads: readVisitedThreads,
            markThreadsVisited: markThreadsVisited,
            readListPrefs: readListPrefs,
            saveListPrefs: saveListPrefs,
            normalizeLocalLibConfig: normalizeLocalLibConfig,
            readLocalLibConfig: readLocalLibConfig,
            saveLocalLibConfig: saveLocalLibConfig,
            extractPendingSearchQuery: extractPendingSearchQuery,
            handlePendingSearchQuery: handlePendingSearchQuery,
            formatLocalBytes: formatLocalBytes,
            formatCatalogMetaLine: formatCatalogMetaLine,
            formatLocalLibTooltip: formatLocalLibTooltip,
            renderLocalStatusBadge: renderLocalStatusBadge,
            renderMatchedCatalogPanel: renderMatchedCatalogPanel,
            shouldHideByLocalStatus: shouldHideByLocalStatus,
            localLibRequestDetailed: localLibRequestDetailed,
            pushMagnetToXunlei: pushMagnetToXunlei,
            pushMagnetToBT: pushMagnetToBT,
            mountSiteSearch: mountSiteSearch,
            isSearchRestrictedTime: isSearchRestrictedTime,
            installSearchCooldown: installSearchCooldown,
            extractMagnetInfoHash: extractMagnetInfoHash,
            extractMagnets: extractMagnets,
            extractDownloadLinks: extractDownloadLinks,
            extractPostSummaryLines: extractPostSummaryLines,
            shouldHideSourceRow: shouldHideSourceRow,
            inferFilter: inferFilter,
            filterItemsBySearchText: filterItemsBySearchText,
            buildForumSectionHref: buildForumSectionHref,
            cleanupTasks: cleanupTasks
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', startMainApp, { once: true });
    } else {
        startMainApp();
    }
})();
