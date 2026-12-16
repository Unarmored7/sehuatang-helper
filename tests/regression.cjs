const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../Sehuatang UI.user.js'), 'utf8');

function fixture(href, preferences = {}) {
    const nodes = new Map();
    const classes = new Set();
    const timers = [];
    const observers = [];
    const mount = { appendChild(node) { nodes.set(node.id, node); } };
    const document = {
        readyState: 'complete', title: 'Example', addEventListener() {}, removeEventListener() {},
        body: { ...mount, textContent: '' }, head: mount,
        documentElement: { ...mount, classList: {
            add(...names) { names.forEach(n => classes.add(n)); },
            remove(...names) { names.forEach(n => classes.delete(n)); },
            contains(name) { return classes.has(name); }
        } },
        getElementById(id) { return nodes.get(id); },
        querySelector() { return null; },
        createElement() { return {
            id: '', handlers: {}, addEventListener(name, callback) { this.handlers[name] = callback; }, setAttribute() {},
            querySelector() { return {}; },
            remove() { nodes.delete(this.id); }
        }; }
    };
    const window = {
        location: { href, reload() { window.reloaded = true; } }, addEventListener() {}, removeEventListener() {},
        setTimeout(fn, delay) { timers.push({ fn, delay }); return timers.length; },
        clearTimeout(id) { if (timers[id - 1]) timers[id - 1].cancelled = true; },
        setInterval() { return 1; }, clearInterval() {}
    };
    vm.runInNewContext(source, {
        document, window, location: window.location, URL, console,
        GM_getValue: (key, fallback) => key in preferences ? preferences[key] : fallback,
        GM_setValue: (key, value) => { preferences[key] = value; },
        MutationObserver: class {
            constructor() { observers.push(this); }
            observe() {} disconnect() { this.disconnected = true; }
        }
    });
    return { nodes, classes, timers, observers, window };
}

test('forum timeout restores source styles and disconnects observers', () => {
    const f = fixture('https://sehuatang.org/forum-103-1.html');
    assert.ok(f.nodes.has('sth-app-style'));
    f.timers.find(t => t.delay === 12000).fn();
    assert.equal(f.nodes.has('sth-app-style'), false);
    assert.equal(f.nodes.has('sth-app'), false);
    assert.equal(f.classes.size, 0);
    assert.ok(f.observers.every(o => o.disconnected));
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
    const nodes = new Map();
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
                if (child.id) nodes.set(child.id, child);
                return child;
            },
            querySelector() { return this.children.find(n => n.attributes['data-site-search']) || null; }
        };
        if (id) nodes.set(id, node);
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
    const cleanupTasks = [];
    const document = {
        getElementById: id => nodes.get(id),
        createElement: () => element(),
        head: element('head')
    };
    const start = source.indexOf('    function mountSiteSearch(root) {');
    const end = source.indexOf('    function startMainApp(', start);
    const context = vm.createContext({ document, cleanupTasks });
    vm.runInContext(source.slice(start, end), context);
    context.mountSiteSearch(root);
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
    context.mountSiteSearch(root);
    assert.equal(root.children.length, 2, 'repeated rendering must not duplicate search');
    assert.equal(cleanupTasks.length, 2);
    cleanupTasks.forEach(cleanup => cleanup());
    assert.equal(mod.value, 'user');
    assert.equal(fid.value, '103');
    assert.equal(bar.parentNode, header);
    assert.equal(bar.nextSibling, afterBar);
    assert.equal(menu.parentNode, body);
    assert.equal(menu.style.display, 'none');
});

