const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../Sehuatang UI.user.js'), 'utf8');

function fixture(href, preferences = {}, extra = {}) {
    const nodes = new Map();
    const classes = new Set();
    const timers = [];
    const intervals = [];
    const observers = [];
    const docEvents = {};
    const winEvents = {};
    const gmListeners = new Map();
    let gmListenerSeq = 0;
    const localMap = extra.localStorage || new Map();
    const sessionMap = extra.sessionStorage || new Map();

    const mount = {
        appendChild(node) {
            if (node.id) nodes.set(node.id, node);
            return node;
        }
    };
    const document = {
        readyState: 'complete',
        title: 'Example',
        addEventListener(name, fn) { docEvents[name] = fn; },
        removeEventListener(name, fn) { if (docEvents[name] === fn) delete docEvents[name]; },
        body: { ...mount, textContent: extra.bodyText || '' },
        head: mount,
        documentElement: {
            ...mount,
            textContent: extra.bodyText || '',
            classList: {
                add(...names) { names.forEach(n => classes.add(n)); },
                remove(...names) { names.forEach(n => classes.delete(n)); },
                contains(name) { return classes.has(name); }
            }
        },
        getElementById(id) { return nodes.get(id) || (extra.getElementById ? extra.getElementById(id) : null); },
        querySelector(selector) { return extra.querySelector ? extra.querySelector(selector) : null; },
        createElement(tag) {
            return {
                tagName: String(tag || 'DIV').toUpperCase(),
                id: '',
                style: {},
                handlers: {},
                attributes: {},
                addEventListener(name, callback) { this.handlers[name] = callback; },
                removeEventListener(name) { delete this.handlers[name]; },
                setAttribute(name, value) { this.attributes[name] = value; },
                getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; },
                removeAttribute(name) { delete this.attributes[name]; },
                querySelector() { return {}; },
                remove() { nodes.delete(this.id); }
            };
        }
    };
    const parsedUrl = new URL(href);
    const window = {
        location: {
            href,
            origin: parsedUrl.origin,
            hostname: parsedUrl.hostname,
            pathname: parsedUrl.pathname,
            search: parsedUrl.search,
            hash: parsedUrl.hash,
            reload() { window.reloaded = true; },
            replace(next) { window.replacedHref = next; }
        },
        localStorage: {
            getItem: key => localMap.has(key) ? localMap.get(key) : null,
            setItem: (key, value) => localMap.set(key, String(value)),
            removeItem: key => localMap.delete(key)
        },
        sessionStorage: {
            getItem: key => sessionMap.has(key) ? sessionMap.get(key) : null,
            setItem: (key, value) => sessionMap.set(key, String(value)),
            removeItem: key => sessionMap.delete(key)
        },
        addEventListener(name, fn) { winEvents[name] = fn; },
        removeEventListener(name, fn) { if (winEvents[name] === fn) delete winEvents[name]; },
        setTimeout(fn, delay) { timers.push({ fn, delay }); return timers.length; },
        clearTimeout(id) { if (timers[id - 1]) timers[id - 1].cancelled = true; },
        setInterval(fn, delay) { intervals.push({ fn, delay }); return intervals.length; },
        clearInterval(id) { if (intervals[id - 1]) intervals[id - 1].cancelled = true; }
    };
    const exportsObj = {};
    const sandbox = {
        document,
        window,
        location: window.location,
        URL,
        console,
        Date: extra.Date || Date,
        __STH_TEST_EXPORTS__: exportsObj,
        GM_getValue: (key, fallback) => key in preferences ? preferences[key] : fallback,
        GM_setValue: (key, value) => { preferences[key] = value; },
        GM_addValueChangeListener: (key, cb) => {
            const id = ++gmListenerSeq;
            gmListeners.set(id, { key, cb });
            return id;
        },
        GM_removeValueChangeListener: id => { gmListeners.delete(id); },
        ...(extra.GM_xmlhttpRequest ? { GM_xmlhttpRequest: extra.GM_xmlhttpRequest } : {}),
        MutationObserver: class {
            constructor() { observers.push(this); }
            observe() {}
            disconnect() { this.disconnected = true; }
        }
    };
    vm.runInNewContext(source, sandbox);
    return { nodes, classes, timers, intervals, observers, window, document, docEvents, winEvents, gmListeners, localMap, sessionMap, exports: exportsObj };
}

test('forum timeout restores source styles and disconnects observers', () => {
    const f = fixture('https://sehuatang.org/forum-103-1.html');
    assert.ok(f.nodes.has('sth-app-style'));
    assert.equal(f.nodes.has('sth-debug-badge'), false, 'debug badge stays hidden when debug is off');
    f.timers.find(t => t.delay === 12000).fn();
    assert.equal(f.nodes.has('sth-app-style'), false);
    assert.equal(f.nodes.has('sth-app'), false);
    assert.equal(f.classes.size, 0);
    assert.ok(f.observers.every(o => o.disconnected));
});

test('debug badge renders only when debug preference is enabled', () => {
    const f = fixture('https://sehuatang.org/forum-103-1.html', { 'debug-enabled': true });
    assert.equal(f.nodes.has('sth-debug-badge'), true);
});

test('query URL with omitted page is first page and falls back on timeout', () => {
    const f = fixture('https://sehuatang.org/forum.php?mod=viewthread&tid=123#post_1');
    f.timers.find(t => t.delay === 20000).fn();
    assert.equal(f.nodes.has('sth-thread-style'), false);
    assert.equal(f.classes.size, 0);
    assert.ok(f.observers.every(o => o.disconnected));
});

test('HTML first page with query and hash falls back on timeout', () => {
    const f = fixture('https://sehuatang.org/thread-123-1-2.html?extra=page#post_1');
    f.timers.find(t => t.delay === 20000).fn();
    assert.equal(f.nodes.has('sth-thread-app'), false);
});

test('second page offers navigation without polling replies as first post', () => {
    for (const href of [
        'https://sehuatang.org/thread-123-2-1.html',
        'https://sehuatang.org/forum.php?mod=viewthread&tid=123&page=2'
    ]) {
        const f = fixture(href);
        assert.ok(f.classes.has('sth-thread-ready'));
        assert.equal(f.observers.length, 0);
        assert.equal(f.timers.some(t => t.delay === 20000), false);
    }
});

