const { test, expect } = require('@playwright/test');
const path = require('node:path');

test.use({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });

const go = { id: 11, name: 'Go' };
const notes = { id: 12, name: '資料' };
const listPath = '/api/bookmarks';
const bulkPath = '/api/bookmarks/bulk/tags';

function bookmark(id, tags = []) {
  return {
    id, tags, title: `項目 ${id}`, url: `http://127.0.0.1/item/${id}`,
    excerpt: '一覧の抜粋', author: '', image_url: '', created_at: '2024-01-15T03:00:00Z',
  };
}

function gate() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return { wait, release };
}

// 静的ファイルもAPIもここで完結させ、未定義のリクエストは転送しない。
async function openUI(page, options = {}) {
  const rows = options.rows ?? [bookmark(3, [go]), bookmark(2, [notes]), bookmark(1)];
  const tags = [go, notes];
  const requests = [];
  const calls = (pathname, method = 'GET') => requests.filter(r => r.pathname === pathname && r.method === method);
  const files = ['/', '/js/app.js', '/css/style.css', '/favicon.svg'];
  await page.route('**/*', async route => {
    const req = route.request();
    const { hostname, pathname, searchParams } = new URL(req.url());
    if (hostname !== '127.0.0.1') throw new Error(`想定外のホスト: ${hostname}`);
    if (files.includes(pathname)) {
      return route.fulfill({ path: path.join(__dirname, '../static', pathname === '/' ? 'index.html' : pathname) });
    }

    const method = req.method();
    const body = req.headers()['content-type']?.includes('application/json') ? req.postDataJSON() : null;
    const call = { pathname, method, body, params: Object.fromEntries(searchParams) };
    requests.push(call);
    const response = await options.respond?.(call, rows);
    if (response) return route.fulfill(response);

    if (method === 'GET' && pathname === '/api/capabilities') return route.fulfill({ json: { henji_summary: false } });
    if (method === 'GET' && pathname === '/api/bookmarks/check-404') return route.fulfill({ json: { status: 'idle' } });
    if (method === 'GET' && pathname === '/api/tags') {
      const used = new Map(rows.flatMap(b => b.tags.map(t => [t.id, t])));
      return route.fulfill({ json: [...used.values()] });
    }
    if (method === 'POST' && pathname === '/api/tags') {
      const tag = { id: 11 + tags.length, name: body.name };
      tags.push(tag);
      return route.fulfill({ status: 201, json: tag });
    }
    if (method === 'GET' && pathname === listPath) {
      const { q = '', tag, limit, page: number = 1 } = call.params;
      const filtered = rows.filter(b =>
        (!tag || (tag === '__untagged__' ? !b.tags.length : b.tags.some(t => t.name === tag)))
        && [b.url, b.title, b.excerpt].some(text => text.includes(q)));
      const start = (number - 1) * limit;
      return route.fulfill({ json: { bookmarks: filtered.slice(start, start + Number(limit)), total: filtered.length } });
    }
    const item = rows.find(b => pathname === `/api/bookmarks/${b.id}`);
    if (item && method === 'GET') return route.fulfill({ json: item });
    if (item && method === 'PUT') {
      Object.assign(item, body, { tags: body.tags.map(({ id }) => tags.find(t => t.id === id)) });
      return route.fulfill({ json: item });
    }
    if (pathname === bulkPath && ['POST', 'DELETE'].includes(method)) {
      const [id] = body.tag_ids;
      for (const b of rows.filter(b => body.bookmark_ids.includes(b.id))) {
        b.tags = b.tags.filter(t => t.id !== id);
        if (method === 'POST') b.tags.push(tags.find(t => t.id === id));
      }
      return route.fulfill({ status: 204 });
    }
    throw new Error(`未定義のリクエスト: ${method} ${pathname}`);
  });
  await page.goto('/');
  await expect(page.locator('.bookmark-item').first()).toBeVisible();
  if (!options.pendingTags) await expect(page.locator('#tag-filter-area')).toBeVisible();
  return calls;
}

