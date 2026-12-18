let allTags = [];        // 使用中のタグ。作成しただけのタグは含めない
let selectedTags = [];   // モーダルフォームで選択中のタグ
let editingId = null;    // null = 追加モード、数値 = 編集対象のID
let activeTag = null;    // 現在選択中のフィルタータグ名（null = 絞り込みなし）
let selectedIds = new Set(); // バッチ選択中のブックマークID集合
let pendingImageUrl = ''; // メタデータ取得で得たOG画像URL（フォーム送信まで保持）
let currentPage = 1;     // 現在表示しているページ番号（1始まり）
let tagInputInitialized = false; // タグ入力欄のイベント登録が済んでいるか
let henjiSummaryAvailable = false; // サーバー上でHenjiを起動できるか
let bookmark404Polling = false; // 404チェック状態を複数のループで重複取得しないためのフラグ
const PAGE_SIZE_STORAGE_KEY = 'shirushi-page-size';
const ALLOWED_PAGE_SIZES = [50, 100, 200];
let pageSize = loadSavedPageSize(); // 保存済みの表示件数。未保存・不正値なら50件です。
let sessionVersion = 0;
let pendingTags = null;
let listVersion = 0;
let renderedVersion = -1;
let loadingURL = '';

// OG画像がない・読み込み失敗時に使うSVGプレースホルダーです。
// data URI にすることでファイル不要でインラインに埋め込めます。
// SVGの中でブックマークアイコンを描いています。
const THUMB_PLACEHOLDER = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='60'%3E%3Crect width='80' height='60' fill='%23f0f4f8'/%3E%3Cpath d='M32 16h16v28l-8-5-8 5z' fill='%23c7d2e0'/%3E%3C/svg%3E";

// ブックマークデータを ID で引けるように保持します。
// onclick に JSON.stringify を直接埋め込むと、タイトルや抜粋に含まれる
// シングルクォートや特殊文字でHTML属性が壊れるため、この方式を使います。
const bookmarkMap = new Map(); // Map<id: number, bookmark: object>

// ページ読み込み時に認証状態を確認します。
document.addEventListener('DOMContentLoaded', async () => {
  // selectの初期表示を、localStorageから復元した件数に合わせます。
  document.getElementById('page-size-select').value = String(pageSize);
  await checkAuth();
});

// ===== 認証 =====

async function checkAuth() {
  const url = bookmarksURL(searchInput.value.trim(), activeTag, 1);
  let res;
  try {
    res = await fetch(url);
  } catch (err) {
    console.error('認証確認に失敗しました:', err);
    showLoginScreen('サーバーに接続できません');
    return;
  }

  if (res.status === 401) {
    showLoginScreen();
  } else if (!res.ok) {
    console.error('認証確認APIがエラーを返しました:', res.status);
    showLoginScreen('サーバーエラーが発生しました');
  } else {
    // 認証確認に使ったレスポンスは一覧データそのものなので、
    // showMainScreen に渡して再利用します（同じAPIを2回呼ぶ無駄を省く）。
    showMainScreen(url === bookmarksURL(searchInput.value.trim(), activeTag, 1) ? res : null);
  }
}

function showLoginScreen(message = '') {
  sessionVersion++;
  pendingTags = null;
  listVersion++;
  loadingURL = '';
  setListStatus('');
  cancelSearch();
  composing = false;
  searchQuery = '';
  henjiSummaryAvailable = false;
  allTags = [];
  bookmarkMap.clear();
  document.getElementById('bookmark-list').replaceChildren();
  renderPagination(0, 1);
  // 検索語・タグフィルター・選択状態をリセットします。
  // ログアウト（またはセッション切れ）後に別の人がログインしたとき、
  // 前の利用状態が画面に残らないようにするためです。
  // ※この関数はログアウトと apiFetch の401検知の両方から呼ばれます。
  document.getElementById('search-input').value = '';
  activeTag = null;
  renderTagFilterChips();
  selectedIds.clear();
  pendingWrite = null;
  setBulkBusy(false);
  document.documentElement.style.removeProperty('--bulk-space');
  // 開いたままのモーダルやドロップダウンも閉じます。
  closeModal();
  closeTagManager();
  closeBulkTagDropdown();
  closeBulkTagRemoveDropdown();

  document.getElementById('login-screen').style.display = 'block';
  document.getElementById('main-screen').style.display = 'none';
  const loginError = document.getElementById('login-error');
  if (message) {
    loginError.textContent = message;
    loginError.style.display = 'block';
  } else {
    loginError.textContent = 'パスワードが違います';
    loginError.style.display = 'none';
  }
}

// preloadedRes：checkAuth が取得済みの一覧レスポンス（あれば再利用します）。
async function showMainScreen(preloadedRes = null) {
  const session = sessionVersion;
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('main-screen').style.display = 'block';
  setupTagInput();
  searchQuery = searchInput.value.trim();
  const initialList = loadBookmarks(searchQuery, activeTag, 1, preloadedRes);
  loadHenjiSummaryCapability();
  loadTags();
  await initialList;
  if (session !== sessionVersion) return;
  // 別タブやページ再読み込み前に開始したジョブがあれば、進捗表示を再開します。
  resumeBookmark404Check();
}

// Henjiが未導入なら、要約機能自体を画面に出さないための能力確認です。
// 取得に失敗しても通常のブックマーク操作を妨げないよう、利用不可として扱います。
async function loadHenjiSummaryCapability() {
  const session = sessionVersion;
  try {
    const res = await apiFetch('/api/capabilities');
    if (!res?.ok) return;
    const capabilities = await res.json();
    if (session !== sessionVersion || capabilities.henji_summary !== true) return;
    henjiSummaryAvailable = true;
    // 一覧が先に表示済みでも、カードや画像を作り直さずボタンだけ追加します。
    for (const id of bookmarkMap.keys()) {
      document.getElementById(`bookmark-${id}`).querySelector('.delete-btn')
        .insertAdjacentHTML('beforebegin', summaryButton(id));
    }
  } catch (err) {
    console.warn('要約機能の確認に失敗しました:', err);
  }
}

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const password = document.getElementById('input-password').value;
  const rememberMe = document.getElementById('input-remember-me').checked;
  const button = e.currentTarget.querySelector('button[type="submit"]');
  if (button.disabled) return;
  button.disabled = true;
  let res;
  try {
    res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, rememberMe }),
    });
  } finally {
    button.disabled = false;
  }
  if (res.ok) {
    document.getElementById('input-password').value = '';
    document.getElementById('login-error').style.display = 'none';
    showMainScreen();
  } else {
    const loginError = document.getElementById('login-error');
    if (res.status === 429) {
      loginError.textContent = await res.text();
    } else {
      loginError.textContent = 'パスワードが違います';
    }
    loginError.style.display = 'block';
  }
});

async function logout() {
  await fetch('/api/logout', { method: 'POST' });
  showLoginScreen();
}

