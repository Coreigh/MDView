// SPDX-License-Identifier: MIT
//
// State Variables
let currentFileHandle = null;
let currentFileName = null;
let currentFileLastModified = null;
let sessionSaveTimeout = null;
let scrollSyncLocked = true;
let isScrollSyncing = false;
let focusedPane = null;  // null | 'editor' | 'preview'

// Mobile / Welcome State (v15.3)
const MOBILE_BREAKPOINT = 800;
let isMobile = window.innerWidth < MOBILE_BREAKPOINT;
let resizeTimer;
let isWelcome = false;  // initialized by updateWelcomeState() on init

// Fresh-document mode (Step 48 - mobile fresh-document entry point).
// Set when the user taps "Start new document" on the mobile welcome card, or
// when the hamburger is clicked on mobile welcome. Keeps hasContent truthy so
// the welcome screen hides and the action-bar stays visible. Reset when the
// user opens a real file (processFile) or saves a new one (Save As -> handle).
let inFreshDocumentMode = false;

// URL Loading State (Step 30)
let loadAbortController = null;
let loadInFlight = false;

// Storage Constants
const SESSION_KEY = 'mdview:session';
const LAST_KEY = 'mdview:lastKnown';
const IDB_NAME = 'mdview';
const IDB_STORE = 'fileHandles';
const IDB_KEY = 'lastFile';
const SESSION_SAVE_DEBOUNCE_MS = 500;
const USE_PROXY_KEY = 'mdview.useProxy';
const PROXY_HELP_SEEN_KEY = 'mdview.proxyHelpSeen';
const SHOW_LINE_NUMBERS_KEY = 'mdview.showLineNumbers';
const SYNC_SELECTION_KEY = 'mdview.syncSelection';
const SYNC_HELP_SEEN_KEY = 'mdview.syncSelectionHelpSeen';
const FOCUS_PREVIEW_WIDTH_KEY = 'mdview.focusPreviewWidth';
const DEFAULT_FOCUS_PREVIEW_WIDTH = 800;
const MIN_FOCUS_PREVIEW_WIDTH = 420;

// Editor & Preview Sync State
let lineNumbersEnabled = true;
let syncSelectionEnabled = true;
let editorLineStarts = [0];
let editorActiveLineIndex = 0;
let editorCaretPos = -1;
let editorCaretLineIndex = -1;
let editorSyncedSelStart = -1;
let editorSyncedSelEnd = -1;
let lastSavedContent = '';
let isDocumentDirty = false;
let mappedTextNodes = [];
let cursorSyncRaf = null;
let badgeHideTimer = null;

// Opt-in PHP proxy flag (Step 29). Persists across reloads. Defaults to off
// so static-only deployments are unaffected. When on, loadFromUrl() routes
// every dragged URL through dev/proxy.php on the same origin, which fetches
// the upstream URL as the server and returns the body (sidestepping CORS).
function isProxyEnabled() {
  try { return localStorage.getItem(USE_PROXY_KEY) === '1'; }
  catch { return false; }
}
function setProxyEnabled(on) {
  try {
    if (on) localStorage.setItem(USE_PROXY_KEY, '1');
    else    localStorage.removeItem(USE_PROXY_KEY);
  } catch (err) {
    console.warn('Failed to persist proxy preference:', err);
  }
}

// Line numbers preference (defaults ON unless explicitly stored as '0').
function isLineNumbersEnabled() {
  try { return localStorage.getItem(SHOW_LINE_NUMBERS_KEY) !== '0'; }
  catch { return true; }
}
function setLineNumbersEnabled(on) {
  lineNumbersEnabled = Boolean(on);
  try {
    if (lineNumbersEnabled) localStorage.removeItem(SHOW_LINE_NUMBERS_KEY);
    else                    localStorage.setItem(SHOW_LINE_NUMBERS_KEY, '0');
  } catch (err) {
    console.warn('Failed to persist line-numbers preference:', err);
  }
}

// Cursor & selection sync preference (defaults ON unless explicitly stored as '0').
function isSyncSelectionEnabled() {
  try { return localStorage.getItem(SYNC_SELECTION_KEY) !== '0'; }
  catch { return true; }
}
function setSyncSelectionEnabled(on) {
  syncSelectionEnabled = Boolean(on);
  try {
    if (syncSelectionEnabled) localStorage.removeItem(SYNC_SELECTION_KEY);
    else                      localStorage.setItem(SYNC_SELECTION_KEY, '0');
  } catch (err) {
    console.warn('Failed to persist sync-selection preference:', err);
  }
}

// Focus Preview width preference (persists custom centered width in px).
function loadFocusPreviewWidth() {
  try {
    const raw = localStorage.getItem(FOCUS_PREVIEW_WIDTH_KEY);
    if (!raw) return null;
    const val = parseInt(raw, 10);
    return Number.isFinite(val) && val >= MIN_FOCUS_PREVIEW_WIDTH ? val : null;
  } catch {
    return null;
  }
}
function saveFocusPreviewWidth(px) {
  try {
    if (px === null) localStorage.removeItem(FOCUS_PREVIEW_WIDTH_KEY);
    else             localStorage.setItem(FOCUS_PREVIEW_WIDTH_KEY, String(Math.round(px)));
  } catch (err) {
    console.warn('Failed to persist focus preview width:', err);
  }
}

// DOM Element References
const editor = document.getElementById('editor');
const editorWrapper = document.getElementById('editor-wrapper');
const editorGutter = document.getElementById('editor-gutter');
const editorBackdrop = document.getElementById('editor-backdrop');
const editorHighlights = document.getElementById('editor-highlights');
const editorOptionsBtn = document.getElementById('editor-options-btn');
const editorOptionsMenu = document.getElementById('editor-options-menu');
const optLineNumbers = document.getElementById('opt-line-numbers');
const previewPane = document.getElementById('preview-pane');
const preview = document.getElementById('preview');
const previewCursor = document.getElementById('preview-cursor');
const previewResizeLeft = document.getElementById('preview-resize-left');
const previewResizeRight = document.getElementById('preview-resize-right');
const previewWidthBadge = document.getElementById('preview-width-badge');
const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const branding = document.getElementById('branding');
const toolbar = document.getElementById('toolbar');
const modal = document.getElementById('guide-modal');
const modalClose = document.getElementById('modal-close');
const menuBtn = document.getElementById('toolbar-right');
const menuDropdown = document.getElementById('menu-dropdown');
const menuOpen = document.getElementById('menu-open');
const menuSave = document.getElementById('menu-save');
const menuSaveAs = document.getElementById('menu-save-as');
const themeToggleItem = document.getElementById('theme-toggle-item');
const themeLabel = document.getElementById('theme-label');

// Theme Icon SVGs
const themeIconMoon = document.getElementById('theme-icon-moon');
const themeIconSun = document.getElementById('theme-icon-sun');

// Pane Action Buttons
const lockScrollBtn = document.getElementById('lock-scroll-btn');
const lockIconLocked = document.getElementById('lock-icon-locked');
const lockIconUnlocked = document.getElementById('lock-icon-unlocked');
const copyEditorBtn = document.getElementById('copy-editor-btn');
const copyEditorCopy = document.getElementById('copy-editor-copy');
const copyEditorCheck = document.getElementById('copy-editor-check');
const copyPreviewBtn = document.getElementById('copy-preview-btn');
const copyPreviewCopy = document.getElementById('copy-preview-copy');
const copyPreviewCheck = document.getElementById('copy-preview-check');
const selectEditorBtn = document.getElementById('select-editor-btn');
const selectEditorCursor = document.getElementById('select-editor-cursor');
const selectEditorCheck = document.getElementById('select-editor-check');
const selectPreviewBtn = document.getElementById('select-preview-btn');
const selectPreviewCursor = document.getElementById('select-preview-cursor');
const selectPreviewCheck = document.getElementById('select-preview-check');

// Pane Focus Buttons
const workspace = document.getElementById('workspace');
const focusEditorBtn = document.getElementById('focus-editor-btn');
const focusEditorIconOut = document.getElementById('focus-editor-icon-out');
const focusEditorIconIn = document.getElementById('focus-editor-icon-in');
const focusPreviewBtn = document.getElementById('focus-preview-btn');
const focusPreviewIconOut = document.getElementById('focus-preview-icon-out');
const focusPreviewIconIn = document.getElementById('focus-preview-icon-in');
const focusPreviewToggleEdit = document.getElementById('focus-preview-toggle-edit');
const focusPreviewTogglePreview = document.getElementById('focus-preview-toggle-preview');

// Address Bar & Status Bar
const actionBar = document.getElementById('action-bar');
const addressBarName = document.getElementById('address-bar-name');
const dirtyIndicator = document.getElementById('dirty-indicator');
const addressBarMeta = document.getElementById('address-bar-meta');
const statusBar = document.getElementById('status-bar');
const statusCursor = document.getElementById('status-cursor');
const statusDirty = document.getElementById('status-dirty');
const statusCounts = document.getElementById('status-counts');

// Format Picker Modal
const formatPicker = document.getElementById('format-picker');
const fmtMd = document.getElementById('fmt-md');
const fmtHtml = document.getElementById('fmt-html');
const fmtTxt = document.getElementById('fmt-txt');
const fmtCancel = document.getElementById('fmt-cancel');

// Restore Banner
const restoreBanner = document.getElementById('restore-banner');
const restoreBannerText = document.getElementById('restore-banner-text');
const restoreBannerRestore = document.getElementById('restore-banner-restore');
const restoreBannerDismiss = document.getElementById('restore-banner-dismiss');

// Welcome Screen (v15.3)
const welcomeScreen = document.getElementById('welcome-screen');

// Credits Modal
const creditsBtn = document.getElementById('menu-credits');
const creditsModal = document.getElementById('credits-modal');
const creditsClose = document.getElementById('credits-close');

// Docs Modal (Step 39): reusable container for externally-hosted markdown
// files referenced via [data-doc] links. Loaded by JS at click time;
// rendered through the marked -> DOMPurify chain. Cache keyed by href.
const docsModal = document.getElementById('docs-modal');
const docsModalBody = document.getElementById('docs-modal-body');
const docsClose = document.getElementById('docs-close');
const docCache = new Map();
let docsAbortController = null;

// Outbound link handler (v15.3.1): open external http(s) anchors in a new
// tab. Delegated on document so future outbound anchors (static HTML or
// user-rendered markdown via marked) inherit the behavior automatically.
// Right-click, modifier-clicks (Ctrl/Cmd/Shift/Alt), and middle-click pass
// through to native browser handling so "Copy link address" and friends
// remain available. Same-origin links fall through to default navigation.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (!a) return;
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
  let url;
  try { url = new URL(a.href, location.href); } catch { return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.hostname === location.hostname) return;
  e.preventDefault();
  window.open(url.href, '_blank', 'noopener,noreferrer');
});

// Settings Modal (Step 29: opt-in PHP proxy; Step 51: cursor & selection sync)
const menuSettings = document.getElementById('menu-settings');
const settingsModal = document.getElementById('settings-modal');
const settingsClose = document.getElementById('settings-close');
const useProxyCheckbox = document.getElementById('setting-use-proxy');
const proxyHelp = document.getElementById('proxy-help');
const syncSelectionCheckbox = document.getElementById('setting-sync-selection');
const syncSelectionHelp = document.getElementById('sync-selection-help');