test('native search keeps its form and restores original nodes on fallback', () => {
    const domNodes = new Map();
    function element(id = '') {
        const node = {
            id, children: [], parentNode: null, style: {}, attributes: {},
            addEventListener() {}, removeEventListener() {},
            setAttribute(name, value) { this.attributes[name] = value; },
            get nextSibling() {
                return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null;
            },
            get firstChild() { return this.children[0] || null; },
            contains(other) { return this === other || this.children.some(n => n.contains(other)); },
            appendChild(child) { return this.insertBefore(child, null); },
            insertBefore(child, next) {
                if (child.parentNode) {
                    const siblings = child.parentNode.children;
                    siblings.splice(siblings.indexOf(child), 1);
                }
                child.parentNode = this;
                this.children.splice(next ? this.children.indexOf(next) : this.children.length, 0, child);
                if (child.id) domNodes.set(child.id, child);
                return child;
            },
            querySelector() { return this.children.find(n => n.attributes['data-site-search']) || null; }
        };
        if (id) domNodes.set(id, node);
        return node;
    }
    const header = element('header');
    const body = element('body');
    const bar = element('scbar');
    const form = element('scbar_form');
    const input = element('scbar_txt');
    input.value = 'example query';
    const mod = { value: 'user' };
    const fid = { value: '103' };
    form.querySelector = selector => selector === 'input[name="mod"]' ? mod : selector === 'input[name="srhfid"]' ? fid : null;
    form.method = 'post';
    form.target = '_blank';
    form.onsubmit = () => {};
    const submitHandler = form.onsubmit;
    form.appendChild(input);
    bar.appendChild(form);
    header.appendChild(bar);
    const afterBar = element('after-bar');
    header.appendChild(afterBar);
    const menu = element('scbar_type_menu');
    body.appendChild(menu);
    const root = element('sth-app');
    const shell = element('shell');
    root.appendChild(shell);

    const f = fixture('https://sehuatang.org/', {}, { getElementById: id => domNodes.get(id) || null });
    f.document.createElement = () => element();
    f.exports.cleanupTasks.length = 0;
    f.exports.mountSiteSearch(root);
    assert.equal(mod.value, 'forum');
    assert.equal(fid.value, '0');
    const panel = root.firstChild;
    assert.equal(panel.children[1], bar);
    assert.equal(bar.children[0], form);
    assert.equal(form.onsubmit, submitHandler);
    assert.equal(form.method, 'post');
    assert.equal(form.target, '_blank');
    assert.equal(input.value, 'example query');
    assert.equal(menu.parentNode, panel);
    f.exports.mountSiteSearch(root);
    assert.equal(root.children.length, 2, 'repeated rendering must not duplicate search');
    assert.equal(f.exports.cleanupTasks.length, 2);
    f.exports.cleanupTasks.forEach(cleanup => cleanup());
    assert.equal(mod.value, 'user');
    assert.equal(fid.value, '103');
    assert.equal(bar.parentNode, header);
    assert.equal(bar.nextSibling, afterBar);
    assert.equal(menu.parentNode, body);
    assert.equal(menu.style.display, 'none');
});

function cooldownFixture(now, saved = new Map(), message = '') {
    let currentNow = now;
    class Clock extends Date { static now() { return currentNow; } }
    const input = { value: 'example' };
    const label = { textContent: '搜索' };
    const form = { querySelector: () => input, contains: node => node === input };
    const button = {
        disabled: false,
        closest: () => form,
        querySelector: () => label,
        setAttribute() {},
        removeAttribute() {}
    };
    const f = fixture('https://sehuatang.org/', {}, {
        Date: Clock,
        localStorage: saved,
        bodyText: message,
        getElementById: id => id === 'scbar_btn' ? button : null
    });
    function event(target, key) {
        return {
            target, key, prevented: false,
            preventDefault() { this.prevented = true; },
            stopImmediatePropagation() {}
        };
    }
    return {
        exports: f.exports,
        button,
        label,
        form,
        input,
        callbacks: f.docEvents,
        timers: f.timers,
        event,
        advance: ms => {
            currentNow += ms;
            f.intervals.forEach(item => { if (!item.cancelled) item.fn(); });
        }
    };
}

test('Beijing restriction boundaries do not depend on local timezone', () => {
    const { exports } = cooldownFixture(Date.parse('2026-09-08T12:59:00Z'));
    for (const [iso, expected] of [
        ['2026-09-08T12:59:59Z', false], // Beijing 20:59
        ['2026-09-08T13:00:00Z', true],  // Beijing 21:00, Los Angeles 06:00 PDT
        ['2026-09-08T16:00:00Z', true],  // Beijing midnight
        ['2026-09-08T17:29:59Z', true],
        ['2026-09-08T17:30:00Z', false]
    ]) assert.equal(exports.isSearchRestrictedTime(Date.parse(iso)), expected, iso);
});

test('cooldown blocks submit and Enter, survives reload, and unlocks at zero', () => {
    const now = Date.parse('2026-09-08T13:00:00Z');
    const saved = new Map();
    const f = cooldownFixture(now, saved);
    const first = f.event(f.form);
    f.callbacks.submit(first);
    assert.equal(first.prevented, false);
    assert.equal(f.button.disabled, false, 'native submitter must remain enabled during serialization');
    f.timers.filter(t => t.delay === 0).forEach(timer => timer.fn());
    assert.equal(f.button.disabled, true);
    assert.equal(f.label.textContent, '等待 120 秒');
    const again = f.event(f.form);
    f.callbacks.submit(again);
    assert.equal(again.prevented, true);
    const enter = f.event(f.input, 'Enter');
    f.callbacks.keydown(enter);
    assert.equal(enter.prevented, true);
    const unrelated = f.event({}, 'Enter');
    f.callbacks.keydown(unrelated);
    assert.equal(unrelated.prevented, false);
    const reloaded = cooldownFixture(now + 30000, saved);
    assert.equal(reloaded.label.textContent, '等待 90 秒');
    reloaded.advance(90000);
    assert.equal(reloaded.button.disabled, false);
    assert.equal(reloaded.label.textContent, '搜索');
});

test('server warning starts one conservative countdown without resetting on reload', () => {
    const now = Date.parse('2026-09-08T13:00:00Z');
    const saved = new Map();
    const message = '搜索过于频繁，21:00-01:30限制搜索间隔120秒。';
    const f = cooldownFixture(now, saved, message);
    assert.equal(f.label.textContent, '等待 120 秒');
    const reloaded = cooldownFixture(now + 20000, saved, message);
    assert.equal(reloaded.label.textContent, '等待 100 秒');
});

test('page toggle switches in place repeatedly without reload and cleans GM listeners', () => {
    const preferences = {};
    const f = fixture('https://sehuatang.org/forum-103-1.html', preferences);
    const toggle = f.nodes.get('sth-ui-toggle');
    assert.ok(f.gmListeners.size > 0);
    for (let i = 0; i < 3; i++) {
        toggle.handlers.click();
        assert.equal(preferences['sth-ui-enabled'], false);
        assert.equal(f.nodes.has('sth-app'), false);
        assert.equal(f.nodes.has('sth-app-style'), false);
        assert.equal(f.gmListeners.size, 0);
        assert.equal(toggle.textContent, '启用增强');
        assert.equal(f.window.reloaded, undefined);
        toggle.handlers.click();
        assert.equal(preferences['sth-ui-enabled'], true);
        assert.equal(f.nodes.has('sth-app'), true);
        assert.ok(f.gmListeners.size > 0);
        assert.equal(toggle.textContent, '停用增强');
        assert.equal(f.window.reloaded, undefined);
    }
    toggle.handlers.click();
    const disabled = fixture('https://sehuatang.org/forum-103-1.html', preferences);
    assert.equal(disabled.nodes.has('sth-app'), false);
    disabled.nodes.get('sth-ui-toggle').handlers.click();
    assert.equal(disabled.nodes.has('sth-app'), true);
    assert.equal(disabled.window.reloaded, undefined);
});