// apiFetch：fetch のラッパーで、セッション切れ（401）を一元処理します。
// セッションの有効期限は24時間なので、使っている途中で切れることがあります。
// 401のとき各処理が res.json() の失敗などで静かに壊れるのを防ぐため、
// ここでログイン画面に戻し、呼び出し元には null を返します。
// 呼び出し側は「if (!res) return;」と書くだけで中断できます。
async function apiFetch(url, options) {
  const session = sessionVersion;
  const res = await fetch(url, options);
  if (session !== sessionVersion) return null;
  if (res.status === 401) {
    showLoginScreen();
    return null;
  }
  return res;
}

// checkBookmarksFor404：404チェックのbackgroundジョブを開始します。
// POSTは確認完了を待たず202を返し、進捗はGET APIを定期的に取得します。
async function checkBookmarksFor404() {
  const confirmed = window.confirm(
    '登録済みの全ブックマークURLを確認します。\n件数によって時間がかかる場合があります。実行しますか？'
  );
  if (!confirmed) return;

  const button = document.getElementById('check-404-btn');
  const originalLabel = button.textContent;
  button.disabled = true;
  button.textContent = '開始中…';

  try {
    const res = await apiFetch('/api/bookmarks/check-404', { method: 'POST' });
    if (!res) return; // セッション切れ：apiFetchがログイン画面へ戻しています
    // 別タブなどですでに開始済みなら、新しく開始せず既存ジョブの監視へ合流します。
    if (res.status === 409) {
      await monitorBookmark404Check();
      return;
    }
    if (!res.ok) {
      const message = (await res.text()).trim();
      alert(message || '404チェックに失敗しました');
      return;
    }

    const initialStatus = await res.json();
    await monitorBookmark404Check(initialStatus);
  } catch (err) {
    console.error('404チェックに失敗しました:', err);
    alert('404チェックに失敗しました。サーバーとの接続を確認してください');
  } finally {
    // monitorBookmark404Checkが動いている間は、そちらが進捗表示と復元を担当します。
    if (!bookmark404Polling) {
      button.disabled = false;
      button.textContent = originalLabel;
    }
  }
}

// resumeBookmark404Check：画面表示時に、すでに実行中のジョブがあるか確認します。
async function resumeBookmark404Check() {
  if (bookmark404Polling) return;
  try {
    const res = await apiFetch('/api/bookmarks/check-404');
    if (!res || !res.ok) return;
    const status = await res.json();
    if (status.status === 'running') {
      await monitorBookmark404Check(status);
    }
  } catch (err) {
    // 状態復元の失敗だけで通常のbookmark操作を妨げないよう、consoleへの記録に留めます。
    console.error('404チェック状態の復元に失敗しました:', err);
  }
}

// monitorBookmark404Check：1秒ごとに進捗を取得し、完了時に一覧と結果を表示します。
async function monitorBookmark404Check(initialStatus = null) {
  if (bookmark404Polling) return;
  bookmark404Polling = true;

  const button = document.getElementById('check-404-btn');
  button.disabled = true;
  let status = initialStatus;

  try {
    while (true) {
      if (!status) {
        const res = await apiFetch('/api/bookmarks/check-404');
        if (!res) return; // セッション切れ
        if (!res.ok) throw new Error(`状態APIエラー: ${res.status}`);
        status = await res.json();
      }

      if (status.status === 'running') {
        button.textContent = `確認中 ${status.checked}/${status.total}`;
        await new Promise(resolve => setTimeout(resolve, 1000));
        status = null;
        continue;
      }

      if (status.status === 'failed') {
        alert(status.error || '404チェックの更新処理に失敗しました');
        return;
      }

      if (status.status === 'completed') {
        // 現在の検索・タグ・ページを維持したまま、変更後のサムネイルを読み直します。
        await refreshBookmarks();

        let message = `${status.checked}件を確認しました。404: ${status.not_found}件`;
        if (status.failed > 0) {
          message += `\n通信失敗: ${status.failed}件（サムネイルは変更していません）`;
        }
        alert(message);
        return;
      }

      // idleは開始前の正常状態です。別タブの409直後に取得した場合なども安全に終了します。
      return;
    }
  } finally {
    bookmark404Polling = false;
    button.disabled = false;
    button.textContent = '404チェック';
  }
}

// ===== 検索 =====

const searchInput = document.getElementById('search-input');
let searchTimer = null;
let searchQuery = ''; // IMEの未確定文字列は他の操作でも検索条件にしない
let composing = false;

function cancelSearch() {
  clearTimeout(searchTimer);
  searchTimer = null;
}

function isIMEKey(e) {
  return e.isComposing || e.keyCode === 229;
}

function scheduleSearch() {
  cancelSearch();
  searchQuery = searchInput.value.trim();
  if (!searchQuery) {
    loadBookmarks();
    return;
  }
  // 待ち時間中に前の条件の応答が届いても描画しません。
  if (loadingURL) {
    listVersion++;
    loadingURL = '';
    setListStatus('');
  }
  searchTimer = setTimeout(() => loadBookmarks(), 150);
}

searchInput.addEventListener('compositionstart', () => {
  composing = true;
  cancelSearch();
});
searchInput.addEventListener('compositionend', () => {
  composing = false;
  scheduleSearch();
});
searchInput.addEventListener('input', e => {
  if (composing || e.isComposing) cancelSearch();
  else scheduleSearch();
});
searchInput.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || composing || isIMEKey(e)) return;
  e.preventDefault();
  const q = searchInput.value.trim();
  if (searchTimer === null && q === searchQuery && currentPage === 1 && renderedVersion === listVersion) return;
  searchQuery = q;
  loadBookmarks();
});

// ===== データ取得 =====

async function fetchUsedTags() {
  const res = await apiFetch('/api/tags');
  if (!res) return null;
  if (!res.ok) throw new Error(`タグAPIエラー: ${res.status}`);
  return (await res.json()) ?? [];
}

async function loadTags() {
  const request = fetchUsedTags();
  pendingTags = request;
  try {
    const tags = await request;
    if (!tags || request !== pendingTags) return null;
    allTags = tags;
    renderTagFilterChips();
    if (document.getElementById('tag-dropdown').style.display === 'block') {
      renderTagDropdown(document.getElementById('tag-input').value.trim());
    }
    if (!document.getElementById('bulk-tag-dropdown').hidden) {
      renderBulkTagList(document.getElementById('bulk-tag-input').value.trim());
    }
    if (!document.getElementById('bulk-tag-remove-dropdown').hidden) {
      renderBulkTagRemoveList(document.getElementById('bulk-tag-remove-input').value.trim());
    }
    return tags;
  } catch (err) {
    if (request === pendingTags) console.warn('タグ取得に失敗しました:', err);
    return null;
  } finally {
    if (request === pendingTags) pendingTags = null;
  }
}

