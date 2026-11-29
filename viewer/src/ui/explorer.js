/** Scene-specific searchable object explorer; starts collapsed. */
import { select, deselect, getSelected } from '../core/selectionManager.js';
import { on, emit } from '../core/eventBus.js';

let _panel = null;
let _listContainer = null;
let _searchInput = null;
let _filterTabs = null;
let _countActive = null;
let _countRejected = null;
let _open = false;
let _objects = [];
let _isMock = false;
let _filter = 'active'; // 'active' | 'rejected'

/**
 * Pure filter function for object list, usable in UI and automated unit tests.
 * @param {Array} objects
 * @param {'active'|'rejected'} filter
 * @param {string} query
 * @returns {Array}
 */
export function filterExplorerObjects(objects, filter = 'active', query = '') {
  const q = (query || '').toLowerCase().trim();
  const pool = (objects || []).filter((o) =>
    filter === 'rejected' ? o._reviewStatus === 'rejected' : o._reviewStatus !== 'rejected'
  );
  return pool.filter((o) =>
    !q || (o.name && o.name.toLowerCase().includes(q))
    || (o.category && o.category.toLowerCase().includes(q))
    || (o.id && o.id.toLowerCase().includes(q))
    || o.aliases?.some(alias=>alias.toLowerCase().includes(q))
  );
}

export function createExplorer() {
  _panel = document.createElement('aside');
  _panel.id = 'explorer';
  _panel.classList.add('closed');
  _panel.innerHTML = `
    <div class="exp-header">
      <div class="exp-title-row">
        <h2 class="exp-title">Objects</h2>
        <button class="exp-close-btn" id="exp-close" title="Close panel" aria-label="Close object explorer">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
        </button>
      </div>
      <div class="exp-search-wrap">
        <svg class="exp-search-icon" width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="7" cy="7" r="5" stroke="currentColor" stroke-width="1.4"/><path d="M11 11L14 14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
        <input type="text" class="exp-search" id="exp-search" placeholder="Search objects…" autocomplete="off" spellcheck="false" />
      </div>
      <div class="exp-filter-tabs" id="exp-filter-tabs">
        <button type="button" class="exp-filter-btn active" id="exp-filter-active" data-filter="active">
          Active <span class="exp-filter-count" id="exp-count-active">0</span>
        </button>
        <button type="button" class="exp-filter-btn" id="exp-filter-rejected" data-filter="rejected">
          Rejected <span class="exp-filter-count" id="exp-count-rejected">0</span>
        </button>
      </div>
    </div>
    <div class="exp-list" id="exp-list"></div>
    <div class="exp-footer"><span id="exp-count">0 objects</span></div>
  `;
  document.body.appendChild(_panel);
  _listContainer = document.getElementById('exp-list');
  _searchInput = document.getElementById('exp-search');
  _filterTabs = document.getElementById('exp-filter-tabs');
  _countActive = document.getElementById('exp-count-active');
  _countRejected = document.getElementById('exp-count-rejected');

  const activeBtn = document.getElementById('exp-filter-active');
  const rejectedBtn = document.getElementById('exp-filter-rejected');

  activeBtn?.addEventListener('click', () => {
    if (_filter === 'active') return;
    setExplorerFilter('active');
  });

  rejectedBtn?.addEventListener('click', () => {
    if (_filter === 'rejected') return;
    setExplorerFilter('rejected');
  });

  _searchInput.addEventListener('input', () => _render(_searchInput.value));
  document.getElementById('exp-close').addEventListener('click', closeExplorer);
  on('object:select', ({ object }) => _highlightRow(object.id));
  on('object:deselect', () => _highlightRow(null));
  _render('');
  return _panel;
}

/** Replace the entire catalogue, e.g. when a different scene is loaded. */
export function setExplorerObjects(objects, { isMock = false } = {}) {
  _objects = [...objects];
  _isMock = isMock;
  if (_searchInput) _searchInput.value = '';
  _render('');
}

export function setExplorerFilter(filter) {
  if (filter !== 'active' && filter !== 'rejected') return;
  _filter = filter;
  const activeBtn = document.getElementById('exp-filter-active');
  const rejectedBtn = document.getElementById('exp-filter-rejected');
  if (_filter === 'active') {
    activeBtn?.classList.add('active');
    rejectedBtn?.classList.remove('active');
  } else {
    rejectedBtn?.classList.add('active');
    activeBtn?.classList.remove('active');
  }
  _render(_searchInput?.value || '');
}