const chip = (page, name) => page.locator('#tag-filter-area').getByText(name, { exact: true });
const card = (page, id) => page.locator(`.bookmark-item[data-id="${id}"]`);

test('認証の一覧を再利用し、タグ・機能確認の応答前に200件を操作できる', async ({ page }) => {
  const ready = gate();
  await page.addInitScript(() => localStorage.setItem('shirushi-page-size', '200'));
  const calls = await openUI(page, {
    rows: Array.from({ length: 200 }, (_, i) => bookmark(200 - i, [go])),
    pendingTags: true,
    async respond({ pathname }) {
      if (pathname === '/api/tags' || pathname === '/api/capabilities') await ready.wait;
      if (pathname === '/api/capabilities') return { json: { henji_summary: true } };
    },
  });
  await expect(page.locator('.bookmark-item')).toHaveCount(200);
  await expect(page.locator('#page-size-select')).toHaveValue('200');
  await expect.poll(() => [calls('/api/tags').length, calls('/api/capabilities').length]).toEqual([1, 1]);
  expect(calls(listPath).map(r => r.params)).toEqual([{ limit: '200' }]);
  const checkbox = card(page, 200).locator('input');
  await checkbox.check();
  await checkbox.focus();
  const original = await page.evaluateHandle(() => [...document.querySelectorAll('.bookmark-thumb')]);
  ready.release();
  await expect(page.locator('.ai-summary-btn')).toHaveCount(200);
  await expect(chip(page, 'Go')).toBeVisible();
  await page.evaluate(() => loadBookmarks());
  await expect(checkbox).toBeChecked();
  await expect(checkbox).toBeFocused();
  expect(await original.evaluate(nodes => nodes.length === 200 && nodes.every(n => n.isConnected))).toBe(true);
});

async function pauseClock(page) {
  await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2025-01-01T00:01:00Z'));
}

test('IME変換中は検索せず、確定後の150ms・Enter・クリアを区別する', async ({ page }) => {
  await pauseClock(page);
  const calls = await openUI(page);
  const input = page.locator('#search-input');
  // Firefoxのfillは独自にcompositionendまで送るため、未確定入力を明示します。
  await input.focus();
  await input.dispatchEvent('compositionstart');
  await input.evaluate(el => {
    el.value = '項目';
    el.dispatchEvent(new InputEvent('input', { data: el.value, isComposing: true, bubbles: true }));
  });
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await page.clock.runFor(400);
  expect(calls(listPath)).toHaveLength(1);

  await input.dispatchEvent('compositionend');
  await page.clock.runFor(149);
  expect(calls(listPath)).toHaveLength(1);
  await page.clock.runFor(1);
  await expect.poll(() => calls(listPath).length).toBe(2);
  await input.fill('項目 3');
  await input.press('Enter');
  await expect(page.locator('.bookmark-item')).toHaveCount(1);
  await input.clear();
  await expect(page.locator('.bookmark-item')).toHaveCount(3);
  await page.clock.runFor(400);
  expect(calls(listPath).map(r => r.params.q)).toEqual([undefined, '項目', '項目 3', undefined]);
});

test('入力直後のタグ切替で検索を一本化し、先発360msの応答が後発20msの結果を上書きしない', async ({ page }) => {
  const calls = await openUI(page, {
    async respond({ params: { tag } }) {
      if (tag) await new Promise(resolve => setTimeout(resolve, tag === 'Go' ? 360 : 20));
    },
  });
  const first = page.waitForResponse(r => new URL(r.url()).searchParams.get('tag') === 'Go');
  const otherChip = await chip(page, '資料').elementHandle();
  await page.evaluate(() => {
    const input = document.getElementById('search-input');
    input.value = '項目';
    input.dispatchEvent(new Event('input'));
    document.querySelectorAll('.tag-filter-chip')[1].click();
  });
  await chip(page, '資料').click();
  await expect(page.locator('.title-link')).toHaveText(['項目 2']);
  await (await first).finished();
  await expect(page.locator('.tag-filter-chip.active')).toHaveText('資料');
  await expect(page.locator('.title-link')).toHaveText(['項目 2']);
  expect(await otherChip.evaluate(el => el.isConnected)).toBe(true);
  expect(calls(listPath).slice(1).map(r => r.params)).toEqual([
    { q: '項目', tag: 'Go', limit: '50' }, { q: '項目', tag: '資料', limit: '50' },
  ]);
});