test('callbacks from a previous activation cannot tear down the new interface', () => {
    const f = fixture('https://sehuatang.org/forum-103-1.html');
    const oldTimeouts = f.timers.slice();
    const toggle = f.nodes.get('sth-ui-toggle');
    toggle.handlers.click();
    toggle.handlers.click();
    oldTimeouts.forEach(timer => timer.fn());
    assert.equal(f.nodes.has('sth-app'), true);
    assert.equal(f.nodes.has('sth-app-style'), true);
    assert.equal(f.window.reloaded, undefined);
});

test('age gate watcher handles new visit confirmation div, legacy link, and idle-tab resume', () => {
    let gate = false;
    let clicks = 0;
    let pageText = '';
    const visitEntry = {
        tagName: 'DIV',
        isConnected: true,
        textContent: '确认访问 / Continue',
        click() { clicks++; }
    };
    const f = fixture('https://sehuatang.org/forum-103-1.html', {}, {
        querySelector: selector => (gate && selector.includes('.enter-btn')) ? visitEntry : null
    });
    assert.equal(clicks, 0);
    gate = true;
    pageText = '您即将访问 / You are about to visit SEHUATANG.ORG 确认访问 / Continue';
    f.document.body.textContent = pageText;
    f.docEvents.visibilitychange();
    f.timers.filter(t => t.delay === 150 && !t.cancelled && !t.fired).forEach(t => { t.fired = true; t.fn(); });
    assert.equal(clicks, 1);
    assert.ok(f.sessionMap.has('sth-age-gate-target'));

    // Same appearance should not click again on poll or pageshow
    f.intervals.forEach(i => { if (!i.cancelled) i.fn(); });
    f.winEvents.pageshow();
    f.timers.filter(t => t.delay === 150 && !t.cancelled && !t.fired).forEach(t => { t.fired = true; t.fn(); });
    assert.equal(clicks, 1);

    // Disappear and reappear triggers one new click
    gate = false;
    f.document.body.textContent = '';
    f.intervals.forEach(i => { if (!i.cancelled) i.fn(); });
    f.exports.clearAgeGateTargetIfMatched();
    assert.equal(f.sessionMap.has('sth-age-gate-target'), false);

    gate = true;
    f.document.body.textContent = '警告 / Warning 满18岁，请点此进入';
    visitEntry.textContent = '满18岁，请点此进入';
    f.intervals.forEach(i => { if (!i.cancelled) i.fn(); });
    const latestTimer = f.timers[f.timers.length - 1];
    assert.equal(latestTimer.delay, 150);
    latestTimer.fn();
    assert.equal(clicks, 2);

    f.exports.stopAgeGateWatch();
    assert.equal(f.docEvents.visibilitychange, undefined);
    assert.equal(f.winEvents.pageshow, undefined);
});

test('conservative title parsing preserves names, descriptions and deduplicated bracket tags', () => {
    const f = fixture('https://sehuatang.org/');
    const cases = [
        ['ABC-123 示例标题 山田花子', 'ABC-123', '示例标题 山田花子'],
        ['ABC-123 示例标题没有分隔', 'ABC-123', '示例标题没有分隔'],
        ['abc_123 [自提征用]示例 山田花子 佐藤美咲', 'ABC-123', '示例 山田花子 佐藤美咲'],
        ['ABC123 [字幕版][4K]示例', 'ABC-123', '示例'],
        ['[中文字幕] ABC-123 示例[修复版]', 'ABC-123', '示例'],
        ['FC2-PPV-1234567 【4K】示例', 'FC2PPV-1234567', '示例'],
        ['fc2 ppv 1234567 示例', 'FC2PPV-1234567', '示例'],
        ['502SEI-009 示例讲座', '502SEI-009', '示例讲座'],
        ['300MAAN-1234 示例', '300MAAN-1234', '示例'],
        ['Studio.26.08.26.Jane.Doe.Sample.Title 示例', '', 'Studio.26.08.26.Jane.Doe.Sample.Title 示例'],
        ['[珍藏版]无番号标题[中文字幕]', '', '无番号标题'],
        ['ABC-123456 示例', '', 'ABC-123456 示例'],
        ['ABC-123X 示例', '', 'ABC-123X 示例'],
        ['合集 ABC-123 DEF-456', '', '合集 ABC-123 DEF-456'],
        ['ABC-123', 'ABC-123', '']
    ];
    for (const [raw, code, title] of cases) {
        const result = f.exports.formatThreadTitle(raw);
        assert.equal(result.code, code, raw);
        assert.equal(result.title, title, raw);
        assert.equal(result.originalTitle, raw, raw);
    }
    const parsed = f.exports.formatThreadTitle('ABC-123 [自提征用][自译征用][4K]示例【中文字幕】[4K]');
    assert.deepEqual(Array.from(parsed.tags), ['4K', '中文字幕']);
    assert.equal(parsed.title, '示例');
    for (const marker of ['[自提征用]', '【自提征用】', '[自译征用]', '【自译征用】']) {
        const stripped = f.exports.formatThreadTitle('ABC-123 ' + marker + ' 示例');
        assert.deepEqual(Array.from(stripped.tags), [], marker);
        assert.equal(stripped.title, '示例', marker);
        assert.equal(stripped.originalTitle, 'ABC-123 ' + marker + ' 示例', marker);
    }
    assert.match(f.exports.renderMetadataTags(['<script>'], 'tag'), /&lt;script&gt;/);
    assert.equal(f.exports.shouldHideSourceRow({ id: 'normalthread_123', querySelector: () => null }), false);
});

