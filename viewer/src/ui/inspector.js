/**
 * Object inspector panel — contextual right sidebar with Porcelain Studio styling.
 *
 * Shows a calm empty state when no object is selected, and Details / Edit tabs
 * with inline annotation editing and route navigation when an object is selected.
 */

import { on } from '../core/eventBus.js';
import { deselect, select } from '../core/selectionManager.js';
import {
  getAnnotatedObject,
  renamObject, correctPosition,
  approveObject, rejectObject, resetAnnotation,
  getCurrentSceneId,
} from '../data/annotationManager.js';
import {
  requestRoute, clearCurrentRoute, getActiveRoute, RouteStatus,
} from '../navigation/navigationAdapter.js';

let _panel = null;
let _currentObjId = null;
let _editing = false;
let _collapsed = false;

export function createInspector() {
  _panel = document.createElement('aside');
  _panel.id = 'inspector';
  _collapsed = true;
  _panel.classList.add('hidden');

  _panel.innerHTML = `
    <div class="ins-header" id="ins-header"></div>
    <div class="ins-tabs" id="ins-tabs" hidden>
      <button type="button" class="ins-tab active" id="ins-tab-details">Details</button>
      <button type="button" class="ins-tab" id="ins-tab-edit">Edit</button>
    </div>
    <div class="ins-body" id="ins-body"></div>
  `;
  document.body.appendChild(_panel);

  _renderEmpty();

  on('object:select', ({ object }) => _show(object));
  on('object:deselect', () => _hide());
  on('annotation:updated', ({ object }) => {
    if (_currentObjId === object.id) _show(object);
  });
  on('annotation:reset', ({ objectId }) => {
    if (_currentObjId === objectId) {
      const refreshed = getAnnotatedObject(objectId);
      if (refreshed) _show(refreshed);
    }
  });
  on('navigation:route-cleared', () => {
    const clearBtn = document.getElementById('ins-btn-clear-nav');
    if (clearBtn) clearBtn.style.display = 'none';
    const statusEl = document.getElementById('ins-nav-status');
    if (statusEl && statusEl.classList.contains('ins-nav-status-success')) {
      statusEl.textContent = '';
      statusEl.className = 'ins-nav-status';
    }
  });

  on('navigation:arrived', ({ sceneId, destinationId }) => {
    if (sceneId !== getCurrentSceneId() || destinationId !== _currentObjId) return;
    const statusEl = document.getElementById('ins-nav-status');
    if (statusEl) {
      statusEl.className = 'ins-nav-status ins-nav-status-success';
      statusEl.textContent = 'Destination reached';
    }
    const clearBtn = document.getElementById('ins-btn-clear-nav');
    if (clearBtn) clearBtn.style.display = 'none';
  });

  return _panel;
}

// ---------------------------------------------------------------------------
// Empty state (no object selected)
// ---------------------------------------------------------------------------

function _renderEmpty() {
  if (!_panel) return;
  const header = document.getElementById('ins-header');
  const tabs = document.getElementById('ins-tabs');
  const body = document.getElementById('ins-body');
  if (tabs) tabs.hidden = true;

  if (header) {
    header.innerHTML = `
      <div class="ins-title-group">
        <svg class="ins-header-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6"/>
          <path d="M12 11v5M12 8h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        </svg>
        <div>
          <h2 class="ins-title">Inspector</h2>
          <p class="ins-subtitle">View and edit object details</p>
        </div>
      </div>
      <button type="button" class="ins-close" id="ins-collapse" title="Collapse Inspector" aria-label="Collapse inspector">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M6 3l5 5-5 5M2 3l5 5-5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
    `;
    document.getElementById('ins-collapse')?.addEventListener('click', () => {
      _collapsed = true;
      _panel.classList.add('hidden');
    });
  }

  if (body) {
    body.innerHTML = `
      <div class="ins-empty-state">
        <div class="ins-empty-icon" aria-hidden="true">
          <svg width="36" height="36" viewBox="0 0 36 36" fill="none">
            <path d="M11 6H7a1 1 0 00-1 1v4M25 6h4a1 1 0 011 1v4M11 30H7a1 1 0 01-1-1v-4M25 30h4a1 1 0 001-1v-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            <rect x="13" y="13" width="10" height="10" rx="1.5" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2 2"/>
          </svg>
        </div>
        <div class="ins-empty-title">No object selected</div>
        <p class="ins-empty-copy">Select an object from the explorer or click a marker in the scene to view details.</p>
      </div>
    `;
  }
}

