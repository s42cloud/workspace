<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, useTemplateRef, watch } from 'vue';
import { Icon, Popover, ProgressBar, Spinner } from '@cloudron/pankow';
import { appName, installationStateLabel, isAppStopped, isAppTaskActive } from '../apps.js';

const props = defineProps({
  apps: {
    type: Array,
    required: true
  },
  // id -> flat grid index (0 based, row = floor(index / COLUMNS), col = index % COLUMNS)
  placement: {
    type: Object,
    default: () => ({})
  },
  edit: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits([ 'edit', 'update:placement' ]);

const COLUMNS = 6;
const CELL_W = 128; // px
const CELL_H = 140; // px
const GAP = 16; // px
const LONG_PRESS_MS = 400;
const MOVE_TOLERANCE = 6; // px

const MOBILE_QUERY = '(max-width: 895px)';

const gridEl = ref(null);

const mobileQuery = typeof window !== 'undefined' ? window.matchMedia(MOBILE_QUERY) : null;
const isMobile = ref(mobileQuery ? mobileQuery.matches : false);

// mobile cannot reorder, so the parent's edit state is ignored there
const editing = computed(() => props.edit && !isMobile.value);

const failedIcons = reactive(new Set());

// reactive (render) drag state
const draggingId = ref(null);
const targetIndex = ref(-1);
const originalIndex = ref(-1);

// non-reactive drag state (only the lifted element reference)
let drag = null;

const idSet = computed(() => new Set(props.apps.map(a => a.id)));

// sparse list of cells: cells[i] = id or undefined
const layout = computed(() => {
  const cells = [];
  const placed = new Set();

  for (const [ id, rawIndex ] of Object.entries(props.placement)) {
    if (!idSet.value.has(id)) continue; // stale entry
    let index = Number(rawIndex);
    if (!Number.isInteger(index) || index < 0) continue;
    while (cells[index] !== undefined) index++; // avoid collisions
    cells[index] = id;
    placed.add(id);
  }

  // fill items that have no explicit placement into the first empty cells
  const unplaced = props.apps.filter(a => !placed.has(a.id));
  let cursor = 0;
  for (const app of unplaced) {
    while (cells[cursor] !== undefined) cursor++;
    cells[cursor] = app.id;
    cursor++;
  }

  // trim trailing empty cells but always keep at least one full row
  let length = cells.length;
  while (length > COLUMNS && cells[length - 1] === undefined) length--;

  const result = [];
  for (let i = 0; i < length; i++) result.push({ id: cells[i] || null });
  return result;
});

const appById = computed(() => new Map(props.apps.map(app => [ app.id, app ])));

// apps with a running app task (app backups don't lock the app)
const busyIds = computed(() => new Set(props.apps.filter(isAppTaskActive).map(app => app.id)));

// stopped apps are shown disabled; a pending task (e.g. starting) still takes precedence
function isDisabled(app) {
  return isAppStopped(app) && !busyIds.value.has(app.id);
}

// mobile renders the same order as the desktop grid, read row by row
const gridApps = computed(() => {
  if (!isMobile.value) return props.apps;
  return layout.value.map(cell => cell.id ? appById.value.get(cell.id) : null).filter(Boolean);
});

const baseIds = computed(() => layout.value.map(c => c.id));

// Insert the dragged item into the grid by moving the items along the straight
// L-shaped path (vertically then horizontally) out of the way. Dropping into an
// empty cell just relocates the item without shifting anything else.
function applyInsertion(ids, from, target, dragged) {
  // empty cell: just relocate the dragged item
  if (!ids[target]) {
    ids[from] = null;
    ids[target] = dragged;
    return;
  }

  ids[from] = null;

  const r1 = Math.floor(from / COLUMNS);
  const c1 = from % COLUMNS;
  const r2 = Math.floor(target / COLUMNS);
  const c2 = target % COLUMNS;

  // vertical: shift column c1 so the hole moves from row r1 to row r2
  if (r2 < r1) {
    for (let r = r1 - 1; r >= r2; r--) ids[(r + 1) * COLUMNS + c1] = ids[r * COLUMNS + c1];
  } else if (r2 > r1) {
    for (let r = r1 + 1; r <= r2; r++) ids[(r - 1) * COLUMNS + c1] = ids[r * COLUMNS + c1];
  }
  ids[r2 * COLUMNS + c1] = null;

  // horizontal: shift row r2 so the hole moves from column c1 to column c2
  if (c2 < c1) {
    for (let c = c1 - 1; c >= c2; c--) ids[r2 * COLUMNS + (c + 1)] = ids[r2 * COLUMNS + c];
  } else if (c2 > c1) {
    for (let c = c1 + 1; c <= c2; c++) ids[r2 * COLUMNS + (c - 1)] = ids[r2 * COLUMNS + c];
  }
  ids[r2 * COLUMNS + c2] = dragged;
}

const displayIds = computed(() => {
  const ids = baseIds.value.slice();
  if (!draggingId.value) return ids;

  const from = originalIndex.value;
  const target = targetIndex.value;
  const dragged = draggingId.value;

  if (target === from) return ids;

  applyInsertion(ids, from, target, dragged);
  return ids;
});

const liveIndexById = computed(() => {
  const map = new Map();
  displayIds.value.forEach((id, i) => {
    if (id && id !== draggingId.value) map.set(id, i);
  });
  return map;
});

const occupiedIndices = computed(() => {
  const set = new Set();
  displayIds.value.forEach((id, i) => {
    if (id && id !== draggingId.value) set.add(i);
  });
  return set;
});

const emptyIndices = computed(() => {
  const indices = [];
  const maxIndex = Math.max(displayIds.value.length - 1, COLUMNS - 1);
  for (let i = 0; i <= maxIndex; i++) {
    if (!occupiedIndices.value.has(i)) indices.push(i);
  }
  return indices;
});

const gridInnerStyle = computed(() => {
  if (isMobile.value) {
    // space the tiles evenly. the container padding matches the gap, so the
    // spacing on the sides and between the tiles comes out the same
    return {
      display: 'flex',
      flexWrap: 'wrap',
      justifyContent: 'space-evenly',
      gap: `${GAP}px`,
    };
  }

  return {
    gridTemplateColumns: `repeat(${COLUMNS}, ${CELL_W}px)`,
    gridAutoRows: `${CELL_H}px`,
    gap: `${GAP}px`,
  };
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function cellStyle(index) {
  return {
    gridColumn: (index % COLUMNS) + 1,
    gridRow: Math.floor(index / COLUMNS) + 1,
  };
}

function tileStyle(id) {
  if (isMobile.value) return { flex: `0 0 ${CELL_W}px`, height: `${CELL_H}px` };
  if (draggingId.value === id) return cellStyle(originalIndex.value); // lifted, transformed to follow pointer
  const index = liveIndexById.value.get(id);
  if (index === undefined) return {};
  return cellStyle(index);
}

function isEmptyDropTarget(index) {
  return !!draggingId.value && targetIndex.value === index && targetIndex.value !== originalIndex.value;
}

function onIconError(app) {
  failedIcons.add(app.id);
}

function findTile(id) {
  return gridEl.value ? gridEl.value.querySelector(`[data-id="${CSS.escape(id)}"]`) : null;
}

function cellAtPoint(x, y) {
  const rect = gridEl.value.getBoundingClientRect();
  const col = clamp(Math.round((x - rect.left - CELL_W / 2) / (CELL_W + GAP)), 0, COLUMNS - 1);
  const row = Math.max(0, Math.round((y - rect.top - CELL_H / 2) / (CELL_H + GAP)));
  return row * COLUMNS + col;
}

function onTileClick(event, app) {
  if (editing.value || isDisabled(app)) {
    event.preventDefault();
    return;
  }

  if (!busyIds.value.has(app.id)) return;

  event.preventDefault();
  openTaskPopover(event, app);
}

const taskPopover = useTemplateRef('taskPopover');
const taskAppId = ref(null);
const taskApp = computed(() => appById.value.get(taskAppId.value) || null);

async function openTaskPopover(event, app) {
  const tile = event.currentTarget; // becomes null after await
  taskAppId.value = app.id;
  await nextTick();
  taskPopover.value.open(event, tileAnchor(tile));
}

// pankow's Popover always leaves a 6px gap below the anchor; pull the anchor up
// so the popover sits right below the tile
function tileAnchor(tile) {
  const rect = tile.getBoundingClientRect();
  const GAP = 6;

  return {
    getBoundingClientRect: () => ({
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom - GAP,
      width: rect.width,
      height: rect.height - GAP,
    }),
  };
}

function closeTaskPopover() {
  taskAppId.value = null;
}

function taskRuntime(app) {
  if (!app.taskMinutesActive) return '';
  if (app.taskMinutesActive < 1) return 'Running for less than a minute';
  return `Running for ${Math.floor(app.taskMinutesActive)} min`;
}

// close the popover once the task is done
watch(() => taskAppId.value && busyIds.value.has(taskAppId.value), (busy) => {
  if (taskAppId.value && !busy) taskPopover.value?.close();
});

function onPointerDown(event, id) {
  if (isMobile.value) return;
  if (event.pointerType && event.pointerType !== 'mouse') return;
  if (event.button !== 0) return;
  if (drag) return; // already dragging

  event.preventDefault();

  const fromIndex = indexById(id);
  if (fromIndex === undefined) return;

  const startX = event.clientX;
  const startY = event.clientY;

  let timer = null;

  function activate() {
    if (!props.edit) emit('edit'); // entering edit mode via long press
    const el = findTile(id);
    if (el) el.style.transition = 'none';
    drag = { el, active: true, cancel };
    draggingId.value = id;
    originalIndex.value = fromIndex;
    targetIndex.value = fromIndex;
  }

  function onMove(e) {
    if (!drag.active) {
      // not active yet: cancel if the pointer moved before the long press completed
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > MOVE_TOLERANCE) cancel();
      return;
    }

    const index = cellAtPoint(e.clientX, e.clientY);
    targetIndex.value = index;
    if (drag.el) drag.el.style.transform = `translate(${e.clientX - startX}px, ${e.clientY - startY}px) scale(1.06)`;
  }

  function onUp() {
    clearTimeout(timer);
    if (drag && drag.active) commit();
    cleanup();
  }

  function cancel() {
    clearTimeout(timer);
    if (drag && drag.active) {
      if (drag.el) drag.el.style.transform = '';
      drag = null;
      draggingId.value = null;
      targetIndex.value = -1;
      originalIndex.value = -1;
    } else {
      drag = null;
    }
    cleanup();
  }

  function cleanup() {
    clearTimeout(timer);
    drag = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', cancel);
  }

  drag = { el: null, active: false, cancel };

  event.currentTarget.setPointerCapture?.(event.pointerId);

  if (props.edit) {
    activate(); // no long press needed once editing
  } else {
    timer = setTimeout(activate, LONG_PRESS_MS);
  }

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', cancel);
}

function onEscape(event) {
  if (event.key !== 'Escape') return;

  if (taskAppId.value) {
    taskPopover.value?.close();
    return;
  }

  if (drag) drag.cancel();
}

function onMobileChange(event) {
  isMobile.value = event.matches;
}

watch(isMobile, (mobile) => {
  if (mobile && drag) drag.cancel();
});

onMounted(() => {
  window.addEventListener('keydown', onEscape);
  mobileQuery?.addEventListener('change', onMobileChange);
});

onUnmounted(() => {
  if (drag) drag.cancel();
  activeAnims.forEach(anim => anim.cancel());

  window.removeEventListener('keydown', onEscape);
  mobileQuery?.removeEventListener('change', onMobileChange);
});

function indexById(id) {
  const index = baseIds.value.indexOf(id);
  return index === -1 ? undefined : index;
}

function commit() {
  if (!drag) return;

  const draggedId = draggingId.value;
  const draggedFromRect = drag.el ? drag.el.getBoundingClientRect() : null;

  const newPlacement = {};
  displayIds.value.forEach((id, i) => { if (id) newPlacement[id] = i; });

  if (drag.el) drag.el.style.transform = '';
  drag = null;
  draggingId.value = null;
  targetIndex.value = -1;
  originalIndex.value = -1;

  emit('update:placement', newPlacement);

  if (draggedFromRect) animateMove([{ id: draggedId, fromRect: draggedFromRect }]);
}

const activeAnims = new Map();

function animateTo(id, fromRect, duration) {
  activeAnims.get(id)?.cancel();
  const tile = findTile(id);
  if (!tile) return;
  const toRect = tile.getBoundingClientRect();
  const dx = fromRect.left - toRect.left;
  const dy = fromRect.top - toRect.top;
  if (!dx && !dy) return;

  const anim = tile.animate([
    { transform: `translate(${dx}px, ${dy}px)` },
    { transform: 'none' },
  ], { duration, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  activeAnims.set(id, anim);
  anim.onfinish = () => activeAnims.delete(id);
  anim.oncancel = () => activeAnims.delete(id);
}

// animate the items that slide out of the way while dragging over a new cell
watch(targetIndex, () => {
  if (!draggingId.value || drag === null) return;

  const before = new Map();
  for (const app of props.apps) {
    if (app.id === draggingId.value) continue;
    const el = findTile(app.id);
    if (el) before.set(app.id, el.getBoundingClientRect());
  }

  nextTick().then(() => {
    for (const [ id, fromRect ] of before) {
      animateTo(id, fromRect, 180);
    }
  });
});

async function animateMove(fromRects) {
  await nextTick();

  for (const { id, fromRect } of fromRects) {
    animateTo(id, fromRect, 200);
  }
}
</script>

<template>
  <div class="app-grid">
    <div class="app-grid-content" :class="{ mobile: isMobile }">
      <div v-if="$slots.header" class="app-grid-header">
        <slot name="header" />
      </div>
      <div ref="gridEl" class="app-grid-inner" :class="{ editing }" :style="gridInnerStyle">
        <div
          v-for="index in editing ? emptyIndices : []"
          :key="'empty-' + index"
          class="app-cell empty"
          :class="{ 'drop-target': isEmptyDropTarget(index) }"
          :style="cellStyle(index)"
        ></div>

        <a
          v-for="app in gridApps"
          :key="app.id"
          class="app-tile"
          :class="{ dragging: draggingId === app.id, busy: busyIds.has(app.id), stopped: isDisabled(app), 'task-focused': taskAppId === app.id, 'task-faded': !!taskAppId && taskAppId !== app.id }"
          :style="tileStyle(app.id)"
          :href="!editing && !busyIds.has(app.id) && !isDisabled(app) && app.location ? app.location : undefined"
          :target="!editing && !busyIds.has(app.id) && !isDisabled(app) && app.location ? '_blank' : undefined"
          :rel="!editing ? 'noopener noreferrer' : undefined"
          :data-id="app.id"
          @pointerdown="onPointerDown($event, app.id)"
          @click="onTileClick($event, app)"
          @dragstart.prevent
        >
          <div class="app-tile-icon">
            <img v-if="app.iconUrl && !failedIcons.has(app.id)" :src="app.iconUrl" :alt="appName(app)" @error="onIconError(app)" />
            <Icon v-else icon="fa-solid fa-cube" class="app-tile-icon-fallback" />
            <div v-if="busyIds.has(app.id) && !editing" class="app-tile-spinner-wrap">
              <Spinner class="app-tile-spinner" />
            </div>
          </div>
          <div class="app-tile-name" :title="appName(app)">{{ appName(app) }}</div>
        </a>
      </div>
    </div>

    <Popover ref="taskPopover" width="min(90vw, 340px)" @close="closeTaskPopover">
      <div v-if="taskApp" class="app-task-popover">
        <div class="app-task-state">{{ installationStateLabel(taskApp) }}</div>
        <ProgressBar
          :value="Math.max(10, taskApp.progress || 0)"
          :mode="taskApp.progress > 0 ? null : 'indeterminate'"
          :busy="true"
          :show-label="false"
        />
        <div v-if="taskApp.message" class="app-task-message">{{ taskApp.message }}</div>
        <div v-if="taskApp.taskMinutesActive" class="app-task-runtime">{{ taskRuntime(taskApp) }}</div>
      </div>
    </Popover>
  </div>
</template>

<style scoped>
.app-grid {
  display: flex;
  flex-direction: column;
  flex-grow: 1;
}

@media (max-width: 895px) {
  .app-grid-header {
    padding: 0 8px;
  }
}

.app-grid-content {
  margin-left: auto;
  margin-right: auto;
  margin-top: 0;
  margin-bottom: auto;
}

.app-grid-content.mobile {
  width: 100%;
}

.app-grid-header {
  margin-bottom: 40px;
}

.app-grid-inner {
  display: grid;
  position: relative;
}

.app-cell.empty {
  border: 1px dashed var(--pankow-color-border);
  border-radius: var(--pankow-border-radius);
  opacity: 0.5;
}

.app-cell.empty.drop-target {
  border-style: solid;
  border-color: var(--pankow-color-primary);
  background: var(--pankow-color-primary);
  opacity: 0.15;
}

.app-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  border-radius: var(--pankow-border-radius);
  text-decoration: none;
  color: inherit;
  transition: text-shadow 0.15s ease, opacity 0.15s ease;
  position: relative;
  user-select: none;
  -webkit-user-select: none;
}

.app-grid-inner.editing .app-tile {
  border: 1px dashed var(--pankow-color-border);
  cursor: grab;
}

.app-tile:hover {
  text-shadow: 0 2px 5px rgba(0, 0, 0, 0.18);
}

.app-tile:hover .app-tile-icon {
  filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.18));
}

@media (prefers-color-scheme: dark) {
  .app-tile:hover {
    text-shadow: 0 2px 8px rgba(255, 255, 255, 0.4);
  }

  .app-tile:hover .app-tile-icon {
    filter: drop-shadow(0 2px 8px rgba(255, 255, 255, 0.4));
  }
}

.app-tile.dragging {
  z-index: 10;
  cursor: grabbing;
  transition: none;
}

.app-grid-inner.editing .app-tile.dragging {
  border: none;
}

.app-tile-icon {
  width: 72px;
  height: 72px;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  position: relative;
  transition: filter 0.15s ease, opacity 0.15s ease;
}

/* while a task popover is open, push all the other tiles into the background */
.app-tile.task-faded {
  opacity: 0.25;
}

.app-tile.busy {
  cursor: pointer; /* no href, but clicking opens the task popover */
}

.app-tile.busy .app-tile-icon img,
.app-tile.busy .app-tile-icon-fallback {
  opacity: 0.5; /* the busy spinner on top stays fully opaque */
}

.app-tile.busy .app-tile-name {
  opacity: 0.5;
}

/* the item whose popover is open stays fully visible and readable */
.app-tile.busy.task-focused .app-tile-icon img,
.app-tile.busy.task-focused .app-tile-icon-fallback {
  opacity: 1;
}

.app-tile.busy.task-focused .app-tile-name {
  opacity: 1;
}

/* stopped apps are shown disabled, without click action or spinner */
.app-tile.stopped {
  cursor: default;
}

.app-tile.stopped .app-tile-icon img,
.app-tile.stopped .app-tile-icon-fallback,
.app-tile.stopped .app-tile-name {
  opacity: 0.5;
}

.app-tile.stopped:hover {
  text-shadow: none;
}

.app-tile.stopped:hover .app-tile-icon {
  filter: none;
}

.app-tile-spinner-wrap {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.app-tile-spinner {
  font-size: 32px;
}

.app-tile-icon img {
  width: 72px;
  height: 72px;
  object-fit: contain;
  -webkit-user-drag: none;
}

.app-tile-icon-fallback {
  font-size: 44px;
  color: #9ca3af;
}

.app-tile-name {
  font-size: 15px;
  font-weight: var(--pankow-font-weight-bold);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: center;
}

.app-task-popover {
  padding: 14px 16px;
  width: 300px;
  box-sizing: border-box;
}

.app-task-state {
  font-weight: var(--pankow-font-weight-bold);
  margin-bottom: 10px;
}

.app-task-message {
  margin-top: 10px;
}

.app-task-message,
.app-task-runtime {
  font-size: 13px;
}

.app-task-runtime {
  margin-top: 4px;
  opacity: 0.7;
}
</style>