test('tag filters support include, exclude, blocked keywords, priority, persistence and bar rendering', () => {
    const preferences = {};
    const f = fixture('https://sehuatang.org/', preferences);
    const api = f.exports;

    let filters = api.readTagFilters();
    assert.deepEqual(Array.from(filters.include), []);
    assert.deepEqual(Array.from(filters.exclude), []);
    assert.deepEqual(Array.from(filters.blockedKeywords), []);
    assert.equal(filters.mode, 'any');

    filters = api.saveTagFilters(api.toggleTagFilterState(filters, 'LTX模型破解', 'exclude'));
    assert.equal(api.matchesTagFilters(['中文字幕', 'LTX模型破解'], filters), false);
    assert.equal(api.matchesTagFilters(['ltx模型破解'], filters), false);
    assert.equal(api.matchesTagFilters(['中文字幕', '4K'], filters), true);
    assert.deepEqual(Array.from(api.readTagFilters().exclude), ['LTX模型破解']);

    // Blocked keywords match substrings across both tags and raw titles
    filters = api.saveTagFilters(api.toggleTagFilterState(filters, 'LTX', 'add-keyword'));
    assert.equal(api.matchesTagFilters(['LTX2.0翻新'], filters, 'ABC-123 [LTX2.0翻新] 标题'), false);
    assert.equal(api.matchesTagFilters(['中文字幕'], filters, 'ABC-123 LTX翻新老片'), false);
    assert.equal(api.matchesTagFilters(['中文字幕'], filters, 'ABC-123 普通新片'), true);
    assert.deepEqual(Array.from(api.readTagFilters().blockedKeywords), ['LTX']);

    filters = api.toggleTagFilterState(filters, '中文字幕', 'include');
    assert.equal(api.matchesTagFilters(['中文字幕', '4K'], filters, '新片'), true);
    assert.equal(api.matchesTagFilters(['4K'], filters, '新片'), false);
    assert.equal(api.matchesTagFilters(['中文字幕', 'LTX模型破解'], filters, '老片'), false, 'exclude overrides include');

    filters = api.toggleTagFilterState(filters, '4K', 'include');
    assert.equal(api.matchesTagFilters(['4K'], filters, '新片'), true, 'any mode matches either included tag');
    filters = api.toggleTagFilterState(filters, '', 'mode');
    assert.equal(filters.mode, 'all');
    assert.equal(api.matchesTagFilters(['4K'], filters, '新片'), false, 'all mode requires every included tag');
    assert.equal(api.matchesTagFilters(['中文字幕', '4K'], filters, '新片'), true);

    filters = api.toggleTagFilterState(filters, 'LTX', 'remove-keyword');
    assert.deepEqual(Array.from(filters.blockedKeywords), []);

    const summary = api.collectTagSummary([['4K', '4K'], ['无码破解']], filters);
    assert.equal(summary.find(entry => entry.label === '4K').count, 1);
    assert.equal(summary.find(entry => entry.label === 'LTX模型破解').count, 0, 'persisted excluded tag stays visible with count 0');

    const html = api.renderTagFilterBar([['<script>'], ['LTX模型破解']], filters, { visibleCount: 0, totalCount: 2 });
    assert.match(html, /&lt;script&gt;/);
    assert.match(html, /data-tag-action="clear"/);
    assert.match(html, /data-block-kw-input="1"/);

    const manyTagLists = Array.from({ length: 18 }, (_, i) => ['Tag' + i]);
    const collapsed = api.renderTagFilterBar(manyTagLists, filters, { expanded: false, visibleCount: 1, totalCount: 18 });
    assert.match(collapsed, /展开其余/);
    assert.match(collapsed, /LTX模型破解/);

    filters = api.toggleTagFilterState(filters, '', 'clear');
    assert.equal(api.hasActiveTagFilters(filters), false);
});

test('local page search supports -keyword exclusion alongside positive keywords', () => {
    const f = fixture('https://sehuatang.org/');
    const items = [
        { category: '有码高清', tags: ['中文字幕', 'LTX模型破解'], code: 'ABC-123', title: '老片翻新', date: '2026-12-16' },
        { category: '有码高清', tags: ['中文字幕', '4K'], code: 'DEF-456', title: '新片', date: '2026-12-16' },
        { category: '无码高清', tags: ['4K'], code: 'GHI-789', title: '其他', date: '2026-12-16' }
    ];
    const filtered = f.exports.filterItemsBySearchText(items, '中文字幕 -ltx');
    assert.deepEqual(filtered.map(item => item.code), ['DEF-456']);
});

test('section href preserves site origin without duplicate typeid parameter', () => {
    const f = fixture('https://www.sehuatang.org/forum-103-2.html');
    assert.equal(f.exports.buildForumSectionHref('all', 2), 'https://www.sehuatang.org/forum-103-2.html');
    assert.equal(
        f.exports.buildForumSectionHref('coded', 3),
        'https://www.sehuatang.org/forum.php?mod=forumdisplay&fid=103&filter=typeid&typeid=480&page=3'
    );
    assert.equal(
        f.exports.buildForumSectionHref('uncensored', 1),
        'https://www.sehuatang.org/forum.php?mod=forumdisplay&fid=103&filter=typeid&typeid=481'
    );
});

test('magnet extraction deduplicates by btih hash while keeping multiple distinct releases', () => {
    const f = fixture('https://sehuatang.org/thread-100-1-1.html');
    const hashA = '0123456789abcdef0123456789abcdef01234567';
    const hashB = 'fedcba9876543210fedcba9876543210fedcba98';
    const contentNode = {
        querySelectorAll: () => [
            { getAttribute: name => name === 'href' ? 'magnet:?xt=urn:btih:' + hashA : null, textContent: '' },
            { getAttribute: name => name === 'href' ? 'magnet:?xt=urn:btih:' + hashA + '&dn=4K-Edition' : null, textContent: '' },
            { getAttribute: name => name === 'href' ? 'magnet:?xt=urn:btih:' + hashB + '&dn=1080P-Edition' : null, textContent: '' }
        ],
        innerHTML: '',
        innerText: '',
        textContent: ''
    };
    const magnets = f.exports.extractMagnets(contentNode);
    assert.equal(magnets.length, 2);
    assert.equal(magnets[0], 'magnet:?xt=urn:btih:' + hashA + '&dn=4K-Edition');
    assert.equal(magnets[1], 'magnet:?xt=urn:btih:' + hashB + '&dn=1080P-Edition');

    const httpNode = {
        querySelectorAll: () => [
            { getAttribute: name => name === 'href' ? 'https://sehuatang.org/forum-103-1.html' : null },
            { getAttribute: name => name === 'href' ? 'https://cdn.example.com/cover.jpg' : null },
            { getAttribute: name => name === 'href' ? 'https://pan.example.com/file-1' : null },
            { getAttribute: name => name === 'href' ? 'https://pan.example.com/file-2' : null }
        ]
    };
    assert.deepEqual(Array.from(f.exports.extractDownloadLinks(httpNode)), [
        'https://pan.example.com/file-1',
        'https://pan.example.com/file-2'
    ]);
});

test('post summary extracts meaningful metadata lines and skips noise', () => {
    const f = fixture('https://sehuatang.org/thread-100-1-1.html');
    const node = {
        innerText: [
            'ABC-123 示例标题',
            '影片大小：4.8 GB',
            '影片格式：MP4 / 中文字幕',
            'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567',
            '复制代码',
            '120 KB, 下载次数: 99',
            'https://img.example.com/1.jpg'
        ].join('\n')
    };
    assert.deepEqual(Array.from(f.exports.extractPostSummaryLines(node, 'ABC-123 示例标题')), [
        '影片大小：4.8 GB',
        '影片格式：MP4 / 中文字幕'
    ]);
});

test('visited thread tracking, thread ID parsing, view formatting and list prefs persist', () => {
    const preferences = {};
    const f = fixture('https://sehuatang.org/forum-103-1.html', preferences);
    const api = f.exports;

    assert.equal(api.extractThreadId('https://sehuatang.org/thread-987654-1-1.html'), '987654');
    assert.equal(api.extractThreadId('https://sehuatang.org/forum.php?mod=viewthread&tid=555666&extra=page%3D1'), '555666');
    assert.equal(api.formatViewCount(0), '');
    assert.equal(api.formatViewCount(320), '320 阅');
    assert.equal(api.formatViewCount(1540), '1.5k 阅');
    assert.equal(api.formatViewCount(12500), '1.3万 阅');

    api.markThreadsVisited(['1001', '1002', '1001', 'bad']);
    const visited = api.readVisitedThreads();
    assert.equal(visited.has('1001'), true);
    assert.equal(visited.has('1002'), true);
    assert.equal(visited.size, 2);

    api.saveListPrefs({ sortMode: 'default', hideVisited: true, hideOwned: true, hideNonSolo: true });
    assert.deepEqual({ ...api.readListPrefs() }, { sortMode: 'default', hideVisited: true, hideOwned: true, hideNonSolo: true });
});

