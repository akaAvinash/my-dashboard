'use strict';

/* ============================== Constants ============================== */

const STORAGE_KEY = 'urlDashboard:v1:state';
const LAST_EXPORT_KEY = 'urlDashboard:v1:lastExport';
const FAVICON_TIMEOUT_MS = 2000;

/* ============================== State ============================== */

let appState = { categories: [], pinnedOrder: [] };
let searchQuery = '';
let dragCtx = null; // { kind: 'category'|'quick', catId, url, overIndex }

// modal context
let linkModalCtx = { mode: 'add', catId: null, url: null };
let categoryModalCtx = { mode: 'add', catId: null };
let duplicateAcknowledged = false;

/* ============================== Utilities ============================== */

function $(id) { return document.getElementById(id); }

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function slugify(str) {
  return String(str)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'category';
}

function uniqueCategoryId(base) {
  let id = slugify(base);
  const existing = new Set(appState.categories.map(c => c.id));
  if (!existing.has(id)) return id;
  let n = 2;
  while (existing.has(`${id}-${n}`)) n++;
  return `${id}-${n}`;
}

function normalizeUrlForCompare(url) {
  let u = String(url || '').trim().toLowerCase();
  u = u.replace(/^https?:\/\//, '').replace(/^www\./, '');
  u = u.replace(/\/+$/, '');
  return u;
}

function ensureProtocol(url) {
  const u = String(url || '').trim();
  if (!u) return u;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) return u;
  return 'https://' + u;
}

function hostnameOf(url) {
  try { return new URL(ensureProtocol(url)).hostname; }
  catch (e) { return ''; }
}

function hashString(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h << 5) - h + str.charCodeAt(i);
    h |= 0;
  }
  return Math.abs(h);
}

function colorForName(name) {
  const hue = hashString(name || '?') % 360;
  return `hsl(${hue}, 62%, 42%)`;
}

function showToast(msg, ms = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { el.hidden = true; }, ms);
}

/* ============================== Serialization ============================== */

function jsonStr(v) { return JSON.stringify(v); }

// Produces the canonical, git-diff-friendly links.json text:
// one link object per line, stable key order, links alphabetized by name.
function serializeCategories(categories) {
  const lines = [];
  lines.push('{');
  lines.push('  "categories": [');
  categories.forEach((cat, ci) => {
    lines.push('    {');
    lines.push(`      "id": ${jsonStr(cat.id)},`);
    lines.push(`      "name": ${jsonStr(cat.name)},`);
    lines.push(`      "icon": ${jsonStr(cat.icon)},`);
    const sorted = [...cat.links].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    if (sorted.length === 0) {
      lines.push('      "links": []');
    } else {
      lines.push('      "links": [');
      sorted.forEach((link, li) => {
        const obj = `{ "name": ${jsonStr(link.name)}, "url": ${jsonStr(link.url)}, "note": ${jsonStr(link.note || '')}, "pinned": ${!!link.pinned} }`;
        lines.push('        ' + obj + (li < sorted.length - 1 ? ',' : ''));
      });
      lines.push('      ]');
    }
    lines.push('    }' + (ci < categories.length - 1 ? ',' : ''));
  });
  lines.push('  ]');
  lines.push('}');
  return lines.join('\n') + '\n';
}

/* ============================== Persistence ============================== */

function persistState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
}

function derivePinnedOrder(categories) {
  const order = [];
  categories.forEach(cat => cat.links.forEach(l => { if (l.pinned) order.push(l.url); }));
  return order;
}