export function getExplorerFilter() {
  return _filter;
}

export function toggleExplorer() { _open ? closeExplorer() : openExplorer(); }
export function openExplorer() {
  if (_open) return;
  _open = true;
  _panel?.classList.remove('closed');
  emit('explorer:open', {});
}
export function closeExplorer() {
  if (!_open) return;
  _open = false;
  _panel?.classList.add('closed');
  emit('explorer:close', {});
}
export function isExplorerOpen() { return _open; }

function _render(query) {
  if (!_listContainer) return;
  _listContainer.replaceChildren();
  const q = (query || '').toLowerCase().trim();
  const count = document.getElementById('exp-count');

  if (!_objects.length) {
    if (_filterTabs) _filterTabs.style.display = 'none';
    if (count) count.textContent = '0 objects';
    const empty = document.createElement('p');
    empty.className = 'exp-empty';
    empty.textContent = 'No detected objects available';
    _listContainer.appendChild(empty);
    return;
  }

  if (_filterTabs) _filterTabs.style.display = 'flex';

  const activeCount = _objects.filter((o) => o._reviewStatus !== 'rejected').length;
  const rejectedCount = _objects.filter((o) => o._reviewStatus === 'rejected').length;
  if (_countActive) _countActive.textContent = String(activeCount);
  if (_countRejected) _countRejected.textContent = String(rejectedCount);

  if (_isMock) {
    const label = document.createElement('p');
    label.className = 'exp-empty';
    label.textContent = 'Development sample objects — not real detections';
    _listContainer.appendChild(label);
  }

  const results = filterExplorerObjects(_objects, _filter, q);
  const typeLabel = _filter === 'rejected' ? 'rejected ' : '';
  if (count) count.textContent = `${results.length} ${typeLabel}object${results.length === 1 ? '' : 's'}`;

  if (!results.length) {
    const empty = document.createElement('p');
    empty.className = 'exp-empty';
    if (q) {
      empty.textContent = 'No matching objects';
    } else if (_filter === 'rejected') {
      empty.textContent = 'No rejected objects';
    } else {
      empty.textContent = 'No active objects';
    }
    _listContainer.appendChild(empty);
    return;
  }

  const categories = [...new Set(results.map((o) => o.category))].sort();
  for (const category of categories) {
    const group = document.createElement('div');
    group.className = 'exp-category';
    const heading = document.createElement('div');
    heading.className = 'exp-cat-label';
    heading.textContent = category;
    group.appendChild(heading);
    for (const obj of results.filter((o) => o.category === category)) {
      const button = document.createElement('button');
      button.className = 'exp-item';
      button.dataset.id = obj.id;
      if (getSelected()?.id === obj.id) button.classList.add('active');
      const dot = document.createElement('span');
      dot.className = 'exp-item-dot';
      dot.style.background = obj.color;
      const name = document.createElement('span');
      name.className = 'exp-item-name';
      name.textContent = obj.name;
      button.append(dot, name);

      // Show review status indicator
      if (obj._reviewStatus === 'approved') {
        const badge = document.createElement('span');
        badge.className = 'exp-item-badge exp-badge-approved';
        badge.textContent = '✓';
        badge.title = 'Approved';
        button.appendChild(badge);
      } else if (obj._reviewStatus === 'rejected') {
        const badge = document.createElement('span');
        badge.className = 'exp-item-badge exp-badge-rejected';
        badge.textContent = '✗';
        badge.title = 'Rejected';
        button.appendChild(badge);
      } else if (obj._hasCorrections) {
        const badge = document.createElement('span');
        badge.className = 'exp-item-badge exp-badge-edited';
        badge.textContent = '•';
        badge.title = 'Edited';
        button.appendChild(badge);
      }

      button.addEventListener('click', () => {
        if (getSelected()?.id === obj.id) deselect();
        else select(obj);
      });
      group.appendChild(button);
    }
    _listContainer.appendChild(group);
  }
}

function _highlightRow(activeId) {
  _listContainer?.querySelectorAll('.exp-item').forEach((button) => {
    button.classList.toggle('active', button.dataset.id === activeId);
  });
}