// ---------------------------------------------------------------------------
// Status badge helpers
// ---------------------------------------------------------------------------

function _statusBadge(status) {
  const el = document.createElement('span');
  el.className = 'ins-status-badge';
  if (status === 'approved') {
    el.classList.add('ins-status-approved');
    el.textContent = '✓ Approved';
  } else if (status === 'rejected') {
    el.classList.add('ins-status-rejected');
    el.textContent = '✗ Rejected';
  } else {
    el.classList.add('ins-status-pending');
    el.textContent = '○ Active';
  }
  return el;
}

function _setActiveTab(tabName) {
  const detailsTab = document.getElementById('ins-tab-details');
  const editTab = document.getElementById('ins-tab-edit');
  if (tabName === 'edit') {
    detailsTab?.classList.remove('active');
    editTab?.classList.add('active');
  } else {
    editTab?.classList.remove('active');
    detailsTab?.classList.add('active');
  }
}

// ---------------------------------------------------------------------------
// Render selected object
// ---------------------------------------------------------------------------

function _show(obj) {
  if (!_panel) return;
  _currentObjId = obj.id;
  _editing = false;
  _collapsed = false;
  _panel.classList.remove('hidden');

  const header = document.getElementById('ins-header');
  if (header) {
    header.innerHTML = `
      <div class="ins-title-group">
        <svg class="ins-header-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
          <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
        </svg>
        <h2 class="ins-title" id="ins-title"></h2>
      </div>
      <button type="button" class="ins-close" id="ins-close" title="Deselect object" aria-label="Close object details">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
      </button>
    `;
    document.getElementById('ins-title').textContent = obj.name;
    document.getElementById('ins-close')?.addEventListener('click', () => deselect());
  }

  const tabs = document.getElementById('ins-tabs');
  if (tabs) {
    tabs.hidden = false;
    _setActiveTab('details');
    const detailsTab = document.getElementById('ins-tab-details');
    const editTab = document.getElementById('ins-tab-edit');
    detailsTab.onclick = () => {
      if (_editing) _showDetails(obj);
    };
    editTab.onclick = () => {
      if (!_editing) _showEditForm(obj);
    };
  }

  _showDetails(obj);
}