function cooldownFixture(now, saved = new Map(), message = '') {
    const callbacks = {};
    const timers = [];
    const input = { value: 'example' };
    const label = { textContent: '搜索' };
    const form = { querySelector: () => input, contains: node => node === input };
    const button = { disabled: false, closest: () => form, querySelector: () => label,
        setAttribute() {}, removeAttribute() {} };
    const document = {
        body: { textContent: message }, head: { appendChild() {} },
        createElement: () => ({}),
        getElementById: id => id === 'scbar_btn' ? button : null,
        addEventListener: (name, callback) => { callbacks[name] = callback; }
    };
    const window = {
        localStorage: { getItem: key => saved.get(key) || null, setItem: (key, value) => saved.set(key, value) },
        setTimeout: callback => timers.push(callback),
        setInterval: callback => { callbacks.tick = callback; },
        addEventListener() {}
    };
    class Clock extends Date { static now() { return now; } }
    const context = vm.createContext({ document, window, Date: Clock, cleanupTasks: [],
        enhancementTimeout: window.setTimeout, enhancementInterval: window.setInterval,
        normalizeText: value => (value || '').trim(), debugLog() {} });
    const start = source.indexOf('    function isSearchRestrictedTime(now)');
    vm.runInContext(source.slice(start, source.indexOf('    function startMainApp(', start)), context);
    context.installSearchCooldown();
    function event(target, key) { return { target, key, prevented: false,
        preventDefault() { this.prevented = true; }, stopImmediatePropagation() {} }; }
    return { context, button, label, form, input, callbacks, timers, event,
        advance: ms => { now += ms; callbacks.tick(); } };
}

test('Beijing restriction boundaries do not depend on local timezone', () => {
    const { context } = cooldownFixture(Date.parse('2026-09-08T12:59:00Z'));
    for (const [iso, expected] of [
        ['2026-09-08T12:59:59Z', false], // Beijing 20:59
        ['2026-09-08T13:00:00Z', true],  // Beijing 21:00, Los Angeles 06:00 PDT
        ['2026-09-08T16:00:00Z', true],  // Beijing midnight
        ['2026-09-08T17:29:59Z', true],
        ['2026-09-08T17:30:00Z', false]
    ]) assert.equal(context.isSearchRestrictedTime(Date.parse(iso)), expected, iso);
});