// URL Loading Indicator (Step 30)
const urlLoadingInline = document.getElementById('url-loading-inline');
const urlLoadingInlineLabel = document.getElementById('url-loading-inline-label');
const urlLoadingOverlay = document.getElementById('url-loading-overlay');
const urlLoadingOverlayLabel = document.getElementById('url-loading-overlay-label');
const urlLoadingCancel = document.getElementById('url-loading-cancel');

// Render Engine
function renderMarkdown() {
  if (typeof DOMPurify === 'undefined') {
    console.error('DOMPurify not loaded. Refusing to render untrusted markdown content.');
    return;
  }
  preview.innerHTML = DOMPurify.sanitize(marked.parse(editor.value));
  instrumentPreview();
  rebuildEditorMirror();
  scheduleCursorSync();
}
editor.addEventListener('input', () => {
  editorSyncedSelStart = -1;
  editorSyncedSelEnd = -1;
  renderMarkdown();
  if (currentFileName && editor.value === '') {
    currentFileName = null;
    currentFileLastModified = null;
    currentFileHandle = null;
    lastSavedContent = '';
    updateAddressBar();
    clearHandleInIDB();
    try {
      localStorage.removeItem(LAST_KEY);
      sessionStorage.removeItem(SESSION_KEY);
    } catch (err) {
      console.warn('storage clear on editor empty failed:', err);
    }
  }
  updateDirtyState();
  scheduleSessionSave();
  updateWelcomeState();
});

// Dirty Indicator & Status Bar Helpers
function updateDirtyState() {
  isDocumentDirty = (editor.value !== lastSavedContent) &&
    (editor.value.length > 0 || currentFileName !== null);
  if (dirtyIndicator) dirtyIndicator.classList.toggle('hidden', !isDocumentDirty);
  if (statusDirty) statusDirty.classList.toggle('hidden', !isDocumentDirty);
  if (actionBar) actionBar.classList.toggle('is-dirty', isDocumentDirty);
}

function markDocumentClean() {
  lastSavedContent = editor.value;
  updateDirtyState();
}

function updateStatusBarCounts() {
  if (!statusCounts) return;
  const lineCount = editorLineStarts.length;
  const trimmed = editor.value.trim();
  const wordCount = trimmed === '' ? 0 : trimmed.split(/\s+/).length;
  const lineLabel = lineCount === 1 ? '1 line' : lineCount + ' lines';
  const wordLabel = wordCount === 1 ? '1 word' : wordCount + ' words';
  statusCounts.textContent = lineLabel + ', ' + wordLabel;
}

function updateStatusBarCursor() {
  if (!statusCursor) return;
  const pos = typeof editor.selectionStart === 'number' ? editor.selectionStart : 0;
  const end = typeof editor.selectionEnd === 'number' ? editor.selectionEnd : pos;
  const lineIdx = findLineIndexAtPos(pos);
  const ln = lineIdx + 1;
  const col = (pos - (editorLineStarts[lineIdx] || 0)) + 1;
  let text = 'Ln ' + ln + ', Col ' + col;
  if (end > pos) {
    text += ' (' + (end - pos) + ' selected)';
  }
  statusCursor.textContent = text;
}

// Editor Mirror, Aligned Line Numbers, Active Line & Synced Selection Backdrop
function findLineIndexAtPos(pos) {
  let lo = 0;
  let hi = editorLineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (editorLineStarts[mid] <= pos) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return Math.max(0, hi);
}

function syncEditorBackdropWidth() {
  if (!editorBackdrop || !editor) return;
  const w = editor.clientWidth;
  if (w > 0) {
    editorBackdrop.style.width = w + 'px';
  }
}

function syncEditorScroll() {
  if (editorBackdrop) {
    editorBackdrop.scrollTop = editor.scrollTop;
    editorBackdrop.scrollLeft = editor.scrollLeft;
  }
  if (editorGutter) {
    editorGutter.scrollTop = editor.scrollTop;
  }
}

function populateEditorLineNode(lineEl, lineText, lineStart, isActive) {
  lineEl.className = isActive ? 'ed-line active-line' : 'ed-line';
  const lineEnd = lineStart + lineText.length;
  const hasSyncSel = editorSyncedSelStart >= 0 &&
    editorSyncedSelEnd > editorSyncedSelStart &&
    editorSyncedSelEnd > lineStart &&
    editorSyncedSelStart < lineEnd;

  if (hasSyncSel) {
    lineEl.textContent = '';
    const selLo = Math.max(0, editorSyncedSelStart - lineStart);
    const selHi = Math.min(lineText.length, editorSyncedSelEnd - lineStart);
    if (selLo > 0) {
      lineEl.appendChild(document.createTextNode(lineText.slice(0, selLo)));
    }
    const mark = document.createElement('mark');
    mark.className = 'ed-sync-sel';
    mark.textContent = lineText.slice(selLo, selHi) || '\u200b';
    lineEl.appendChild(mark);
    if (selHi < lineText.length) {
      lineEl.appendChild(document.createTextNode(lineText.slice(selHi)));
    }
    return;
  }

  const hasCaretOnLine = editorCaretPos >= lineStart && editorCaretPos <= lineEnd;
  if (hasCaretOnLine) {
    lineEl.textContent = '';
    const col = editorCaretPos - lineStart;
    if (col > 0) {
      lineEl.appendChild(document.createTextNode(lineText.slice(0, col)));
    }
    if (col < lineText.length) {
      const span = document.createElement('span');
      span.className = 'ed-caret-char';
      span.textContent = lineText[col];
      lineEl.appendChild(span);
      if (col + 1 < lineText.length) {
        lineEl.appendChild(document.createTextNode(lineText.slice(col + 1)));
      }
    } else {
      const eol = document.createElement('span');
      eol.className = 'ed-caret-eol';
      eol.textContent = '\u200b';
      lineEl.appendChild(eol);
    }
    return;
  }

  lineEl.textContent = lineText.length > 0 ? lineText : '\u200b';
}

function syncGutterHeights() {
  if (!editorGutter || !editorHighlights || !lineNumbersEnabled) return;
  const lineNodes = editorHighlights.children;
  const gutterNodes = editorGutter.children;
  const count = Math.min(lineNodes.length, gutterNodes.length);
  if (count === 0) return;

  // Batch DOM reads first to avoid layout thrashing.
  const heights = new Array(count);
  for (let i = 0; i < count; i++) {
    heights[i] = lineNodes[i].getBoundingClientRect().height;
  }
  // Batch DOM writes second.
  for (let i = 0; i < count; i++) {
    gutterNodes[i].style.height = heights[i] + 'px';
  }
  syncEditorScroll();
}

function rebuildEditorMirror() {
  if (!editorHighlights || !editorGutter) return;
  syncEditorBackdropWidth();
  const src = editor.value;
  const lines = src.split('\n');
  editorLineStarts = new Array(lines.length);
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    editorLineStarts[i] = offset;
    offset += lines[i].length + 1;
  }

  const caretPos = typeof editor.selectionStart === 'number' ? editor.selectionStart : 0;
  editorActiveLineIndex = findLineIndexAtPos(caretPos);
  const showCaretOverlay = document.activeElement === editor &&
    editor.selectionStart === editor.selectionEnd &&
    editorSyncedSelStart < 0;
  editorCaretPos = showCaretOverlay ? caretPos : -1;
  editorCaretLineIndex = showCaretOverlay ? editorActiveLineIndex : -1;

  const hlFrag = document.createDocumentFragment();
  const gFrag = document.createDocumentFragment();
  for (let i = 0; i < lines.length; i++) {
    const isActive = i === editorActiveLineIndex;
    const lineEl = document.createElement('div');
    populateEditorLineNode(lineEl, lines[i], editorLineStarts[i], isActive);
    hlFrag.appendChild(lineEl);

    const gEl = document.createElement('div');
    gEl.className = isActive ? 'gutter-line active-line' : 'gutter-line';
    gEl.textContent = String(i + 1);
    gFrag.appendChild(gEl);
  }

  editorHighlights.textContent = '';
  editorHighlights.appendChild(hlFrag);
  editorGutter.textContent = '';
  editorGutter.appendChild(gFrag);

  syncGutterHeights();
  syncEditorScroll();
  updateStatusBarCounts();
  updateStatusBarCursor();
}

function updateActiveEditorLine() {
  if (!editorHighlights || !editorGutter) return;
  const caretPos = typeof editor.selectionStart === 'number' ? editor.selectionStart : 0;
  const nextIndex = findLineIndexAtPos(caretPos);

  if (nextIndex !== editorActiveLineIndex) {
    const prevHl = editorHighlights.children[editorActiveLineIndex];
    const nextHl = editorHighlights.children[nextIndex];
    if (prevHl) prevHl.classList.remove('active-line');
    if (nextHl) nextHl.classList.add('active-line');

    const prevG = editorGutter.children[editorActiveLineIndex];
    const nextG = editorGutter.children[nextIndex];
    if (prevG) prevG.classList.remove('active-line');
    if (nextG) nextG.classList.add('active-line');

    editorActiveLineIndex = nextIndex;
  }

  // Update the opaque-bar + translucent next-character caret overlay in O(1)
  // by re-populating only the previous and current caret lines when needed.
  const showCaretOverlay = document.activeElement === editor &&
    editor.selectionStart === editor.selectionEnd &&
    editorSyncedSelStart < 0;
  const nextCaretPos = showCaretOverlay ? caretPos : -1;
  const nextCaretLine = showCaretOverlay ? nextIndex : -1;

  if (nextCaretPos !== editorCaretPos || nextCaretLine !== editorCaretLineIndex) {
    const prevCaretLine = editorCaretLineIndex;
    editorCaretPos = nextCaretPos;
    editorCaretLineIndex = nextCaretLine;

    const lines = editor.value.split('\n');
    if (prevCaretLine >= 0 && prevCaretLine < lines.length && prevCaretLine !== nextCaretLine) {
      const prevEl = editorHighlights.children[prevCaretLine];
      if (prevEl) {
        populateEditorLineNode(prevEl, lines[prevCaretLine], editorLineStarts[prevCaretLine], prevCaretLine === editorActiveLineIndex);
      }
    }
    if (nextCaretLine >= 0 && nextCaretLine < lines.length) {
      const nextEl = editorHighlights.children[nextCaretLine];
      if (nextEl) {
        populateEditorLineNode(nextEl, lines[nextCaretLine], editorLineStarts[nextCaretLine], nextCaretLine === editorActiveLineIndex);
      }
    }
  }
}