test('詳細取得前は編集不可、閉じた画面への遅延応答を無視し、PUTの返却値だけで更新する', async ({ page }) => {
  const detail = gate();
  const saving = gate();
  const calls = await openUI(page, {
    async respond({ pathname, method, body }, rows) {
      if (pathname === '/api/bookmarks/3') await detail.wait;
      if (pathname === '/api/bookmarks/2') {
        if (method === 'GET') return { json: { ...rows[1], excerpt: '最新の抜粋' } };
        await saving.wait;
        return { json: { ...rows[1], title: '保存後のタイトル', excerpt: body.excerpt } };
      }
    },
  });
  const submit = page.locator('#modal-submit-btn');
  const excerpt = page.locator('#input-excerpt');
  const old = page.waitForResponse(r => r.url().endsWith('/api/bookmarks/3'));
  await card(page, 3).locator('.edit-btn').click();
  await expect(page.locator('#modal-status')).toContainText('取得中');
  await expect(submit).toBeDisabled();
  await expect(excerpt).toBeDisabled();
  await page.locator('#bookmark-form').dispatchEvent('submit');
  await page.locator('#bookmark-form .btn-cancel').click();

  const image = await card(page, 2).locator('img').elementHandle();
  const untouched = await card(page, 1).elementHandle();
  await card(page, 2).locator('.edit-btn').click();
  await expect(excerpt).toHaveValue('最新の抜粋');
  await page.locator('#input-title').fill('入力値');
  detail.release();
  await (await old).finished();
  await expect(page.locator('#input-title')).toHaveValue('入力値');
  await submit.click();
  await expect(page.locator('#modal-status')).toContainText('保存中');
  await expect(submit).toBeDisabled();
  await page.locator('#bookmark-form').dispatchEvent('submit');
  saving.release();
  await expect(card(page, 2).locator('.title-link')).toHaveText('保存後のタイトル');
  await expect(card(page, 2).locator('.excerpt')).toHaveText('最新の抜粋');
  expect(calls('/api/bookmarks/3', 'PUT')).toHaveLength(0);
  expect(calls('/api/bookmarks/2', 'PUT').map(r => r.body.excerpt)).toEqual(['最新の抜粋']);
  expect(await image.evaluate(el => el.isConnected)).toBe(true);
  expect(await untouched.evaluate(el => el.isConnected)).toBe(true);
  expect(calls(listPath)).toHaveLength(1);
  expect(calls('/api/tags')).toHaveLength(1);
});

test('検索中の編集で保存失敗後に再試行でき、検索対象から外れたカードと選択を除く', async ({ page }) => {
  let fail = true;
  const calls = await openUI(page, {
    respond({ method }) {
      if (method === 'PUT' && fail) {
        fail = false;
        return { status: 409, body: '更新エラー' };
      }
    },
  });
  const input = page.locator('#search-input');
  await input.fill('項目 3');
  await input.press('Enter');
  await expect(page.locator('.bookmark-item')).toHaveCount(1);
  await page.locator('.bookmark-checkbox').check();
  await page.locator('.edit-btn').click();
  await page.locator('#input-title').fill('変更後');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#modal-submit-btn').click();
  await expect(page.locator('#input-title')).toBeEnabled();
  await expect(page.locator('#input-title')).toHaveValue('変更後');
  await expect(card(page, 3).locator('.title-link')).toHaveText('項目 3');
  await page.locator('#modal-submit-btn').click();
  await expect(page.locator('#bookmark-list')).toContainText('まだありません');
  await expect(page.locator('#bulk-bar')).toBeHidden();
  expect(calls(listPath).at(-1).params.q).toBe('項目 3');
  expect(calls('/api/tags')).toHaveLength(1);
});