test('official maintainer identity parsing and author classification', () => {
    const accounts = {
        moderators: ['seseseaaa', '82h8oeddq', '４０４'],
        updatedAt: Date.now(),
        rulesVersion: 3,
        authors: {
            '560813': { name: '82h8oeddq', staff: true, group: '版主', checkedAt: Date.now() },
            '146216': { name: 'Hero168', staff: true, group: '发帖组', checkedAt: Date.now() },
            '396576': { name: '求社保', staff: false, group: 'Lv8 武林高手', checkedAt: Date.now() },
            '999901': { name: 'OldStaff', staff: true, group: '版主', checkedAt: Date.now() - 30 * 24 * 60 * 60 * 1000 }
        }
    };
    const f = fixture('https://sehuatang.org/', { 'sth-official-accounts': JSON.stringify(accounts) });
    const api = f.exports;

    const forumHtml = '<div><span class="y">分区版主: <a href="space-username-seseseaaa.html" class="notabs" c="1">seseseaaa</a>, ' +
        '<a href="space-username-82h8oeddq.html" class="notabs" c="1">82h8oeddq</a></span>' +
        '<span class="y">分区版主: <a href="space-username-%E5%B0%8F%E9%AD%9A%E5%B9%B2.html" class="notabs" c="1">小魚干</a>, ' +
        '<a href="space-username-seseseaaa.html" class="notabs" c="1">seseseaaa</a></span></div>' +
        '<p>欢迎新会员: <a href="space-username-huffy.html">huffy</a></p>';
    assert.deepEqual(Array.from(api.parseModeratorsFromForumHtml(forumHtml)), ['seseseaaa', '82h8oeddq', '小魚干']);

    const staffHtml = '<li><em class="xg1">管理组&nbsp;&nbsp;</em><span><a href="home.php?mod=spacecp&amp;ac=usergroup&amp;gid=3" target="_blank"><font color="#0033FF">版主</font></a></span></li>' +
        '<li><em class="xg1">用户组&nbsp;&nbsp;</em><span><a href="home.php?mod=spacecp&amp;ac=usergroup&amp;gid=3" target="_blank"><font color="#0033FF">版主</font></a></span></li>';
    const privateHtml = '<li><em class="xg1">用户组&nbsp;&nbsp;</em><span><a href="home.php?mod=spacecp&amp;ac=usergroup&amp;gid=28" target="_blank">Lv8 武林高手</a></span></li>';
    assert.deepEqual(Array.from(api.parseUserGroupsFromProfileHtml(staffHtml)).map(g => g.gid + ':' + g.label), ['3:版主']);
    assert.equal(api.isStaffProfileHtml(staffHtml), true);
    assert.equal(api.isStaffProfileHtml(privateHtml), false);
    assert.equal(api.isStaffProfileHtml('<a href="home.php?mod=spacecp&amp;ac=usergroup&amp;gid=2" target="_blank"><font color="#0033FF">超级版主</font></a>'), true);
    assert.equal(api.isStaffProfileHtml('<a href="home.php?mod=spacecp&amp;ac=usergroup&amp;gid=25" target="_blank"><font color="#CC0000">自提精英</font></a>'), false);
    assert.equal(api.isStaffProfileHtml('<a href="home.php?mod=spacecp&amp;ac=usergroup&amp;gid=43" target="_blank">发帖组</a>'), true, 'official posting group is recognized');

    assert.equal(api.isOfficialAuthor({ name: '82h8oeddq', uid: '560813', color: '' }), true, 'moderator list entry is official');
    assert.equal(api.isOfficialAuthor({ name: '任意名称', uid: '777777', color: '#0033ff' }), true, 'staff color is official');
    assert.equal(api.isOfficialAuthor({ name: '普通用户', uid: '777778', color: '#CC0000' }), false, 'private group color is not official');
    assert.equal(api.isOfficialAuthor({ name: '管理员样式', uid: '777779', color: 'color: #FFCC00;' }), true, 'admin style color is official');
    assert.equal(api.isOfficialAuthor({ name: 'admin', uid: '1', color: '' }), true, 'admin account is official');
    assert.equal(api.isOfficialAuthor({ name: '求社保', uid: '396576', color: '' }), false, 'cached private author is hidden');
    assert.equal(api.isOfficialAuthor({ name: 'OldStaff', uid: '999901', color: '' }), false, 'stale staff cache is ignored');
    assert.equal(api.isOfficialAuthor({ name: 'hge168', uid: '426844', color: '#CC0000' }), false, 'private elite color is not official');
    assert.equal(api.isOfficialAuthor({ name: 'Hero168', uid: '146216', color: '#CC0000' }), true, 'cached 发帖组 author is official despite shared color');
    assert.equal(api.isOfficialAuthor({ name: '未知作者', uid: '777780', color: '#CC0000' }), false, 'ambiguous color alone cannot grant official status');
    assert.equal(api.isOfficialAuthor(null), false);

    assert.equal(api.isOfficialEntry({ boardId: '37', author: { name: '1231455qq', uid: '3041', color: '' } }), true, 'official board post by legacy author stays official');
    assert.equal(api.isOfficialEntry({ boardId: '95', author: { name: '82h8oeddq', uid: '560813', color: '#0033ff' } }), false, 'staff contribution in a discussion board is not an official release');
    assert.equal(api.isOfficialEntry({ boardId: '', author: { name: 'admin', uid: '1', color: '' } }), true, 'missing board link falls back to author identity');
    assert.equal(api.isOfficialEntry(null), false);

    const legacy = fixture('https://sehuatang.org/', {
        'sth-official-accounts': JSON.stringify({
            moderators: [],
            updatedAt: Date.now(),
            authors: { '888888': { name: 'Legacy', staff: true, group: '版主', checkedAt: Date.now() } }
        })
    });
    assert.equal(legacy.exports.isOfficialAuthor({ name: 'Legacy', uid: '888888', color: '' }), false, 'cache without rulesVersion is discarded');
    assert.equal(Object.keys(legacy.exports.parseOfficialAccounts({ moderators: ['x'], updatedAt: Date.now(), authors: { '888888': { staff: true, checkedAt: Date.now() } } }).authors).length, 0);

    assert.equal(api.extractForumId('https://sehuatang.org/forum-145-1.html'), '145');
    assert.equal(api.extractForumId('https://sehuatang.org/forum.php?mod=forumdisplay&fid=146&page=2'), '146');
    assert.equal(api.isSubtitleForumHref('https://sehuatang.org/forum-121-1.html'), true);
    assert.equal(api.isSubtitleForumHref('https://sehuatang.org/forum-145-1.html'), true);
    assert.equal(api.isSubtitleForumHref('https://sehuatang.org/forum-146-1.html'), true);
    assert.equal(api.isSubtitleForumHref('https://sehuatang.org/forum-103-1.html'), false, '高清中文字幕 video board stays visible');
    assert.equal(api.isSubtitleForumHref('https://sehuatang.org/forum.php?mod=forumdisplay&fid=103'), false);
    assert.equal(api.isSubtitleForumHref(''), false);

    assert.equal(api.isOfficialBoardId('37'), true, '亚洲有码原创 is an official release board');
    assert.equal(api.isOfficialBoardId('103'), true, '高清中文字幕 is an official release board');
    assert.equal(api.isOfficialBoardId('106'), true, '每日合集 is a hidden official release board');
    assert.equal(api.isOfficialBoardId('41'), true, '国产自拍 (在线视频区) is an official content board');
    assert.equal(api.isOfficialBoardId('109'), true, '中文字幕 (在线视频区) is an official content board');
    assert.equal(api.isOfficialBoardId('145'), false, 'subtitle boards are not official release boards');
    assert.equal(api.isOfficialBoardId('159'), false, '新作区 is left to author-based classification');
    assert.equal(api.isOfficialBoardHref('https://sehuatang.org/forum.php?mod=forumdisplay&fid=37'), true);
    assert.equal(api.isOfficialBoardHref('https://sehuatang.org/forum-142-1.html'), false, '转帖交流区 is not an official release board');

    const challengeHtml = '<!DOCTYPE html><html><head><title>佛教谚语</title></head><body><script>var safeid=\'abc\';</script><script src="static/safe/js/webv3.js"></script></body></html>';
    assert.equal(api.isSiteChallengeHtml(challengeHtml), true);
    assert.equal(api.parseAuthorRoleFromProfileHtml(challengeHtml), null, 'challenge page must not be cached as a private author');
    assert.equal(api.parseAuthorRoleFromProfileHtml('<html><title>提示信息</title><body>您所在的用户组无法进行此操作</body></html>'), null);
    assert.deepEqual({ ...api.parseAuthorRoleFromProfileHtml(staffHtml) }, { staff: true, group: '版主' });
    assert.deepEqual({ ...api.parseAuthorRoleFromProfileHtml(privateHtml) }, { staff: false, group: 'Lv8 武林高手' });
    assert.deepEqual({ ...api.parseAuthorRoleFromProfileHtml('<a href="home.php?mod=spacecp&amp;ac=usergroup&amp;gid=43" target="_blank">发帖组</a>') }, { staff: true, group: '发帖组' });

    const authorLink = { textContent: ' 82h8oeddq ', getAttribute: name => name === 'href' ? 'space-uid-560813.html' : null };
    const metaParagraph = { querySelectorAll: sel => sel === 'a[href*="space-uid-"]' ? [authorLink] : [] };
    const row = { querySelectorAll: sel => sel === 'p' ? [{}, metaParagraph] : [] };
    const parsed = api.getSearchRowAuthor(row);
    assert.deepEqual({ ...parsed }, { name: '82h8oeddq', uid: '560813', color: '' });
});