function setEditorSyncedSelection(srcStart, srcEnd) {
  const len = editor.value.length;
  const lo = Math.max(0, Math.min(srcStart, len));
  const hi = Math.max(lo, Math.min(srcEnd, len));
  if (lo === editorSyncedSelStart && hi === editorSyncedSelEnd) return;

  const prevStart = editorSyncedSelStart;
  const prevEnd = editorSyncedSelEnd;
  editorSyncedSelStart = lo;
  editorSyncedSelEnd = hi;

  const lines = editor.value.split('\n');
  const dirtyLines = new Set();
  if (prevStart >= 0 && prevEnd > prevStart) {
    const pLo = findLineIndexAtPos(prevStart);
    const pHi = findLineIndexAtPos(Math.max(prevStart, prevEnd - 1));
    for (let i = pLo; i <= pHi; i++) dirtyLines.add(i);
  }
  if (hi > lo) {
    const nLo = findLineIndexAtPos(lo);
    const nHi = findLineIndexAtPos(Math.max(lo, hi - 1));
    for (let i = nLo; i <= nHi; i++) dirtyLines.add(i);
  }

  dirtyLines.forEach((idx) => {
    const lineEl = editorHighlights.children[idx];
    if (lineEl && idx < lines.length) {
      populateEditorLineNode(lineEl, lines[idx], editorLineStarts[idx], idx === editorActiveLineIndex);
    }
  });
}

function clearEditorSyncedSelection() {
  if (editorSyncedSelStart < 0 && editorSyncedSelEnd < 0) return;
  setEditorSyncedSelection(-1, -1);
  editorSyncedSelStart = -1;
  editorSyncedSelEnd = -1;
}

function applyLineNumbersState() {
  if (!editorWrapper) return;
  editorWrapper.classList.toggle('no-line-numbers', !lineNumbersEnabled);
  if (optLineNumbers) optLineNumbers.checked = lineNumbersEnabled;
  requestAnimationFrame(() => {
    syncEditorBackdropWidth();
    syncGutterHeights();
    scheduleCursorSync();
  });
}

// Source-to-Preview Mapping Engine (character-level with block fallback)
function skipMarkdownLinkUrl(src, pos) {
  if (src[pos] === ']' && src[pos + 1] === '(') {
    let depth = 1;
    let p = pos + 2;
    while (p < src.length && depth > 0 && src[p] !== '\n') {
      if (src[p] === '\\') { p += 2; continue; }
      if (src[p] === '(') depth++;
      else if (src[p] === ')') depth--;
      p++;
    }
    if (depth === 0) return p;
  }
  return pos;
}

function matchTextNodeFuzzy(src, txt, startIdx, windowEnd) {
  const len = txt.length;
  const charMap = new Int32Array(len + 1);
  let firstNonWs = 0;
  while (firstNonWs < len && /\s/.test(txt[firstNonWs])) firstNonWs++;
  if (firstNonWs >= len) return null;

  const anchorChar = txt[firstNonWs];
  let searchFrom = startIdx;
  const maxAnchorAttempts = 12;

  for (let attempt = 0; attempt < maxAnchorAttempts; attempt++) {
    const anchorPos = src.indexOf(anchorChar, searchFrom);
    if (anchorPos === -1 || anchorPos >= windowEnd) return null;

    let p = anchorPos;
    let matched = 0;
    let nonWsTotal = 0;
    for (let k = 0; k < firstNonWs; k++) charMap[k] = anchorPos;

    let ok = true;
    for (let i = firstNonWs; i < len; i++) {
      const ch = txt[i];
      if (/\s/.test(ch)) {
        charMap[i] = p;
        while (p < windowEnd && (/\s/.test(src[p]) || src[p] === '>')) {
          p++;
        }
        continue;
      }
      nonWsTotal++;
      let found = -1;
      const localLimit = Math.min(windowEnd, p + 32);
      for (let q = p; q < localLimit; q++) {
        if (src[q] === ']' && src[q + 1] === '(') {
          q = skipMarkdownLinkUrl(src, q) - 1;
          continue;
        }
        if (src[q] === '\\' && q + 1 < localLimit && src[q + 1] === ch) {
          found = q + 1;
          break;
        }
        if (src[q] === ch) {
          found = q;
          break;
        }
      }
      if (found >= 0) {
        charMap[i] = found;
        p = found + 1;
        matched++;
      } else {
        charMap[i] = p;
        if (matched === 0) {
          ok = false;
          break;
        }
      }
    }
    charMap[len] = p;
    if (ok && nonWsTotal > 0 && matched / nonWsTotal >= 0.65) {
      return { start: charMap[firstNonWs], end: p, charMap };
    }
    searchFrom = anchorPos + 1;
  }
  return null;
}

function instrumentPreview() {
  mappedTextNodes = [];
  if (!preview) return;
  const src = editor.value;
  const srcLen = src.length;
  let srcIdx = 0;

  const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT, null);
  let node;
  while ((node = walker.nextNode())) {
    const txt = node.nodeValue;
    if (!txt) continue;
    const inPre = Boolean(node.parentElement && node.parentElement.closest('pre'));
    if (!inPre && /^\s+$/.test(txt)) continue;

    // Skip past an immediately following Markdown link destination ](...)
    srcIdx = skipMarkdownLinkUrl(src, srcIdx);

    const windowEnd = Math.min(srcLen, srcIdx + Math.max(600, txt.length * 4));
    const litIdx = src.indexOf(txt, srcIdx);

    if (litIdx !== -1 && litIdx < windowEnd) {
      node.__srcStart = litIdx;
      node.__srcEnd = litIdx + txt.length;
      node.__charMap = null;
      srcIdx = skipMarkdownLinkUrl(src, node.__srcEnd);
      mappedTextNodes.push(node);
      continue;
    }

    // Handle trailing newline inside <pre><code> blocks (marked appends '\n').
    if (inPre && txt.endsWith('\n')) {
      const trimmed = txt.slice(0, -1);
      const trimIdx = trimmed.length > 0 ? src.indexOf(trimmed, srcIdx) : -1;
      if (trimIdx !== -1 && trimIdx < windowEnd) {
        node.__srcStart = trimIdx;
        node.__srcEnd = trimIdx + trimmed.length;
        node.__charMap = null;
        srcIdx = node.__srcEnd;
        mappedTextNodes.push(node);
        continue;
      }
    }

    const fuzzy = matchTextNodeFuzzy(src, txt, srcIdx, windowEnd);
    if (fuzzy) {
      node.__srcStart = fuzzy.start;
      node.__srcEnd = fuzzy.end;
      node.__charMap = fuzzy.charMap;
      srcIdx = skipMarkdownLinkUrl(src, fuzzy.end);
      mappedTextNodes.push(node);
    } else {
      node.__srcStart = -1;
      node.__srcEnd = -1;
      node.__charMap = null;
    }
  }

  // Block-level instrumentation for fallback matching.
  const blocks = preview.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, tr, td, th, dt, dd');
  blocks.forEach((el) => {
    let lo = Infinity;
    let hi = -Infinity;
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    let tn;
    while ((tn = tw.nextNode())) {
      if (typeof tn.__srcStart === 'number' && tn.__srcStart >= 0) {
        if (tn.__srcStart < lo) lo = tn.__srcStart;
        if (tn.__srcEnd > hi) hi = tn.__srcEnd;
      }
    }
    el.__blockSrcStart = lo === Infinity ? -1 : lo;
    el.__blockSrcEnd = hi === -Infinity ? -1 : hi;
  });
}

function renderedOffsetToSource(node, offset) {
  const txtLen = node.nodeValue ? node.nodeValue.length : 0;
  const clamped = Math.max(0, Math.min(offset, txtLen));
  if (node.__charMap) {
    return node.__charMap[clamped];
  }
  return Math.min(node.__srcEnd, node.__srcStart + clamped);
}

function sourceOffsetInNode(node, srcPos) {
  const txtLen = node.nodeValue ? node.nodeValue.length : 0;
  if (node.__charMap) {
    const map = node.__charMap;
    for (let i = 0; i <= txtLen; i++) {
      if (map[i] >= srcPos) return i;
    }
    return txtLen;
  }
  return Math.max(0, Math.min(txtLen, srcPos - node.__srcStart));
}

function sourceOffsetToRendered(srcPos) {
  if (mappedTextNodes.length === 0) return null;

  // 1. Exact containment inside a mapped text node.
  for (let i = 0; i < mappedTextNodes.length; i++) {
    const n = mappedTextNodes[i];
    if (srcPos >= n.__srcStart && srcPos <= n.__srcEnd) {
      return { node: n, offset: sourceOffsetInNode(n, srcPos) };
    }
  }

  // 2. Snap to nearest rendered text edge on the same source line first.
  const lineIdx = findLineIndexAtPos(srcPos);
  const lineStart = editorLineStarts[lineIdx] || 0;
  const lineEnd = lineIdx + 1 < editorLineStarts.length
    ? editorLineStarts[lineIdx + 1] - 1
    : editor.value.length;

  let sameLineAfter = null;
  let sameLineBefore = null;
  for (let i = 0; i < mappedTextNodes.length; i++) {
    const n = mappedTextNodes[i];
    if (n.__srcStart >= srcPos && n.__srcStart <= lineEnd) {
      sameLineAfter = n;
      break;
    }
    if (n.__srcEnd <= srcPos && n.__srcEnd >= lineStart) {
      sameLineBefore = n;
    }
  }
  if (sameLineAfter) return { node: sameLineAfter, offset: 0 };
  if (sameLineBefore) return { node: sameLineBefore, offset: sameLineBefore.nodeValue.length };

  // 3. Nearest rendered text edge across the document.
  let bestNode = mappedTextNodes[0];
  let bestOffset = 0;
  let bestDist = Infinity;
  for (let i = 0; i < mappedTextNodes.length; i++) {
    const n = mappedTextNodes[i];
    const dStart = Math.abs(n.__srcStart - srcPos);
    if (dStart < bestDist) {
      bestDist = dStart;
      bestNode = n;
      bestOffset = 0;
    }
    const dEnd = Math.abs(n.__srcEnd - srcPos);
    if (dEnd < bestDist) {
      bestDist = dEnd;
      bestNode = n;
      bestOffset = n.nodeValue.length;
    }
  }
  return { node: bestNode, offset: bestOffset };
}

function clearPreviewHighlight() {
  if (typeof CSS !== 'undefined' && CSS.highlights) {
    CSS.highlights.delete('sync-selection');
  }
}

function hidePreviewCursor() {
  if (previewCursor) {
    previewCursor.classList.add('hidden');
    previewCursor.classList.remove('focused');
  }
}

