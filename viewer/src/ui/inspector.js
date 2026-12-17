/**
 * Object inspector panel — contextual right sidebar with annotation editing.
 *
 * Shows object info (name, ID, position, confidence, dimensions, review status)
 * and provides inline editing:  rename, position correction, approve/reject,
 * reset.  All changes flow through the annotationManager and sync via eventBus.
 */

import { on } from '../core/eventBus.js';
import { deselect, select, getSelected } from '../core/selectionManager.js';
import {
  getAnnotatedObject, getOriginalObject,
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

export function createInspector() {
  _panel = document.createElement('aside');
  _panel.id = 'inspector';
  _panel.classList.add('hidden');
  _panel.innerHTML = `
    <div class="ins-header">
      <h2 class="ins-title" id="ins-title">—</h2>
      <button class="ins-close" id="ins-close" title="Close inspector" aria-label="Close inspector">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
      </button>
    </div>
    <div class="ins-body" id="ins-body"></div>
  `;
  document.body.appendChild(_panel);

  document.getElementById('ins-close').addEventListener('click', () => {
    deselect();
  });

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

  on('navigation:arrived', ({sceneId,destinationId}) => {
    if (sceneId!==getCurrentSceneId() || destinationId!==_currentObjId) return;
    const statusEl=document.getElementById('ins-nav-status');
    if (statusEl) {statusEl.className='ins-nav-status ins-nav-status-success';statusEl.textContent='Destination reached';}
    const clearBtn=document.getElementById('ins-btn-clear-nav');
    if (clearBtn) clearBtn.style.display='none';
  });

  return _panel;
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
    el.textContent = '○ Pending Review';
  }
  return el;
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

function _show(obj) {
  if (!_panel) return;
  _currentObjId = obj.id;
  _editing = false;

  document.getElementById('ins-title').textContent = obj.name;
  const body = document.getElementById('ins-body');
  body.replaceChildren();

  // --- Review status ---
  const statusSection = document.createElement('div');
  statusSection.className = 'ins-section';
  statusSection.appendChild(_statusBadge(obj._reviewStatus));
  if (obj._hasCorrections) {
    const edited = document.createElement('span');
    edited.className = 'ins-edited-tag';
    edited.textContent = 'Edited';
    edited.title = obj._correctionTimestamp
      ? `Last edited: ${new Date(obj._correctionTimestamp).toLocaleString()}`
      : 'Has local corrections';
    statusSection.appendChild(edited);
  }
  body.appendChild(statusSection);

  // --- Read-only fields ---
  _field(body, 'ID', obj.id, true);
  if (obj.confidence != null) {
    _field(body, 'Confidence', `${(obj.confidence * 100).toFixed(1)}%`);
  }
  _field(body, 'Category', obj.category);
  _field(body, 'Position', obj.position.map((v) => v.toFixed(2)).join(', '), true);
  if (obj.dimensions) {
    _field(body, 'Dimensions',
      `${obj.dimensions.w.toFixed(2)} × ${obj.dimensions.h.toFixed(2)} × ${obj.dimensions.d.toFixed(2)}`, true);
  }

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
    for (const [key, value] of Object.entries(obj.meta)) {
      _field(body, key.charAt(0).toUpperCase() + key.slice(1), value);
    }
  }

  // --- Action buttons ---
  const divider2 = document.createElement('div');
  divider2.className = 'ins-divider';
  body.appendChild(divider2);

  const actions = document.createElement('div');
  actions.className = 'ins-actions';

  // Edit button
  const editBtn = _actionBtn('Edit', 'ins-btn-edit', () => _showEditForm(obj));
  actions.appendChild(editBtn);

  // Approve / Reject
  if (obj._reviewStatus !== 'approved') {
    const approveBtn = _actionBtn('Approve', 'ins-btn-approve', () => {
      approveObject(obj.id);
      _refreshCurrent();
    });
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
    });
    actions.appendChild(rejectBtn);
  }

  // Restore / Reset
  if (obj._reviewStatus === 'rejected') {
    const restoreBtn = _actionBtn('Restore', 'ins-btn-restore', () => {
      if (confirm('Restore this rejected object to its original detection state?')) {
        resetAnnotation(obj.id);
        _refreshCurrent();
      }
    });
    actions.appendChild(restoreBtn);
  } else if (obj._hasCorrections) {
    const resetBtn = _actionBtn('Reset', 'ins-btn-reset', () => {
      if (confirm('Reset all corrections for this object to the original detection values?')) {
        resetAnnotation(obj.id);
        _refreshCurrent();
      }
    });
    actions.appendChild(resetBtn);
  }

  body.appendChild(actions);

  // --- Navigation Section (for active, non-rejected detections) ---
  if (obj._reviewStatus !== 'rejected') {
    const navDivider = document.createElement('div');
    navDivider.className = 'ins-divider';
    body.appendChild(navDivider);

    const navTitle = document.createElement('div');
    navTitle.className = 'ins-section-title';
    navTitle.textContent = 'Navigation';
    body.appendChild(navTitle);

    const navRow = document.createElement('div');
    navRow.className = 'ins-nav-actions';

    const currentRoute = getActiveRoute();
    const hasActiveRouteToThis = currentRoute && currentRoute.destinationId === obj.id;

    const navBtn = document.createElement('button');
    navBtn.className = 'ins-btn ins-btn-nav';
    navBtn.id = 'ins-btn-navigate';
    navBtn.innerHTML = `
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M3 11l19-9-9 19-2-8-8-2z" fill="currentColor"/></svg>
      <span>Navigate</span>
    `;

    const clearNavBtn = document.createElement('button');
    clearNavBtn.className = 'ins-btn ins-btn-clear-nav';
    clearNavBtn.id = 'ins-btn-clear-nav';
    clearNavBtn.textContent = 'Clear Route';
    clearNavBtn.style.display = hasActiveRouteToThis ? 'inline-flex' : 'none';

    navRow.append(navBtn, clearNavBtn);
    body.appendChild(navRow);

    const navStatus = document.createElement('div');
    navStatus.className = 'ins-nav-status';
    navStatus.id = 'ins-nav-status';

    if (hasActiveRouteToThis) {
      navStatus.className = 'ins-nav-status ins-nav-status-success';
      const distInfo = currentRoute.distance != null ? ` · ${currentRoute.distance.toFixed(2)} ${currentRoute.units || 'units'}` : '';
      navStatus.textContent = `Route active (${currentRoute.waypoints?.length || 0} waypoints${distInfo})`;
    }

    body.appendChild(navStatus);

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

  _panel.classList.remove('hidden');
}