// 同じタグの要素は再利用します。最後の紐付けが外れたときも選択解除は可能にします。
const filterChips = new Map();
function renderTagFilterChips() {
  const area = document.getElementById('tag-filter-area');
  const names = new Set();
  if (allTags.length || activeTag) names.add('__untagged__');
  allTags.forEach(t => names.add(t.name));
  if (activeTag) names.add(activeTag);
  for (const [name, chip] of filterChips) {
    if (!names.has(name)) {
      chip.remove();
      filterChips.delete(name);
    }
  }
  let next = area.firstElementChild;
  for (const name of names) {
    let chip = filterChips.get(name);
    if (!chip) {
      chip = document.createElement('span');
      chip.className = 'tag-filter-chip';
      chip.textContent = name === '__untagged__' ? 'タグなし' : name;
      chip.addEventListener('click', () => toggleTagFilter(name));
      filterChips.set(name, chip);
    }
    chip.classList.toggle('active', name === activeTag);
    if (chip !== next) area.insertBefore(chip, next);
    next = chip.nextElementSibling;
  }
  area.style.display = names.size ? 'flex' : 'none';
}

function toggleTagFilter(tagName) {
  const oldTag = activeTag;
  activeTag = activeTag === tagName ? null : tagName;
  filterChips.get(oldTag)?.classList.remove('active');
  filterChips.get(activeTag)?.classList.add('active');
  if (oldTag && (oldTag === '__untagged__' ? !allTags.length : !allTags.some(t => t.name === oldTag))) {
    renderTagFilterChips();
  }
  loadBookmarks();
}

// loadSavedPageSize：前回選んだ表示件数をブラウザから復元します。
// localStorageには文字列で保存されるため数値に変換し、許可した値だけを採用します。
function loadSavedPageSize() {
  try {
    const saved = Number(localStorage.getItem(PAGE_SIZE_STORAGE_KEY));
    return ALLOWED_PAGE_SIZES.includes(saved) ? saved : 50;
  } catch (err) {
    // ブラウザの設定でlocalStorageが使えなくても、50件表示で通常利用できます。
    console.warn('表示件数の設定を読み込めませんでした:', err);
    return 50;
  }
}

// changePageSize：表示件数を変更し、検索・タグ条件を保ったまま1ページ目へ戻ります。
function changePageSize(value) {
  const nextSize = Number(value);
  if (!ALLOWED_PAGE_SIZES.includes(nextSize)) return;

  pageSize = nextSize;
  try {
    localStorage.setItem(PAGE_SIZE_STORAGE_KEY, String(pageSize));
  } catch (err) {
    // 保存に失敗しても、現在の画面では選んだ件数をそのまま利用します。
    console.warn('表示件数の設定を保存できませんでした:', err);
  }

  loadBookmarks();
}

function setListStatus(message, failed = false) {
  const status = document.getElementById('list-status');
  status.hidden = !message;
  status.querySelector('span').textContent = message;
  status.querySelector('button').hidden = !failed;
  document.getElementById('bookmark-list').setAttribute('aria-busy', String(!!message && !failed));
}

// 更新前に開始した同条件のGETも無効化し、今の条件で読み直します。
function refreshBookmarks(page = searchTimer === null ? currentPage : 1) {
  loadingURL = '';
  return loadBookmarks(searchQuery, activeTag, page);
}

function bookmarksURL(q, tag, page) {
  const params = new URLSearchParams();
  if (q)        params.set('q',    q);
  if (tag)      params.set('tag',  tag);
  if (page > 1) params.set('page', page);
  params.set('limit', pageSize);
  return `/api/bookmarks?${params}`;
}

async function loadBookmarks(q = searchQuery, tag = activeTag, page = 1, preloadedRes = null) {
  cancelSearch();
  const url = bookmarksURL(q, tag, page);
  if (url === loadingURL) return;

  const version = ++listVersion;
  loadingURL = url;
  currentPage = page;
  setListStatus('一覧を読み込み中…');
  try {
    const res = preloadedRes ?? await apiFetch(url);
    if (!res || version !== listVersion) return;
    if (!res.ok) throw new Error(`一覧APIエラー: ${res.status}`);
    const { bookmarks, total = 0 } = await res.json();
    if (version !== listVersion) return;

    // 削除や絞り込みで現在ページがなくなった場合は最終ページを取り直します。
    const last = Math.max(1, Math.ceil(total / pageSize));
    if (page > last && total > 0) return loadBookmarks(q, tag, last);
    currentPage = Math.min(page, last);
    renderBookmarks(bookmarks ?? []);
    renderPagination(total, currentPage);
    renderedVersion = version;
    setListStatus('');
  } catch (err) {
    if (version !== listVersion) return;
    console.error('一覧取得に失敗しました:', err);
    setListStatus('一覧の取得に失敗しました', true);
  } finally {
    if (version === listVersion) loadingURL = '';
  }
}

function summaryButton(id) {
  return `<button class="ai-summary-btn" onclick="startAISummary(${id})">AI</button>`;
}

function tagListHTML(tags) {
  if (!tags?.length) return '';
  return `<div class="tag-list">${tags.map(t => `<span class="tag-badge">${escapeHtml(t.name)}</span>`).join('')}</div>`;
}

function bookmarkHTML(b) {
  return `<div class="bookmark-item" id="bookmark-${b.id}" data-id="${b.id}">

      <!-- ── サムネイル（カード上部全幅）＋チェックボックス ── -->
      <div class="bookmark-thumb-wrapper">
        <!-- チェックボックス：サムネイル左上にオーバーレイ表示します -->
        <input
          type="checkbox"
          class="bookmark-checkbox"
          onchange="toggleSelect(${b.id}, this)"
          ${selectedIds.has(b.id) ? 'checked' : ''}
        >
        <!-- サムネイルをクリックしてもURLを開けるよう a タグで包みます -->
        <a href="${escapeHtml(safeHref(b.url))}" target="_blank" rel="noopener">
          <img
            class="bookmark-thumb"
            src="${escapeHtml(b.thumbnail_url || b.image_url) || THUMB_PLACEHOLDER}"
            alt=""
            loading="lazy"
            onerror="this.src=THUMB_PLACEHOLDER"
          >
        </a>
      </div>

      <!-- ── カード本体（テキスト情報） ── -->
      <div class="bookmark-body">
        <a class="title-link" href="${escapeHtml(safeHref(b.url))}" target="_blank" rel="noopener">${escapeHtml(b.title || b.url)}</a>
        <div class="bookmark-url">${escapeHtml(b.url)}</div>
        ${b.author  ? `<div class="author">${escapeHtml(b.author)}</div>` : ''}
        ${b.excerpt ? `<div class="excerpt">${escapeHtml(b.excerpt)}</div>` : ''}
        ${tagListHTML(b.tags)}
        <!-- フッター：日付（左）と保存済みbookmarkへの操作ボタン（右） -->
        <div class="bookmark-footer">
          <div class="date">${new Date(b.created_at).toLocaleDateString('ja-JP')}</div>
          <div class="bookmark-actions">
            <button class="edit-btn"   onclick="openEditModal(${b.id})">編集</button>
            ${henjiSummaryAvailable ? summaryButton(b.id) : ''}
            <button class="delete-btn" onclick="deleteBookmark(${b.id})">削除</button>
          </div>
        </div>
      </div>

    </div>`;
}