function measureCaretRectInPreview(node, offset) {
  const txt = node.nodeValue || '';
  const txtLen = txt.length;
  const clamped = Math.max(0, Math.min(offset, txtLen));
  const range = document.createRange();

  // Primary: measure the single character immediately to the right of the cursor
  // so the opaque left bar sits at the insertion edge and the translucent block
  // covers that following character cleanly.
  if (clamped < txtLen && txt[clamped] !== '\n') {
    range.setStart(node, clamped);
    range.setEnd(node, clamped + 1);
    const charRects = range.getClientRects();
    if (charRects.length > 0 && charRects[0].height > 0) {
      const r = charRects[0];
      return { left: r.left, top: r.top, height: r.height, bottom: r.bottom, width: r.width };
    }
  }

  // End-of-node: check if the next mapped text node starts on the same visual line
  // (e.g., cursor sitting immediately before an inline <strong>, <em>, <code>, or <a>).
  const collapsed = document.createRange();
  collapsed.setStart(node, clamped);
  collapsed.setEnd(node, clamped);
  let baseRect = null;
  let cRects = collapsed.getClientRects();
  if (cRects.length > 0 && cRects[0].height > 0) {
    baseRect = { left: cRects[0].left, top: cRects[0].top, height: cRects[0].height, bottom: cRects[0].bottom, width: 0 };
  } else if (clamped > 0) {
    range.setStart(node, clamped - 1);
    range.setEnd(node, clamped);
    cRects = range.getClientRects();
    if (cRects.length > 0 && cRects[cRects.length - 1].height > 0) {
      const r = cRects[cRects.length - 1];
      baseRect = { left: r.right, top: r.top, height: r.height, bottom: r.bottom, width: 0 };
    }
  }

  if (clamped >= txtLen) {
    const nodeIdx = mappedTextNodes.indexOf(node);
    if (nodeIdx >= 0 && nodeIdx + 1 < mappedTextNodes.length) {
      const nextNode = mappedTextNodes[nodeIdx + 1];
      const nextTxt = nextNode.nodeValue || '';
      if (nextTxt.length > 0 && nextTxt[0] !== '\n') {
        range.setStart(nextNode, 0);
        range.setEnd(nextNode, 1);
        const nr = range.getClientRects();
        if (nr.length > 0 && nr[0].height > 0) {
          const r = nr[0];
          const sameLine = !baseRect ||
            (Math.abs(r.top - baseRect.top) < Math.max(baseRect.height, r.height) * 0.65 &&
             r.left >= baseRect.left - 3);
          if (sameLine) {
            return { left: r.left, top: r.top, height: r.height, bottom: r.bottom, width: r.width };
          }
        }
      }
    }
  }

  return baseRect;
}

function updatePreviewCursor() {
  if (!previewCursor || !previewPane || !preview) return;
  const inSplitView = !isMobile && focusedPane === null;
  if (!syncSelectionEnabled || !inSplitView || editor.value.length === 0 || mappedTextNodes.length === 0) {
    hidePreviewCursor();
    return;
  }
  if (editor.selectionStart !== editor.selectionEnd) {
    hidePreviewCursor();
    return;
  }
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && !sel.isCollapsed && preview.contains(sel.anchorNode)) {
    hidePreviewCursor();
    return;
  }

  const target = sourceOffsetToRendered(editor.selectionStart || 0);
  if (!target) {
    hidePreviewCursor();
    return;
  }
  const rect = measureCaretRectInPreview(target.node, target.offset);
  if (!rect) {
    hidePreviewCursor();
    return;
  }

  const previewRect = preview.getBoundingClientRect();
  if (rect.bottom < previewRect.top || rect.top > previewRect.bottom) {
    hidePreviewCursor();
    return;
  }

  const paneRect = previewPane.getBoundingClientRect();
  const charW = rect.width > 0 ? Math.max(4, Math.round(rect.width)) : 0;
  // Place the 2.5px opaque left bar immediately before the following character
  // so the translucent block covers the character without obscuring its left edge.
  const barOffset = charW > 0 ? 2 : 0;
  const x = Math.max(0, Math.round(rect.left - paneRect.left - barOffset));
  const y = Math.round(rect.top - paneRect.top);
  const h = Math.max(16, Math.round(rect.height));

  previewCursor.style.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0)';
  previewCursor.style.width = charW + 'px';
  previewCursor.style.height = h + 'px';
  previewCursor.classList.remove('hidden');
  previewCursor.classList.toggle('focused', document.activeElement === editor);
}

function highlightPreviewRange(srcStart, srcEnd) {
  if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return;
  const ranges = [];
  for (let i = 0; i < mappedTextNodes.length; i++) {
    const n = mappedTextNodes[i];
    if (n.__srcEnd <= srcStart || n.__srcStart >= srcEnd) continue;
    const lo = sourceOffsetInNode(n, Math.max(srcStart, n.__srcStart));
    const hi = sourceOffsetInNode(n, Math.min(srcEnd, n.__srcEnd));
    if (hi > lo) {
      const r = document.createRange();
      r.setStart(n, lo);
      r.setEnd(n, hi);
      ranges.push(r);
    }
  }
  if (ranges.length > 0) {
    CSS.highlights.set('sync-selection', new Highlight(...ranges));
    return;
  }

  // Block-level fallback when selection covers syntax/unmapped regions.
  const blocks = preview.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, tr, td, th, dt, dd');
  const blockRanges = [];
  blocks.forEach((el) => {
    if (typeof el.__blockSrcStart !== 'number' || el.__blockSrcStart < 0) return;
    if (el.__blockSrcEnd <= srcStart || el.__blockSrcStart >= srcEnd) return;
    const r = document.createRange();
    r.selectNodeContents(el);
    blockRanges.push(r);
  });
  if (blockRanges.length > 0) {
    CSS.highlights.set('sync-selection', new Highlight(...blockRanges));
  } else {
    clearPreviewHighlight();
  }
}

function syncFromPreviewSelection(sel) {
  const range = sel.getRangeAt(0);
  let minSrc = Infinity;
  let maxSrc = -Infinity;

  for (let i = 0; i < mappedTextNodes.length; i++) {
    const n = mappedTextNodes[i];
    if (!range.intersectsNode(n)) continue;
    const startOff = n === range.startContainer ? range.startOffset : 0;
    const endOff = n === range.endContainer ? range.endOffset : n.nodeValue.length;
    if (endOff <= startOff) continue;
    const sLo = renderedOffsetToSource(n, startOff);
    const sHi = renderedOffsetToSource(n, endOff);
    if (sLo < minSrc) minSrc = sLo;
    if (sHi > maxSrc) maxSrc = sHi;
  }

  // Block-level fallback if selection spans elements without mapped text intersections.
  if (minSrc === Infinity || maxSrc <= minSrc) {
    const anchorEl = range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;
    const block = anchorEl ? anchorEl.closest('p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, tr, td, th, dt, dd') : null;
    if (block && typeof block.__blockSrcStart === 'number' && block.__blockSrcStart >= 0) {
      minSrc = block.__blockSrcStart;
      maxSrc = block.__blockSrcEnd;
    }
  }

  if (minSrc < Infinity && maxSrc > minSrc) {
    setEditorSyncedSelection(minSrc, maxSrc);
  } else {
    clearEditorSyncedSelection();
  }
}

function runCursorAndSelectionSync() {
  cursorSyncRaf = null;
  updateActiveEditorLine();
  updateStatusBarCursor();

  if (!syncSelectionEnabled) {
    clearPreviewHighlight();
    clearEditorSyncedSelection();
    hidePreviewCursor();
    return;
  }

  const sel = window.getSelection();
  const hasPreviewSelection = Boolean(
    sel &&
    sel.rangeCount > 0 &&
    !sel.isCollapsed &&
    document.activeElement !== editor &&
    (preview.contains(sel.anchorNode) || preview.contains(sel.focusNode))
  );

  if (hasPreviewSelection) {
    clearPreviewHighlight();
    hidePreviewCursor();
    syncFromPreviewSelection(sel);
    return;
  }

  clearEditorSyncedSelection();

  if (editor.selectionStart !== editor.selectionEnd) {
    hidePreviewCursor();
    highlightPreviewRange(editor.selectionStart, editor.selectionEnd);
  } else {
    clearPreviewHighlight();
    updatePreviewCursor();
  }
}

function scheduleCursorSync() {
  if (cursorSyncRaf !== null) return;
  cursorSyncRaf = requestAnimationFrame(runCursorAndSelectionSync);
}

['keydown', 'keyup', 'click', 'mouseup', 'select', 'focus', 'blur'].forEach((evt) => {
  editor.addEventListener(evt, scheduleCursorSync);
});

editor.addEventListener('mousedown', () => {
  clearEditorSyncedSelection();
});

document.addEventListener('selectionchange', scheduleCursorSync);

if (typeof ResizeObserver !== 'undefined' && editor) {
  const editorResizeObserver = new ResizeObserver(() => {
    syncEditorBackdropWidth();
    syncGutterHeights();
    scheduleCursorSync();
  });
  editorResizeObserver.observe(editor);
}

// Editor Display Options Popover Controls
function closeEditorOptionsMenu() {
  if (editorOptionsMenu) editorOptionsMenu.classList.remove('active');
}

if (editorOptionsBtn && editorOptionsMenu) {
  editorOptionsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    menuDropdown.classList.remove('active');
    const isOpen = editorOptionsMenu.classList.contains('active');
    if (isOpen) {
      closeEditorOptionsMenu();
      return;
    }
    const rect = editorOptionsBtn.getBoundingClientRect();
    const menuWidth = 185;
    const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth));
    editorOptionsMenu.style.top = Math.round(rect.bottom + 6) + 'px';
    editorOptionsMenu.style.left = Math.round(left) + 'px';
    if (optLineNumbers) optLineNumbers.checked = lineNumbersEnabled;
    editorOptionsMenu.classList.add('active');
  });

  editorOptionsMenu.addEventListener('click', (e) => {
    e.stopPropagation();
  });
}

if (optLineNumbers) {
  optLineNumbers.addEventListener('change', () => {
    setLineNumbersEnabled(optLineNumbers.checked);
    applyLineNumbersState();
  });
}

// Focus Preview Symmetrical Drag-Resize (Option 1)
function applyFocusPreviewWidth(px) {
  const maxAvail = workspace ? workspace.clientWidth : window.innerWidth;
  const minW = Math.min(MIN_FOCUS_PREVIEW_WIDTH, maxAvail);
  const clamped = Math.round(Math.max(minW, Math.min(maxAvail, px)));
  document.documentElement.style.setProperty('--focus-preview-max-width', clamped + 'px');
  return clamped;
}

function showPreviewWidthBadge(label, autoHideMs) {
  if (!previewWidthBadge) return;
  if (badgeHideTimer) {
    clearTimeout(badgeHideTimer);
    badgeHideTimer = null;
  }
  previewWidthBadge.textContent = label;
  previewWidthBadge.classList.remove('hidden');
  if (autoHideMs > 0) {
    badgeHideTimer = setTimeout(() => {
      previewWidthBadge.classList.add('hidden');
      badgeHideTimer = null;
    }, autoHideMs);
  }
}

function hidePreviewWidthBadge() {
  if (!previewWidthBadge) return;
  if (badgeHideTimer) {
    clearTimeout(badgeHideTimer);
    badgeHideTimer = null;
  }
  previewWidthBadge.classList.add('hidden');
}