function _showDetails(obj) {
  _editing = false;
  _setActiveTab('details');
  const body = document.getElementById('ins-body');
  if (!body) return;
  body.replaceChildren();

  // --- Metadata rows ---
  const rows = document.createElement('div');
  rows.className = 'ins-kv-list';
  _kvRow(rows, 'Category', obj.category, 'tag');
  _kvRow(rows, 'Object ID', obj.id, 'id', true);
  _kvRow(rows, 'Position (x, y, z)', obj.position.map((v) => v.toFixed(2)).join(', '), 'pos', true);
  if (obj.dimensions) {
    _kvRow(
      rows,
      'Size (m)',
      `${obj.dimensions.w.toFixed(2)} × ${obj.dimensions.h.toFixed(2)} × ${obj.dimensions.d.toFixed(2)}`,
      'size',
      true,
    );
  }
  if (obj.confidence != null) {
    _kvRow(rows, 'Confidence', `${(obj.confidence * 100).toFixed(1)}%`, 'conf');
  }
  body.appendChild(rows);

  // --- Original values (if edited) ---
  if (obj._hasCorrections && obj._original) {
    const changed = obj._original.name !== obj.name
      || obj._original.position.some((v, i) => v !== obj.position[i]);
    if (changed) {
      const origSection = document.createElement('div');
      origSection.className = 'ins-section';
      const origLabel = document.createElement('div');
      origLabel.className = 'ins-label';
      origLabel.textContent = 'Original';
      origSection.appendChild(origLabel);
      const origVal = document.createElement('div');
      origVal.className = 'ins-value ins-mono ins-original-val';
      const parts = [];
      if (obj._original.name !== obj.name) parts.push(`Name: ${obj._original.name}`);
      if (obj._original.position.some((v, i) => v !== obj.position[i])) {
        parts.push(`Pos: ${obj._original.position.map((v) => v.toFixed(2)).join(', ')}`);
      }
      origVal.textContent = parts.join(' · ');
      origSection.appendChild(origVal);
      body.appendChild(origSection);
    }
  }

  // --- Meta properties ---
  if (obj.meta && Object.keys(obj.meta).length) {
    const divider = document.createElement('div');
    divider.className = 'ins-divider';
    body.appendChild(divider);
    const title = document.createElement('div');
    title.className = 'ins-section-title';
    title.textContent = 'Properties';
    body.appendChild(title);
    const metaRows = document.createElement('div');
    metaRows.className = 'ins-kv-list';
    for (const [key, value] of Object.entries(obj.meta)) {
      _kvRow(metaRows, key.charAt(0).toUpperCase() + key.slice(1), value, 'tag');
    }
    body.appendChild(metaRows);
  }

  // --- Status row ---
  const divider1 = document.createElement('div');
  divider1.className = 'ins-divider';
  body.appendChild(divider1);

  const statusRow = document.createElement('div');
  statusRow.className = 'ins-status-row';
  const statusLbl = document.createElement('span');
  statusLbl.className = 'ins-kv-label';
  statusLbl.textContent = 'Status';
  const statusBadges = document.createElement('div');
  statusBadges.className = 'ins-status-badges';
  statusBadges.appendChild(_statusBadge(obj._reviewStatus));
  if (obj._hasCorrections) {
    const edited = document.createElement('span');
    edited.className = 'ins-edited-tag';
    edited.textContent = 'Edited';
    edited.title = obj._correctionTimestamp
      ? `Last edited: ${new Date(obj._correctionTimestamp).toLocaleString()}`
      : 'Has local corrections';
    statusBadges.appendChild(edited);
  }
  statusRow.append(statusLbl, statusBadges);
  body.appendChild(statusRow);

  // --- Primary Navigation CTA (for non-rejected detections) ---
  if (obj._reviewStatus !== 'rejected') {
    const currentRoute = getActiveRoute();
    const hasActiveRouteToThis = currentRoute && currentRoute.destinationId === obj.id;

    const navBlock = document.createElement('div');
    navBlock.className = 'ins-nav-block';

    const navBtn = document.createElement('button');
    navBtn.type = 'button';
    navBtn.className = 'ins-btn ins-btn-nav';
    navBtn.id = 'ins-btn-navigate';
    navBtn.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 11l19-9-9 19-2-8-8-2z" fill="currentColor"/></svg>
      <span>Navigate to Object</span>
    `;

    const clearNavBtn = document.createElement('button');
    clearNavBtn.type = 'button';
    clearNavBtn.className = 'ins-btn ins-btn-clear-nav';
    clearNavBtn.id = 'ins-btn-clear-nav';
    clearNavBtn.textContent = 'Clear Route';
    clearNavBtn.style.display = hasActiveRouteToThis ? 'inline-flex' : 'none';

    navBlock.append(navBtn, clearNavBtn);

    const navStatus = document.createElement('div');
    navStatus.className = 'ins-nav-status';
    navStatus.id = 'ins-nav-status';
    if (hasActiveRouteToThis) {
      navStatus.className = 'ins-nav-status ins-nav-status-success';
      const distInfo = currentRoute.distance != null ? ` · ${currentRoute.distance.toFixed(2)} ${currentRoute.units || 'units'}` : '';
      navStatus.textContent = `Route active (${currentRoute.waypoints?.length || 0} waypoints${distInfo})`;
    }
    navBlock.appendChild(navStatus);
    body.appendChild(navBlock);

    navBtn.addEventListener('click', async () => {
      navStatus.className = 'ins-nav-status ins-nav-status-loading';
      navStatus.textContent = 'Plotting route…';
      navBtn.disabled = true;

      const result = await requestRoute({
        sceneId: getCurrentSceneId(),
        destinationId: obj.id,
        destinationPosition: obj.position,
      });

      navBtn.disabled = false;

      if (result.status === RouteStatus.SUCCESS) {
        navStatus.className = 'ins-nav-status ins-nav-status-success';
        const distInfo = result.distance != null ? ` · ${result.distance.toFixed(2)} ${result.units || 'units'}` : '';
        navStatus.textContent = `Route plotted (${result.waypoints.length} waypoints${distInfo})`;
        clearNavBtn.style.display = 'inline-flex';
      } else if (result.status === RouteStatus.UNREACHABLE) {
        navStatus.className = 'ins-nav-status ins-nav-status-unreachable';
        navStatus.textContent = result.message || 'No route available';
        clearNavBtn.style.display = 'none';
      } else {
        navStatus.className = 'ins-nav-status ins-nav-status-unavailable';
        navStatus.textContent = result.message || 'Navigation data not available';
        clearNavBtn.style.display = 'none';
      }
    });

    clearNavBtn.addEventListener('click', () => {
      clearCurrentRoute();
      clearNavBtn.style.display = 'none';
      navStatus.textContent = '';
      navStatus.className = 'ins-nav-status';
    });
  }

  // --- Secondary Review Actions (Approve / Reject) ---
  const actions = document.createElement('div');
  actions.className = 'ins-actions-grid';

  if (obj._reviewStatus !== 'approved') {
    const approveBtn = _actionBtn('Approve', 'ins-btn-approve', () => {
      approveObject(obj.id);
      _refreshCurrent();
    }, '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 13l4 4L19 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>');
    actions.appendChild(approveBtn);
  }
  if (obj._reviewStatus !== 'rejected') {
    const rejectBtn = _actionBtn('Reject', 'ins-btn-reject', () => {
      if (confirm('Reject this detection? The object will be hidden from the scene.')) {
        if (getActiveRoute()?.destinationId === obj.id) {
          clearCurrentRoute();
        }
        rejectObject(obj.id);
        deselect();
      }
    }, '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M5.6 5.6l12.8 12.8" stroke="currentColor" stroke-width="1.8"/></svg>');
    actions.appendChild(rejectBtn);
  }

  if (actions.children.length) body.appendChild(actions);

  // --- Restore / Reset ---
  if (obj._reviewStatus === 'rejected') {
    const divider2 = document.createElement('div');
    divider2.className = 'ins-divider';
    body.appendChild(divider2);
    const restoreBtn = _actionBtn('Restore from Rejected', 'ins-btn-restore ins-btn-full', () => {
      if (confirm('Restore this rejected object to its original detection state?')) {
        resetAnnotation(obj.id);
        _refreshCurrent();
      }
    }, '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 12a8 8 0 108-8H9M9 4L6 7l3 3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>');
    body.appendChild(restoreBtn);
  } else if (obj._hasCorrections) {
    const divider2 = document.createElement('div');
    divider2.className = 'ins-divider';
    body.appendChild(divider2);
    const resetBtn = _actionBtn('Reset Corrections', 'ins-btn-reset ins-btn-full', () => {
      if (confirm('Reset all corrections for this object to the original detection values?')) {
        resetAnnotation(obj.id);
        _refreshCurrent();
      }
    }, '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 12a8 8 0 108-8H9M9 4L6 7l3 3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>');
    body.appendChild(resetBtn);
  }
}

// ---------------------------------------------------------------------------
// Edit form
// ---------------------------------------------------------------------------

function _showEditForm(obj) {
  if (!_panel) return;
  _editing = true;
  _setActiveTab('edit');
  const body = document.getElementById('ins-body');
  body.replaceChildren();

  const form = document.createElement('div');
  form.className = 'ins-edit-form';

  const nameGroup = _inputGroup('Name', 'ins-edit-name', obj.name, 'text');
  form.appendChild(nameGroup);

  const posTitle = document.createElement('div');
  posTitle.className = 'ins-label';
  posTitle.textContent = 'Position';
  posTitle.style.marginTop = '12px';
  form.appendChild(posTitle);

  const posRow = document.createElement('div');
  posRow.className = 'ins-pos-row';
  const labels = ['X', 'Y', 'Z'];
  for (let i = 0; i < 3; i++) {
    const wrap = document.createElement('div');
    wrap.className = 'ins-pos-field';
    const lbl = document.createElement('label');
    lbl.className = 'ins-pos-label';
    lbl.textContent = labels[i];
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.className = 'ins-input ins-input-sm';
    input.id = `ins-edit-pos-${labels[i].toLowerCase()}`;
    input.value = obj.position[i].toFixed(4);
    wrap.append(lbl, input);
    posRow.appendChild(wrap);
  }
  form.appendChild(posRow);

  const msg = document.createElement('div');
  msg.className = 'ins-edit-msg';
  msg.id = 'ins-edit-msg';
  form.appendChild(msg);

  const btnRow = document.createElement('div');
  btnRow.className = 'ins-edit-btns';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'ins-btn ins-btn-save';
  saveBtn.textContent = 'Save';
  saveBtn.addEventListener('click', () => _handleSave(obj));

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'ins-btn ins-btn-cancel';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => _showDetails(obj));

  btnRow.append(saveBtn, cancelBtn);
  form.appendChild(btnRow);

  body.appendChild(form);
}

function _handleSave(obj) {
  const msgEl = document.getElementById('ins-edit-msg');
  const nameInput = document.getElementById('ins-edit-name');
  const newName = nameInput?.value?.trim();

  if (!newName) {
    _showMsg(msgEl, 'Name cannot be empty.', 'error');
    return;
  }

  const posInputs = ['x', 'y', 'z'].map((a) =>
    document.getElementById(`ins-edit-pos-${a}`)?.value);
  const posValues = posInputs.map(Number);

  if (posValues.some((v) => !Number.isFinite(v))) {
    _showMsg(msgEl, 'All coordinates must be finite numbers.', 'error');
    return;
  }

  let saved = true;
  if (newName !== obj._original?.name) {
    saved = renamObject(obj.id, newName) && saved;
  } else {
    const current = getAnnotatedObject(obj.id);
    if (current && current.name !== newName) {
      saved = renamObject(obj.id, newName) && saved;
    }
  }

  const origPos = obj._original?.position ?? obj.position;
  if (posValues.some((v, i) => v !== origPos[i])) {
    saved = correctPosition(obj.id, posValues) && saved;
  } else {
    const current = getAnnotatedObject(obj.id);
    if (current && current.position.some((v, i) => v !== posValues[i])) {
      saved = correctPosition(obj.id, posValues) && saved;
    }
  }

  if (saved) {
    _showMsg(msgEl, 'Saved ✓', 'success');
    setTimeout(() => _refreshCurrent(), 600);
  } else {
    _showMsg(msgEl, 'Failed to save. Check inputs.', 'error');
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function _kvIcon(kind) {
  if (kind === 'tag') {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20.59 13.41l-7.17 7.17a2 2 0 01-2.83 0L2 12V2h10l8.59 8.59a2 2 0 010 2.82z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="7" cy="7" r="1.5" fill="currentColor"/></svg>';
  }
  if (kind === 'pos') {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="7" stroke="currentColor" stroke-width="1.6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  }
  if (kind === 'size') {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  }
  return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M8 12h8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
}

function _kvRow(parent, label, value, iconKind = 'id', mono = false) {
  const row = document.createElement('div');
  row.className = 'ins-kv-row';
  const left = document.createElement('div');
  left.className = 'ins-kv-key';
  left.innerHTML = `<span class="ins-kv-icon">${_kvIcon(iconKind)}</span><span class="ins-kv-label"></span>`;
  left.querySelector('.ins-kv-label').textContent = label;
  const val = document.createElement('div');
  val.className = mono ? 'ins-kv-val ins-mono' : 'ins-kv-val';
  val.textContent = String(value);
  row.append(left, val);
  parent.appendChild(row);
}

function _actionBtn(label, className, onClick, iconSvg = '') {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `ins-btn ${className}`;
  btn.innerHTML = `${iconSvg}<span></span>`;
  btn.querySelector('span').textContent = label;
  btn.addEventListener('click', onClick);
  return btn;
}

function _inputGroup(label, id, value, type = 'text') {
  const group = document.createElement('div');
  group.className = 'ins-input-group';
  const lbl = document.createElement('label');
  lbl.className = 'ins-label';
  lbl.textContent = label;
  lbl.htmlFor = id;
  const input = document.createElement('input');
  input.type = type;
  input.className = 'ins-input';
  input.id = id;
  input.value = value;
  input.autocomplete = 'off';
  input.spellcheck = false;
  group.append(lbl, input);
  return group;
}

function _showMsg(el, text, type) {
  if (!el) return;
  el.textContent = text;
  el.className = `ins-edit-msg ins-edit-msg-${type}`;
  if (type === 'success') {
    setTimeout(() => { if (el) el.textContent = ''; }, 3000);
  }
}

function _refreshCurrent() {
  if (!_currentObjId) return;
  const obj = getAnnotatedObject(_currentObjId);
  if (obj) {
    _show(obj);
    select(obj);
  }
}

function _hide() {
  if (!_panel) return;
  _currentObjId = null;
  _editing = false;
  _collapsed = true;
  _panel.classList.add('hidden');
  _renderEmpty();
}