function sameTags(a, b) {
  return a.length === b.length && a.every((t, i) => t.id === b[i].id && t.name === b[i].name);
}

// 変わった項目だけを更新し、チェックボックス・画像・フォーカスのあるボタンを残します。
function updateCard(b) {
  const old = bookmarkMap.get(b.id);
  const card = document.getElementById(`bookmark-${b.id}`);
  if (old.url !== b.url) {
    card.querySelectorAll('a').forEach(a => a.href = safeHref(b.url));
    card.querySelector('.bookmark-url').textContent = b.url;
  }
  if (old.title !== b.title || old.url !== b.url) {
    card.querySelector('.title-link').textContent = b.title || b.url;
  }
  // 前回失敗して代替画像になった場合だけ、同じURLでも再試行します。
  const image = card.querySelector('.bookmark-thumb');
  const src = b.thumbnail_url || b.image_url || THUMB_PLACEHOLDER;
  if (image.getAttribute('src') !== src) image.src = src;
  if (old.author !== b.author || old.excerpt !== b.excerpt) {
    card.querySelectorAll('.author, .excerpt').forEach(el => el.remove());
    card.querySelector('.bookmark-url').insertAdjacentHTML('afterend',
      (b.author ? `<div class="author">${escapeHtml(b.author)}</div>` : '') +
      (b.excerpt ? `<div class="excerpt">${escapeHtml(b.excerpt)}</div>` : ''));
  }
  if (!sameTags(old.tags ?? [], b.tags ?? [])) {
    card.querySelector('.tag-list')?.remove();
    card.querySelector('.bookmark-footer').insertAdjacentHTML('beforebegin', tagListHTML(b.tags));
  }
  if (old.created_at !== b.created_at) {
    card.querySelector('.date').textContent = new Date(b.created_at).toLocaleDateString('ja-JP');
  }
  bookmarkMap.set(b.id, b);
  return card;
}

function renderBookmarks(bookmarks) {
  const list = document.getElementById('bookmark-list');
  const ids = new Set(bookmarks.map(b => b.id));
  for (const id of selectedIds) {
    if (!ids.has(id)) selectedIds.delete(id);
  }
  updateBulkBar();

  // 新規ページはまとめて生成し、検索や再取得で残るカードはその場で更新します。
  if (!bookmarks.some(b => bookmarkMap.has(b.id))) {
    bookmarkMap.clear();
    list.innerHTML = bookmarks.length ? bookmarks.map(bookmarkHTML).join('') : '<p>ブックマークはまだありません。</p>';
    bookmarks.forEach(b => bookmarkMap.set(b.id, b));
    return;
  }
  for (const id of bookmarkMap.keys()) {
    if (!ids.has(id)) {
      document.getElementById(`bookmark-${id}`).remove();
      bookmarkMap.delete(id);
    }
  }
  let next = list.firstElementChild;
  for (const b of bookmarks) {
    if (bookmarkMap.has(b.id)) {
      const card = updateCard(b);
      if (card !== next) list.insertBefore(card, next);
      next = card.nextElementSibling;
    } else {
      if (next) next.insertAdjacentHTML('beforebegin', bookmarkHTML(b));
      else list.insertAdjacentHTML('beforeend', bookmarkHTML(b));
      bookmarkMap.set(b.id, b);
    }
  }
}

// ===== タグ管理 =====

// タグ管理モーダルを開きます。全タグ（未使用含む）を取得して表示します。
async function openTagManager() {
  document.getElementById('tag-manager-overlay').classList.add('open');
  await renderTagManagerList();
}

function closeTagManager() {
  document.getElementById('tag-manager-overlay').classList.remove('open');
}

function onTagManagerOverlayClick(e) {
  if (e.target === document.getElementById('tag-manager-overlay')) closeTagManager();
}

// タグ管理モーダルに表示中のタグ名を ID で引くためのマップです。
// onclick にタグ名を文字列として埋め込むと ' や \ で壊れるため、ID経由で引きます。
// （未使用タグは allTags に含まれないため、bookmarkMap と同様に専用のMapを持ちます）
const tagManagerMap = new Map(); // Map<id: number, name: string>

// 全タグ一覧を描画します。
// ?all=1 で未使用タグも取得します。使用中タグとの区別は usedIds で判定します。
async function renderTagManagerList(usedTagsPromise = fetchUsedTags()) {
  const listEl = document.getElementById('tag-manager-list');
  listEl.innerHTML = '<p style="color:#888; font-size:0.85rem;">読み込み中...</p>';

  // 全タグ（未使用含む）と使用中タグを並行取得します。
  let allTagsList, usedTagsList;
  try {
    const [allRes, used] = await Promise.all([apiFetch('/api/tags?all=1'), usedTagsPromise]);
    if (!allRes?.ok || !used) throw new Error();
    allTagsList = await allRes.json() ?? [];
    usedTagsList = used;
  } catch (err) {
    listEl.textContent = 'タグの取得に失敗しました。もう一度開いてください。';
    return;
  }

  // 使用中タグのIDをSetに入れてO(1)で参照できるようにします。
  const usedIds = new Set(usedTagsList.map(t => t.id));

  if (allTagsList.length === 0) {
    listEl.innerHTML = '<p style="color:#888; font-size:0.85rem;">タグがありません。</p>';
    return;
  }

  // 表示するタグを Map に記録します（deleteTag が ID から名前を引けるように）。
  tagManagerMap.clear();
  allTagsList.forEach(t => tagManagerMap.set(t.id, t.name));

  listEl.innerHTML = allTagsList.map(t => {
    const isUsed = usedIds.has(t.id);
    return `
      <div class="tag-manager-item ${isUsed ? '' : 'unused'}">
        <span>${escapeHtml(t.name)}${isUsed ? '' : ' <small>(未使用)</small>'}</span>
        <button class="tag-delete-btn" onclick="deleteTag(${t.id})">削除</button>
      </div>
    `;
  }).join('');
}

// タグを削除します。削除後は一覧を再描画します。
// タグ名は onclick の引数ではなく tagManagerMap から ID で引きます。
async function deleteTag(id) {
  const name = tagManagerMap.get(id) ?? '';
  if (!confirm(`タグ「${name}」を削除しますか？\n※このタグが付いたブックマークからも外れます。`)) return;

  const res = await apiFetch(`/api/tags/${id}`, { method: 'DELETE' });
  if (!res) return; // セッション切れ
  if (!res.ok) {
    alert('削除に失敗しました');
    return;
  }

  // 削除したタグがアクティブフィルターだった場合は解除します。
  if (activeTag === name) activeTag = null;
  await Promise.all([renderTagManagerList(loadTags()), refreshBookmarks()]);
}

// ===== ページネーション =====