test('一括追加の失敗時は復旧し、成功時は送信対象のタグだけを更新する', async ({ page }) => {
  let fail = true;
  const saving = gate();
  const calls = await openUI(page, {
    async respond({ pathname }) {
      if (pathname !== bulkPath) return;
      if (fail) {
        fail = false;
        return { status: 500 };
      }
      await saving.wait;
    },
  });
  const button = page.locator('#bulk-tag-btn');
  const target = card(page, 1);
  const image = await target.locator('img').elementHandle();
  await target.locator('input').check();
  await button.click();
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#bulk-tag-list').getByText('Go', { exact: true }).click();
  await expect(button).toBeEnabled();
  await expect(target.locator('.tag-badge')).toHaveCount(0);
  await button.click();
  await page.locator('#bulk-tag-input').fill('go');
  await page.locator('#bulk-tag-input').press('Enter');
  await expect(button).toBeDisabled();
  await expect(page.locator('#bulk-count')).toContainText('処理中');
  await card(page, 2).locator('input').check();
  await page.evaluate(() => bulkAddTag(11));
  saving.release();
  await expect(target.locator('.tag-badge')).toHaveText('Go');
  await expect(card(page, 2).locator('.tag-badge')).toHaveText('資料');
  await expect(page.locator('#bulk-count')).toHaveText('2件選択中');
  expect(calls(bulkPath, 'POST').map(r => r.body.bookmark_ids)).toEqual([[1], [1]]);
  expect(calls(listPath)).toHaveLength(1);
  expect(calls('/api/tags')).toHaveLength(1);
  expect(await image.evaluate(el => el.isConnected)).toBe(true);
});

test('タグなしへの付与と絞り込みタグの削除は件数・ページ・使用中タグを再取得する', async ({ page }) => {
  const rows = [bookmark(52, [go]), ...Array.from({ length: 51 }, (_, i) => bookmark(51 - i))];
  const calls = await openUI(page, { rows });
  await chip(page, 'タグなし').click();
  await expect(card(page, 52)).toHaveCount(0);
  await page.locator('.pagination-top').getByText('次へ →').click();
  await expect(page.locator('.title-link')).toHaveText(['項目 1']);
  await page.locator('.bookmark-checkbox').check();
  await page.locator('#bulk-tag-btn').click();
  await page.locator('#bulk-tag-list').getByText('Go', { exact: true }).click();
  await expect(page.locator('.bookmark-item')).toHaveCount(50);
  await expect(page.locator('.pagination')).toHaveCount(0);
  await expect(page.locator('#bulk-bar')).toBeHidden();
  expect(calls(listPath).slice(-2).map(r => r.params)).toEqual([
    { tag: '__untagged__', page: '2', limit: '50' }, { tag: '__untagged__', limit: '50' },
  ]);
  expect(calls('/api/tags')).toHaveLength(1);

  await chip(page, 'Go').click();
  await expect(page.locator('.bookmark-item')).toHaveCount(2);
  await card(page, 1).locator('input').check();
  await page.getByRole('button', { name: '全て選択' }).click();
  await page.locator('#bulk-tag-remove-btn').click();
  await page.locator('#bulk-tag-remove-list').getByText('Go', { exact: true }).click();
  await expect(page.locator('#bookmark-list')).toContainText('まだありません');
  await expect(page.locator('#bulk-bar')).toBeHidden();
  await expect.poll(() => calls('/api/tags').length).toBe(2);
  await chip(page, 'Go').click();
  await expect(chip(page, 'Go')).toHaveCount(0);
  await expect(page.locator('.bookmark-item')).toHaveCount(50);
});