async function loadInitialState() {
  let fileData = { categories: [] };
  try {
    const res = await fetch('links.json', { cache: 'no-store' });
    if (res.ok) fileData = await res.json();
  } catch (e) {
    console.warn('Could not load links.json', e);
  }
  if (!Array.isArray(fileData.categories)) fileData.categories = [];

  const storedRaw = localStorage.getItem(STORAGE_KEY);
  let unsaved = false;

  if (storedRaw) {
    try {
      const stored = JSON.parse(storedRaw);
      appState = {
        categories: Array.isArray(stored.categories) ? stored.categories : [],
        pinnedOrder: Array.isArray(stored.pinnedOrder) ? stored.pinnedOrder : derivePinnedOrder(stored.categories || []),
      };
      const fileCanonical = serializeCategories(fileData.categories);
      const storedCanonical = serializeCategories(appState.categories);
      unsaved = fileCanonical !== storedCanonical;
    } catch (e) {
      appState = { categories: fileData.categories, pinnedOrder: derivePinnedOrder(fileData.categories) };
      persistState();
    }
  } else {
    appState = { categories: fileData.categories, pinnedOrder: derivePinnedOrder(fileData.categories) };
    persistState();
  }

  setBannerVisible(unsaved);
}

function setBannerVisible(visible) {
  $('unsavedBanner').hidden = !visible;
}

/* ============================== Data helpers ============================== */

function getCategory(catId) {
  return appState.categories.find(c => c.id === catId) || null;
}

function findLinkAllCategories(url) {
  const norm = normalizeUrlForCompare(url);
  for (const cat of appState.categories) {
    for (const link of cat.links) {
      if (normalizeUrlForCompare(link.url) === norm) {
        return { category: cat, link };
      }
    }
  }
  return null;
}

function findDuplicate(url, excludeCatId, excludeUrl) {
  const norm = normalizeUrlForCompare(url);
  const excludeNorm = excludeUrl ? normalizeUrlForCompare(excludeUrl) : null;
  for (const cat of appState.categories) {
    for (const link of cat.links) {
      const linkNorm = normalizeUrlForCompare(link.url);
      if (linkNorm !== norm) continue;
      if (excludeNorm && cat.id === excludeCatId && linkNorm === excludeNorm) continue;
      return cat;
    }
  }
  return null;
}

function cleanPinnedOrder() {
  const validUrls = new Set();
  appState.categories.forEach(c => c.links.forEach(l => { if (l.pinned) validUrls.add(l.url); }));
  appState.pinnedOrder = appState.pinnedOrder.filter(u => validUrls.has(u));
  validUrls.forEach(u => { if (!appState.pinnedOrder.includes(u)) appState.pinnedOrder.push(u); });
}

/* ============================== Mutations ============================== */

function addLink(catId, { name, url, note }) {
  const cat = getCategory(catId);
  if (!cat) return;
  cat.links.push({ name: name.trim(), url: ensureProtocol(url.trim()), note: (note || '').trim(), pinned: false });
  persistState();
  render();
}

function updateLink(catId, originalUrl, { name, url, note }, newCatId) {
  const cat = getCategory(catId);
  if (!cat) return;
  const idx = cat.links.findIndex(l => l.url === originalUrl);
  if (idx === -1) return;
  const link = cat.links[idx];
  const wasPinned = link.pinned;
  const updated = { name: name.trim(), url: ensureProtocol(url.trim()), note: (note || '').trim(), pinned: wasPinned };

  if (newCatId && newCatId !== catId) {
    cat.links.splice(idx, 1);
    const target = getCategory(newCatId);
    target.links.push(updated);
  } else {
    cat.links[idx] = updated;
  }

  if (wasPinned && updated.url !== originalUrl) {
    const pIdx = appState.pinnedOrder.indexOf(originalUrl);
    if (pIdx !== -1) appState.pinnedOrder[pIdx] = updated.url;
  }

  persistState();
  render();
}

function deleteLink(catId, url) {
  const cat = getCategory(catId);
  if (!cat) return;
  cat.links = cat.links.filter(l => l.url !== url);
  appState.pinnedOrder = appState.pinnedOrder.filter(u => u !== url);
  persistState();
  render();
}

function togglePin(catId, url) {
  const cat = getCategory(catId);
  if (!cat) return;
  const link = cat.links.find(l => l.url === url);
  if (!link) return;
  link.pinned = !link.pinned;
  if (link.pinned) {
    if (!appState.pinnedOrder.includes(url)) appState.pinnedOrder.push(url);
  } else {
    appState.pinnedOrder = appState.pinnedOrder.filter(u => u !== url);
  }
  persistState();
  render();
}