// 指定ページに移動します。検索・タグフィルターの状態を維持します。
function goToPage(page) {
  loadBookmarks(searchQuery, activeTag, page);
  // ページ移動時は画面上部に戻します。
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// 表示するページ番号の配列を生成します。
// 「…」は文字列 '...' として含めます。
// 例: current=7, total=20 → [1, '...', 5, 6, 7, 8, 9, '...', 20]
function getPageNumbers(current, total) {
  // ページ数が少ない場合はすべて表示します。
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }

  const delta = 2; // 現在ページの前後に何ページ表示するか
  const pages = [];

  // 先頭ページは常に表示します。
  pages.push(1);

  const left  = current - delta;
  const right = current + delta;

  // 先頭ページと左端の間が離れていれば「…」を入れます。
  if (left > 2) pages.push('...');

  // 現在ページ周辺を表示します（先頭・末尾と重複しないよう範囲を絞ります）。
  for (let p = Math.max(2, left); p <= Math.min(total - 1, right); p++) {
    pages.push(p);
  }

  // 右端と末尾ページの間が離れていれば「…」を入れます。
  if (right < total - 1) pages.push('...');

  // 末尾ページは常に表示します。
  pages.push(total);

  return pages;
}

// ページネーションUIを描画します。
// total（総件数）と currentPage から表示内容を決めます。
let paginationKey = '';
function renderPagination(total, page) {
  const totalPages = Math.ceil(total / pageSize);
  const key = `${totalPages}/${page}`;
  if (key === paginationKey) return;
  paginationKey = key;
  const containers = document.querySelectorAll('.pagination-container');

  // 1ページに収まる場合は表示しません。
  if (totalPages <= 1) {
    containers.forEach(el => {
      el.innerHTML = '';
    });
    return;
  }

  const pageNums = getPageNumbers(page, totalPages);

  // 「前へ」ボタン
  let html = '<div class="pagination">';
  html += `<button ${page <= 1 ? 'disabled' : `onclick="goToPage(${page - 1})"`}>← 前へ</button>`;

  // ページ番号ボタン（または「…」）
  for (const p of pageNums) {
    if (p === '...') {
      html += '<span class="pagination-ellipsis">…</span>';
    } else if (p === page) {
      html += `<button class="page-current">${p}</button>`;
    } else {
      html += `<button onclick="goToPage(${p})">${p}</button>`;
    }
  }

  // 「次へ」ボタン
  html += `<button ${page >= totalPages ? 'disabled' : `onclick="goToPage(${page + 1})"`}>次へ →</button>`;
  html += '</div>';

  // 同じページ操作を一覧の上部と下部へ描画します。
  containers.forEach(el => {
    el.innerHTML = html;
  });
}

// safeHref：リンクにして安全なURLだけをそのまま返します。
// "javascript:alert(1)" のようなURLを href に入れるとクリックでスクリプトが
// 実行されてしまうため、http / https 以外は無害な "#" に置き換えます。
// （インポート機能で他人が作ったブックマークファイルを取り込む経路があるため）
function safeHref(url) {
  return /^https?:\/\//i.test(url) ? url : '#';
}