test('一括操作中に選んだ新しい絞り込みを維持し、追加したカードも含める', async ({ page }) => {
  const saving = gate();
  const calls = await openUI(page, {
    async respond({ pathname }) {
      if (pathname === bulkPath) await saving.wait;
    },
  });
  await card(page, 1).locator('input').check();
  await page.locator('#bulk-tag-btn').click();
  await page.locator('#bulk-tag-list').getByText('Go', { exact: true }).click();
  await chip(page, 'Go').click();
  await expect(page.locator('.title-link')).toHaveText(['項目 3']);
  saving.release();
  await expect(page.locator('.title-link')).toHaveText(['項目 3', '項目 1']);
  await expect(chip(page, 'Go')).toHaveClass(/active/);
  expect(calls(listPath).at(-1).params.tag).toBe('Go');
});

for (const [width, height] of [[1440, 1000], [320, 568]]) {
  test(`${width}px幅で画面下端のチェックボックスを同じ位置で選択・解除できる`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => localStorage.setItem('shirushi-page-size', '200'));
    await openUI(page, { rows: Array.from({ length: 200 }, (_, i) => bookmark(200 - i, [go])) });
    const checkbox = page.locator('.bookmark-checkbox').nth(15);
    await checkbox.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - innerHeight + 45));
    await expect(checkbox).toBeInViewport({ ratio: 1 });
    const before = await checkbox.boundingBox();
    expect(Math.abs(before.y - (height - 45))).toBeLessThanOrEqual(1);
    const scrollY = await page.evaluate(() => window.scrollY);
    // locator の自動スクロールを避け、選択前の座標を再クリックします。
    const click = () => page.mouse.click(before.x + before.width / 2, before.y + before.height / 2);
    await click();
    await expect(checkbox).toBeChecked();
    await expect(page.locator('#bulk-bar')).toBeInViewport({ ratio: 1 });
    expect(await checkbox.boundingBox()).toEqual(before);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
    await click();
    await expect(checkbox).not.toBeChecked();
    await expect(page.locator('#bulk-bar')).toBeHidden();
  });
}

for (const width of [1280, 320]) {
  test(`${width}px幅で初回選択と最終解除でカードを動かさず、末尾とメニューを表示できる`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await openUI(page);
    const checkbox = card(page, 3).locator('input');
    const top = () => checkbox.evaluate(el => el.getBoundingClientRect().top);
    const before = await top();
    await checkbox.check();
    await expect(page.locator('#bulk-bar')).toBeVisible();
    expect(await top()).toBeCloseTo(before, 0);
    await checkbox.uncheck();
    await expect(page.locator('#bulk-bar')).toBeHidden();
    expect(await top()).toBeCloseTo(before, 0);
    await checkbox.check();
    for (const suffix of ['', '-remove']) {
      await page.locator(`#bulk-tag${suffix}-btn`).click();
      const dropdown = page.locator(`#bulk-tag${suffix}-dropdown`);
      await expect(dropdown).toBeInViewport({ ratio: 1 });
    }
    await page.locator('#bulk-tag-remove-btn').click();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.evaluate(() =>
      document.querySelector('#bookmark-list').getBoundingClientRect().bottom <=
        document.querySelector('#bulk-bar').getBoundingClientRect().top)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
}

test('入力直後のページ切替は一度だけ取得し、通信失敗を再試行できる', async ({ page }) => {
  await pauseClock(page);
  const second = gate();
  let fail = true;
  const calls = await openUI(page, {
    rows: Array.from({ length: 51 }, (_, i) => bookmark(51 - i, [go])),
    async respond({ params }) {
      if (params.page === '2' && fail) {
        await second.wait;
        fail = false;
        return { status: 500 };
      }
    },
  });
  await page.evaluate(() => {
    const input = document.getElementById('search-input');
    input.value = '項目';
    input.dispatchEvent(new Event('input'));
    document.querySelector('.pagination-top button:last-child').click();
  });
  await expect(page.locator('#list-status')).toContainText('読み込み中');
  await page.clock.runFor(350);
  expect(calls(listPath)).toHaveLength(2);
  second.release();
  await page.getByRole('button', { name: '再試行' }).click();
  await expect(page.locator('.title-link')).toHaveText(['項目 1']);
  expect(calls(listPath).at(-1).params).toEqual({ q: '項目', page: '2', limit: '50' });
  await expect(page.locator('#list-status')).toBeHidden();
});

test('並行取得中の401でログイン画面に戻り、再認証後に古い一覧を反映しない', async ({ page }) => {
  const expire = gate();
  const late = gate();
  let loggedInAgain = false;
  const calls = await openUI(page, {
    async respond({ pathname, params }) {
      if (pathname === '/api/capabilities' && !loggedInAgain) {
        await expire.wait;
        return { status: 401 };
      }
      if (pathname === listPath && params.tag) await late.wait;
      if (pathname === '/api/login') {
        loggedInAgain = true;
        return { json: { status: 'ok' } };
      }
    },
  });
  await card(page, 3).locator('input').check();
  const first = page.waitForResponse(r => new URL(r.url()).searchParams.get('tag') === 'Go');
  await chip(page, 'Go').click();
  await expect.poll(() => calls(listPath).length).toBe(2);
  expire.release();
  await expect(page.locator('#login-screen')).toBeVisible();
  await page.locator('#input-password').fill('fixture');
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page.locator('.bookmark-item')).toHaveCount(3);
  late.release();
  await (await first).finished();
  await expect(page.locator('.bookmark-item')).toHaveCount(3);
  await expect(page.locator('.tag-filter-chip.active')).toHaveCount(0);
  await expect(page.locator('.bookmark-checkbox:checked')).toHaveCount(0);
  expect(calls(listPath).map(r => r.params.tag)).toEqual([undefined, 'Go', undefined]);
});