test('batch blocked keywords, hit counts, interactive card tags, draft retention, and search-scoped includes', () => {
    const f = fixture('https://sehuatang.org/');
    const api = f.exports;

    assert.deepEqual(Array.from(api.parseBlockedKeywordInput('LTX, AI破解，无码；ltx  4k')), ['LTX', 'AI破解', '无码', '4k']);
    const batched = api.toggleTagFilterState({ include: [], exclude: [], blockedKeywords: [], mode: 'any' }, 'LTX, AI破解 无码', 'add-keyword');
    assert.deepEqual(Array.from(batched.blockedKeywords), ['LTX', 'AI破解', '无码']);

    const items = [
        { tags: ['LTX模型破解'], originalTitle: 'ABC-123 [LTX模型破解] 翻新' },
        { tags: ['4K'], originalTitle: 'DEF-456 LTX2.0 无括号标题' },
        { tags: ['4K'], originalTitle: 'GHI-789 正常新片' }
    ];
    const hits = api.countBlockedKeywordHits(items, ['LTX', 'AI破解']);
    assert.equal(hits.ltx, 2);
    assert.equal(hits['ai破解'], 0);
    const barHtml = api.renderTagFilterBar(items.map(i => i.tags), { include: [], exclude: [], blockedKeywords: ['LTX', 'AI破解'], mode: 'any' }, {
        keywordItems: items,
        visibleCount: 1,
        totalCount: 3
    });
    assert.match(barHtml, /class="sth-kw-count" title="本页命中 2 帖">2</);
    assert.match(barHtml, /class="sth-kw-count is-zero" title="本页命中 0 帖">0</);

    const cardTagsHtml = api.renderMetadataTags(['4K', '<x>'], 'sth-tag sth-tag-meta', {
        interactive: true,
        includeSet: new Set(['4k'])
    });
    assert.match(cardTagsHtml, /sth-card-tag is-included/);
    assert.match(cardTagsHtml, /data-card-tag="4K"/);
    assert.match(cardTagsHtml, /data-card-tag-action="exclude"/);
    assert.match(cardTagsHtml, /&lt;x&gt;/);

    // Search page isolates local include/mode from list page while sharing global exclusions
    const saved = { include: ['4K'], exclude: ['LTX模型破解'], blockedKeywords: ['LTX'], mode: 'all' };
    const effective = api.buildSearchEffectiveTagFilters(saved, [], 'any');
    assert.deepEqual(Array.from(effective.include), []);
    assert.deepEqual(Array.from(effective.exclude), ['LTX模型破解']);
    assert.deepEqual(Array.from(effective.blockedKeywords), ['LTX']);
    assert.equal(api.matchesTagFilters(['中文字幕'], effective, 'ABC-123 标题'), true, 'list include must not hide search results');

    let step = api.applySearchTagFilterAction(saved, { include: [], mode: 'any' }, '中文字幕', 'include');
    assert.equal(step.saveGlobal, false);
    assert.deepEqual(Array.from(step.local.include), ['中文字幕']);
    assert.deepEqual(Array.from(step.saved.include), ['4K']);

    step = api.applySearchTagFilterAction(step.saved, step.local, 'LTX模型破解', 'include');
    assert.equal(step.saveGlobal, true, 'including a globally excluded tag clears it from global exclude');
    assert.deepEqual(Array.from(step.saved.exclude), []);
    assert.deepEqual(Array.from(step.local.include), ['中文字幕', 'LTX模型破解']);

    step = api.applySearchTagFilterAction(step.saved, step.local, '中文字幕', 'exclude');
    assert.equal(step.saveGlobal, true);
    assert.deepEqual(Array.from(step.saved.exclude), ['中文字幕']);
    assert.deepEqual(Array.from(step.local.include), ['LTX模型破解']);

    step = api.applySearchTagFilterAction(step.saved, step.local, '', 'clear');
    assert.equal(step.saveGlobal, true);
    assert.deepEqual(Array.from(step.local.include), []);
    assert.deepEqual(Array.from(step.saved.exclude), []);
    assert.deepEqual(Array.from(step.saved.blockedKeywords), []);
    assert.deepEqual(Array.from(step.saved.include), ['4K'], 'clearing search filters preserves list-page saved includes');

    // Draft retention across DOM rebuild
    let focused = false;
    let range = null;
    const oldInput = { value: 'LTX', selectionStart: 1, selectionEnd: 3 };
    const newInput = {
        value: '',
        focus() { focused = true; },
        setSelectionRange(start, end) { range = [start, end]; }
    };
    f.document.activeElement = oldInput;
    const draft = api.captureInputDraft({ querySelector: () => oldInput }, '[data-block-kw-input]');
    api.restoreInputDraft({ querySelector: () => newInput }, '[data-block-kw-input]', draft);
    assert.equal(newInput.value, 'LTX');
    assert.equal(focused, true);
    assert.deepEqual(range, [1, 3]);
});