// XSS対策：ユーザーデータをHTMLに埋め込む前にエスケープします。
// < > & " ' などの特殊文字をHTMLエンティティに変換することで、
// 悪意あるスクリプトが実行されるのを防ぎます。
function escapeHtml(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ===== モーダル =====

let modalVersion = 0;
let pendingWrite = null;
const form = document.getElementById('bookmark-form');
const submitButton = document.getElementById('modal-submit-btn');
const cancelButton = form.querySelector('.btn-cancel');

function setFormBusy(busy, message = '', { saving = false } = {}) {
  // 詳細やタグの取得はキャンセル可。保存中は結果が確定するまで入力を保持します。
  cancelButton.disabled = saving;
  form.setAttribute('aria-busy', String(busy));
  form.querySelectorAll('input, textarea, button:not(.btn-cancel)').forEach(el => el.disabled = busy);
  if (busy) document.getElementById('tag-dropdown').style.display = 'none';
  const status = document.getElementById('modal-status');
  status.textContent = message;
  status.hidden = !message;
}

function showBookmarkForm(id) {
  modalVersion++;
  editingId = id;
  pendingImageUrl = '';
  selectedTags = [];
  form.reset();
  renderSelectedTags();
  document.getElementById('tag-dropdown').style.display = 'none';
  document.getElementById('input-title').placeholder = 'タイトル';
  document.getElementById('modal-box').classList.toggle('editing', id !== null);
  document.getElementById('modal-heading').textContent = id === null ? 'ブックマークを追加' : 'ブックマークを編集';
  submitButton.textContent = id === null ? '登録' : '更新';
  document.getElementById('modal-overlay').classList.add('open');
  return modalVersion;
}

async function openModal() {
  const version = showBookmarkForm(null);
  if (pendingWrite) {
    setFormBusy(true, '保存処理の完了を待っています…');
    await pendingWrite;
    if (version !== modalVersion) return;
  }
  setFormBusy(false);
  document.getElementById('input-url').focus();
}

// 一覧にない最新の抜粋・タグを取得するまではフォームを送信できません。
async function openEditModal(id) {
  const version = showBookmarkForm(id);
  setFormBusy(true, '最新データを取得中…');
  try {
    if (pendingWrite) await pendingWrite;
    if (version !== modalVersion) return;
    const res = await apiFetch(`/api/bookmarks/${id}`);
    if (!res || version !== modalVersion) return;
    if (!res.ok) throw new Error(await res.text());
    const b = await res.json();
    if (version !== modalVersion) return;
    if (b?.id !== id || !b.url || typeof b.excerpt !== 'string') throw new Error('取得データが不正です');

    document.getElementById('input-url').value     = b.url;
    document.getElementById('input-title').value   = b.title   ?? '';
    document.getElementById('input-author').value  = b.author  ?? '';
    document.getElementById('input-excerpt').value = b.excerpt ?? '';
    selectedTags = b.tags ?? [];
    renderSelectedTags();
    pendingImageUrl = b.image_url ?? '';
    setFormBusy(false);
    document.getElementById('input-title').focus();
  } catch (err) {
    if (version !== modalVersion) return;
    closeModal();
    alert(err.message || 'ブックマークの取得に失敗しました');
  }
}

// カード上の保存済みbookmarkから要約を開始します。編集フォームを経由させないため、
// 未保存のExcerptを通常更新で上書きする導線を作りません。
// 完了通知・ポーリング・ボタン無効化はMVPの対象外です。
async function startAISummary(id) {
  if (!henjiSummaryAvailable || !Number.isInteger(id)) return;

  const confirmed = window.confirm('AI要約が完了すると、現在の「メモ・抜粋」を自動で上書きします。開始しますか？');
  if (!confirmed) return;

  await apiFetch(`/api/bookmarks/${id}/summary`, { method: 'POST' });
}

// モーダルを閉じます。
function closeModal() {
  modalVersion++;
  document.getElementById('modal-overlay').classList.remove('open');
}

// オーバーレイ（背景の暗い部分）をクリックしたときだけ閉じます。
// モーダルボックス内のクリックは伝播しますが、ここで除外します。
function onOverlayClick(e) {
  if (!cancelButton.disabled && e.target === document.getElementById('modal-overlay')) {
    closeModal();
  }
}

// ===== フォーム送信 =====

// URLのblurでメタデータを自動取得します。
// 追加モード：タイトル・著者・抜粋・画像URLをすべて取得します。
// 編集モード：画像URLが未設定の場合のみ取得します（既存テキストは上書きしません）。
document.getElementById('input-url').addEventListener('blur', async () => {
  const version = modalVersion;
  if (submitButton.disabled || !document.getElementById('modal-overlay').classList.contains('open')) return;
  const url = document.getElementById('input-url').value.trim();
  if (!url) return;

  const isEditMode = editingId !== null;
  const titleInput = document.getElementById('input-title');

  // 編集モードでタイトルが入力済み、かつ画像も取得済みなら何もしません。
  if (isEditMode && pendingImageUrl) return;
  // 追加モードでタイトルが入力済みなら上書きしません（画像は取得します）。
  const skipText = isEditMode || titleInput.value.trim() !== '';

  titleInput.placeholder = '取得中...';
  let meta;
  try {
    const res = await apiFetch('/api/fetch-metadata', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    if (!res?.ok) return;
    meta = await res.json();
  } catch (err) {
    return;
  } finally {
    if (version === modalVersion) titleInput.placeholder = 'タイトル';
  }
  if (version !== modalVersion || cancelButton.disabled || document.getElementById('input-url').value.trim() !== url) return;

  // テキスト系フィールドは追加モード・未入力のときだけ自動入力します。
  if (!skipText) {
    if (meta.title   && !titleInput.value)
      titleInput.value = meta.title;
    if (meta.excerpt && !document.getElementById('input-excerpt').value)
      document.getElementById('input-excerpt').value = meta.excerpt;
    if (meta.author  && !document.getElementById('input-author').value)
      document.getElementById('input-author').value = meta.author;
  }

  // 画像URLは追加・編集モードともに未設定のときだけ保存します。
  if (meta.image_url && !pendingImageUrl)
    pendingImageUrl = meta.image_url;
});

// 保存と一括操作を重ねず、再度開く編集画面にも未反映の変更を読ませません。
function runWrite(action) {
  if (pendingWrite) return;
  const session = sessionVersion;
  setBulkBusy(true);
  pendingWrite = action().finally(() => {
    if (session !== sessionVersion) return;
    pendingWrite = null;
    setBulkBusy(false);
  });
  return pendingWrite;
}

// 一覧はID降順。検索対象の変更・タグ条件からの離脱・別の一覧取得との競合時は
// 件数やページ境界をサーバーで再計算し、それ以外は成功したカードだけを更新します。
function applyChanges(version, changes, added, removed, { bulk = false } = {}) {
  // 一括更新は最新の本文を返さないため、検索時は抜粋等の非同期変更も再評価します。
  const reload = version !== listVersion || searchTimer !== null || (bulk && searchQuery) || changes.some(b => {
    const old = bookmarkMap.get(b.id);
    if (!old) return true;
    if (searchQuery && ['title', 'url', 'excerpt', 'created_at'].some(key => old[key] !== b[key])) return true;
    if (activeTag === '__untagged__') return b.tags?.length > 0;
    return activeTag && !b.tags?.some(t => t.name === activeTag);
  });
  if (!reload) changes.forEach(updateCard);

  // 他の表示中カードに残るタグは、引き続き使用中と判断できます。
  let reloadTags = added.some(t => pendingTags || !isUsedTag(t));
  if (removed.length) {
    const visible = new Set();
    for (const b of bookmarkMap.values()) b.tags?.forEach(tag => visible.add(tag.id));
    reloadTags ||= !!pendingTags || reload || removed.some(t => !visible.has(t.id));
  }
  return Promise.all([reload && refreshBookmarks(), reloadTags && loadTags()]);
}

function isUsedTag(tag) {
  return allTags.some(t => t.id === tag.id && t.name === tag.name);
}

form.addEventListener('submit', e => {
  e.preventDefault();
  if (submitButton.disabled || !document.getElementById('modal-overlay').classList.contains('open')) return;
  runWrite(saveBookmark);
});

async function saveBookmark() {
  const id = editingId;
  const version = modalVersion;
  const session = sessionVersion;
  const viewVersion = renderedVersion;
  const previous = bookmarkMap.get(id);
  const payload = {
    url:       document.getElementById('input-url').value,
    title:     document.getElementById('input-title').value,
    author:    document.getElementById('input-author').value,
    excerpt:   document.getElementById('input-excerpt').value,
    image_url: pendingImageUrl, // メタデータ取得 or 編集で引き継いだOG画像URL
    tags:      selectedTags.map(t => ({ id: t.id })),
  };

  setFormBusy(true, '保存中…', { saving: true });
  submitButton.textContent = '保存中…';
  try {
    const res = await apiFetch(id === null ? '/api/bookmarks' : `/api/bookmarks/${id}`, {
      method: id === null ? 'POST' : 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res) return;
    if (!res.ok) {
      const message = (await res.text()).trim();
      throw new Error(message || (id === null ? '登録に失敗しました' : '更新に失敗しました'));
    }
    const saved = await res.json().catch(() => null);
    if (session !== sessionVersion) return;
    if (version === modalVersion) closeModal();
    if (id === null || !previous || saved?.id !== id || !saved.url) {
      const reloadTags = id !== null || !saved || saved.tags?.some(t => pendingTags || !isUsedTag(t));
      await Promise.all([refreshBookmarks(), reloadTags && loadTags()]);
      return;
    }
    const before = previous.tags ?? [];
    const after = saved.tags ?? [];
    const added = after.filter(t => !before.some(tag => tag.id === t.id && tag.name === t.name));
    const removed = before.filter(t => !after.some(tag => tag.id === t.id));
    await applyChanges(viewVersion, [saved], added, removed);
  } catch (err) {
    if (version !== modalVersion) return;
    submitButton.textContent = id === null ? '登録' : '更新';
    setFormBusy(false);
    alert(err.message || '保存に失敗しました');
  }
}

// ===== タグオートコンプリート =====

async function findOrCreateTag(name) {
  // 初期表示が先行しても、既存タグの照合は最新の取得結果を待ちます。
  const session = sessionVersion;
  while (pendingTags) {
    await pendingTags;
    if (session !== sessionVersion) return null;
  }
  const lowerName = name.toLowerCase();
  const existing = allTags.find(t => t.name.toLowerCase() === lowerName);
  if (existing) return existing;

  const res = await apiFetch('/api/tags', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!res) return null;
  if (!res.ok) throw new Error('タグの作成に失敗しました');
  return res.json();
}

function setupTagInput() {
  if (tagInputInitialized) return;
  tagInputInitialized = true;

  const input    = document.getElementById('tag-input');
  const dropdown = document.getElementById('tag-dropdown');

  // 入力のたびにドロップダウン候補を更新します。
  input.addEventListener('input', () => {
    renderTagDropdown(input.value.trim());
  });

  // Enterキーでタグを確定します。
  // ドロップダウンに完全一致があれば選択、なければ新規作成します。
  input.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' || isIMEKey(e)) return;
    e.preventDefault(); // フォーム送信を阻止します

    const name = input.value.trim();
    if (!name) return;

    // すでに選択済みのタグは追加しません。
    if (selectedTags.some(t => t.name.toLowerCase() === name.toLowerCase())) {
      input.value = '';
      dropdown.style.display = 'none';
      return;
    }

    const version = modalVersion;
    setFormBusy(true, 'タグを確認中…');
    try {
      const tag = await findOrCreateTag(name);
      if (version === modalVersion && tag) selectTag(tag.id, tag.name);
    } catch (err) {
      if (version === modalVersion) alert('タグの作成に失敗しました');
    } finally {
      if (version === modalVersion) {
        setFormBusy(false);
        input.focus();
      }
    }
  });

  // モーダル外をクリックしたらドロップダウンを閉じます。
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#tag-input-area')) {
      dropdown.style.display = 'none';
    }
  });
}