// ---------------------------------------------------------------------------
// Edit form
// ---------------------------------------------------------------------------

function _showEditForm(obj) {
  if (!_panel) return;
  _editing = true;
  const body = document.getElementById('ins-body');
  body.replaceChildren();

  const form = document.createElement('div');
  form.className = 'ins-edit-form';

  // Name input
  const nameGroup = _inputGroup('Name', 'ins-edit-name', obj.name, 'text');
  form.appendChild(nameGroup);

  // Position inputs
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

  // Validation message
  const msg = document.createElement('div');
  msg.className = 'ins-edit-msg';
  msg.id = 'ins-edit-msg';
  form.appendChild(msg);

  // Save / Cancel buttons
  const btnRow = document.createElement('div');
  btnRow.className = 'ins-edit-btns';

  const saveBtn = document.createElement('button');
  saveBtn.className = 'ins-btn ins-btn-save';
  saveBtn.textContent = 'Save';
  saveBtn.addEventListener('click', () => _handleSave(obj));

  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'ins-btn ins-btn-cancel';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => _refreshCurrent());

  btnRow.append(saveBtn, cancelBtn);
  form.appendChild(btnRow);

  body.appendChild(form);
}

function _handleSave(obj) {
  const msgEl = document.getElementById('ins-edit-msg');
  const nameInput = document.getElementById('ins-edit-name');
  const newName = nameInput?.value?.trim();

  // Validate name
  if (!newName) {
    _showMsg(msgEl, 'Name cannot be empty.', 'error');
    return;
  }

  // Validate position
  const posInputs = ['x', 'y', 'z'].map((a) =>
    document.getElementById(`ins-edit-pos-${a}`)?.value);
  const posValues = posInputs.map(Number);

  if (posValues.some((v) => !Number.isFinite(v))) {
    _showMsg(msgEl, 'All coordinates must be finite numbers.', 'error');
    return;
  }

  // Apply corrections
  let saved = true;
  if (newName !== obj._original?.name) {
    saved = renamObject(obj.id, newName) && saved;
  } else {
    // Name matches original — could clear a previous rename correction
    // but we also need to check the current annotated name
    const current = getAnnotatedObject(obj.id);
    if (current && current.name !== newName) {
      saved = renamObject(obj.id, newName) && saved;
    }
  }

  const origPos = obj._original?.position ?? obj.position;
  if (posValues.some((v, i) => v !== origPos[i])) {
    saved = correctPosition(obj.id, posValues) && saved;
  } else {
    // Position matches original — might need to correct if previously edited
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

function _field(parent, label, value, mono = false) {
  const section = document.createElement('div');
  section.className = 'ins-section';
  const title = document.createElement('div');
  title.className = 'ins-label';
  title.textContent = label;
  const val = document.createElement('div');
  val.className = mono ? 'ins-value ins-mono' : 'ins-value';
  val.textContent = String(value);
  section.append(title, val);
  parent.appendChild(section);
}

function _actionBtn(label, className, onClick) {
  const btn = document.createElement('button');
  btn.className = `ins-btn ${className}`;
  btn.textContent = label;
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
    // Re-select to sync markers / explorer with possibly updated data
    select(obj);
  }
}

function _hide() {
  if (!_panel) return;
  _currentObjId = null;
  _editing = false;
  _panel.classList.add('hidden');
}