function moveLinkInCategory(catId, url, dir) {
  const cat = getCategory(catId);
  if (!cat) return;
  const idx = cat.links.findIndex(l => l.url === url);
  const newIdx = idx + dir;
  if (idx === -1 || newIdx < 0 || newIdx >= cat.links.length) return;
  const [item] = cat.links.splice(idx, 1);
  cat.links.splice(newIdx, 0, item);
  persistState();
  render();
}

function moveInQuickAccess(url, dir) {
  const idx = appState.pinnedOrder.indexOf(url);
  const newIdx = idx + dir;
  if (idx === -1 || newIdx < 0 || newIdx >= appState.pinnedOrder.length) return;
  const [item] = appState.pinnedOrder.splice(idx, 1);
  appState.pinnedOrder.splice(newIdx, 0, item);
  persistState();
  render();
}

function addCategory({ name, icon }) {
  const id = uniqueCategoryId(name);
  appState.categories.push({ id, name: name.trim(), icon: icon.trim(), links: [] });
  persistState();
  render();
}

function updateCategory(catId, { name, icon }) {
  const cat = getCategory(catId);
  if (!cat) return;
  cat.name = name.trim();
  cat.icon = icon.trim();
  persistState();
  render();
}

function deleteCategory(catId) {
  appState.categories = appState.categories.filter(c => c.id !== catId);
  cleanPinnedOrder();
  persistState();
  render();
}

/* ============================== Favicon ============================== */

function buildFaviconNode(link) {
  const host = hostnameOf(link.url);
  const fallback = () => {
    const div = document.createElement('div');
    div.className = 'favicon-fallback';
    div.style.background = colorForName(link.name);
    div.textContent = (link.name.trim().charAt(0) || '?').toUpperCase();
    div.setAttribute('aria-hidden', 'true');
    return div;
  };

  if (!host) return fallback();

  const wrapper = document.createElement('span');
  wrapper.style.display = 'contents';

  const img = new Image();
  let settled = false;
  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    wrapper.replaceWith(fallback());
  }, FAVICON_TIMEOUT_MS);

  img.onload = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    img.className = 'favicon';
    img.alt = '';
    wrapper.replaceWith(img);
  };
  img.onerror = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    wrapper.replaceWith(fallback());
  };
  img.src = `https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(host)}`;

  const placeholder = fallback();
  wrapper.appendChild(placeholder);
  return wrapper;
}

/* ============================== Search ============================== */

function matchesSearch(link) {
  if (!searchQuery) return true;
  const q = searchQuery;
  return link.name.toLowerCase().includes(q) || (link.note || '').toLowerCase().includes(q);
}

/* ============================== Rendering ============================== */

function render() {
  renderQuickAccess();
  renderCategories();
  renderStats();
}