// タグ候補のドロップダウンを描画します。
function renderTagDropdown(query) {
  const dropdown = document.getElementById('tag-dropdown');
  if (!query) {
    dropdown.style.display = 'none';
    return;
  }

  const selectedTagIds = selectedTags.map(t => t.id);
  const filtered = allTags.filter(t =>
    t.name.toLowerCase().includes(query.toLowerCase()) && !selectedTagIds.includes(t.id)
  );

  if (filtered.length === 0) {
    // 候補がなくても「Enterで新規作成できる」ヒントを表示します。
    dropdown.innerHTML = `<div class="tag-dropdown-item" style="color:#888;">Enter で「${escapeHtml(query)}」を新規作成</div>`;
    dropdown.style.display = 'block';
    return;
  }

  // タグ名を onclick に直接埋め込まず、IDから引く方式にします（' や \ 対策）。
  dropdown.innerHTML = filtered.map(t =>
    `<div class="tag-dropdown-item" onclick="selectTagById(${t.id})">${escapeHtml(t.name)}</div>`
  ).join('');
  dropdown.style.display = 'block';
}

// IDからタグを引いて選択します（onclick用の安全な入口）。
function selectTagById(id) {
  const t = allTags.find(t => t.id === id);
  if (t) selectTag(t.id, t.name);
}

function selectTag(id, name) {
  selectedTags.push({ id, name });
  renderSelectedTags();
  document.getElementById('tag-input').value = '';
  document.getElementById('tag-dropdown').style.display = 'none';
}

function renderSelectedTags() {
  const area  = document.getElementById('tag-input-area');
  const input = document.getElementById('tag-input');
  area.querySelectorAll('.tag-selected-badge').forEach(el => el.remove());
  selectedTags.forEach(t => {
    const badge = document.createElement('span');
    badge.className = 'tag-selected-badge';
    badge.innerHTML = `${escapeHtml(t.name)}<button type="button" onclick="removeTag(${t.id})">×</button>`;
    area.insertBefore(badge, input);
  });
}

function removeTag(id) {
  selectedTags = selectedTags.filter(t => t.id !== id);
  renderSelectedTags();
}

// ===== バッチ選択・一括削除 =====

// チェックボックスの変化を受け取り、selectedIds（Set）を更新します。
// Set は同じ値を重複して持たないため、選択管理に適しています。
function toggleSelect(id, checkbox) {
  if (checkbox.checked) {
    selectedIds.add(id);
  } else {
    selectedIds.delete(id);
  }
  updateBulkBar();

  // 初回選択と重なるときだけ、同じ位置で解除できるようバーを持ち上げます。
  if (checkbox.checked && selectedIds.size === 1) {
    const bar = document.getElementById('bulk-bar');
    const rect = bar.getBoundingClientRect();
    const box = checkbox.getBoundingClientRect();
    if (box.bottom > rect.top && box.top < rect.bottom) {
      bar.style.setProperty('--bulk-lift', `${rect.bottom - box.top + 8}px`);
      window.addEventListener('scroll', resetBulkBarPosition);
    }
  }
}

function resetBulkBarPosition() {
  window.removeEventListener('scroll', resetBulkBarPosition);
  document.getElementById('bulk-bar').style.removeProperty('--bulk-lift');
}

// 折り返しを含むバーの高さだけ末尾に余白を確保します。最後の解除で
// ページ末尾のスクロール位置が跳ねないように、非表示時には縮めません。
new ResizeObserver(([entry]) => {
  const height = entry.target.offsetHeight;
  if (height) {
    document.documentElement.style.setProperty('--bulk-space', `calc(${height + 16}px + env(safe-area-inset-bottom))`);
  }
}).observe(document.getElementById('bulk-bar'));

function setBulkBusy(busy) {
  const bar = document.getElementById('bulk-bar');
  bar.setAttribute('aria-busy', String(busy));
  bar.querySelectorAll('button').forEach(button => button.disabled = busy);
  updateBulkBar();
}

function updateBulkBar() {
  const bar = document.getElementById('bulk-bar');
  const count = selectedIds.size;
  if (count > 0) {
    bar.classList.add('visible');
    const busy = bar.getAttribute('aria-busy') === 'true';
    document.getElementById('bulk-count').textContent = busy ? '処理中…' : `${count}件選択中`;
  } else {
    bar.classList.remove('visible');
    resetBulkBarPosition();
    closeBulkTagDropdown();
    closeBulkTagRemoveDropdown();
  }
}

// 選択をすべて解除してバッチ操作バーを非表示にします。
function clearSelection() {
  selectedIds.clear();
  // チェックボックスの見た目もリセットします。
  document.querySelectorAll('.bookmark-checkbox').forEach(cb => cb.checked = false);
  updateBulkBar();
}

// 現在表示中のブックマークをすべて選択します。
// data-id 属性からIDを取得して selectedIds に追加します。
function selectAll() {
  document.querySelectorAll('.bookmark-item[data-id]').forEach(el => {
    const id = parseInt(el.dataset.id, 10);
    selectedIds.add(id);
    const cb = el.querySelector('.bookmark-checkbox');
    if (cb) cb.checked = true;
  });
  updateBulkBar();
}

// ===== 一括タグ追加 =====

// 「タグを追加」ボタンでドロップダウンの表示・非表示を切り替えます。
function toggleBulkTagDropdown() {
  const dropdown = document.getElementById('bulk-tag-dropdown');
  if (dropdown.hidden) {
    dropdown.hidden = false;
    const input = document.getElementById('bulk-tag-input');
    input.value = '';
    renderBulkTagList(''); // 全タグを初期表示します
    input.focus();
  } else {
    closeBulkTagDropdown();
  }
}