function attachPreviewResizeHandle(handle, side) {
  if (!handle || !previewPane) return;
  let dragging = false;
  let startX = 0;
  let startWidth = DEFAULT_FOCUS_PREVIEW_WIDTH;
  let lastWidth = DEFAULT_FOCUS_PREVIEW_WIDTH;

  handle.addEventListener('pointerdown', (e) => {
    if (isMobile || focusedPane !== 'preview' || e.button !== 0) return;
    e.preventDefault();
    dragging = true;
    startX = e.clientX;
    startWidth = previewPane.getBoundingClientRect().width;
    lastWidth = startWidth;
    handle.classList.add('dragging');
    document.body.classList.add('preview-resizing');
    try { handle.setPointerCapture(e.pointerId); } catch {}
    showPreviewWidthBadge(Math.round(startWidth) + 'px', 0);
  });

  handle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    const rawWidth = side === 'right' ? startWidth + (2 * dx) : startWidth - (2 * dx);
    lastWidth = applyFocusPreviewWidth(rawWidth);
    const maxAvail = workspace ? workspace.clientWidth : window.innerWidth;
    const label = lastWidth >= maxAvail ? lastWidth + 'px (full)' : lastWidth + 'px';
    showPreviewWidthBadge(label, 0);
  });

  function finishDrag(e) {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('dragging');
    document.body.classList.remove('preview-resizing');
    try { handle.releasePointerCapture(e.pointerId); } catch {}
    saveFocusPreviewWidth(lastWidth);
    hidePreviewWidthBadge();
  }

  handle.addEventListener('pointerup', finishDrag);
  handle.addEventListener('pointercancel', finishDrag);

  handle.addEventListener('dblclick', (e) => {
    if (isMobile || focusedPane !== 'preview') return;
    e.preventDefault();
    const resetW = applyFocusPreviewWidth(DEFAULT_FOCUS_PREVIEW_WIDTH);
    saveFocusPreviewWidth(null);
    showPreviewWidthBadge(resetW + 'px (default)', 1000);
  });
}

attachPreviewResizeHandle(previewResizeLeft, 'left');
attachPreviewResizeHandle(previewResizeRight, 'right');

// Scroll Sync Engine
function syncScroll(source, target) {
  if (!scrollSyncLocked) return;
  if (isScrollSyncing) return;
  const sourceMax = source.scrollHeight - source.clientHeight;
  const targetMax = target.scrollHeight - target.clientHeight;
  if (sourceMax <= 0 || targetMax <= 0) return;
  isScrollSyncing = true;
  const ratio = source.scrollTop / sourceMax;
  target.scrollTop = ratio * targetMax;
  requestAnimationFrame(() => {
    isScrollSyncing = false;
    scheduleCursorSync();
  });
}

editor.addEventListener('scroll', () => {
  syncEditorScroll();
  syncScroll(editor, preview);
  scheduleCursorSync();
});
preview.addEventListener('scroll', () => {
  syncScroll(preview, editor);
  scheduleCursorSync();
});

// Theme Engine
const systemPrefersDark = window.matchMedia('(prefers-color-scheme: dark)');

function updateThemeUI(isDark) {
  if (isDark) {
    document.documentElement.setAttribute('data-theme', 'dark');
    themeIconMoon.setAttribute('hidden', '');
    themeIconSun.removeAttribute('hidden');
    themeLabel.textContent = 'Light Mode';
  } else {
    document.documentElement.setAttribute('data-theme', 'light');
    themeIconMoon.removeAttribute('hidden');
    themeIconSun.setAttribute('hidden', '');
    themeLabel.textContent = 'Dark Mode';
  }
}

// Initial Theme Check
if (!document.documentElement.getAttribute('data-theme')) {
  updateThemeUI(systemPrefersDark.matches);
}

systemPrefersDark.addEventListener('change', (e) => {
  if (!document.documentElement.hasAttribute('data-theme-override')) {
    updateThemeUI(e.matches);
  }
});

// Menu Controls
//
// Step 48 (mobile fresh-document entry point): when the hamburger is clicked
// while the mobile welcome screen is showing, set inFreshDocumentMode so the
// welcome screen hides and the action-bar shows when the menu is dismissed.
menuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (isMobile && isWelcome) {
    inFreshDocumentMode = true;
    updateWelcomeState();
  }
  menuDropdown.classList.toggle('active');
});

// Start new document button (Step 48 - mobile fresh-document entry point).
// Mobile-only entry point: tap to set inFreshDocumentMode, hide the welcome
// screen, focus the editor, and force the mobile pane focus to editor so the
// user lands on a usable surface instead of the preview default.
const startNewDocBtn = document.getElementById('start-new-doc-btn');
startNewDocBtn.addEventListener('click', () => {
  inFreshDocumentMode = true;
  currentFileName = null;
  currentFileLastModified = null;
  updateWelcomeState();
  if (isMobile) {
    setFocusedPane('editor');
  }
  editor.focus();
});

themeToggleItem.addEventListener('click', (e) => {
  e.stopPropagation();
  const isCurrentlyDark = document.documentElement.getAttribute('data-theme') === 'dark' ||
    (!document.documentElement.hasAttribute('data-theme') && systemPrefersDark.matches);

  document.documentElement.setAttribute('data-theme-override', 'true');
  updateThemeUI(!isCurrentlyDark);
  menuDropdown.classList.remove('active');
});

menuOpen.addEventListener('click', (e) => {
  e.stopPropagation();
  menuDropdown.classList.remove('active');
  openFile();
});

menuSave.addEventListener('click', (e) => {
  e.stopPropagation();
  menuDropdown.classList.remove('active');
  saveFile();
});

menuSaveAs.addEventListener('click', (e) => {
  e.stopPropagation();
  menuDropdown.classList.remove('active');
  saveFileAs();
});

// Close Menu on Outside Click
window.addEventListener('click', (e) => {
  if (!menuBtn.contains(e.target)) {
    menuDropdown.classList.remove('active');
  }
  if (editorOptionsMenu && editorOptionsBtn &&
      !editorOptionsMenu.contains(e.target) && !editorOptionsBtn.contains(e.target)) {
    closeEditorOptionsMenu();
  }
});

// Modal Controls (Guide)
branding.addEventListener('click', () => {
  modal.classList.add('active');
});

modalClose.addEventListener('click', () => {
  modal.classList.remove('active');
});

window.addEventListener('click', (e) => {
  if (e.target === modal) {
    modal.classList.remove('active');
  }
  if (e.target === creditsModal) {
    creditsModal.classList.remove('active');
  }
  if (e.target === docsModal) {
    closeDocsModal();
  }
  if (e.target === settingsModal) {
    closeSettings();
  }
});

// Credits Modal Controls
creditsBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  creditsModal.classList.add('active');
  menuDropdown.classList.remove('active');
});

creditsClose.addEventListener('click', () => {
  creditsModal.classList.remove('active');
});

// Docs Modal Controls (Step 39)
function closeDocsModal() {
  if (docsAbortController) {
    docsAbortController.abort();
    docsAbortController = null;
  }
  docsModal.classList.remove('active');
}

async function openDocsModal(href) {
  if (!href) return;
  // Cancel any in-flight fetch from a previous open.
  if (docsAbortController) docsAbortController.abort();
  // Mutually exclusive with the Credits modal: opening docs closes credits.
  creditsModal.classList.remove('active');

  // Cache hit: render immediately, no fetch.
  if (docCache.has(href)) {
    docsModalBody.innerHTML = docCache.get(href);
    docsModal.classList.add('active');
    return;
  }

  docsAbortController = new AbortController();
  docsModalBody.innerHTML = '';
  docsModal.classList.add('active');

  try {
    const resp = await fetch(href, { signal: docsAbortController.signal });
    if (!resp.ok) {
      throw new Error('HTTP ' + resp.status + ' ' + resp.statusText);
    }
    const text = await resp.text();

    // Render the full markdown content. The `# Heading` at the top of the file
    // becomes the body's first <h1> element -- the visible heading in the
    // modal. No separate <h3> heading element is needed in the modal template.
    const html = DOMPurify.sanitize(marked.parse(text));
    docCache.set(href, html);
    docsModalBody.innerHTML = html;
  } catch (err) {
    if (err.name === 'AbortError') return;
    console.warn('Failed to load doc:', href, err);
    const fallbackName = href.split('/').pop().replace(/\.[^.]+$/, '');
    docsModalBody.innerHTML = '<p><strong>Could not load this document.</strong></p>' +
      '<p>The file <code>' + fallbackName + '</code> could not be retrieved. Please try again later.</p>' +
      '<p>Technical detail: ' + err.message + '</p>';
  } finally {
    docsAbortController = null;
  }
}

docsClose.addEventListener('click', closeDocsModal);

// Delegated click handler for [data-doc] links. Catches any link with the
// attribute anywhere in the document; future doc links inherit behavior
// automatically. Right-click / middle-click / modifier-clicks pass through
// to native browser handling so "Copy link address" and "Open in new tab"
// remain available.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-doc]');
  if (!a) return;
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  openDocsModal(a.getAttribute('data-doc'));
});

// Escape key closes open modals/popovers.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (docsModal.classList.contains('active')) closeDocsModal();
    if (editorOptionsMenu && editorOptionsMenu.classList.contains('active')) closeEditorOptionsMenu();
  }
});

// Settings Modal Controls (Step 29: opt-in PHP proxy; Step 51: cursor & selection sync)
function openSettings() {
  // Sync checkboxes from persisted state on open.
  useProxyCheckbox.checked = isProxyEnabled();
  if (syncSelectionCheckbox) syncSelectionCheckbox.checked = isSyncSelectionEnabled();
  // First-time disclosure: open the expandable help so the user sees
  // why the toggle exists and what it costs. Subsequent opens: collapsed.
  let helpSeen = false;
  try { helpSeen = localStorage.getItem(PROXY_HELP_SEEN_KEY) === '1'; } catch {}
  if (proxyHelp) proxyHelp.open = !helpSeen;
  let syncHelpSeen = false;
  try { syncHelpSeen = localStorage.getItem(SYNC_HELP_SEEN_KEY) === '1'; } catch {}
  if (syncSelectionHelp) syncSelectionHelp.open = !syncHelpSeen;
  settingsModal.classList.add('active');
}
function closeSettings() {
  if (proxyHelp && proxyHelp.open) {
    try { localStorage.setItem(PROXY_HELP_SEEN_KEY, '1'); } catch {}
  }
  if (syncSelectionHelp && syncSelectionHelp.open) {
    try { localStorage.setItem(SYNC_HELP_SEEN_KEY, '1'); } catch {}
  }
  settingsModal.classList.remove('active');
}

menuSettings.addEventListener('click', (e) => {
  e.stopPropagation();
  menuDropdown.classList.remove('active');
  openSettings();
});

settingsClose.addEventListener('click', closeSettings);

useProxyCheckbox.addEventListener('change', () => {
  setProxyEnabled(useProxyCheckbox.checked);
});

if (syncSelectionCheckbox) {
  syncSelectionCheckbox.addEventListener('change', () => {
    setSyncSelectionEnabled(syncSelectionCheckbox.checked);
    scheduleCursorSync();
  });
}

// Format Picker Controls
let pendingFormat = null;

function showFormatPicker() {
  formatPicker.classList.add('active');
  return new Promise((resolve) => {
    pendingFormat = resolve;
  });
}

function hideFormatPicker() {
  formatPicker.classList.remove('active');
  pendingFormat = null;
}

fmtMd.addEventListener('click', () => {
  const resolve = pendingFormat;
  hideFormatPicker();
  if (resolve) resolve('md');
});

fmtHtml.addEventListener('click', () => {
  const resolve = pendingFormat;
  hideFormatPicker();
  if (resolve) resolve('html');
});