function createLinkTile(link, catId, kind, listLength, index) {
  const tile = document.createElement('div');
  tile.className = 'link-tile';
  tile.draggable = true;
  tile.dataset.catId = catId;
  tile.dataset.url = link.url;
  tile.dataset.kind = kind;

  tile.addEventListener('dragstart', (e) => {
    dragCtx = { kind, catId, url: link.url };
    tile.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
  });
  tile.addEventListener('dragend', () => {
    tile.classList.remove('dragging');
    dragCtx = null;
  });
  tile.addEventListener('dragover', (e) => {
    if (!dragCtx || dragCtx.kind !== kind) return;
    if (kind === 'category' && dragCtx.catId !== catId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  });
  tile.addEventListener('drop', (e) => {
    e.preventDefault();
    if (!dragCtx) return;
    if (kind === 'category' && dragCtx.catId === catId) {
      reorderWithinCategory(catId, dragCtx.url, link.url);
    } else if (kind === 'quick') {
      reorderQuickAccess(dragCtx.url, link.url);
    }
    dragCtx = null;
  });

  const main = document.createElement('a');
  main.className = 'link-tile-main';
  main.href = link.url;
  main.target = '_blank';
  main.rel = 'noopener noreferrer';
  main.appendChild(buildFaviconNode(link));

  const textWrap = document.createElement('span');
  textWrap.className = 'link-text';
  const nameEl = document.createElement('span');
  nameEl.className = 'link-name';
  nameEl.textContent = link.name;
  nameEl.style.display = 'block';
  textWrap.appendChild(nameEl);
  if (link.note) {
    const noteEl = document.createElement('span');
    noteEl.className = 'link-note';
    noteEl.textContent = link.note;
    noteEl.style.display = 'block';
    textWrap.appendChild(noteEl);
  }
  main.appendChild(textWrap);
  tile.appendChild(main);

  const toolbar = document.createElement('div');
  toolbar.className = 'link-toolbar';

  const pinBtn = document.createElement('button');
  pinBtn.className = 'icon-btn icon-btn-tiny' + (link.pinned ? ' pinned' : '');
  pinBtn.setAttribute('aria-label', link.pinned ? `Unpin ${link.name}` : `Pin ${link.name}`);
  pinBtn.textContent = '\u{1F4CC}';
  pinBtn.addEventListener('click', () => togglePin(catId, link.url));
  toolbar.appendChild(pinBtn);

  const upBtn = document.createElement('button');
  upBtn.className = 'icon-btn icon-btn-tiny';
  upBtn.setAttribute('aria-label', `Move ${link.name} earlier`);
  upBtn.textContent = '▲';
  upBtn.disabled = index === 0;
  upBtn.addEventListener('click', () => kind === 'quick' ? moveInQuickAccess(link.url, -1) : moveLinkInCategory(catId, link.url, -1));
  toolbar.appendChild(upBtn);

  const downBtn = document.createElement('button');
  downBtn.className = 'icon-btn icon-btn-tiny';
  downBtn.setAttribute('aria-label', `Move ${link.name} later`);
  downBtn.textContent = '▼';
  downBtn.disabled = index === listLength - 1;
  downBtn.addEventListener('click', () => kind === 'quick' ? moveInQuickAccess(link.url, 1) : moveLinkInCategory(catId, link.url, 1));
  toolbar.appendChild(downBtn);

  const spacer = document.createElement('span');
  spacer.className = 'spacer';
  toolbar.appendChild(spacer);

  const editBtn = document.createElement('button');
  editBtn.className = 'icon-btn icon-btn-tiny';
  editBtn.setAttribute('aria-label', `Edit ${link.name}`);
  editBtn.textContent = '✎';
  editBtn.addEventListener('click', () => openLinkModal('edit', catId, link.url));
  toolbar.appendChild(editBtn);

  const delBtn = document.createElement('button');
  delBtn.className = 'icon-btn icon-btn-tiny';
  delBtn.setAttribute('aria-label', `Delete ${link.name}`);
  delBtn.textContent = '\u{1F5D1}';
  delBtn.addEventListener('click', () => {
    if (confirm(`Delete "${link.name}"?`)) deleteLink(catId, link.url);
  });
  toolbar.appendChild(delBtn);

  tile.appendChild(toolbar);
  return tile;
}

function reorderWithinCategory(catId, draggedUrl, targetUrl) {
  const cat = getCategory(catId);
  if (!cat || draggedUrl === targetUrl) return;
  const from = cat.links.findIndex(l => l.url === draggedUrl);
  const to = cat.links.findIndex(l => l.url === targetUrl);
  if (from === -1 || to === -1) return;
  const [item] = cat.links.splice(from, 1);
  cat.links.splice(to, 0, item);
  persistState();
  render();
}

function reorderQuickAccess(draggedUrl, targetUrl) {
  if (draggedUrl === targetUrl) return;
  const from = appState.pinnedOrder.indexOf(draggedUrl);
  const to = appState.pinnedOrder.indexOf(targetUrl);
  if (from === -1 || to === -1) return;
  const [item] = appState.pinnedOrder.splice(from, 1);
  appState.pinnedOrder.splice(to, 0, item);
  persistState();
  render();
}

function renderQuickAccess() {
  cleanPinnedOrder();
  const row = $('quickAccessRow');
  row.innerHTML = '';

  const items = appState.pinnedOrder
    .map(url => findLinkAllCategories(url))
    .filter(Boolean)
    .filter(({ link }) => matchesSearch(link));

  $('quickAccessSection').hidden = items.length === 0;

  items.forEach(({ category, link }, i) => {
    row.appendChild(createLinkTile(link, category.id, 'quick', items.length, i));
  });
}

function renderCategories() {
  const container = $('categoriesContainer');
  container.innerHTML = '';
  let anyVisible = false;

  appState.categories.forEach(cat => {
    const filteredLinks = cat.links.filter(matchesSearch);
    if (searchQuery && filteredLinks.length === 0) return;
    anyVisible = true;

    const card = document.createElement('section');
    card.className = 'category-card';
    card.setAttribute('aria-label', cat.name);

    const header = document.createElement('div');
    header.className = 'category-header';

    const icon = document.createElement('span');
    icon.className = 'category-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = cat.icon || '\u{1F4C1}';
    header.appendChild(icon);

    const nameEl = document.createElement('span');
    nameEl.className = 'category-name';
    nameEl.textContent = cat.name;
    header.appendChild(nameEl);

    const count = document.createElement('span');
    count.className = 'category-count';
    count.textContent = searchQuery ? `${filteredLinks.length}/${cat.links.length}` : `${cat.links.length}`;
    header.appendChild(count);

    const headerActions = document.createElement('div');
    headerActions.className = 'category-header-actions';

    const editCatBtn = document.createElement('button');
    editCatBtn.className = 'icon-btn icon-btn-tiny';
    editCatBtn.setAttribute('aria-label', `Edit category ${cat.name}`);
    editCatBtn.textContent = '✎';
    editCatBtn.addEventListener('click', () => openCategoryModal('edit', cat.id));
    headerActions.appendChild(editCatBtn);

    header.appendChild(headerActions);
    card.appendChild(header);

    const grid = document.createElement('div');
    grid.className = 'links-grid';
    filteredLinks.forEach((link, i) => {
      grid.appendChild(createLinkTile(link, cat.id, 'category', filteredLinks.length, i));
    });

    const addTile = document.createElement('button');
    addTile.className = 'add-link-tile';
    addTile.textContent = '+ Add link';
    addTile.addEventListener('click', () => openLinkModal('add', cat.id));
    grid.appendChild(addTile);

    card.appendChild(grid);
    container.appendChild(card);
  });

  $('emptySearchState').hidden = !(searchQuery && !anyVisible);
}

function renderStats() {
  const totalLinks = appState.categories.reduce((sum, c) => sum + c.links.length, 0);
  const totalCats = appState.categories.length;
  const lastExport = localStorage.getItem(LAST_EXPORT_KEY);
  const lastExportText = lastExport ? new Date(lastExport).toLocaleString() : 'never';
  $('statsFooter').textContent = `${totalLinks} link${totalLinks === 1 ? '' : 's'} · ${totalCats} categor${totalCats === 1 ? 'y' : 'ies'} · last export: ${lastExportText}`;
}

/* ============================== Modals: Link ============================== */

function populateCategorySelect(selectedCatId) {
  const sel = $('linkCategorySelect');
  sel.innerHTML = '';
  appState.categories.forEach(cat => {
    const opt = document.createElement('option');
    opt.value = cat.id;
    opt.textContent = `${cat.icon} ${cat.name}`;
    if (cat.id === selectedCatId) opt.selected = true;
    sel.appendChild(opt);
  });
}

function openLinkModal(mode, catId, url, prefill) {
  if (appState.categories.length === 0) {
    showToast('Add a category first.');
    return;
  }
  linkModalCtx = { mode, catId, url: url || null };
  duplicateAcknowledged = false;
  $('duplicateWarning').hidden = true;

  populateCategorySelect(catId || appState.categories[0].id);

  $('linkModalTitle').textContent = mode === 'edit' ? 'Edit link' : 'Add link';
  $('linkSubmitBtn').textContent = mode === 'edit' ? 'Save changes' : 'Add link';
  $('deleteLinkBtn').hidden = mode !== 'edit';

  if (mode === 'edit') {
    const cat = getCategory(catId);
    const link = cat.links.find(l => l.url === url);
    $('linkNameInput').value = link.name;
    $('linkUrlInput').value = link.url;
    $('linkNoteInput').value = link.note || '';
  } else {
    $('linkNameInput').value = (prefill && prefill.name) || '';
    $('linkUrlInput').value = (prefill && prefill.url) || '';
    $('linkNoteInput').value = '';
  }

  showModal('linkModal');
  $('linkNameInput').focus();
}

function handleLinkFormSubmit(e) {
  e.preventDefault();
  const name = $('linkNameInput').value.trim();
  const url = $('linkUrlInput').value.trim();
  const note = $('linkNoteInput').value.trim();
  const targetCatId = $('linkCategorySelect').value;

  if (!name || !url) return;

  const normalizedUrl = ensureProtocol(url);
  const dupCat = findDuplicate(normalizedUrl, linkModalCtx.catId, linkModalCtx.mode === 'edit' ? linkModalCtx.url : null);

  if (dupCat && !duplicateAcknowledged) {
    const warn = $('duplicateWarning');
    warn.hidden = false;
    warn.textContent = `This URL already exists in "${dupCat.name}". Submit again to add it anyway.`;
    duplicateAcknowledged = true;
    $('linkSubmitBtn').textContent = 'Add anyway';
    return;
  }

  if (linkModalCtx.mode === 'edit') {
    updateLink(linkModalCtx.catId, linkModalCtx.url, { name, url, note }, targetCatId);
  } else {
    addLink(targetCatId, { name, url, note });
  }
  closeModal('linkModal');
}

/* ============================== Modals: Category ============================== */

function openCategoryModal(mode, catId) {
  categoryModalCtx = { mode, catId: catId || null };
  $('categoryModalTitle').textContent = mode === 'edit' ? 'Edit category' : 'Add category';
  $('categorySubmitBtn').textContent = mode === 'edit' ? 'Save changes' : 'Add category';
  $('deleteCategoryBtn').hidden = mode !== 'edit';

  if (mode === 'edit') {
    const cat = getCategory(catId);
    $('categoryIconInput').value = cat.icon;
    $('categoryNameInput').value = cat.name;
  } else {
    $('categoryIconInput').value = '';
    $('categoryNameInput').value = '';
  }

  showModal('categoryModal');
  $('categoryIconInput').focus();
}

function handleCategoryFormSubmit(e) {
  e.preventDefault();
  const icon = $('categoryIconInput').value.trim() || '\u{1F4C1}';
  const name = $('categoryNameInput').value.trim();
  if (!name) return;

  if (categoryModalCtx.mode === 'edit') {
    updateCategory(categoryModalCtx.catId, { name, icon });
  } else {
    addCategory({ name, icon });
  }
  closeModal('categoryModal');
}

/* ============================== Modal plumbing ============================== */

function showModal(id) {
  $(id).hidden = false;
  document.addEventListener('keydown', onModalKeydown, true);
}

function closeModal(id) {
  $(id).hidden = true;
  const anyOpen = ['linkModal', 'categoryModal'].some(m => !$(m).hidden);
  if (!anyOpen) document.removeEventListener('keydown', onModalKeydown, true);
}

function onModalKeydown(e) {
  if (e.key === 'Escape') {
    const openId = ['linkModal', 'categoryModal'].find(m => !$(m).hidden);
    if (openId) {
      e.stopPropagation();
      closeModal(openId);
    }
  }
}

/* ============================== Export ============================== */

function exportLinksJson() {
  const text = serializeCategories(appState.categories);
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'links.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);

  localStorage.setItem(LAST_EXPORT_KEY, new Date().toISOString());
  renderStats();
  showToast('links.json downloaded — replace the file and commit.');
}

/* ============================== Bookmarklet ============================== */

function setupBookmarklet() {
  const base = location.origin + location.pathname;
  const code = `javascript:(function(){var u=encodeURIComponent(location.href);var t=encodeURIComponent(document.title);window.open(${JSON.stringify(base)}+'?addUrl='+u+'&addTitle='+t,'_blank');})();`;
  $('bookmarkletLink').setAttribute('href', code);
}

function handleIncomingBookmarkletParams() {
  const params = new URLSearchParams(location.search);
  const addUrl = params.get('addUrl');
  const addTitle = params.get('addTitle');
  if (!addUrl) return;

  history.replaceState({}, '', location.pathname);

  if (appState.categories.length === 0) return;
  openLinkModal('add', appState.categories[0].id, null, { name: addTitle || '', url: addUrl });
}

/* ============================== Search wiring ============================== */

function applySearch(value) {
  searchQuery = value.trim().toLowerCase();
  $('searchClearBtn').hidden = value.length === 0;
  render();
}

/* ============================== Service worker ============================== */

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW registration failed', e));
  }
}