test('local library config normalization, badge rendering, tooltip, and hideOwned predicate', () => {
    const preferences = {};
    const f = fixture('https://sehuatang.org/', preferences);
    const api = f.exports;

    assert.deepEqual({ ...api.readLocalLibConfig() }, { enabled: false, url: '', token: '' });
    const saved = api.saveLocalLibConfig({ enabled: true, url: 'http://192.168.1.10:8765///', token: ' tok ' });
    assert.deepEqual({ ...saved }, { enabled: true, url: 'http://192.168.1.10:8765', token: 'tok' });
    assert.deepEqual({ ...api.normalizeLocalLibConfig({ enabled: true, url: 'ftp://invalid' }) }, { enabled: false, url: '', token: '' });

    const upgradeMatch = {
        status: 'upgrade',
        badge: '可升 4K',
        reason: '本地为 1080P 有码中字，当前帖为 4K',
        entries: [{ relPath: '凉森玲梦/[ABF-226]/ABF-226-C.mp4', editionLabel: '有码中字', resolution: '1080P', sizeBytes: 5 * 1024 * 1024 * 1024 }]
    };
    const badgeHtml = api.renderLocalStatusBadge(upgradeMatch);
    assert.match(badgeHtml, /sth-tag-local-upgrade/);
    assert.match(badgeHtml, />可升 4K</);
    assert.match(badgeHtml, /5\.00 GB/);
    assert.equal(api.shouldHideByLocalStatus(upgradeMatch, true), false, 'upgrade releases stay visible when hiding owned');
    assert.equal(api.shouldHideByLocalStatus({ status: 'owned', badge: '已入库' }, true, false), true);
    assert.equal(api.shouldHideByLocalStatus({ status: 'ignored', badge: '已忽略' }, true, false), true);
    assert.equal(api.shouldHideByLocalStatus({ status: 'missing', badge: '未入库' }, true, false), false);

    // Catalog enrichment: wanted solo highlight, compilation/VR pill & filter, and matchedCatalog panel
    const wantedSolo = {
        status: 'missing',
        badge: '追更缺失',
        reason: '在追更目录「凉森玲梦」中为未入库单体作品',
        catalog: { catalogName: '凉森玲梦', workType: 'solo', workTypeLabel: '单体', releaseDate: '2026-12-04', durationMin: 135, rating: 4.6, reviewCount: 17, wishCount: 2635, title: '新作' }
    };
    const wantedHtml = api.renderLocalStatusBadge(wantedSolo);
    assert.match(wantedHtml, /sth-tag-local-wanted/);
    assert.match(wantedHtml, />追更缺失</);
    assert.match(wantedHtml, /凉森玲梦 ★4\.6/);
    assert.equal(api.shouldHideByLocalStatus(wantedSolo, true, true), false, 'wanted solo stays visible under both hideOwned and hideNonSolo');

    const bestComp = {
        status: 'missing',
        badge: '未入库',
        catalog: { catalogName: '凉森玲梦', workType: 'compilation', workTypeLabel: '合集/BEST', durationMin: 480 }
    };
    const compHtml = api.renderLocalStatusBadge(bestComp);
    assert.match(compHtml, /sth-tag-local-type[^>]*>合集\/BEST</);
    assert.equal(api.shouldHideByLocalStatus(bestComp, false, true), true, 'compilation hidden when hideNonSolo is active');

    const panelHtml = api.renderMatchedCatalogPanel({
        summary: { name: '凉森玲梦', soloOwned: 36, soloTotal: 90, compilationCount: 54, collabCount: 3, vrCount: 5 },
        missingSolo: [{ code: 'ABF-403', effectiveDate: '2026-12-04', rating: 4.6, durationMin: 135, title: '新作' }]
    }, true, 'http://192.168.1.10:8765');
    assert.match(panelHtml, /追更目录：凉森玲梦/);
    assert.match(panelHtml, /单体已收 36 \/ 90/);
    assert.match(panelHtml, /data-catalog-fill-code="ABF-403"/);
    assert.match(panelHtml, /data-catalog-ignore="ABF-403"/);

    assert.equal(api.extractPendingSearchQuery('#sth_q=ABF-403'), 'ABF-403');
    assert.equal(api.extractPendingSearchQuery('#sth_q=%E5%87%89%E6%A3%AE%E7%8E%B2%E6%A2%A6'), '凉森玲梦');
    assert.equal(api.extractPendingSearchQuery('#other=1&sth_q=502SEI-009'), '502SEI-009');
    assert.equal(api.extractPendingSearchQuery(''), '');
});

test('pending #sth_q auto-search runs on empty Discuz search home page without h2 or results', () => {
    let clicked = 0;
    const input = { value: '请输入搜索内容', classList: { remove() {} }, focus() {}, select() {} };
    const submitBtn = {
        disabled: false,
        closest: () => null,
        hasAttribute: () => false,
        click() { clicked++; }
    };
    const f = fixture('https://sehuatang.org/search.php?mod=forum#sth_q=BGN-054', {}, {
        getElementById: id => id === 'scform_srchtxt' ? input : (id === 'scform_submit' ? submitBtn : null)
    });
    assert.equal(input.value, 'BGN-054');
    f.timers.filter(t => t.delay === 80 && !t.cancelled).forEach(t => t.fn());
    assert.equal(clicked, 1);
});

test('downloading/unsorted badges and pushMagnetToBT request handling', async () => {
    const calls = [];
    const { exports: api } = fixture('https://sehuatang.org/thread-123-1-1.html', {}, {
        GM_xmlhttpRequest(opts) {
            calls.push(opts);
            if (opts.data.includes('BAD')) {
                opts.onload({ status: 502, responseText: JSON.stringify({ error: '推送 jav-qb 失败：invalid magnet' }) });
            } else {
                opts.onload({
                    status: 200,
                    responseText: JSON.stringify({ ok: true, torrent: { name: 'ABF-403-C' } })
                });
            }
        }
    });

    const dlBadge = api.renderLocalStatusBadge({
        status: 'missing',
        badge: '下载中 42%',
        reason: 'jav-qb 下载中 42.0% · ↓ 4.2 MB/s',
        download: { percentDone: 0.42, statusLabel: '下载中', rateDownload: 4404019 }
    });
    assert.match(dlBadge, /sth-tag-local-downloading/);
    assert.match(dlBadge, /下载中 42%/);

    const stalledBadge = api.renderLocalStatusBadge({ status: 'missing', badge: '等待节点 0.3%', reason: 'jav-qb 等待节点' });
    assert.match(stalledBadge, /sth-tag-local-downloading/);

    const dlBar = api.renderLocalDownloadProgressBar({ percentDone: 0.425 });
    assert.match(dlBar, /width:42\.5%/);

    const unsortedBadge = api.renderLocalStatusBadge({ status: 'missing', badge: '待刮削', reason: '已在 Unsorted 等待整理' });
    assert.match(unsortedBadge, /sth-tag-local-downloading/);
    assert.match(unsortedBadge, /待刮削/);

    const cfg = { enabled: true, url: 'http://10.0.0.10:8765', token: 'tok1' };
    const okRes = await api.pushMagnetToBT({
        code: 'ABF-403',
        magnet: 'magnet:?xt=urn:btih:1111111111111111111111111111111111111111',
        threadUrl: 'https://sehuatang.org/thread-123-1-1.html',
        threadTitle: '[ABF-403] 测试'
    }, cfg);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.data.torrent.name, 'ABF-403-C');
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].url, 'http://10.0.0.10:8765/api/v1/bt/push');
    assert.equal(calls[0].timeout, 20000);
    assert.equal(calls[0].headers['X-API-Token'], 'tok1');

    const failRes = await api.pushMagnetToBT({
        code: 'ABF-403',
        magnet: 'magnet:?xt=urn:btih:BAD'
    }, cfg);
    assert.equal(failRes.ok, false);
    assert.equal(failRes.status, 502);
    assert.match(failRes.error, /推送 jav-qb 失败/);
});