test('編集中の新規タグは保存後に絞り込みに加わり、選択中のタグを外すと一覧も更新する', async ({ page }) => {
  const calls = await openUI(page);
  await chip(page, 'Go').click();
  await expect(page.locator('.bookmark-item')).toHaveCount(1);
  await page.locator('.edit-btn').click();
  const input = page.locator('#tag-input');
  await input.fill('追加タグ');
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await input.press('Enter');
  await expect(page.locator('.tag-selected-badge')).toHaveCount(2);
  await expect(chip(page, '追加タグ')).toHaveCount(0);
  await page.locator('#modal-submit-btn').click();
  await expect(chip(page, '追加タグ')).toBeVisible();
  await expect(card(page, 3).locator('.tag-badge')).toHaveText(['Go', '追加タグ']);
  expect(calls('/api/tags', 'POST')).toHaveLength(1);
  expect(calls('/api/tags')).toHaveLength(2);
  expect(calls(listPath)).toHaveLength(2);

  await page.locator('.edit-btn').click();
  await page.locator('.tag-selected-badge').filter({ hasText: 'Go' }).locator('button').click();
  await page.locator('#modal-submit-btn').click();
  await expect(page.locator('#bookmark-list')).toContainText('まだありません');
  await expect(chip(page, 'Go')).toHaveClass(/active/);
  expect(calls(listPath).at(-1).params.tag).toBe('Go');
  await expect.poll(() => calls('/api/tags').length).toBe(3);
});

test('一括タグ更新時には検索中に抜粋が変わったカードの選択を残さない', async ({ page }) => {
  const rows = [bookmark(3, [go]), { ...bookmark(1), excerpt: '検索対象' }];
  await openUI(page, { rows });
  const input = page.locator('#search-input');
  await input.fill('検索対象');
  await input.press('Enter');
  await expect(page.locator('.bookmark-item')).toHaveCount(1);
  await page.locator('.bookmark-checkbox').check();
  rows[1].excerpt = 'サーバー側で更新';
  await page.locator('#bulk-tag-btn').click();
  await page.locator('#bulk-tag-list').getByText('Go').click();
  await expect(page.locator('#bulk-bar')).toBeHidden();
  await expect(page.locator('.bookmark-item')).toHaveCount(0);
});