// 入力に応じてタグ候補リストを絞り込みます。
function renderBulkTagList(query) {
  const list = document.getElementById('bulk-tag-list');
  const q = query.toLowerCase();

  const filtered = allTags.filter(t =>
    t.name.toLowerCase().includes(q)
  );

  if (filtered.length === 0 && query === '') {
    list.innerHTML = '<div class="bulk-tag-item" style="color:#999; cursor:default;">タグがありません</div>';
    return;
  }

  let html = filtered.map(t =>
    `<div class="bulk-tag-item" onclick="bulkAddTag(${t.id})">${escapeHtml(t.name)}</div>`
  ).join('');

  // 完全一致するタグがなければ「Enterで新規作成」のヒントを出します。
  const exactMatch = allTags.some(t => t.name.toLowerCase() === q);
  if (query && !exactMatch) {
    html += `<div class="bulk-tag-item" style="color:#888; border-top:1px solid #eee;">
      Enter で「${escapeHtml(query)}」を新規作成
    </div>`;
  }

  list.innerHTML = html;
}

function closeBulkTagDropdown() {
  document.getElementById('bulk-tag-dropdown').hidden = true;
}

// ドロップダウン内の入力欄のイベントを設定します。
// DOMContentLoaded 後にまとめて登録します。
document.addEventListener('DOMContentLoaded', () => {
  const input = document.getElementById('bulk-tag-input');

  // 文字を入力するたびに候補を絞り込みます。
  input.addEventListener('input', () => {
    renderBulkTagList(input.value.trim());
  });

  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || isIMEKey(e)) return;
    e.preventDefault();
    const name = input.value.trim();
    if (name) bulkAddTag(null, name);
  });
});

// ===== タグ一括削除ドロップダウン =====

function toggleBulkTagRemoveDropdown() {
  const dropdown = document.getElementById('bulk-tag-remove-dropdown');
  if (dropdown.hidden) {
    dropdown.hidden = false;
    const input = document.getElementById('bulk-tag-remove-input');
    input.value = '';
    renderBulkTagRemoveList('');
    input.focus();
  } else {
    closeBulkTagRemoveDropdown();
  }
}

function closeBulkTagRemoveDropdown() {
  document.getElementById('bulk-tag-remove-dropdown').hidden = true;
}

// 削除候補は「選択中のブックマークが持つタグ」だけ表示します。
function renderBulkTagRemoveList(query) {
  const list = document.getElementById('bulk-tag-remove-list');
  const q = query.toLowerCase();

  // 選択中ブックマークが持つタグIDを集めます（重複なし）。
  const tagIdSet = new Set();
  for (const id of selectedIds) {
    const b = bookmarkMap.get(id);
    if (b && b.tags) b.tags.forEach(t => tagIdSet.add(t.id));
  }

  // そのタグIDに対応するタグオブジェクトを allTags から引きます。
  const removable = allTags.filter(t =>
    tagIdSet.has(t.id) && t.name.toLowerCase().includes(q)
  );

  if (removable.length === 0) {
    list.innerHTML = '<div class="bulk-tag-item" style="color:#999; cursor:default;">対象タグがありません</div>';
    return;
  }

  list.innerHTML = removable.map(t =>
    `<div class="bulk-tag-item" onclick="bulkRemoveTag(${t.id})">${escapeHtml(t.name)}</div>`
  ).join('');
}

// 削除候補の入力欄イベントは DOMContentLoaded でまとめて登録します。
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('bulk-tag-remove-input').addEventListener('input', (e) => {
    renderBulkTagRemoveList(e.target.value.trim());
  });
});

// ドロップダウン以外をクリックしたら両方閉じます。
document.addEventListener('click', (e) => {
  if (!e.target.closest('#bulk-tag-dropdown-wrapper')) {
    closeBulkTagDropdown();
  }
  if (!e.target.closest('#bulk-tag-remove-dropdown-wrapper')) {
    closeBulkTagRemoveDropdown();
  }
});

function bulkAddTag(tagId, name) {
  return changeBulkTag('POST', tagId, name);
}

function bulkRemoveTag(tagId) {
  return changeBulkTag('DELETE', tagId);
}

// 作成・送信中の選択変更は次回の操作にのみ反映します。
function changeBulkTag(method, tagId, name) {
  const targets = [...selectedIds].map(id => bookmarkMap.get(id));
  if (!targets.length) return;
  const version = renderedVersion;
  const session = sessionVersion;
  const adding = method === 'POST';
  closeBulkTagDropdown();
  closeBulkTagRemoveDropdown();

  return runWrite(async () => {
    try {
      const tag = name ? await findOrCreateTag(name) : allTags.find(t => t.id === tagId);
      if (!tag || session !== sessionVersion) return;
      const res = await apiFetch('/api/bookmarks/bulk/tags', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookmark_ids: targets.map(b => b.id), tag_ids: [tag.id] }),
      });
      if (!res) return;
      if (!res.ok) throw new Error();

      // 204 は全対象の成功。タグの順番は一覧APIと同じ名前順にします。
      const changes = [];
      for (const b of targets) {
        const tags = b.tags ?? [];
        if (tags.some(t => t.id === tag.id) === adding) continue;
        const next = adding
          ? [...tags, tag].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
          : tags.filter(t => t.id !== tag.id);
        changes.push({ ...b, tags: next });
      }
      await applyChanges(version, changes, adding ? [tag] : [], adding ? [] : [tag], { bulk: true });
    } catch (err) {
      if (session === sessionVersion) alert(adding ? 'タグの一括追加に失敗しました' : 'タグの一括削除に失敗しました');
    }
  });
}

// 選択中のブックマークをまとめて削除します。
function bulkDelete() {
  const ids = [...selectedIds];
  if (pendingWrite || !ids.length || !confirm(`選択中の ${ids.length} 件を削除しますか？`)) return;
  const session = sessionVersion;
  return runWrite(async () => {
    try {
      const res = await apiFetch('/api/bookmarks', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
      if (!res) return;
      if (!res.ok) throw new Error();
      for (const id of ids) {
        selectedIds.delete(id);
        const checkbox = document.querySelector(`#bookmark-${id} .bookmark-checkbox`);
        if (checkbox) checkbox.checked = false;
      }
      updateBulkBar();
      await Promise.all([refreshBookmarks(), loadTags()]);
    } catch (err) {
      if (session === sessionVersion) alert('一括削除に失敗しました');
    }
  });
}

// ===== インポート・削除 =====

async function importBookmarks(input) {
  const file = input.files[0];
  if (!file) return;
  const formData = new FormData();
  formData.append('file', file);
  const res = await apiFetch('/api/import', { method: 'POST', body: formData });
  if (!res) return; // セッション切れ
  if (res.ok) {
    const result = await res.json();
    alert(`インポート完了: ${result.imported}件追加、${result.skipped}件スキップ`);
    await Promise.all([loadTags(), refreshBookmarks(1)]);
  } else {
    alert('インポートに失敗しました');
  }
  input.value = '';
}

async function deleteBookmark(id) {
  if (!confirm('削除しますか？')) return;
  const res = await apiFetch(`/api/bookmarks/${id}`, { method: 'DELETE' });
  if (!res) return; // セッション切れ
  if (res.ok) {
    await Promise.all([refreshBookmarks(), loadTags()]);
  } else {
    alert('削除に失敗しました');
  }
}