fmtTxt.addEventListener('click', () => {
  const resolve = pendingFormat;
  hideFormatPicker();
  if (resolve) resolve('txt');
});

fmtCancel.addEventListener('click', () => {
  const resolve = pendingFormat;
  hideFormatPicker();
  if (resolve) resolve(null);
});

window.addEventListener('click', (e) => {
  if (e.target === formatPicker) {
    const resolve = pendingFormat;
    hideFormatPicker();
    if (resolve) resolve(null);
  }
});

// File I/O Operations
const allowedExtensions = ['.md', '.txt'];
const allowedMimes = ['text/markdown', 'text/plain', 'application/octet-stream', ''];

function isValidExtension(filename) {
  const ext = filename.substring(filename.lastIndexOf('.')).toLowerCase();
  return allowedExtensions.includes(ext);
}

function isAllowedMime(mime) {
  return allowedMimes.includes(mime);
}

async function openFile() {
  if ('showOpenFilePicker' in window) {
    try {
      const [handle] = await window.showOpenFilePicker({
        types: [{
          description: 'Markdown and Text Files',
          accept: {
            'text/markdown': ['.md'],
            'text/plain': ['.txt']
          }
        }],
        multiple: false
      });

      currentFileHandle = handle;
      const file = await handle.getFile();
      const content = await file.text();

      editor.value = content;
      currentFileName = file.name;
      currentFileLastModified = file.lastModified;
      markDocumentClean();
      renderMarkdown();
      await storeHandleInIDB(handle);
      persistSession({ immediate: true });
      updateAddressBar();
      if (isMobile && focusedPane === null) {
        setFocusedPane('preview');
      }
      updateWelcomeState();
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error('File Open Error:', err);
      }
    }
  } else {
    fileInput.click();
  }
}

// Preview-rendered markdown element CSS (Step 47, 2026-09-23;
// code/pre/glyph extension 2026-09-23):
// Mirrors the WHATWG HTML Living Standard / browser UA defaults. Embedded in
// the Save As HTML export wrapper so exported files carry meaningful styling
// into Word, LibreOffice Writer, Google Docs, and email clients. The code and
// pre rules preserve the live-preview's code-block styling (Steps 45 + 46)
// using a layered @media query for dark-theme browser recipients. The
// outbound-link ::after glyph preserves the live-preview's outbound-link
// affordance (Step 35). Keep this string in sync with the matching rule
// block in styles_v15.3.2.css.
const HTML_EXPORT_CSS = `
h1 { font-size: 2.00em; margin: 0.67em 0; font-weight: bold; }
h2 { font-size: 1.50em; margin: 0.83em 0; font-weight: bold; }
h3 { font-size: 1.17em; margin: 1.00em 0; font-weight: bold; }
h4 { font-size: 1.00em; margin: 1.33em 0; font-weight: bold; }
h5 { font-size: 0.83em; margin: 1.67em 0; font-weight: bold; }
h6 { font-size: 0.67em; margin: 2.33em 0; font-weight: bold; }
p     { margin: 1em 0; }
blockquote { margin: 1em 40px; }
ul, ol { margin: 1em 0; padding-left: 40px; }
li     { display: list-item; }
ul ul, ol ol, ul ol, ol ul { margin-top: 0; margin-bottom: 0; }
table  { border-collapse: collapse; }
th, td { border: 1px solid #cccccc; padding: 1px; vertical-align: top; }
a      { color: #0073aa; text-decoration: underline; }
img    { max-width: 100%; }
hr     { border: none; border-top: 1px solid #cccccc; margin: 1em 0; }
dl, dd { margin: 0; }
dt     { font-weight: bold; }
code   { display: inline-block; background-color: #f1f3f5; padding: 2px 4px; border-radius: 3px; }
pre code { display: block; padding: 0; background-color: transparent; }
pre    { padding: 16px; background-color: #f1f3f5; border-radius: 6px; overflow-x: auto; }
a[href^="http://"]::after, a[href^="https://"]::after { content: " \\2197"; margin-left: 0.15em; font-size: 0.85em; opacity: 0.6; }
@media (prefers-color-scheme: dark) {
  a { color: #4db8ff; }
  code, pre { background-color: #2d2d2d; }
}
`.trim();

function wrapHtmlDocument(bodyHtml) {
  return '<!DOCTYPE html>\n'
    + '<html lang="en">\n'
    + '<head>\n'
    + '<meta charset="UTF-8">\n'
    + '<meta name="generator" content="mdview v1.0.15">\n'
    + '<title>document</title>\n'
    + '<style>\n' + HTML_EXPORT_CSS + '\n</style>\n'
    + '</head>\n'
    + '<body>\n'
    + bodyHtml + '\n'
    + '</body>\n'
    + '</html>\n';
}

function exportContent(format) {
  switch (format) {
    case 'md':
      return editor.value;
    case 'html':
      return wrapHtmlDocument(preview.innerHTML);
    case 'txt':
      return preview.innerText;
    default:
      return editor.value;
  }
}

async function saveFileAs() {
  const format = await showFormatPicker();
  if (!format) return;

  const extMap = { md: '.md', html: '.html', txt: '.txt' };
  const acceptMap = {
    md: { 'text/markdown': ['.md'] },
    html: { 'text/html': ['.html'] },
    txt: { 'text/plain': ['.txt'] }
  };
  const descMap = {
    md: 'Markdown',
    html: 'HTML',
    txt: 'Plain Text'
  };

  if ('showSaveFilePicker' in window) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: 'document' + extMap[format],
        types: [{
          description: descMap[format],
          accept: acceptMap[format]
        }]
      });

      await writeToFile(handle, exportContent(format));
      await storeHandleInIDB(handle);
      currentFileHandle = handle;
      try {
        const file = await handle.getFile();
        currentFileName = file.name;
        currentFileLastModified = file.lastModified;
      } catch (err) {
        console.debug('saveFileAs: handle.getFile() failed, using fallback timestamp:', err);
        currentFileLastModified = Date.now();
      }
      // Step 48: real file saved via FSA -> leave fresh-document mode.
      inFreshDocumentMode = false;
      markDocumentClean();
      updateAddressBar();
      persistSession({ immediate: true });
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error('Save As Error:', err);
      }
    }
  } else {
    const fname = 'document' + extMap[format];
    fallbackDownloadSave(exportContent(format), fname);
    currentFileName = fname;
    currentFileLastModified = null;
    currentFileHandle = null;
    // Step 48: legacy fallback save -> leave fresh-document mode (a file
    // with currentFileName now drives hasContent naturally).
    inFreshDocumentMode = false;
    markDocumentClean();
    updateAddressBar();
    clearHandleInIDB();
    persistSession({ immediate: true });
  }
}

async function saveFile() {
  if (!currentFileHandle) {
    const handle = await loadHandleFromIDB();
    if (handle) {
      try {
        const status = await ensureHandlePermission(handle, 'readwrite');
        if (status === 'granted') {
          currentFileHandle = handle;
        }
      } catch (err) {
        console.debug('saveFile: ensureHandlePermission failed:', err);
      }
    }
  }

  if (!currentFileHandle) {
    await saveFileAs();
    return;
  }

    try {
      await writeToFile(currentFileHandle, editor.value);
      try {
        const file = await currentFileHandle.getFile();
        currentFileLastModified = file.lastModified;
      } catch (err) {
        console.debug('saveFile: post-write getFile() failed, using fallback timestamp:', err);
        currentFileLastModified = Date.now();
      }
      markDocumentClean();
      updateAddressBar();
  } catch (err) {
    console.error('Save Error:', err);
    await saveFileAs();
  }
}

async function writeToFile(handle, content) {
  const writable = await handle.createWritable();
  await writable.write(content);
  await writable.close();
}

function fallbackDownloadSave(content, defaultFilename) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultFilename;
  a.click();
  URL.revokeObjectURL(url);
}

function processFile(file) {
  if (!file) return;

  if (!isValidExtension(file.name)) {
    alert('Invalid file extension. Please select a .md or .txt file.');
    return;
  }
  if (!isAllowedMime(file.type)) {
    alert('Invalid file type. Please select a .md or .txt file.');
    return;
  }

  // Step 48: real file acquired -> leave fresh-document mode.
  inFreshDocumentMode = false;

  const reader = new FileReader();
  reader.onload = (e) => {
    editor.value = e.target.result;
    currentFileName = file.name;
    currentFileLastModified = file.lastModified;
    markDocumentClean();
    renderMarkdown();
    persistSession({ immediate: true });
    updateAddressBar();
    if (isMobile && focusedPane === null) {
      setFocusedPane('preview');
    }
    updateWelcomeState();
  };
  reader.readAsText(file);
}

// File Input Change
fileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  currentFileHandle = null;
  processFile(file);
});

// Drag and Drop
['dragenter', 'dragover'].forEach(eventName => {
  dropZone.addEventListener(eventName, (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropZone.classList.add('dragover');
  }, false);
});

['dragleave', 'drop'].forEach(eventName => {
  dropZone.addEventListener(eventName, (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropZone.classList.remove('dragover');
  }, false);
});

dropZone.addEventListener('drop', async (e) => {
  const dt = e.dataTransfer;
  // File drop -> existing path
  if (dt.files && dt.files.length > 0) {
    const file = dt.files[0];
    currentFileHandle = null;
    processFile(file);
    return;
  }
  // URL drop -> fetch + display-only render
  const raw = dt.getData('text/uri-list') || dt.getData('text/plain');
  if (raw) {
    const urlLine = raw.split(/\r?\n/).find(line => line.trim() && !line.startsWith('#'));
    if (urlLine) await loadFromUrl(urlLine.trim());
  }
}, false);

// Load markdown from a user-supplied URL (drag-drop payload). Display-only:
// the response body is treated as plain text and flows through the existing
// marked -> DOMPurify -> preview.innerHTML chain. No script execution path.
//
// CHALLENGE: cross-origin fetch is gated by CORS. The browser only hands a
// response to JS if the server returned Access-Control-Allow-Origin matching
// this page's origin (or *). If it didn't, fetch() rejects with the generic
// "Failed to fetch" and the browser refuses to say why. Hosts that gate on
// CORS include github.com (HTML viewer pages), gitlab.com, most CDNs, and
// virtually every corporate wiki. The only way to bypass CORS from outside
// the server is a proxy (not available - this app is hosting-environment-
// independent) or a browser extension (out of scope per session).
//
// We work around the most common user error - dragging a github.com/.../blob/
// viewer URL instead of the raw file - via normalizeMarkdownUrl() below.
// CORS-friendly raw hosts (raw.githubusercontent.com, gist.githubusercontent.com,
// cdn.jsdelivr.net) work as-is. Everything else either works (CORS-open) or
// fails with a clearer error message that points the user at the manual path.
const SIZE_WARN_BYTES = 5 * 1024 * 1024;