test('初期タグ取得前のEnterで大文字小文字が違う既存タグを二重作成しない', async ({ page }) => {
  const ready = gate();
  const calls = await openUI(page, {
    pendingTags: true,
    async respond({ pathname, method }) {
      if (pathname === '/api/tags' && method === 'GET') await ready.wait;
    },
  });
  await card(page, 1).locator('input').check();
  await page.locator('#bulk-tag-btn').click();
  await page.locator('#bulk-tag-input').fill('go');
  await page.locator('#bulk-tag-input').press('Enter');
  ready.release();
  await expect(card(page, 1).locator('.tag-badge')).toHaveText('Go');
  expect(calls('/api/tags', 'POST')).toHaveLength(0);
  expect(calls(bulkPath, 'POST')[0].body.tag_ids).toEqual([go.id]);
});

test('削除直後に再利用したタグが先行GETで消えない', async ({ page }) => {
  const late = gate();
  let deleting = false;
  const calls = await openUI(page, {
    async respond({ pathname, method }, rows) {
      if (pathname === '/api/bookmarks/3' && method === 'DELETE') {
        rows.shift();
        deleting = true;
        return { status: 204 };
      }
      if (pathname === '/api/tags' && deleting) {
        deleting = false;
        await late.wait;
        return { json: [notes] };
      }
    },
  });
  page.once('dialog', dialog => dialog.accept());
  const oldTags = page.waitForResponse(r => r.url().endsWith('/api/tags'));
  await card(page, 3).locator('.delete-btn').click();
  await expect(card(page, 3)).toHaveCount(0);
  await card(page, 1).locator('input').check();
  await page.locator('#bulk-tag-btn').click();
  await page.locator('#bulk-tag-list').getByText('Go').click();
  await expect(card(page, 1).locator('.tag-badge')).toHaveText('Go');
  late.release();
  await (await oldTags).finished();
  await expect(page.locator('#bulk-tag-btn')).toBeEnabled();
  await expect(chip(page, 'Go')).toBeVisible();
  expect(calls('/api/tags')).toHaveLength(3);
});

test('保存中の背景クリックで失敗通知と入力値を失わない', async ({ page }) => {
  const saving = gate();
  await openUI(page, {
    async respond({ method }) {
      if (method === 'PUT') {
        await saving.wait;
        return { status: 409, body: '保存競合' };
      }
    },
  });
  await card(page, 3).locator('.edit-btn').click();
  await page.locator('#input-title').fill('再試行用の入力');
  await page.locator('#modal-submit-btn').click();
  await page.mouse.click(2, 2);
  const messages = [];
  page.on('dialog', async d => { messages.push(d.message()); await d.accept(); });
  await expect(page.locator('#bookmark-form .btn-cancel')).toBeDisabled();
  saving.release();
  await expect(page.locator('#input-title')).toBeEnabled();
  await expect(page.locator('#input-title')).toHaveValue('再試行用の入力');
  expect(messages).toEqual(['保存競合']);
});

test('新規タグ作成中に届いたメタデータを追加画面に反映する', async ({ page }) => {
  const metadata = gate();
  const tag = gate();
  await openUI(page, {
    async respond({ pathname, method }) {
      if (pathname === '/api/fetch-metadata') {
        await metadata.wait;
        return { json: { title: '自動タイトル', excerpt: '自動抜粋' } };
      }
      if (pathname === '/api/tags' && method === 'POST') await tag.wait;
    },
  });
  await page.getByRole('button', { name: '＋ 追加' }).click();
  await page.locator('#input-url').fill('http://127.0.0.1/new');
  await page.locator('#tag-input').fill('新規');
  await page.locator('#tag-input').press('Enter');
  await expect(page.locator('#modal-status')).toContainText('タグ');
  metadata.release();
  await expect(page.locator('#input-title')).toHaveValue('自動タイトル');
  tag.release();
  await expect(page.locator('.tag-selected-badge')).toHaveCount(1);
  await expect(page.locator('#input-excerpt')).toHaveValue('自動抜粋');
});