test('cooldown blocks submit and Enter, survives reload, and unlocks at zero', () => {
    const now = Date.parse('2026-09-08T13:00:00Z');
    const saved = new Map();
    const f = cooldownFixture(now, saved);
    const first = f.event(f.form);
    f.callbacks.submit(first);
    assert.equal(first.prevented, false);
    assert.equal(f.button.disabled, false, 'native submitter must remain enabled during serialization');
    f.timers.forEach(callback => callback());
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

test('search filtering checks forum identity instead of title keywords', () => {
    const context = vm.createContext({ URL, location: { href: 'https://sehuatang.org/search.php?mod=forum', hostname: 'sehuatang.org' } });
    const start = source.indexOf('    function isPreferredSearchForum');
    vm.runInContext(source.slice(start, source.indexOf('    function enhanceSearchResults()', start)), context);
    for (const [href, expected] of [
        ['forum-103-1.html', true], ['forum.php?mod=forumdisplay&fid=103', true],
        ['forum.php?mod=forumdisplay&fid=103&filter=typeid&typeid=481', true],
        ['forum.php?typeid=481&fid=103&mod=forumdisplay', true],
        ['forum.php?mod=forumdisplay&fid=103&typeid=480', true],
        ['forum.php?mod=forumdisplay&fid=166&typeid=481', false],
        ['forum.php?mod=forumdisplay&typeid=481', false],
        ['forum-481-1.html', false],
        ['forum-166-1.html', false], ['forum-143-1.html', false],
        ['forum-37-1.html', true], ['forum.php?mod=forumdisplay&fid=37', true], ['forum-370-1.html', false], ['forum-1030-1.html', false],
        ['https://example.com/forum-103-1.html', false], ['javascript:void(0)', false]
    ]) assert.equal(context.isPreferredSearchForum(href), expected, href);
});


test('page toggle switches in place repeatedly without reload', () => {
    const preferences = {};
    const f = fixture('https://sehuatang.org/forum-103-1.html', preferences);
    const toggle = f.nodes.get('sth-ui-toggle');
    for (let i = 0; i < 3; i++) {
        toggle.handlers.click();
        assert.equal(preferences['sth-ui-enabled'], false);
        assert.equal(f.nodes.has('sth-app'), false);
        assert.equal(f.nodes.has('sth-app-style'), false);
        assert.equal(toggle.textContent, '启用增强');
        assert.equal(f.window.reloaded, undefined);
        toggle.handlers.click();
        assert.equal(preferences['sth-ui-enabled'], true);
        assert.equal(f.nodes.has('sth-app'), true);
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

test('age gate watcher handles later appearances and idle-tab resume without repeat clicks', () => {
    let gate = false;
    let clicks = 0;
    const entry = {};
    const events = {};
    let poll;
    const context = vm.createContext({
        UI_ENABLED: true,
        document: { querySelector: () => gate ? entry : null,
            addEventListener: (name, fn) => { events[name] = fn; },
            removeEventListener: name => { delete events[name]; } },
        window: { clearInterval() {},
            addEventListener: (name, fn) => { events[name] = fn; },
            removeEventListener: name => { delete events[name]; } },
        enhancementInterval: fn => { poll = fn; return 1; },
        isAgeGatePage: () => gate,
        clickAgeGateEntry: () => { clicks++; }
    });
    const start = source.indexOf('    let stopAgeGateWatch');
    vm.runInContext(source.slice(start, source.indexOf('    function getMountTarget()', start)), context);
    context.watchAgeGate(false);
    assert.equal(clicks, 0);
    gate = true;
    events.visibilitychange();
    assert.equal(clicks, 1);
    poll(); events.pageshow();
    assert.equal(clicks, 1);
    gate = false; poll();
    gate = true; poll();
    assert.equal(clicks, 2);
    vm.runInContext('stopAgeGateWatch()', context);
    assert.equal(Object.keys(events).length, 0);
});

test('age gate detector supports new visit confirmation div and legacy warning link', () => {
    const start = source.indexOf('    function isAgeGatePage()');
    const end = source.indexOf('    let stopAgeGateWatch', start);
    function runGate(pageText, entryNode, href = 'https://sehuatang.org/forum-103-1.html') {
        const timers = [];
        const storage = new Map();
        const selectors = [];
        const document = {
            body: { textContent: pageText },
            documentElement: { textContent: pageText },
            querySelector(selector) {
                selectors.push(selector);
                if (!entryNode) return null;
                const matchesAnchor = selector.split(',').some(part => part.trim().startsWith('a.enter-btn')) && entryNode.tagName === 'A';
                const matchesAny = selector.split(',').some(part => part.trim() === '.enter-btn') && entryNode.hasEnterBtn;
                return (matchesAnchor || matchesAny) ? entryNode : null;
            }
        };
        const window = {
            sessionStorage: {
                getItem: key => storage.has(key) ? storage.get(key) : null,
                setItem: (key, value) => storage.set(key, value),
                removeItem: key => storage.delete(key)
            }
        };
        const context = vm.createContext({
            UI_ENABLED: true,
            AGE_GATE_TARGET_KEY: 'sth-age-gate-target',
            AGE_GATE_CLICK_DELAY: 150,
            AGE_GATE_TARGET_TTL: 30000,
            document,
            window,
            location: { href },
            normalizeText: value => (value || '').replace(/\s+/g, ' ').trim(),
            debugLog() {},
            enhancementTimeout(fn, delay) { timers.push({ fn, delay }); }
        });
        vm.runInContext(source.slice(start, end), context);
        return { context, timers, storage, selectors };
    }

    let clicked = 0;
    const visitEntry = { tagName: 'DIV', hasEnterBtn: true, isConnected: true, textContent: '确认访问 / Continue', click() { clicked++; } };
    const visit = runGate('您即将访问 / You are about to visit SEHUATANG.ORG 确认访问 / Continue', visitEntry);
    assert.equal(visit.context.isAgeGatePage(), true);
    assert.equal(visit.context.clickAgeGateEntry(), true);
    assert.equal(visit.timers.length, 1);
    assert.equal(visit.timers[0].delay, 150);
    visit.timers[0].fn();
    assert.equal(clicked, 1);
    assert.ok(visit.storage.has('sth-age-gate-target'));
    visit.context.clearAgeGateTargetIfMatched();
    assert.equal(visit.storage.has('sth-age-gate-target'), false);

    let legacyClicked = 0;
    const legacyEntry = { tagName: 'A', hasEnterBtn: true, href: 'https://sehuatang.org/', isConnected: true, textContent: '满18岁，请点此进入', click() { legacyClicked++; } };
    const legacy = runGate('警告 / Warning 满18岁，请点此进入', legacyEntry);
    assert.equal(legacy.context.isAgeGatePage(), true);
    assert.equal(legacy.context.clickAgeGateEntry(), true);
    legacy.timers[0].fn();
    assert.equal(legacyClicked, 1);

    const unrelatedEntry = { tagName: 'DIV', hasEnterBtn: true, isConnected: true, textContent: '提交', click() { throw new Error('must not click'); } };
    assert.equal(runGate('高清中文字幕 帖子列表', unrelatedEntry).context.isAgeGatePage(), false);
    assert.equal(runGate('您即将访问 / You are about to visit SEHUATANG.ORG', null).context.isAgeGatePage(), false);
});

test('conservative title parsing preserves names, descriptions and useful metadata', () => {
    const context = vm.createContext({});
    const start = source.indexOf('    function normalizeText');
    vm.runInContext(source.slice(start, source.indexOf('    function isAgeGatePage()', start)), context);
    const cases = [
        ['ABC-123 示例标题 山田花子', 'ABC-123', '示例标题 山田花子'],
        ['ABC-123 示例标题没有分隔', 'ABC-123', '示例标题没有分隔'],
        ['abc_123 [自提征用]示例 山田花子 佐藤美咲', 'ABC-123', '示例 山田花子 佐藤美咲'],
        ['ABC123 [字幕版][4K]示例', 'ABC-123', '示例'],
        ['[中文字幕] ABC-123 示例[修复版]', 'ABC-123', '示例'],
        ['FC2-PPV-1234567 【4K】示例', 'FC2PPV-1234567', '示例'],
        ['fc2 ppv 1234567 示例', 'FC2PPV-1234567', '示例'],
        ['Studio.26.08.26.Jane.Doe.Sample.Title 示例', '', 'Studio.26.08.26.Jane.Doe.Sample.Title 示例'],
        ['[珍藏版]无番号标题[中文字幕]', '', '无番号标题'],
        ['ABC-123456 示例', '', 'ABC-123456 示例'],
        ['ABC-123X 示例', '', 'ABC-123X 示例'],
        ['合集 ABC-123 DEF-456', '', '合集 ABC-123 DEF-456'],
        ['ABC-123', 'ABC-123', '']
    ];
    for (const [raw, code, title] of cases) {
        const result = context.formatThreadTitle(raw);
        assert.equal(result.code, code, raw);
        assert.equal(result.title, title, raw);
        assert.equal(result.actors.length, 0, raw);
        assert.equal(result.originalTitle, raw, raw);
    }
});


test('bracket labels become deduplicated tags and uncensored rows remain visible', () => {
    const context = vm.createContext({});
    const start = source.indexOf('    function normalizeText');
    vm.runInContext(source.slice(start, source.indexOf('    function isAgeGatePage()', start)), context);
    const parsed = context.formatThreadTitle('ABC-123 [自提征用][自译征用][4K]示例【中文字幕】[4K]');
    assert.deepEqual(Array.from(parsed.tags), ['官方', '4K', '中文字幕']);
    assert.equal(parsed.title, '示例');
    for (const marker of ['[自译征用]', '【自译征用】']) {
        assert.deepEqual(Array.from(context.formatThreadTitle('ABC-123 ' + marker + ' 示例').tags), ['官方']);
    }
    assert.match(context.renderMetadataTags(['<script>'], 'tag'), /&lt;script&gt;/);
    const rowStart = source.indexOf('    function shouldHideSourceRow');
    vm.runInContext(source.slice(rowStart, source.indexOf('    function inferFilter', rowStart)), context);
    assert.equal(context.shouldHideSourceRow({id:'normalthread_123',querySelector: () => null}), false);
});

test('tag filters support include, exclude, priority, persistence and bar rendering', () => {
    const start = source.indexOf('    const TAG_BAR_COLLAPSE_LIMIT');
    const end = source.indexOf('    // Move the original nodes', start);
    const saved = {};
    const context = vm.createContext({
        TAG_FILTER_KEY: 'sth-tag-filters',
        GM_getValue: (key, fallback) => key in saved ? saved[key] : fallback,
        GM_setValue: (key, value) => { saved[key] = value; },
        window: {},
        normalizeText: value => (value || '').replace(/\s+/g, ' ').trim(),
        escapeHtml: value => String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
        debugLog() {}
    });
    vm.runInContext(source.slice(start, end), context);

    let filters = context.readTagFilters();
    assert.deepEqual(Array.from(filters.include), []);
    assert.deepEqual(Array.from(filters.exclude), []);
    assert.equal(filters.mode, 'any');

    filters = context.saveTagFilters(context.toggleTagFilterState(filters, 'LTX模型破解', 'exclude'));
    assert.equal(context.matchesTagFilters(['官方', 'LTX模型破解'], filters), false);
    assert.equal(context.matchesTagFilters(['ltx模型破解'], filters), false);
    assert.equal(context.matchesTagFilters(['官方', '4K'], filters), true);
    assert.deepEqual(Array.from(context.readTagFilters().exclude), ['LTX模型破解']);

    filters = context.toggleTagFilterState(filters, '官方', 'include');
    assert.equal(context.matchesTagFilters(['官方', '4K'], filters), true);
    assert.equal(context.matchesTagFilters(['4K'], filters), false);
    assert.equal(context.matchesTagFilters(['官方', 'LTX模型破解'], filters), false, 'exclude overrides include');

    filters = context.toggleTagFilterState(filters, '4K', 'include');
    assert.equal(context.matchesTagFilters(['4K'], filters), true, 'any mode matches either included tag');
    filters = context.toggleTagFilterState(filters, '', 'mode');
    assert.equal(filters.mode, 'all');
    assert.equal(context.matchesTagFilters(['4K'], filters), false, 'all mode requires every included tag');
    assert.equal(context.matchesTagFilters(['官方', '4K'], filters), true);

    filters = context.toggleTagFilterState(filters, '官方', 'exclude');
    assert.deepEqual(Array.from(filters.include), ['4K']);
    assert.deepEqual(Array.from(filters.exclude), ['LTX模型破解', '官方']);

    const summary = context.collectTagSummary([['4K', '4K'], ['无码破解']], filters);
    assert.equal(summary.find(entry => entry.label === '4K').count, 1);
    assert.equal(summary.find(entry => entry.label === 'LTX模型破解').count, 0, 'persisted excluded tag stays visible with count 0');

    const html = context.renderTagFilterBar([['<script>'], ['LTX模型破解']], filters, { visibleCount: 0, totalCount: 2 });
    assert.match(html, /&lt;script&gt;/);
    assert.match(html, /data-tag-action="clear"/);

    const manyTagLists = Array.from({ length: 18 }, (_, i) => ['Tag' + i]);
    const collapsed = context.renderTagFilterBar(manyTagLists, filters, { expanded: false, visibleCount: 1, totalCount: 18 });
    assert.match(collapsed, /展开其余/);
    assert.match(collapsed, /LTX模型破解/);

    filters = context.toggleTagFilterState(filters, '', 'clear');
    assert.equal(context.hasActiveTagFilters(filters), false);
});

test('local page search supports -keyword exclusion alongside positive keywords', () => {
    const start = source.indexOf('    function getSearchHaystack(item)');
    const end = source.indexOf('    function collectItems()', start);
    const state = { searchText: '官方 -ltx' };
    const context = vm.createContext({
        state,
        normalizeText: value => (value || '').replace(/\s+/g, ' ').trim()
    });
    vm.runInContext(source.slice(start, end), context);
    const items = [
        { category: '有码高清', tags: ['官方', 'LTX模型破解'], code: 'ABC-123', actors: [], title: '老片翻新', date: '2026-12-16' },
        { category: '有码高清', tags: ['官方', '4K'], code: 'DEF-456', actors: [], title: '新片', date: '2026-12-16' },
        { category: '无码高清', tags: ['4K'], code: 'GHI-789', actors: [], title: '其他', date: '2026-12-16' }
    ];
    const filtered = context.filterItemsBySearch(items);
    assert.deepEqual(filtered.map(item => item.code), ['DEF-456']);
});