/* ============================== Init ============================== */

function wireEvents() {
  $('searchInput').addEventListener('input', (e) => applySearch(e.target.value));
  $('searchClearBtn').addEventListener('click', () => {
    $('searchInput').value = '';
    applySearch('');
    $('searchInput').blur();
  });

  document.addEventListener('keydown', (e) => {
    const active = document.activeElement;
    const inField = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT');

    if ((e.key === '/' && !inField) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
      e.preventDefault();
      $('searchInput').focus();
      $('searchInput').select();
      return;
    }
    if (e.key === 'Escape' && active === $('searchInput')) {
      $('searchInput').value = '';
      applySearch('');
      $('searchInput').blur();
    }
  });

  $('addCategoryBtn').addEventListener('click', () => openCategoryModal('add'));
  $('exportBtn').addEventListener('click', exportLinksJson);
  $('bannerExportBtn').addEventListener('click', exportLinksJson);
  $('bannerDismissBtn').addEventListener('click', () => setBannerVisible(false));

  $('linkForm').addEventListener('submit', handleLinkFormSubmit);
  $('categoryForm').addEventListener('submit', handleCategoryFormSubmit);

  $('deleteLinkBtn').addEventListener('click', () => {
    const cat = getCategory(linkModalCtx.catId);
    const link = cat && cat.links.find(l => l.url === linkModalCtx.url);
    if (link && confirm(`Delete "${link.name}"?`)) {
      deleteLink(linkModalCtx.catId, linkModalCtx.url);
      closeModal('linkModal');
    }
  });

  $('deleteCategoryBtn').addEventListener('click', () => {
    const cat = getCategory(categoryModalCtx.catId);
    if (cat && confirm(`Delete category "${cat.name}" and all ${cat.links.length} link(s) in it?`)) {
      deleteCategory(categoryModalCtx.catId);
      closeModal('categoryModal');
    }
  });

  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal(overlay.id);
    });
  });

  ['linkUrlInput'].forEach(id => {
    $(id).addEventListener('input', () => {
      $('duplicateWarning').hidden = true;
      duplicateAcknowledged = false;
      $('linkSubmitBtn').textContent = linkModalCtx.mode === 'edit' ? 'Save changes' : 'Add link';
    });
  });
}

function closeAllModals() {
  ['linkModal', 'categoryModal'].forEach(id => { $(id).hidden = true; });
  document.removeEventListener('keydown', onModalKeydown, true);
}

async function init() {
  closeAllModals();
  wireEvents();
  setupBookmarklet();
  await loadInitialState();
  render();
  handleIncomingBookmarkletParams();
  registerServiceWorker();

  // Guard against stale UI (e.g. an open modal) resurfacing when the page
  // is restored from the browser's back/forward cache instead of reloaded.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) closeAllModals();
  });
}

document.addEventListener('DOMContentLoaded', init);