// URL Loading Indicator helpers (Step 30).
// Compact label = host + last path segment, ellipsized. Keeps the spinner
// row narrow in the drop-zone (which is height-constrained) and on the
// floating overlay (which is width-constrained).
function shortUrlLabel(urlString) {
  try {
    const u = new URL(urlString);
    const segs = u.pathname.split('/').filter(Boolean);
    const last = segs.length ? segs[segs.length - 1] : '';
    const compact = last ? u.host + '/' + last : u.host;
    return compact.length > 40 ? compact.slice(0, 37) + '...' : compact;
  } catch {
    return urlString.length > 40 ? urlString.slice(0, 37) + '...' : urlString;
  }
}

function showLoadingIndicator(urlString) {
  const label = shortUrlLabel(urlString);
  urlLoadingInlineLabel.textContent = 'Loading ' + label + '...';
  urlLoadingOverlayLabel.textContent = 'Loading ' + label + '...';
  // Pick a spinner: inline if drop-zone is currently rendered, overlay otherwise.
  // offsetParent is null when the element or any ancestor is display:none.
  if (dropZone.offsetParent !== null) {
    urlLoadingInline.classList.remove('hidden');
    urlLoadingOverlay.classList.add('hidden');
  } else {
    urlLoadingInline.classList.add('hidden');
    urlLoadingOverlay.classList.remove('hidden');
  }
}

function hideLoadingIndicator() {
  urlLoadingInline.classList.add('hidden');
  urlLoadingOverlay.classList.add('hidden');
}

function cancelLoad() {
  if (loadAbortController) loadAbortController.abort();
}

urlLoadingCancel.addEventListener('click', cancelLoad);

async function loadFromUrl(url) {
  // Concurrent-load refusal (per Step 30 user direction): a load that's
  // already in flight takes precedence; the user must Cancel it via the
  // indicator before starting a new one. Prevents indicator flicker and
  // avoids two AbortControllers racing for the indicator state.
  if (loadInFlight) {
    alert('A URL load is already in progress. Click Cancel in the loading indicator to stop it before starting a new one.');
    return;
  }

  let parsed;
  try { parsed = new URL(url); }
  catch { alert('Invalid URL.'); return; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    alert('Only http and https URLs are accepted.');
    return;
  }

  // Normalize known viewer-page URL patterns to their raw-equivalent hosts.
  // Silent on success - the user just sees the file load from the raw host.
  const normalizedUrl = normalizeMarkdownUrl(parsed);
  const baseUrl = normalizedUrl.href;

  // Route through the bundled PHP proxy when the user has opted in. Same-
  // origin fetch sidesteps CORS; the proxy fetches the upstream URL on the
  // server. Static-only deployments leave this off (default).
  const fetchUrl = isProxyEnabled()
    ? 'proxy.php?url=' + encodeURIComponent(baseUrl)
    : baseUrl;

  // Acquire an AbortController for this load. The cancel button calls
  // .abort() to abort the fetch mid-flight.
  loadAbortController = new AbortController();
  loadInFlight = true;
  showLoadingIndicator(baseUrl);

  let resp;
  try {
    resp = await fetch(fetchUrl, {
      signal: loadAbortController.signal,
      redirect: 'follow'
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      alert('Load cancelled.');
      loadInFlight = false;
      loadAbortController = null;
      hideLoadingIndicator();
      return;
    }
    if (isProxyEnabled()) {
      // When proxied, CORS is no longer in play; the failure is genuine
      // (DNS, network, proxy misconfigured). Different message.
      alert(
        'Couldn\'t load this URL.\n\n' +
        'The proxy at proxy.php could not reach the server. ' +
        'Check the URL, your server\'s connectivity, and that proxy.php is ' +
        'present and PHP-enabled on this host.\n\n' +
        'Disable the proxy in Settings if you don\'t have a PHP host.\n\n' +
        'Technical detail: ' + err.message
      );
    } else {
      // The browser reports CORS failures and genuine network failures with
      // the same opaque "Failed to fetch" error. We don't probe to
      // distinguish them (saves one request per load) and instead give a
      // richer message that covers both, with concrete next steps.
      alert(
        'Couldn\'t load this URL.\n\n' +
        'The browser blocked the response. This usually means the link ' +
        'points to an HTML viewer page (such as github.com/.../blob/...) ' +
        'rather than the raw file, or the remote server doesn\'t allow ' +
        'cross-origin reads from this app.\n\n' +
        'Try one of:\n' +
        '  - Use the raw file URL. On GitHub, swap github.com for ' +
        'raw.githubusercontent.com and remove /blob/ from the path.\n' +
        '  - Download the file, then drag the saved copy into mdview.\n' +
        '  - Enable the bundled PHP proxy in Settings (requires PHP on host).\n\n' +
        'Technical detail: ' + err.message
      );
    }
    loadInFlight = false;
    loadAbortController = null;
    hideLoadingIndicator();
    return;
  }
  if (!resp.ok) {
    // Read the proxy's reason text (if any) for the alert.
    let reason = '';
    try { reason = (await resp.text()).slice(0, 200); } catch {}
    alert('Fetch returned HTTP ' + resp.status + (reason ? ' (' + reason + ')' : '') + '.');
    loadInFlight = false;
    loadAbortController = null;
    hideLoadingIndicator();
    return;
  }

  const contentLength = resp.headers.get('Content-Length');
  if (contentLength && Number(contentLength) > SIZE_WARN_BYTES) {
    const mb = Math.round(Number(contentLength) / 1048576);
    if (!confirm(`Unusually large file (~${mb} MB). Continue loading?`)) {
      loadInFlight = false;
      loadAbortController = null;
      hideLoadingIndicator();
      return;
    }
  }

  const text = await resp.text();

  editor.value = text;
  currentFileName = deriveFilenameFromUrl(normalizedUrl, resp);
  currentFileLastModified = parseLastModified(resp.headers.get('Last-Modified'));
  currentFileHandle = null;
  markDocumentClean();
  renderMarkdown();
  persistSession({ immediate: true });
  updateAddressBar();
  if (isMobile && focusedPane === null) {
    setFocusedPane('preview');
  }
  updateWelcomeState();
  loadInFlight = false;
  loadAbortController = null;
  hideLoadingIndicator();
}

// Normalize known HTML-viewer URL patterns to their raw-equivalent hosts.
// Covers github.com (blob pages -> raw.githubusercontent.com) and
// gist.github.com (gist page -> gist raw). Returns the original URL object
// unchanged when no rule matches or the input is unparseable. Pure function:
// no network calls, no DOM access.
function normalizeMarkdownUrl(parsed) {
  const host = parsed.hostname.toLowerCase();
  if ((host === 'github.com' || host === 'www.github.com') &&
      parsed.pathname.includes('/blob/')) {
    // github.com/<owner>/<repo>/blob/<branch>/<path>
    //   -> raw.githubusercontent.com/<owner>/<repo>/<branch>/<path>
    const newPath = parsed.pathname.replace('/blob/', '/');
    return new URL('https://raw.githubusercontent.com' + newPath +
                    parsed.search + parsed.hash);
  }
  if (host === 'gist.github.com') {
    // gist.github.com/<user>/<id>  (or just gist.github.com/<id>)
    //   -> gist.githubusercontent.com/<user>/<id>/raw
    // (or gist.githubusercontent.com/<id>/raw)
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      return new URL('https://gist.githubusercontent.com/' + parts[0] + '/' +
                      parts[1] + '/raw' + parsed.search + parsed.hash);
    }
    if (parts.length === 1) {
      return new URL('https://gist.githubusercontent.com/' + parts[0] +
                      '/raw' + parsed.search + parsed.hash);
    }
  }
  return parsed;
}

function deriveFilenameFromUrl(parsed, resp) {
  // 1) Last path segment (strip query/hash)
  let pathname = parsed.pathname || '';
  const lastSlash = pathname.lastIndexOf('/');
  let lastSeg = lastSlash >= 0 ? pathname.substring(lastSlash + 1) : pathname;
  lastSeg = lastSeg.split('?')[0].split('#')[0];
  if (lastSeg && lastSeg !== '/' && lastSeg.length > 0) {
    return lastSeg;
  }
  // 2) Content-Disposition header (CDNs)
  const cd = resp && resp.headers ? resp.headers.get('Content-Disposition') : null;
  if (cd) {
    const m = cd.match(/filename\s*=\s*"?([^";]+)"?/i);
    if (m && m[1]) {
      return m[1].replace(/[\\/]/g, '_');
    }
  }
  // 3) Fallback
  return 'loaded-from-url.md';
}

function parseLastModified(headerValue) {
  if (!headerValue) return null;
  const t = Date.parse(headerValue);
  return Number.isNaN(t) ? null : t;
}

// Keyboard Shortcuts
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    if (e.shiftKey) {
      saveFileAs();
    } else {
      saveFile();
    }
  }
});

// Copy Feedback Visualizer
function triggerCopyFeedback(button, copyIcon, checkIcon) {
  button.classList.add('copied');
  copyIcon.setAttribute('hidden', '');
  checkIcon.removeAttribute('hidden');

  setTimeout(() => {
    button.classList.remove('copied');
    copyIcon.removeAttribute('hidden');
    checkIcon.setAttribute('hidden', '');
  }, 1500);
}

// Click callbacks use the per-button icon references.

// Toggle Scroll Sync Lock
lockScrollBtn.addEventListener('click', () => {
  scrollSyncLocked = !scrollSyncLocked;
  if (scrollSyncLocked) {
    lockIconLocked.removeAttribute('hidden');
    lockIconUnlocked.setAttribute('hidden', '');
    lockScrollBtn.title = 'Scroll Sync: Locked (click to unlock)';
    lockScrollBtn.classList.add('locked');
  } else {
    lockIconLocked.setAttribute('hidden', '');
    lockIconUnlocked.removeAttribute('hidden');
    lockScrollBtn.title = 'Scroll Sync: Unlocked (click to lock)';
    lockScrollBtn.classList.remove('locked');
  }
});

// Pane Focus Mode
function setFocusedPane(panel) {
  focusedPane = panel;
  // Always remove both focus classes before deciding the new state, so
  // toggling from preview -> editor doesn't leave both focus-editor and
  // focus-preview stacked on workspace (which would hide both panes via
  // conflicting CSS rules). Pre-existing bug from v15.2 surfaced by the
  // mobile toggle, which flips between modes on every click.
  workspace.classList.remove('focus-editor', 'focus-preview');
  if (panel === null) {
    focusEditorIconIn.setAttribute('hidden', '');
    focusPreviewIconIn.setAttribute('hidden', '');
    focusEditorIconOut.removeAttribute('hidden', '');
    focusPreviewIconOut.removeAttribute('hidden', '');
    focusEditorBtn.title = 'Focus Editor';
    focusPreviewBtn.title = 'Focus Preview';
  } else {
    workspace.classList.add('focus-' + panel);
    if (panel === 'editor') {
      focusEditorIconIn.removeAttribute('hidden');
      focusEditorIconOut.setAttribute('hidden', '');
      focusEditorBtn.title = 'Restore Split View';
    } else {
      focusPreviewIconIn.removeAttribute('hidden');
      focusPreviewIconOut.setAttribute('hidden', '');
      focusPreviewBtn.title = 'Restore Split View';
    }
    // Mobile toggle button title (v15.3 post-load UX): focus-preview-btn is a
    // single mobile toggle. Title reflects what the click will do, not the
    // current state. On desktop the title stays 'Restore Split View' (set
    // above) - the button retains its original toggle behavior.
    if (isMobile) {
      focusPreviewBtn.title = panel === 'editor' ? 'Switch to Preview' : 'Switch to Edit';
    }
  }
  closeEditorOptionsMenu();
  requestAnimationFrame(() => {
    syncEditorBackdropWidth();
    syncGutterHeights();
    scheduleCursorSync();
  });
}