test('VR posts are detected by code, title, tag, board, and catalog without false positives', () => {
    const { exports: api } = fixture('https://sehuatang.org/');
    assert.equal(api.isVrCode('PRDVR-044'), true);
    assert.equal(api.isVrCode('PRVRSS-002'), true);
    assert.equal(api.isVrCode('3DSVR-123'), true);
    assert.equal(api.isVrCode('VRTM-123'), true);
    assert.equal(api.isVrCode('BGN-054'), false);
    assert.equal(api.isVrCode('ABP-859'), false);

    assert.equal(api.isVrText('【VR】密着誘惑'), true);
    assert.equal(api.isVrText('[8KVR] 测试作品'), true);
    assert.equal(api.isVrText('高清VR'), true);
    assert.equal(api.isVrText('EVERYDAY LOVER COVER'), false);

    assert.equal(api.isVrPost({ code: 'PRDVR-044', originalTitle: '测试' }, null), true);
    assert.equal(api.isVrPost({ code: 'BGN-054', vrBoard: true, originalTitle: '测试' }, null), true);
    assert.equal(api.isVrPost({ code: 'BGN-054', originalTitle: '【8KVR】测试' }, null), true);
    assert.equal(api.isVrPost({ code: 'BGN-054', originalTitle: '普通作品' }, { catalog: { workType: 'vr' } }), true);
    assert.equal(api.isVrPost({ code: 'BGN-054', originalTitle: '新人 プレステージ専属デビュー', tags: ['有码高清'] }, { catalog: { workType: 'solo' } }), false);
});

test('search release classification and recommendation prefers native 有码中字 > newest > 二次加工中字 fallback > 无中字', () => {
    const { exports: api } = fixture('https://sehuatang.org/');

    // Case 1: ABP-889 (高清中文字幕 vs 亚洲有码原创)
    const abpSub = { domIndex: 0, code: 'ABP-889', boardId: '103', boardName: '高清中文字幕', postDate: '2020-05-07 10:07', originalTitle: 'ABP-889 体育系空灵美少女', tags: [] };
    const abpRaw = { domIndex: 1, code: 'ABP-889', boardId: '37', boardName: '亚洲有码原创', postDate: '2019-08-09 11:00', originalTitle: 'ABP-889 スポコス汗だく', tags: [] };
    const picks1 = api.computeSearchRecommendations([abpRaw, abpSub]);
    assert.equal(picks1.get(abpSub).state, 'best');
    assert.match(picks1.get(abpSub).badge, /推荐首选/);
    assert.equal(picks1.get(abpRaw).state, 'dim');
    assert.equal(picks1.get(abpRaw).badge, '无中字');
    assert.deepEqual([abpRaw, abpSub].sort(api.compareSearchCandidates)[0], abpSub);

    // Case 2: Native 有码中字 beats newer 二次加工中字; among native, newer wins
    const nativeOld = { domIndex: 0, code: 'ABF-100', boardId: '103', boardName: '高清中文字幕', postDate: '2021-01-01 10:00', originalTitle: 'ABF-100 老版', tags: [] };
    const nativeNew = { domIndex: 1, code: 'ABF-100', boardId: '103', boardName: '高清中文字幕', postDate: '2024-06-01 10:00', originalTitle: 'ABF-100 新版', tags: [] };
    const ltxNewer = { domIndex: 2, code: 'ABF-100', boardId: '103', boardName: '高清中文字幕', postDate: '2026-01-01 10:00', originalTitle: 'ABF-100 [LTX破解] 翻新版', tags: ['LTX破解'] };
    const picks2 = api.computeSearchRecommendations([nativeOld, ltxNewer, nativeNew]);
    assert.equal(picks2.get(nativeNew).state, 'best');
    assert.equal(picks2.get(nativeOld).state, 'alt');
    assert.equal(picks2.get(ltxNewer).state, 'dim');

    // Case 3: Fallback to 二次加工中字 only when no native 有码中字 exists
    const procSub = { domIndex: 0, code: 'BGN-054', boardId: '103', boardName: '高清中文字幕', postDate: '2024-03-01 10:00', originalTitle: 'BGN-054 [无码破解] 中文字幕', tags: ['无码破解'] };
    const rawOnly = { domIndex: 1, code: 'BGN-054', boardId: '37', boardName: '亚洲有码原创', postDate: '2019-04-19 10:00', originalTitle: 'BGN-054 原盘', tags: [] };
    const picks3 = api.computeSearchRecommendations([rawOnly, procSub]);
    assert.equal(picks3.get(procSub).state, 'fallback');
    assert.match(picks3.get(procSub).badge, /兜底推荐/);
    assert.equal(picks3.get(rawOnly).state, 'dim');

    // Case 4: When only 无中字 posts exist on the page (e.g. ABP-995 page 2), highlight newest as fallback and dim older
    const rawNew = { domIndex: 0, code: 'ABP-995', boardId: '37', boardName: '亚洲有码原创', postDate: '2020-08-14 12:24', originalTitle: 'ABP-995 本番オーケ', tags: [] };
    const rawOld = { domIndex: 1, code: 'ABP-995', boardId: '37', boardName: '亚洲有码原创', postDate: '2020-08-06 14:12', originalTitle: 'ABP-995 MGSおまけ', tags: [] };
    const picks4 = api.computeSearchRecommendations([rawOld, rawNew]);
    assert.equal(picks4.get(rawNew).state, 'fallback');
    assert.equal(picks4.get(rawNew).badge, '本页最优 · 无中字');
    assert.equal(picks4.get(rawOld).state, 'dim');
    assert.equal(picks4.get(rawOld).badge, '旧版无中字');

    // Case 5: Posts without a leading release code (e.g. 【投稿】 essays) are never marked as the best pick
    const storyOnly = { domIndex: 2, code: '', boardId: '95', boardName: '综合讨论区', postDate: '2022-04-17 20:09', originalTitle: '【投稿344】与无声处听"精"雷——ABW-023 凉森铃梦', tags: ['投稿344'] };
    const picks5 = api.computeSearchRecommendations([rawOld, rawNew, storyOnly]);
    assert.equal(picks5.has(storyOnly), false, 'code-less post gets no recommendation badge');
    assert.equal(picks5.get(rawNew).state, 'fallback');
});