test('インポート直後は同じ条件の先行GETを使わない', async ({ page }) => {
  const late = gate();
  let importing = false;
  await openUI(page, {
    async respond({ pathname, params }, rows) {
      if (pathname === listPath && params.q && !importing) {
        await late.wait;
        return { json: { bookmarks: [], total: 0 } };
      }
      if (pathname === '/api/import') {
        importing = true;
        rows.unshift({ ...bookmark(4), title: '追加分' });
        return { json: { imported: 1, skipped: 0 } };
      }
    },
  });
  const search = page.waitForRequest(r => new URL(r.url()).searchParams.get('q') === '追加分');
  await page.locator('#search-input').fill('追加分');
  await page.locator('#search-input').press('Enter');
  const request = await search;
  page.once('dialog', d => d.accept());
  await page.locator('#import-file').setInputFiles({
    name: 'bookmarks.html', mimeType: 'text/html', buffer: Buffer.from('<title>fixture</title>'),
  });
  await expect(page.locator('#import-file')).toHaveValue('');
  late.release();
  await (await request.response()).finished();
  await expect(page.locator('.title-link')).toHaveText(['追加分']);
});

test('横長の画面で下端を選択した直後も一括タグ候補をクリックできる', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await openUI(page);
  const checkbox = card(page, 3).locator('input');
  await checkbox.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 195));
  await expect(checkbox).toBeInViewport({ ratio: 1 });
  const box = await checkbox.boundingBox();
  await page.mouse.click(box.x + 8, box.y + 8);
  await expect(checkbox).toBeChecked();
  await page.locator('#bulk-tag-remove-btn').click();
  const item = page.locator('#bulk-tag-remove-list').getByText('Go');
  await expect(item).toBeInViewport({ ratio: 1 });
  await item.click();
  await expect(card(page, 3).locator('.tag-badge')).toHaveCount(0);
  // メニューを閉じたら選択済みチェックボックスをバーで覆わない。
  await page.mouse.click(box.x + 8, box.y + 8);
  await expect(checkbox).not.toBeChecked();
});

test('一覧再取得時に失敗した画像だけ再試行する', async ({ page }) => {
  let fail = true;
  const calls = await openUI(page, {
    rows: [3, 2].map(id => ({ ...bookmark(id, [go]), thumbnail_url: '/image/' + id })),
    respond({ pathname }) {
      if (pathname === '/image/3' && fail) {
        fail = false;
        return { status: 503 };
      }
      if (pathname.startsWith('/image/')) {
        return { contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>' };
      }
    },
  });
  const failed = card(page, 3).locator('img');
  await expect(card(page, 2).locator('img')).toHaveJSProperty('naturalWidth', 8);
  await expect(failed).toHaveAttribute('src', /^data:/);
  await chip(page, 'Go').click();
  await expect(failed).toHaveAttribute('src', '/image/3');
  await expect(failed).toHaveJSProperty('naturalWidth', 8);
  expect(calls('/image/2')).toHaveLength(1);
});

test('連続ログイン後に機能確認が遅れてもボタンは各カードに一つだけ', async ({ page }) => {
  const ready = gate();
  let expire = true;
  const calls = await openUI(page, {
    async respond({ pathname }) {
      if (pathname === '/api/login') return { json: { status: 'ok' } };
      if (pathname !== '/api/capabilities') return;
      if (expire) {
        expire = false;
        await ready.wait;
        return { status: 401 };
      }
      return { json: { henji_summary: true } };
    },
  });
  ready.release();
  await page.locator('#input-password').fill('fixture');
  await page.locator('#login-form').evaluate(form => {
    form.requestSubmit();
    form.requestSubmit();
  });
  await expect(page.locator('.ai-summary-btn')).toHaveCount(3);
  expect(calls('/api/login', 'POST')).toHaveLength(1);
});