// Welcome State (v15.3): toggles welcome screen and address-bar visibility.
// Welcome screen is mobile-only (< 800px); on desktop, the empty editor+toolbar
// drop-zone is sufficient greeter UX. The drop-zone is always visible when the
// toolbar is visible (no JS-driven hide) - matches v15.2 behavior. On mobile
// welcome, the toolbar is hidden by parent display:none, so the drop-zone is
// naturally invisible regardless of its own class.
//
// Step 48 (mobile fresh-document entry point): toolbar is now kept visible on
// mobile welcome so the hamburger menu (Open File / Save / Save As / Theme /
// Credits / Guide) is accessible. The drop-zone is hidden on mobile via CSS
// regardless; the mobile-toolbar-spacer shows in its place. The hamburger
// position is unchanged (upper-right default).
function updateWelcomeState() {
  const hasContent = currentFileName || editor.value.trim() || inFreshDocumentMode;
  isWelcome = isMobile && !hasContent;
  if (isWelcome) {
    welcomeScreen.classList.remove('hidden');
    toolbar.classList.remove('hidden');
    actionBar.classList.add('hidden');
    if (statusBar) statusBar.classList.add('hidden');
  } else {
    welcomeScreen.classList.add('hidden');
    toolbar.classList.remove('hidden');
    actionBar.classList.toggle('hidden', !hasContent);
    if (statusBar) statusBar.classList.toggle('hidden', !hasContent);
  }
}

focusEditorBtn.addEventListener('click', () => {
  if (isMobile) {
    setFocusedPane('editor');
  } else {
    setFocusedPane(focusedPane === 'editor' ? null : 'editor');
  }
});

focusPreviewBtn.addEventListener('click', () => {
  if (isMobile) {
    // Mobile toggle (v15.3 post-load UX): focus-preview-btn is a single
    // mobile toggle between preview and editor modes. Click flips state.
    setFocusedPane(focusedPane === 'preview' ? 'editor' : 'preview');
  } else {
    setFocusedPane(focusedPane === 'preview' ? null : 'preview');
  }
});

// Copy Raw Markdown (Left Pane)
copyEditorBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(editor.value);
    triggerCopyFeedback(copyEditorBtn, copyEditorCopy, copyEditorCheck);
  } catch (err) {
    console.error('Failed to copy editor content:', err);
  }
});

// Copy Rendered Content (Right Pane - Multi-MIME HTML & Text)
copyPreviewBtn.addEventListener('click', async () => {
  try {
    const htmlContent = preview.innerHTML;
    const plainContent = preview.innerText;

    const blobHtml = new Blob([htmlContent], { type: 'text/html' });
    const blobText = new Blob([plainContent], { type: 'text/plain' });

    const data = [
      new ClipboardItem({
        'text/html': blobHtml,
        'text/plain': blobText
      })
    ];

    await navigator.clipboard.write(data);
    triggerCopyFeedback(copyPreviewBtn, copyPreviewCopy, copyPreviewCheck);
  } catch (err) {
    // Fallback for restricted ClipboardItem environments
    try {
      await navigator.clipboard.writeText(preview.innerText);
      triggerCopyFeedback(copyPreviewBtn, copyPreviewCopy, copyPreviewCheck);
    } catch (fallbackErr) {
      console.error('Failed to copy preview content:', fallbackErr);
    }
  }
});

// Select Feedback Visualizer
function triggerSelectFeedback(button, cursorIcon, checkIcon) {
  button.classList.add('selected');
  cursorIcon.setAttribute('hidden', '');
  checkIcon.removeAttribute('hidden');

  setTimeout(() => {
    button.classList.remove('selected');
    cursorIcon.removeAttribute('hidden');
    checkIcon.setAttribute('hidden', '');
  }, 1500);
}

// Select All Raw Markdown (Left Pane)
selectEditorBtn.addEventListener('click', () => {
  editor.focus();
  editor.select();
  triggerSelectFeedback(selectEditorBtn, selectEditorCursor, selectEditorCheck);
});

// Select All Rendered Content (Right Pane)
selectPreviewBtn.addEventListener('click', () => {
  const range = document.createRange();
  range.selectNodeContents(preview);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  triggerSelectFeedback(selectPreviewBtn, selectPreviewCursor, selectPreviewCheck);
});

// IndexedDB Helpers
function openIDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB not supported'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function storeHandleInIDB(handle) {
  if (!handle) return;
  try {
    const db = await openIDB();
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(handle, IDB_KEY);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('IDB store failed:', err);
  }
}

async function loadHandleFromIDB() {
  try {
    const db = await openIDB();
    const tx = db.transaction(IDB_STORE, 'readonly');
    const result = await new Promise((resolve, reject) => {
      const r = tx.objectStore(IDB_STORE).get(IDB_KEY);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    });
    db.close();
    return result;
  } catch (err) {
    console.warn('IDB load failed:', err);
    return null;
  }
}

async function clearHandleInIDB() {
  try {
    const db = await openIDB();
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(IDB_KEY);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('IDB clear failed:', err);
  }
}

async function ensureHandlePermission(handle, mode = 'readwrite') {
  if (!handle) return null;
  try {
    const opts = { mode };
    if (typeof handle.queryPermission === 'function') {
      const current = await handle.queryPermission(opts);
      if (current === 'granted') return 'granted';
    }
    if (typeof handle.requestPermission === 'function') {
      return await handle.requestPermission(opts);
    }
    return 'prompt';
  } catch (err) {
    console.warn('Permission check failed:', err);
    return null;
  }
}

async function tryReacquireHandle() {
  const handle = await loadHandleFromIDB();
  if (!handle) return null;
  try {
    const status = await ensureHandlePermission(handle, 'readwrite');
      if (status === 'granted') {
        currentFileHandle = handle;
        if (!currentFileName) {
          try {
            const file = await handle.getFile();
            currentFileName = file.name;
            currentFileLastModified = file.lastModified;
          } catch (err) {
            console.debug('tryReacquireHandle: handle.getFile() failed:', err);
          }
        }
        updateAddressBar();
        return handle;
      }
      await clearHandleInIDB();
      return null;
    } catch (err) {
      console.debug('tryReacquireHandle: handle re-acquisition failed:', err);
      await clearHandleInIDB();
      return null;
    }
}

// Session Persistence
function buildSnapshot() {
  return {
    content: editor.value,
    fileName: currentFileName,
    fileLastModified: currentFileLastModified,
    savedAt: Date.now()
  };
}

function persistSession({ immediate = false } = {}) {
  const snap = buildSnapshot();
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(snap));
  } catch (err) {
    console.warn('sessionStorage write failed:', err);
  }
  if (snap.content.length > 0 || snap.fileName) {
    try {
      localStorage.setItem(LAST_KEY, JSON.stringify(snap));
    } catch (err) {
      console.warn('localStorage write failed:', err);
    }
  }
}

function scheduleSessionSave() {
  if (sessionSaveTimeout) {
    clearTimeout(sessionSaveTimeout);
  }
  sessionSaveTimeout = setTimeout(() => {
    persistSession();
    sessionSaveTimeout = null;
  }, SESSION_SAVE_DEBOUNCE_MS);
}

function readSnapshot(store, key) {
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed;
    return null;
  } catch (err) {
    console.debug('readSnapshot: JSON parse failed, returning null:', err);
    return null;
  }
}

// Address Bar Indicator
function updateAddressBar() {
  if (currentFileName) {
    addressBarName.textContent = currentFileName;
    if (currentFileLastModified) {
      const dateStr = new Date(currentFileLastModified).toLocaleString();
      addressBarMeta.textContent = ` · ${dateStr}`;
    } else {
      addressBarMeta.textContent = '';
    }
    actionBar.classList.add('has-file');
  } else {
    addressBarName.textContent = 'No File Loaded';
    addressBarMeta.textContent = '';
    actionBar.classList.remove('has-file');
  }
}

// Restore Banner
function showRestoreBanner(snap) {
  if (!snap) return;
  restoreBannerText.textContent = '';
  if (snap.fileName) {
    restoreBannerText.append(
      'Restore previous document ',
      Object.assign(document.createElement('strong'), { textContent: String(snap.fileName) }),
      '?'
    );
  } else {
    restoreBannerText.textContent = 'Restore previous document?';
  }
  restoreBanner.classList.remove('hidden');

  restoreBannerRestore.onclick = async () => {
    editor.value = snap.content || '';
    currentFileName = snap.fileName || null;
    currentFileLastModified = snap.fileLastModified || null;
    markDocumentClean();
    renderMarkdown();
    persistSession({ immediate: true });
    updateAddressBar();
    await tryReacquireHandle();
    updateWelcomeState();
    hideRestoreBanner();
  };

  restoreBannerDismiss.onclick = () => {
    try {
      localStorage.removeItem(LAST_KEY);
    } catch (err) {
      console.warn('localStorage remove failed:', err);
    }
    hideRestoreBanner();
  };
}

function hideRestoreBanner() {
  restoreBanner.classList.add('hidden');
  restoreBannerRestore.onclick = null;
  restoreBannerDismiss.onclick = null;
}

// Startup: Restore Session + Handle + Banner
(async function init() {
  lineNumbersEnabled = isLineNumbersEnabled();
  syncSelectionEnabled = isSyncSelectionEnabled();
  const savedPreviewWidth = loadFocusPreviewWidth();
  if (savedPreviewWidth !== null) {
    applyFocusPreviewWidth(savedPreviewWidth);
  }
  applyLineNumbersState();

  let sessionSnap = readSnapshot(sessionStorage, SESSION_KEY);

  if (sessionSnap && typeof sessionSnap.content === 'string') {
    editor.value = sessionSnap.content;
    currentFileName = sessionSnap.fileName || null;
    currentFileLastModified = sessionSnap.fileLastModified || null;
    markDocumentClean();
    renderMarkdown();
    updateAddressBar();
  } else {
    markDocumentClean();
    rebuildEditorMirror();
  }

  if (sessionSnap) {
    await tryReacquireHandle();
  }

  if (!sessionSnap) {
    const lastSnap = readSnapshot(localStorage, LAST_KEY);
    if (lastSnap && (lastSnap.content || lastSnap.fileName)) {
      showRestoreBanner(lastSnap);
    }
  }

  updateWelcomeState();
  scheduleCursorSync();
})();

// Mobile viewport handling (v15.3): debounced resize listener
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const wasMobile = isMobile;
    isMobile = window.innerWidth < MOBILE_BREAKPOINT;
    if (wasMobile !== isMobile) {
      if (isMobile && focusedPane === null) {
        setFocusedPane('preview');
      }
      updateWelcomeState();
    }
    syncEditorBackdropWidth();
    syncGutterHeights();
    scheduleCursorSync();
  }, 100);
});
