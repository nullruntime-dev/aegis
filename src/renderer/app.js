// State
let hosts = [];
let keys = [];
let groups = [];
let snippets = [];
let sessions = new Map(); // sessionId -> { hostId, terminal, fitAddon }
let activeSessionId = null;
let contextMenuHostId = null;
let connectingHostId = null; // Track which host is connecting

// Initialize
async function init() {
  const isFirst = await window.api.isFirstRun();

  if (isFirst) {
    document.getElementById('lockSubtitle').textContent = 'Create a master password to secure your connections';
    document.getElementById('confirmGroup').classList.remove('hidden');
    document.getElementById('lockBtnText').textContent = 'Create Password';
  }

  document.getElementById('lockForm').addEventListener('submit', handleUnlock);
  document.getElementById('hostForm').addEventListener('submit', handleHostSubmit);

  // Close modals on overlay click
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        overlay.classList.add('hidden');
      }
    });
  });

  // Escape key closes modals
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      // If the search input is focused, Escape first clears the query
      const searchInput = document.getElementById('searchInput');
      if (document.activeElement === searchInput && searchInput.value) {
        e.preventDefault();
        clearSearch();
        return;
      }
      document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden'));
      hideContextMenu();
      hideVaultMenu();
    }
    // Ctrl/Cmd+L: lock the vault (skip when typing in an input/textarea)
    if ((e.ctrlKey || e.metaKey) && (e.key === 'l' || e.key === 'L')) {
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag !== 'input' && tag !== 'textarea' && !e.target?.isContentEditable) {
        e.preventDefault();
        lockVault();
      }
    }
    // "/" focuses the search input (skip when already in an input/textarea)
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag !== 'input' && tag !== 'textarea' && !e.target?.isContentEditable) {
        e.preventDefault();
        const input = document.getElementById('searchInput');
        if (input) input.focus();
      }
    }
  });

  // Close vault menu on outside click
  document.addEventListener('click', (e) => {
    const menu = document.getElementById('vaultMenu');
    const btn = document.getElementById('vaultMenuBtn');
    if (!menu || menu.classList.contains('hidden')) return;
    if (!menu.contains(e.target) && !btn.contains(e.target)) {
      hideVaultMenu();
    }
  });

  // Listen for lock event pushed from main
  window.api.onLocked(() => {
    performLockTransition();
  });

  // Search input — debounced filter
  const searchInput = document.getElementById('searchInput');
  if (searchInput) {
    let searchTimer = null;
    searchInput.addEventListener('input', (e) => {
      const value = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => setSearchQuery(value), 80);
    });
    // Apply immediately if the user pastes a long value or clears the input
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        clearTimeout(searchTimer);
        setSearchQuery(e.target.value);
        e.target.blur();
      }
    });
  }

  // SSH data events
  window.api.onData((sessionId, data) => {
    const session = sessions.get(sessionId);
    if (session?.terminal) {
      // Decode the base64 payload to a Uint8Array, then decode those
      // bytes as UTF-8. atob() alone returns a "binary string" where each
      // character is one byte; xterm treats that as ISO-8859-1 and
      // mangles multi-byte UTF-8 sequences (e.g. the box-drawing chars
      // in `docker compose pull` output). Routing through TextDecoder
      // ('utf-8') preserves the original bytes' codepoints.
      const text = decodeBase64Utf8(data);
      session.terminal.write(text);
      captureScrollback(sessionId, text);
    }
  });

  window.api.onClosed((sessionId) => {
    const session = sessions.get(sessionId);
    if (session) {
      session.disconnected = true;
      updateConnectionStatus('Disconnected', 'error');
      // Update tab to show disconnected state
      const tab = document.querySelector(`.tab[data-session-id="${sessionId}"]`);
      if (tab) tab.classList.add('disconnected');
      renderHostList();
    }
  });

  // Initialize chat
  initChat();
}

// Auth
async function handleUnlock(e) {
  e.preventDefault();

  const password = document.getElementById('password').value;
  const confirm = document.getElementById('confirmPassword').value;
  const isFirst = await window.api.isFirstRun();

  if (isFirst) {
    if (password !== confirm) {
      showLockError('Passwords do not match');
      return;
    }
    if (password.length < 12) {
      showLockError('Password must be at least 12 characters');
      return;
    }
    await window.api.setup(password);
  } else {
    const valid = await window.api.unlock(password);
    if (!valid) {
      showLockError('Invalid password');
      document.getElementById('password').value = '';
      return;
    }
  }

  document.getElementById('lockScreen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');

  await loadData();
}

function showLockError(msg) {
  const el = document.getElementById('lockError');
  el.textContent = msg;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 3000);
}

// Data loading
async function loadData() {
  hosts = await window.api.getHosts();
  keys = await window.api.getKeys();
  groups = await window.api.getGroups();
  snippets = await window.api.getSnippets();

  renderHostList();
  renderKeySelect();
  renderDashboard();
  renderHistory();
}

// History - recent connections
function getRecentHosts() {
  return hosts
    .filter(h => h.lastConnected)
    .sort((a, b) => new Date(b.lastConnected) - new Date(a.lastConnected))
    .slice(0, 5);
}

function renderHistory() {
  const section = document.getElementById('historySection');
  const list = document.getElementById('historyList');
  const q = searchQuery.toLowerCase();
  const recent = getRecentHosts().filter((h) => hostMatches(h, q));

  // When searching, suppress the section if it has no matches — keeps the
  // sidebar from showing an empty heading.
  if (recent.length === 0) {
    section.classList.add('hidden');
    return;
  }

  section.classList.remove('hidden');
  list.innerHTML = recent.map(host => `
    <div class="history-item" onclick="connectToHost('${host.id}')">
      <div class="history-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="10"/>
          <polyline points="12 6 12 12 16 14"/>
        </svg>
      </div>
      <span class="history-name">${escapeHtml(host.name)}</span>
    </div>
  `).join('');
}

// Dashboard — renders into the static #dashboardGrid inside the welcome screen.
// The welcome hero and metric cards live in index.html; this only fills the grid.
function renderDashboard() {
  const grid = document.getElementById('dashboardGrid');
  if (!grid) return;

  const q = searchQuery.toLowerCase();
  const filtered = q ? hosts.filter((h) => hostMatches(h, q)) : hosts;

  if (hosts.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <div class="empty-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
            <line x1="8" y1="21" x2="16" y2="21"/>
            <line x1="12" y1="17" x2="12" y2="21"/>
          </svg>
        </div>
        <div class="empty-title">No connections yet</div>
        <div>Add your first server to get started.</div>
      </div>
    `;
  } else if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        ${noResultsState(`No hosts match “${searchQuery}”`)}
      </div>
    `;
  } else {
    grid.innerHTML = filtered.map(host => `
      <div class="dashboard-card" onclick="connectToHost('${host.id}')">
        <div class="dashboard-card-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
            <line x1="8" y1="21" x2="16" y2="21"/>
            <line x1="12" y1="17" x2="12" y2="21"/>
          </svg>
        </div>
        <div class="dashboard-card-info">
          <div class="dashboard-card-name">${escapeHtml(host.name)}</div>
          <div class="dashboard-card-details">${escapeHtml(host.username)}@${escapeHtml(host.hostname)}:${host.port}</div>
        </div>
        <div class="dashboard-card-action">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M5 12h14M12 5l7 7-7 7"/>
          </svg>
        </div>
      </div>
    `).join('');
  }

  // Update the section title to reflect filtered counts when searching
  const titleEl = document.querySelector('.welcome-section-title > span:first-child');
  if (titleEl) {
    if (q) {
      titleEl.textContent = `${filtered.length} of ${hosts.length} ${hosts.length === 1 ? 'host' : 'hosts'}`;
    } else {
      titleEl.textContent = 'Quick Connect';
    }
  }

  // Update metric counters
  const mh = document.getElementById('metricHosts');
  const mk = document.getElementById('metricKeys');
  const ms = document.getElementById('metricSnippets');
  if (mh) mh.textContent = String(hosts.length);
  if (mk) mk.textContent = String(keys.length);
  if (ms) ms.textContent = String(snippets.length);
}

// ============================================================================
// Search
// ============================================================================

let searchQuery = '';

function setSearchQuery(q) {
  searchQuery = (q || '').trim();
  const clearBtn = document.getElementById('searchClear');
  if (clearBtn) clearBtn.classList.toggle('hidden', searchQuery.length === 0);
  renderHostList();
  renderHistory();
  renderDashboard();
}

function clearSearch() {
  const input = document.querySelector('.search-input');
  if (input) {
    input.value = '';
    input.focus();
  }
  setSearchQuery('');
}

function hostMatches(host, q) {
  if (!q) return true;
  return (
    (host.name || '').toLowerCase().includes(q) ||
    (host.hostname || '').toLowerCase().includes(q) ||
    (host.username || '').toLowerCase().includes(q) ||
    (host.tags || []).some((t) => t.toLowerCase().includes(q))
  );
}

function noResultsState(message) {
  return `
    <div class="empty-state">
      <div class="empty-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="11" cy="11" r="8"/>
          <line x1="21" y1="21" x2="16.65" y2="16.65"/>
        </svg>
      </div>
      <div class="empty-title">No matches</div>
      <div>${escapeHtml(message)}</div>
    </div>
  `;
}

// Host List
function renderHostList() {
  const list = document.getElementById('hostList');
  const q = searchQuery.toLowerCase();

  if (hosts.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="12" y1="5" x2="12" y2="19"/>
            <line x1="5" y1="12" x2="19" y2="12"/>
          </svg>
        </div>
        <div class="empty-title">No hosts</div>
        <div>Click + to add one</div>
      </div>
    `;
    return;
  }

  const filtered = hosts.filter((h) => hostMatches(h, q));

  if (filtered.length === 0) {
    list.innerHTML = noResultsState(`No hosts match “${searchQuery}”`);
    return;
  }

  list.innerHTML = filtered.map(host => {
    const session = Array.from(sessions.values()).find(s => s.hostId === host.id);
    const isConnected = session && !session.disconnected;
    const isDisconnected = session?.disconnected;
    const isActive = session && !session.disconnected && activeSessionId === Array.from(sessions.entries()).find(([_, s]) => s === session)?.[0];
    const isConnecting = connectingHostId === host.id;

    return `
      <div class="host-item ${isActive ? 'active' : ''} ${isConnected ? 'connected' : ''} ${isDisconnected ? 'disconnected' : ''} ${isConnecting ? 'connecting' : ''}"
           onclick="selectHost('${host.id}')"
           oncontextmenu="showContextMenu(event, '${host.id}')">
        <div class="host-icon">
          ${isConnecting ? '<span class="spinner"></span>' : `
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
            <line x1="8" y1="21" x2="16" y2="21"/>
            <line x1="12" y1="17" x2="12" y2="21"/>
          </svg>
          `}
        </div>
        <div class="host-info">
          <div class="host-name">${escapeHtml(host.name)}</div>
          <div class="host-details">${escapeHtml(host.username)}@${escapeHtml(host.hostname)}</div>
        </div>
        <button class="host-connect-btn" onclick="event.stopPropagation(); connectToHost('${host.id}')"
                ${isConnecting ? 'disabled' : ''} title="${isDisconnected ? 'Reconnect' : isConnected ? 'Open Session' : 'Connect'}">
          ${isConnected ? `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="15 3 21 3 21 9"/>
              <line x1="10" y1="14" x2="21" y2="3"/>
            </svg>
          ` : `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M5 12h14M12 5l7 7-7 7"/>
            </svg>
          `}
        </button>
      </div>
    `;
  }).join('');
}

function renderKeySelect() {
  const select = document.getElementById('hostKeyId');
  select.innerHTML = '<option value="">Select a key...</option>' +
    keys.map(k => `<option value="${k.id}">${escapeHtml(k.name)}</option>`).join('');
}

// Host selection
function selectHost(id) {
  // Find session for this host
  const entry = Array.from(sessions.entries()).find(([_, s]) => s.hostId === id);
  if (entry) {
    switchToSession(entry[0]);
  }
}

// Connect to host
async function connectToHost(id) {
  const host = hosts.find(h => h.id === id);
  if (!host) return;

  // If a session for this host already exists, just switch to it.
  const existing = Array.from(sessions.entries()).find(([_, s]) => s.hostId === id);
  if (existing) {
    switchToSession(existing[0]);
    return;
  }

  // Prevent double-click while connecting to the same host.
  if (connectingHostId === id) return;

  connectingHostId = id;
  renderHostList();
  updateConnectionStatus('Connecting…', 'connecting');

  // Track all resources so we can roll back cleanly on partial init failure.
  let sessionId;
  let terminal;
  let fitAddon;
  let resizeObserver;
  let pane;
  let dataDisposable;

  try {
    sessionId = await window.api.connect(id);

    terminal = new Terminal({
      cursorBlink: true,
      fontSize: 14,
      fontFamily: "'SF Mono', Monaco, 'Fira Code', 'Courier New', monospace",
      theme: {
        background: '#111111',
        foreground: '#e0e0e0',
        cursor: '#a0a0a0',
        cursorAccent: '#111111',
        selection: 'rgba(59, 130, 246, 0.3)',
        black: '#242424',
        red: '#e06c75',
        green: '#98c379',
        yellow: '#e5c07b',
        blue: '#61afef',
        magenta: '#c678dd',
        cyan: '#56b6c2',
        white: '#abb2bf',
        brightBlack: '#5c6370',
        brightRed: '#e06c75',
        brightGreen: '#98c379',
        brightYellow: '#e5c07b',
        brightBlue: '#61afef',
        brightMagenta: '#c678dd',
        brightCyan: '#56b6c2',
        brightWhite: '#ffffff',
      }
    });

    fitAddon = new FitAddon.FitAddon();
    terminal.loadAddon(fitAddon);

    pane = document.createElement('div');
    pane.className = 'terminal-pane active';
    pane.id = `terminal-${sessionId}`;
    document.getElementById('terminals').appendChild(pane);

    terminal.open(pane);
    fitAddon.fit();

    // Copy/paste with Ctrl+Shift+C/V (and Cmd+Shift+C/V on macOS). The
    // custom key handler must NEVER throw — exceptions here corrupt xterm's
    // input pipeline and silently kill the ability to type. Note: xterm 5.x
    // does not expose a way to detach a custom key handler, but
    // `terminal.dispose()` clears it, so as long as we dispose on close
    // we're safe.
    //
    // Modifier note: on macOS the user expects Cmd+Shift+C/V (i.e.
    // metaKey+shiftKey, ctrlKey=false). On Windows/Linux the standard is
    // Ctrl+Shift+C/V (ctrlKey+shiftKey). Accept either so both work.
    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true;
      const mod = event.ctrlKey || event.metaKey;
      try {
        if (mod && event.shiftKey && (event.key === 'C' || event.key === 'c')) {
          event.preventDefault();
          event.stopPropagation();
          const selection = terminal.getSelection();
          if (selection) {
            navigator.clipboard.writeText(selection).catch(() => { /* ignore */ });
          }
          return false;
        }
        if (mod && event.shiftKey && (event.key === 'V' || event.key === 'v')) {
          event.preventDefault();
          event.stopPropagation();
          navigator.clipboard.readText().then(
            (text) => {
              if (!text) return;
              // Use terminal.paste() rather than writing raw bytes so xterm
              // wraps the payload in the bracketed-paste sequence
              // (\x1b[200~...\x1b[201~) when the running app has asked for it.
              // Without this, Vim auto-indents each line and the display
              // collapses into a half-justified mess. The paste() call
              // fires `onData`, which sends the wrapped bytes to the PTY
              // via the normal channel.
              try {
                terminal.paste(text);
              } catch (e) { /* ignore */ }
              // After a paste, send Ctrl+L (form feed) so the receiving TUI
              // redraws cleanly. Vim interprets it as ":redraw", less/htop
              // refresh, shells clear the screen — all safe defaults.
              // Small delay so the paste end-marker reaches the PTY first.
              const lineCount = (text.match(/\n/g) || []).length + 1;
              setTimeout(() => {
                try {
                  window.api.write(sessionId, btoa('\x0c'));
                } catch (e) { /* ignore */ }
              }, 60);
              if (lineCount >= 2) {
                toast({ title: 'Pasted into terminal', msg: `${lineCount} line${lineCount === 1 ? '' : 's'}` });
              }
            },
            () => {
              toast({ title: 'Clipboard read failed', msg: 'Could not access the clipboard.', type: 'error' });
            }
          );
          return false;
        }
      } catch (e) {
        // never throw into xterm
      }
      return true;
    });

    // Track the onData disposable so we can detach it on close. Without this,
    // closing a tab leaves the closure alive, and the next time the user
    // reconnects to the same host the OLD sessionId keeps receiving writes.
    dataDisposable = terminal.onData((data) => {
      try {
        window.api.write(sessionId, btoa(data));
      } catch (err) {
        // Main probably tore down the SSH session. Swallow so a single
        // missed keystroke doesn't break the input pipeline.
      }
    });

    // Resize — but ONLY when this pane is actually visible. Inactive panes
    // are `display: none` (zero dimensions) and resizing the PTY to 0×0 is
    // exactly what breaks the remote shell: many programs stop reading from
    // a 0-row TTY, which is what makes the terminal look "dead".
    resizeObserver = new ResizeObserver(() => {
      if (!pane.classList.contains('active')) return;
      try {
        fitAddon.fit();
        const cols = terminal.cols;
        const rows = terminal.rows;
        if (cols > 0 && rows > 0) {
          window.api.resize(sessionId, cols, rows);
        }
      } catch (err) { /* ignore */ }
    });
    resizeObserver.observe(pane);

    sessions.set(sessionId, { hostId: id, terminal, fitAddon, resizeObserver, dataDisposable, pane });

    addTab(sessionId, host.name);
    switchToSession(sessionId);

    // Send the initial size after the layout has settled, again guarding
    // against zero dimensions. Then re-focus the terminal — after a
    // reconnect the user clicked a button to get here, so focus is on that
    // button (or in the OS menu) and not on the new terminal. Without this
    // re-focus the terminal looks alive but keystrokes go nowhere.
    setTimeout(() => {
      if (!pane.classList.contains('active')) return;
      try {
        fitAddon.fit();
        const cols = terminal.cols;
        const rows = terminal.rows;
        if (cols > 0 && rows > 0) {
          window.api.resize(sessionId, cols, rows);
        }
        try { terminal.focus(); } catch (e) { /* noop */ }
      } catch (err) { /* ignore */ }
    }, 100);

    connectingHostId = null;
    updateConnectionStatus('Connected', 'connected');

    hosts = await window.api.getHosts();
    renderHistory();
    renderHostList();

  } catch (err) {
    // Roll back every resource that was created so we don't leak
    // terminals, observers, panes, or SSH sessions.
    connectingHostId = null;
    try { if (resizeObserver) resizeObserver.disconnect(); } catch (e) { /* noop */ }
    try { if (dataDisposable && dataDisposable.dispose) dataDisposable.dispose(); } catch (e) { /* noop */ }
    try { if (terminal) terminal.dispose(); } catch (e) { /* noop */ }
    try { if (pane && pane.parentNode) pane.parentNode.removeChild(pane); } catch (e) { /* noop */ }
    if (sessionId) {
      try { window.api.disconnect(sessionId); } catch (e) { /* noop */ }
    }
    renderHostList();
    updateConnectionStatus('Connection failed', 'error');
    toast({ title: 'Connection failed', msg: err.message, type: 'error' });
  }
}

// Tabs
function addTab(sessionId, name) {
  const tabs = document.getElementById('tabs');
  const placeholder = tabs.querySelector('.tab-placeholder');
  if (placeholder) placeholder.remove();

  const tab = document.createElement('button');
  tab.className = 'tab';
  tab.dataset.sessionId = sessionId;
  tab.innerHTML = `
    <span>${escapeHtml(name)}</span>
    <span class="tab-close" onclick="event.stopPropagation(); closeSession('${sessionId}')">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <line x1="18" y1="6" x2="6" y2="18"/>
        <line x1="6" y1="6" x2="18" y2="18"/>
      </svg>
    </span>
  `;
  tab.onclick = () => switchToSession(sessionId);
  tabs.appendChild(tab);
}

function switchToSession(sessionId) {
  const session = sessions.get(sessionId);

  // If disconnected, prompt to reconnect
  if (session?.disconnected) {
    const host = hosts.find(h => h.id === session.hostId);
    const hostName = host?.name || 'this host';
    if (confirm(`Connection to ${hostName} was lost. Reconnect?`)) {
      closeSession(sessionId);
      connectToHost(session.hostId);
    }
    return;
  }

  activeSessionId = sessionId;

  // Update tabs
  document.querySelectorAll('.tab').forEach(tab => {
    tab.classList.toggle('active', tab.dataset.sessionId === sessionId);
  });

  // Update terminal panes — only the activated pane becomes visible, the
  // others revert to `display: none` and stop receiving resize events.
  document.querySelectorAll('.terminal-pane').forEach(pane => {
    pane.classList.toggle('active', pane.id === `terminal-${sessionId}`);
  });

  // Hide welcome screen
  document.getElementById('welcomeScreen').classList.add('hidden');

  // Focus terminal and resync its size. The pane was just made visible, so
  // it now has real dimensions — send a fresh fit + resize to the PTY so the
  // server's view matches what the user is actually looking at.
  if (session) {
    try {
      session.terminal.focus();
      session.fitAddon.fit();
      const cols = session.terminal.cols;
      const rows = session.terminal.rows;
      if (cols > 0 && rows > 0) {
        window.api.resize(sessionId, cols, rows);
      }
    } catch (e) { /* never break the UI over a resize error */ }
  }

  // Refresh the chat's "context" chip when the user switches tabs
  if (typeof updateChatContextChip === 'function') updateChatContextChip();

  renderHostList();
}

function closeSession(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return;

  // Disconnect the SSH channel first so the server sees a clean close.
  try { window.api.disconnect(sessionId); } catch (e) { /* noop */ }

  // Tear down xterm-related resources in a safe order. Wrap each in try/catch
  // so one failure doesn't leave a half-disposed terminal that could still
  // intercept input.
  try { if (session.resizeObserver) session.resizeObserver.disconnect(); } catch (e) { /* noop */ }
  try { if (session.dataDisposable && session.dataDisposable.dispose) session.dataDisposable.dispose(); } catch (e) { /* noop */ }
  try { if (session.terminal) session.terminal.dispose(); } catch (e) { /* noop */ }
  try {
    if (session.pane && session.pane.parentNode) session.pane.parentNode.removeChild(session.pane);
  } catch (e) { /* noop */ }

  // Fallback for sessions opened before pane was tracked on the session.
  const pane = document.getElementById(`terminal-${sessionId}`);
  if (pane) pane.remove();

  // Drop this session's scrollback buffer; no point keeping it after disconnect.
  if (typeof clearScrollback === 'function') clearScrollback(sessionId);

  const tab = document.querySelector(`.tab[data-session-id="${sessionId}"]`);
  if (tab) tab.remove();

  sessions.delete(sessionId);
  if (activeSessionId === sessionId) activeSessionId = null;

  // Switch to a neighbor tab if one exists, otherwise show the welcome screen.
  if (sessions.size > 0) {
    const next = Array.from(sessions.keys())[0];
    switchToSession(next);
  } else {
    document.getElementById('welcomeScreen').classList.remove('hidden');

    document.getElementById('tabs').innerHTML = `
      <div class="tab-placeholder">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
          <line x1="8" y1="21" x2="16" y2="21"/>
          <line x1="12" y1="17" x2="12" y2="21"/>
        </svg>
        <span>Connect to a host to start</span>
      </div>
    `;
  }

  updateConnectionStatus('Ready', 'ready');
  renderHostList();
}

// Host Modal
function showHostModal(hostId = null) {
  const modal = document.getElementById('hostModal');
  const form = document.getElementById('hostForm');

  if (hostId) {
    const host = hosts.find(h => h.id === hostId);
    if (!host) return;

    document.getElementById('hostModalTitle').textContent = 'Edit Connection';
    document.getElementById('hostId').value = host.id;
    document.getElementById('hostName').value = host.name;
    document.getElementById('hostHostname').value = host.hostname;
    document.getElementById('hostPort').value = host.port;
    document.getElementById('hostUsername').value = host.username;
    document.querySelector(`input[name="authType"][value="${host.authType}"]`).checked = true;
    document.getElementById('hostKeyId').value = host.keyId || '';
    document.getElementById('hostPassword').value = '';
    toggleAuthFields();
  } else {
    document.getElementById('hostModalTitle').textContent = 'Add Connection';
    form.reset();
    document.getElementById('hostId').value = '';
    document.getElementById('hostPort').value = '22';
    document.querySelector('input[name="authType"][value="password"]').checked = true;
    toggleAuthFields();
  }

  modal.classList.remove('hidden');
  setTimeout(() => document.getElementById('hostName').focus(), 100);
}

function closeHostModal() {
  document.getElementById('hostModal').classList.add('hidden');
}

function toggleAuthFields() {
  const checked = document.querySelector('input[name="authType"]:checked');
  const authType = checked ? checked.value : 'password';
  document.getElementById('passwordField').classList.toggle('hidden', authType !== 'password');
  document.getElementById('keyField').classList.toggle('hidden', authType !== 'key');
}

async function handleHostSubmit(e) {
  e.preventDefault();

  const id = document.getElementById('hostId').value;
  const authType = document.querySelector('input[name="authType"]:checked').value;
  const saveBtn = document.querySelector('#hostForm button[type="submit"]');
  const originalBtnText = saveBtn.innerHTML;

  const data = {
    name: document.getElementById('hostName').value,
    hostname: document.getElementById('hostHostname').value,
    port: parseInt(document.getElementById('hostPort').value) || 22,
    username: document.getElementById('hostUsername').value,
    authType,
  };

  if (authType === 'password') {
    const pwd = document.getElementById('hostPassword').value;
    if (pwd) data.password = pwd;
  } else {
    data.keyId = document.getElementById('hostKeyId').value;
  }

  // Show loading state
  saveBtn.disabled = true;

  try {
    // For new hosts or if password/key changed, test connection first
    const needsTest = !id || data.password || (authType === 'key' && data.keyId);

    if (needsTest) {
      saveBtn.innerHTML = '<span class="spinner"></span> Testing...';
      const testConfig = {
        hostname: data.hostname,
        port: data.port,
        username: data.username,
        authType: data.authType,
        password: data.password,
        keyId: data.keyId,
      };
      await window.api.testConnection(testConfig);
    }

    // Save
    saveBtn.innerHTML = '<span class="spinner"></span> Saving...';

    if (id) {
      await window.api.updateHost(id, data);
    } else {
      await window.api.createHost(data);
    }

    closeHostModal();
    await loadData();
  } catch (err) {
    toast({ title: 'Connection failed', msg: err.message, type: 'error' });
  } finally {
    saveBtn.disabled = false;
    saveBtn.innerHTML = originalBtnText;
  }
}

// Context Menu
function showContextMenu(e, hostId) {
  e.preventDefault();
  e.stopPropagation();
  contextMenuHostId = hostId;

  const menu = document.getElementById('contextMenu');
  menu.style.left = e.clientX + 'px';
  menu.style.top = e.clientY + 'px';
  menu.classList.remove('hidden');

  // Close on click outside
  setTimeout(() => {
    document.addEventListener('click', hideContextMenu, { once: true });
  }, 0);
}

function hideContextMenu() {
  document.getElementById('contextMenu').classList.add('hidden');
}

function editHost() {
  hideContextMenu();
  showHostModal(contextMenuHostId);
}

async function duplicateHost() {
  hideContextMenu();
  const host = hosts.find(h => h.id === contextMenuHostId);
  if (!host) return;

  const data = { ...host, name: host.name + ' (copy)' };
  delete data.id;
  delete data.lastConnected;

  await window.api.createHost(data);
  await loadData();
}

async function deleteHostConfirm() {
  hideContextMenu();
  const host = hosts.find(h => h.id === contextMenuHostId);
  if (!host) return;

  if (confirm(`Delete "${host.name}"?`)) {
    await window.api.deleteHost(contextMenuHostId);
    await loadData();
  }
}

// Keys Modal
function showKeysModal() {
  renderKeysList();
  document.getElementById('keysModal').classList.remove('hidden');
}

function closeKeysModal() {
  document.getElementById('keysModal').classList.add('hidden');
}

function renderKeysList() {
  const list = document.getElementById('keysList');

  if (keys.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/>
          </svg>
        </div>
        <div class="empty-title">No keys imported</div>
        <div>Add your first SSH key to get started</div>
      </div>
    `;
    return;
  }

  list.innerHTML = keys.map(key => `
    <div class="key-item">
      <div class="key-info">
        <div class="key-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/>
          </svg>
        </div>
        <div class="key-meta">
          <div class="key-name">${escapeHtml(key.name)}</div>
          <div class="key-sub">${key.hasPassphrase ? 'Encrypted with passphrase' : 'No passphrase'}</div>
        </div>
      </div>
      <button class="btn-icon-sm danger" onclick="deleteKey('${key.id}')" title="Delete">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="3 6 5 6 21 6"/>
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
        </svg>
      </button>
    </div>
  `).join('');
}

async function importSystemKey() {
  const systemKeys = await window.api.listSystemKeys();

  if (systemKeys.length === 0) {
    toast({ title: 'No keys found', msg: 'No keys found in ~/.ssh', type: 'warning' });
    return;
  }

  // Show selection if multiple keys
  let selectedPath;
  if (systemKeys.length === 1) {
    selectedPath = systemKeys[0];
  } else {
    const keyNames = systemKeys.map(p => p.split('/').pop()).join('\n');
    const choice = prompt(`Available keys:\n${keyNames}\n\nEnter key name to import:`, systemKeys[0].split('/').pop());
    if (!choice) return;
    selectedPath = systemKeys.find(p => p.endsWith('/' + choice));
    if (!selectedPath) {
      toast({ title: 'Key not found', msg: 'That key was not found in the list', type: 'error' });
      return;
    }
  }

  const name = selectedPath.split('/').pop();

  try {
    await window.api.importKey(name, selectedPath);
    keys = await window.api.getKeys();
    renderKeysList();
    renderKeySelect();
    toast({ title: 'Key imported', msg: `${name} is ready to use`, type: 'success' });
  } catch (err) {
    toast({ title: 'Error importing key', msg: err.message, type: 'error' });
  }
}

async function showImportKeyForm() {
  const path = await window.api.selectKeyFile();
  if (!path) return;

  const name = prompt('Enter a name for this key:', path.split('/').pop());
  if (!name) return;

  const passphrase = prompt('Enter passphrase (leave empty if none):');

  try {
    await window.api.importKey(name, path, passphrase || undefined);
    keys = await window.api.getKeys();
    renderKeysList();
    renderKeySelect();
    toast({ title: 'Key imported', msg: `${name} is ready to use`, type: 'success' });
  } catch (err) {
    toast({ title: 'Error importing key', msg: err.message, type: 'error' });
  }
}

async function deleteKey(id) {
  if (!confirm('Delete this key?')) return;

  await window.api.deleteKey(id);
  keys = await window.api.getKeys();
  renderKeysList();
  renderKeySelect();
}

// Snippets Modal
function showSnippetsModal() {
  renderSnippetsList();
  document.getElementById('snippetsModal').classList.remove('hidden');
}

function closeSnippetsModal() {
  document.getElementById('snippetsModal').classList.add('hidden');
}

function renderSnippetsList() {
  const list = document.getElementById('snippetsList');

  if (snippets.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="16 18 22 12 16 6"/>
            <polyline points="8 6 2 12 8 18"/>
          </svg>
        </div>
        <div class="empty-title">No snippets yet</div>
        <div>Save frequently-used commands for quick execution</div>
      </div>
    `;
    return;
  }

  list.innerHTML = snippets.map(s => `
    <div class="snippet-item">
      <div class="snippet-content" onclick="executeSnippet('${s.id}')">
        <div class="snippet-name">${escapeHtml(s.name)}</div>
        <div class="snippet-command">${escapeHtml(s.command)}</div>
      </div>
      <button class="btn-icon-sm danger" onclick="event.stopPropagation(); deleteSnippet('${s.id}')" title="Delete">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="3 6 5 6 21 6"/>
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
        </svg>
      </button>
    </div>
  `).join('');
}

async function showAddSnippetForm() {
  const name = prompt('Snippet name:');
  if (!name) return;

  const command = prompt('Command:');
  if (!command) return;

  await window.api.createSnippet({ name, command, tags: [] });
  snippets = await window.api.getSnippets();
  renderSnippetsList();
}

async function deleteSnippet(id) {
  if (!confirm('Delete this snippet?')) return;

  await window.api.deleteSnippet(id);
  snippets = await window.api.getSnippets();
  renderSnippetsList();
}

function executeSnippet(id) {
  const snippet = snippets.find(s => s.id === id);
  if (!snippet) return;

  if (!activeSessionId) {
    toast({ title: 'No active session', msg: 'Connect to a host first to execute snippets', type: 'warning' });
    return;
  }

  window.api.write(activeSessionId, btoa(snippet.command + '\n'));
  closeSnippetsModal();
}

// Status: 'ready' | 'connecting' | 'connected' | 'disconnected' | 'error'
function updateConnectionStatus(text, state = 'ready') {
  const status = document.getElementById('connectionStatus');
  status.innerHTML = `
    <span class="status-dot"></span>
    <span>${text}</span>
  `;
  status.classList.remove('connected', 'connecting', 'error');
  if (state === 'connected') status.classList.add('connected');
  else if (state === 'connecting') status.classList.add('connecting');
  else if (state === 'error') status.classList.add('error');
}

// ============================================================================
// Vault: lock, export, import
// ============================================================================

function toggleVaultMenu(e) {
  e.stopPropagation();
  const menu = document.getElementById('vaultMenu');
  const btn = document.getElementById('vaultMenuBtn');
  if (menu.classList.contains('hidden')) {
    // Position the menu above the kebab button (so it grows upward into the sidebar)
    const rect = btn.getBoundingClientRect();
    menu.style.right = (window.innerWidth - rect.right) + 'px';
    menu.style.bottom = (window.innerHeight - rect.top + 6) + 'px';
    menu.style.top = 'auto';
    menu.style.left = 'auto';
    menu.classList.remove('hidden');
    btn.classList.add('active');
  } else {
    hideVaultMenu();
  }
}

function hideVaultMenu() {
  const menu = document.getElementById('vaultMenu');
  const btn = document.getElementById('vaultMenuBtn');
  if (menu) menu.classList.add('hidden');
  if (btn) btn.classList.remove('active');
}

async function lockVault() {
  hideVaultMenu();
  try {
    await window.api.lock();
  } catch (err) {
    toast({ title: 'Failed to lock', msg: err.message, type: 'error' });
  }
  // The main process also fires 'vault:locked' which calls performLockTransition,
  // but call it here too in case the event races the response.
  performLockTransition();
}

function performLockTransition() {
  // Tear down any in-memory session objects and reset the UI.
  sessions.forEach((session) => {
    try {
      session.terminal.dispose();
    } catch (e) { /* noop */ }
  });
  sessions.clear();
  activeSessionId = null;
  connectingHostId = null;
  hosts = [];
  keys = [];
  groups = [];
  snippets = [];

  // Drop all scrollback buffers and the chat transcript — they could
  // contain output from hosts the user no longer wants visible post-lock.
  if (typeof clearScrollback === 'function') clearScrollback();
  if (typeof clearChat === 'function') clearChat();
  if (typeof hideChatSettings === 'function') hideChatSettings();
  hideChatContextMenu();

  // Close any modals that might have sensitive data
  document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden'));

  // Show the lock screen
  document.getElementById('app').classList.add('hidden');
  document.getElementById('lockScreen').classList.remove('hidden');

  // Reset the lock form for next unlock
  document.getElementById('password').value = '';
  const confirm = document.getElementById('confirmPassword');
  if (confirm) confirm.value = '';
  document.getElementById('lockSubtitle').textContent = 'Enter your master password';
  document.getElementById('confirmGroup').classList.add('hidden');
  document.getElementById('lockBtnText').textContent = 'Unlock';
  document.getElementById('lockError').classList.add('hidden');
  setTimeout(() => document.getElementById('password').focus(), 50);

  updateConnectionStatus('Locked', 'error');
}

async function exportVault() {
  hideVaultMenu();
  try {
    const result = await window.api.exportVault();
    if (result.canceled) return;
    const c = result.counts;
    toast({
      title: 'Vault exported',
      msg: `${c.hosts} host${c.hosts === 1 ? '' : 's'}, ${c.keys} key${c.keys === 1 ? '' : 's'}, ${c.snippets} snippet${c.snippets === 1 ? '' : 's'}. Secrets were excluded.`,
      type: 'success',
    });
  } catch (err) {
    toast({ title: 'Export failed', msg: err.message, type: 'error' });
  }
}

async function importVault() {
  hideVaultMenu();
  try {
    const result = await window.api.importVault();
    if (result.canceled) return;
    await loadData();
    const a = result.added;
    const s = result.skipped;
    const parts = [];
    if (a.hosts) parts.push(`${a.hosts} host${a.hosts === 1 ? '' : 's'}`);
    if (a.keys) parts.push(`${a.keys} key${a.keys === 1 ? '' : 's'}`);
    if (a.groups) parts.push(`${a.groups} group${a.groups === 1 ? '' : 's'}`);
    if (a.snippets) parts.push(`${a.snippets} snippet${a.snippets === 1 ? '' : 's'}`);
    const skipMsg = s.hosts + s.keys + s.groups + s.snippets
      ? ` (${s.hosts + s.keys + s.groups + s.snippets} skipped — duplicate IDs)`
      : '';
    toast({
      title: parts.length ? `Imported ${parts.join(', ')}` : 'Nothing imported',
      msg: parts.length ? `Merged into your vault${skipMsg}.` : 'All entries were duplicates and were skipped.',
      type: parts.length ? 'success' : 'warning',
    });
  } catch (err) {
    toast({ title: 'Import failed', msg: err.message, type: 'error' });
  }
}

// ============================================================================
// Toast notifications
// ============================================================================

function toast({ title, msg, type = 'info', duration = 4000 }) {
  const stack = document.getElementById('toastStack');
  if (!stack) return;

  const icons = {
    success: '<polyline points="20 6 9 17 4 12"/>',
    error: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
    warning: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
  };

  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `
    <div class="toast-icon">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${icons[type] || icons.info}</svg>
    </div>
    <div class="toast-body">
      <div class="toast-title">${escapeHtml(title)}</div>
      ${msg ? `<div class="toast-msg">${escapeHtml(msg)}</div>` : ''}
    </div>
  `;
  stack.appendChild(el);

  setTimeout(() => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 220);
  }, duration);
}

// Helpers
// Decode a base64 payload from the main process into a UTF-8 string.
// atob() alone returns a Latin-1-ish "binary string" where each character
// is one byte; xterm interprets strings as UTF-8 and mangles anything
// above 0x7F. Going through Uint8Array + TextDecoder preserves the
// original byte stream's codepoints.
let _utf8Decoder = null;
function decodeBase64Utf8(b64) {
  try {
    if (!_utf8Decoder) _utf8Decoder = new TextDecoder('utf-8', { fatal: false });
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return _utf8Decoder.decode(bytes);
  } catch (err) {
    // Fall back to the legacy binary-string behavior so we never throw
    // out of the onData handler.
    try { return atob(b64); } catch (e) { return ''; }
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
}

// ============================================================================
// Per-session terminal scrollback buffer (for the AI chat context)
// ============================================================================

// Hard cap per session — beyond this we trim from the head.
const SCROLLBACK_MAX_LINES = 2000;
const scrollback = new Map(); // sessionId -> string[] (lines)

function captureScrollback(sessionId, text) {
  if (!text) return;
  let lines = scrollback.get(sessionId);
  if (!lines) {
    lines = [];
    scrollback.set(sessionId, lines);
  }
  // Split on newlines, keeping partial line state.
  for (const ch of text) {
    if (ch === '\n') {
      lines.push('');
    } else if (ch === '\r') {
      // Carriage return typically overwrites the current line; ignore.
    } else {
      // Append to last line, creating it if needed.
      if (lines.length === 0 || lines[lines.length - 1] === '') {
        // Start a new partial line
        lines.push(ch);
      } else {
        lines[lines.length - 1] += ch;
      }
    }
  }
  if (lines.length > SCROLLBACK_MAX_LINES) {
    lines.splice(0, lines.length - SCROLLBACK_MAX_LINES);
  }
}

function getScrollback(sessionId, maxLines) {
  const lines = scrollback.get(sessionId);
  if (!lines || lines.length === 0) return '';
  if (!maxLines || maxLines >= lines.length) return lines.join('\n');
  return lines.slice(-maxLines).join('\n');
}

function clearScrollback(sessionId) {
  if (sessionId) scrollback.delete(sessionId);
  else scrollback.clear();
}

// ============================================================================
// AI Chat Panel
// ============================================================================

const chat = {
  // Conversation transcript persisted in memory only (cleared on lock/restart).
  messages: [],
  // sessionId whose scrollback is attached to outgoing messages. null = no
  // context. 'auto' tracks the active session.
  contextSessionId: 'auto',
  // Currently in-flight streaming request id (if any).
  streamingRequestId: null,
};

const CHAT_SYSTEM_PROMPT = `You are aegis, an expert DevOps/SRE assistant embedded in a desktop SSH manager. You can read the user's terminal output and help them understand it, explain errors, propose commands, and write clean reference material.

## How to format commands (strict)
- Every shell command the user should consider running MUST be wrapped in a fenced code block tagged \`\`\`bash (or \`\`\`sh). The renderer displays it as a clean code block with a Copy button — it does NOT execute commands.
- The fenced block must contain ONLY the command itself. No labels like "Run:" or "Command:" on a separate line. No explanatory text inside the fence.
- Multi-line scripts (heredocs, conditionals) belong in a SINGLE fenced block, not split across paragraphs.
- If a command needs a brief explanation, put it BEFORE or AFTER the fenced block as a regular sentence. Never inside.
- Never emit the word "Run" or "RUN" on its own line as a separator.
- Use regular inline backticks (\`like this\`) for command names, flags, or file paths when you are NOT giving the user a runnable command.

## Markdown rendering
- Your reply supports full GitHub-flavored markdown: headings, lists, tables, blockquotes, **bold**, *italic*, \`inline code\`, fenced code blocks, and links.
- When the user asks you to "create a note", "write a markdown file", or "document this", return a single complete markdown document. The entire assistant message will be one copyable unit (a "Copy as Markdown" button is provided in the message header). Make the document self-contained and useful on its own.

## Style
- Be concise. Prefer short, decisive answers.
- If the user asks a question, answer first; then optionally suggest a verification step as a fenced command.
- If a command is destructive (rm -rf, dd, mkfs, etc.) or non-idempotent, briefly warn the user in prose BEFORE the fenced block.
- Never include passwords, tokens, or secrets in commands. Never invent hostnames or output the user didn't show you.`;

async function initChat() {
  const input = document.getElementById('chatInput');
  const sendBtn = document.getElementById('chatSendBtn');

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendChat();
    }
  });

  // Auto-grow textarea
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 160) + 'px';
  });

  // Listen for streamed chunks
  window.api.onOllamaChunk((data) => {
    if (!data || data.requestId !== chat.streamingRequestId) return;
    handleChatChunk(data);
  });

  // Load settings
  try {
    const settings = await window.api.ollamaGetSettings();
    if (settings) {
      chat.settings = settings;
      updateChatModelLabel();
      const hasModel = !!settings.model;
      input.disabled = !hasModel;
      sendBtn.disabled = !hasModel;
      if (hasModel) setTimeout(() => input.focus(), 100);
      // Try to populate the model list in the background
      refreshOllamaModels().catch(() => { /* settings popover wasn't open */ });
    }
  } catch (err) {
    // Vault locked or settings not available yet
  }
}

function updateChatModelLabel() {
  const label = document.getElementById('chatModelLabel');
  if (!label) return;
  const s = chat.settings;
  if (!s) { label.textContent = 'Not configured'; return; }
  if (!s.model) { label.textContent = `${s.baseUrl} · no model`; return; }
  label.textContent = `${s.model} · ${s.baseUrl}`;
}

function resolveContextSessionId() {
  if (chat.contextSessionId === 'auto') return activeSessionId || null;
  return chat.contextSessionId;
}

function updateChatContextChip() {
  const chip = document.getElementById('chatContextChip');
  const label = document.getElementById('chatContextChipLabel');
  if (!chip || !label) return;
  const sid = resolveContextSessionId();
  if (!sid) {
    label.textContent = 'No active session — context empty';
    chip.classList.remove('active');
  } else {
    const host = hosts.find((h) => {
      // Find the host for this session via the session object
      const session = sessions.get(sid);
      return session && session.hostId === h.id;
    });
    label.textContent = host ? `Context: ${host.name}` : `Context: ${sid.slice(0, 14)}…`;
  }
}

function getContextLabel() {
  const sid = resolveContextSessionId();
  if (!sid) return null;
  const session = sessions.get(sid);
  if (!session) return null;
  const host = hosts.find((h) => h.id === session.hostId);
  return host ? `${host.name} (${host.username}@${host.hostname}:${host.port})` : sid;
}

function buildContextBlock() {
  const sid = resolveContextSessionId();
  if (!sid) return null;
  const max = (chat.settings?.maxContextLines) || 200;
  const text = getScrollback(sid, max);
  if (!text || !text.trim()) return null;
  const label = getContextLabel() || sid;
  return `Terminal output from ${label} (most recent ${max} lines):\n\`\`\`\n${text}\n\`\`\``;
}

function toggleChatSettings(e) {
  e.stopPropagation();
  const panel = document.getElementById('chatSettings');
  const ctxMenu = document.getElementById('chatContextMenu');
  if (ctxMenu && !ctxMenu.classList.contains('hidden')) ctxMenu.classList.add('hidden');
  if (panel.classList.contains('hidden')) {
    populateSettingsForm();
    panel.classList.remove('hidden');
  } else {
    panel.classList.add('hidden');
  }
}

function hideChatSettings() {
  document.getElementById('chatSettings').classList.add('hidden');
}

function populateSettingsForm() {
  const s = chat.settings || {};
  document.getElementById('ollamaBaseUrl').value = s.baseUrl || 'http://localhost:11434';
  document.getElementById('ollamaMaxContext').value = s.maxContextLines || 200;
  const select = document.getElementById('ollamaModel');
  if (s.model) {
    const opt = Array.from(select.options).find((o) => o.value === s.model);
    if (!opt) {
      const o = document.createElement('option');
      o.value = s.model;
      o.textContent = `${s.model} (saved)`;
      select.appendChild(o);
    }
    select.value = s.model;
  }
}

function setOllamaStatus(text, type) {
  const el = document.getElementById('ollamaStatus');
  if (!el) return;
  el.textContent = text || '';
  el.classList.remove('success', 'error');
  if (type) el.classList.add(type);
}

async function refreshOllamaModels() {
  const select = document.getElementById('ollamaModel');
  setOllamaStatus('Loading models…');
  try {
    const models = await window.api.ollamaListModels();
    const previous = chat.settings?.model || select.value;
    select.innerHTML = '';
    if (models.length === 0) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = 'No models installed';
      select.appendChild(o);
      setOllamaStatus('No models found. Run: ollama pull llama3.2', 'error');
    } else {
      models.forEach((m) => {
        const o = document.createElement('option');
        o.value = m.name;
        o.textContent = m.name;
        select.appendChild(o);
      });
      if (previous && models.some((m) => m.name === previous)) {
        select.value = previous;
      }
      setOllamaStatus(`Found ${models.length} model${models.length === 1 ? '' : 's'}.`, 'success');
    }
  } catch (err) {
    select.innerHTML = '<option value="">Could not reach Ollama</option>';
    setOllamaStatus(err.message || 'Failed to fetch models', 'error');
  }
}

async function saveChatSettings() {
  const baseUrl = document.getElementById('ollamaBaseUrl').value.trim();
  const model = document.getElementById('ollamaModel').value;
  const maxContextLines = parseInt(document.getElementById('ollamaMaxContext').value, 10) || 200;
  if (!baseUrl) { setOllamaStatus('Endpoint URL is required', 'error'); return; }
  if (!model) { setOllamaStatus('Please select a model', 'error'); return; }
  setOllamaStatus('Saving…');
  try {
    const updated = await window.api.ollamaSetSettings({ baseUrl, model, maxContextLines });
    chat.settings = updated;
    updateChatModelLabel();
    const input = document.getElementById('chatInput');
    const sendBtn = document.getElementById('chatSendBtn');
    input.disabled = false;
    sendBtn.disabled = false;
    setOllamaStatus('Saved. You can chat now.', 'success');
    setTimeout(() => input.focus(), 100);
  } catch (err) {
    setOllamaStatus(err.message || 'Save failed', 'error');
  }
}

function toggleChatContextMenu(e) {
  e.stopPropagation();
  const menu = document.getElementById('chatContextMenu');
  const settings = document.getElementById('chatSettings');
  if (settings && !settings.classList.contains('hidden')) settings.classList.add('hidden');
  if (menu.classList.contains('hidden')) {
    renderChatContextMenu();
    menu.classList.remove('hidden');
  } else {
    menu.classList.add('hidden');
  }
}

function renderChatContextMenu() {
  const menu = document.getElementById('chatContextMenu');
  const items = [];
  // "auto" entry: follows the active tab
  items.push({ id: 'auto', name: 'Active session', host: null });
  // Each open session
  for (const [sid, session] of sessions.entries()) {
    const host = hosts.find((h) => h.id === session.hostId);
    items.push({ id: sid, name: host ? host.name : sid.slice(0, 14), host });
  }

  if (items.length === 0) {
    menu.innerHTML = '<div class="chat-context-menu-empty">No active sessions. Connect to a host first.</div>';
    return;
  }

  menu.innerHTML = `
    <div class="chat-context-menu-header">Share output from</div>
    ${items.map((it) => `
      <button data-id="${escapeHtml(it.id)}" class="${chat.contextSessionId === it.id ? 'active' : ''}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="2" y="3" width="20" height="14" rx="2"/>
          <line x1="8" y1="21" x2="16" y2="21"/>
          <line x1="12" y1="17" x2="12" y2="21"/>
        </svg>
        <span>${escapeHtml(it.name)}</span>
      </button>
    `).join('')}
  `;
  menu.querySelectorAll('button[data-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      chat.contextSessionId = btn.dataset.id;
      menu.classList.add('hidden');
      updateChatContextChip();
    });
  });
}

function hideChatContextMenu() {
  const menu = document.getElementById('chatContextMenu');
  if (menu) menu.classList.add('hidden');
}

function clearChat() {
  chat.messages = [];
  const messages = document.getElementById('chatMessages');
  messages.innerHTML = '';
  showChatEmpty();
}

function showChatEmpty() {
  const empty = document.getElementById('chatEmpty');
  const messages = document.getElementById('chatMessages');
  if (empty && !messages.contains(empty)) {
    messages.appendChild(empty);
  }
  if (empty) empty.style.display = '';
}

function hideChatEmpty() {
  const empty = document.getElementById('chatEmpty');
  if (empty) empty.style.display = 'none';
}

function appendMessage(role, content, opts = {}) {
  hideChatEmpty();
  const messages = document.getElementById('chatMessages');
  const el = document.createElement('div');
  el.className = `msg ${role}${opts.streaming ? ' streaming' : ''}`;

  const meta = document.createElement('div');
  meta.className = 'msg-meta';
  const labelText = role === 'user' ? 'You' : (chat.settings?.model || 'Assistant');
  const labelEl = document.createElement('span');
  labelEl.className = 'msg-meta-label';
  labelEl.textContent = labelText;
  meta.appendChild(labelEl);

  if (opts.contextLabel) {
    const badge = document.createElement('span');
    badge.className = 'msg-meta-badge';
    badge.textContent = `ctx: ${opts.contextLabel}`;
    meta.appendChild(badge);
  }

  // For assistant messages, expose a "Copy as Markdown" button so the
  // entire reply (including code blocks, lists, headings) can be pasted
  // into a .md file or any other markdown-aware destination. The button
  // is always rendered (so users can copy mid-stream too) but visually
  // muted while a stream is in flight.
  if (role === 'assistant') {
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'msg-copy';
    copyBtn.title = 'Copy entire message as Markdown';
    copyBtn.setAttribute('aria-label', 'Copy message');
    copyBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <rect x="9" y="9" width="13" height="13" rx="2"/>
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
      </svg>
      <span>${opts.streaming ? 'Copy so far' : 'Copy as Markdown'}</span>
    `;
    copyBtn.addEventListener('click', () => {
      const raw = el.dataset.rawMarkdown || content || '';
      navigator.clipboard.writeText(raw).then(
        () => {
          copyBtn.classList.add('copied');
          const span = copyBtn.querySelector('span');
          const orig = span ? span.textContent : '';
          if (span) span.textContent = 'Copied!';
          setTimeout(() => {
            copyBtn.classList.remove('copied');
            if (span) span.textContent = orig || 'Copy as Markdown';
          }, 1500);
        },
        () => {
          if (copyBtn.querySelector('span')) {
            copyBtn.querySelector('span').textContent = 'Copy failed';
          }
        }
      );
    });
    meta.appendChild(copyBtn);
  }

  const body = document.createElement('div');
  body.className = 'msg-body';
  body.innerHTML = renderMarkdown(content || '');
  el.appendChild(meta);
  el.appendChild(body);
  if (opts.streaming) el.dataset.role = 'streaming';
  // Stash the raw markdown so the copy button can grab it later. For
  // streaming messages this gets updated as chunks arrive (see
  // handleChatChunk).
  el.dataset.rawMarkdown = content || '';
  messages.appendChild(el);
  messages.scrollTop = messages.scrollHeight;
  return { el, body };
}

// Minimal markdown renderer tailored for the chat panel. Handles:
//   - paragraphs
//   - **bold**, *italic*, `inline code`
//   - fenced code blocks (```bash ... ```) -> clean code blocks with a Copy button
//   - bullet lists (- ...) and ordered lists (1. ...)
//   - autolinks (http(s)://...)
// Anything else is left as escaped text.
function renderMarkdown(src) {
  if (!src) return '';
  // Normalize line endings
  src = src.replace(/\r\n/g, '\n');

  // ---------- Normal render path: fenced blocks first ----------

  // Extract fenced code blocks BEFORE the pre-pass so the heredoc / inline
  // bash detector doesn't see their contents (which would produce wrong
  // double-wrapped output and literal \u0000 in chip text).
  const placeholders = [];
  src = src.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const idx = placeholders.length;
    placeholders.push({ kind: 'fenced', lang, code });
    return `\u0000CODEBLOCK${idx}\u0000`;
  });

  // ---------- Pre-pass: tolerate common LLM output quirks ----------
  // Now safe to run on the fence-free text.

  // 1. Strip standalone "Run" / "RUN" / "Run:" / "**Run**" separator lines
  //    that the model sometimes emits between prose and a command chip.
  //    These have no informational value — they're decorative.
  src = src.replace(/^[ \t]*(?:\*\*)?(?:Run|RUN)(?:\*\*)?[:.！-]?[ \t]*$/gm, '');

  // 2. Inline-fence: when the model writes a line like
  //        bash df -h
  //    or  sh sudo apt update
  //    with no surrounding ``` ```, wrap it as a synthetic chip placeholder.
  //    Only do this for short single-line commands to avoid mis-tagging prose.
  src = src.replace(
    /^[ \t]*(?:bash|sh|shell|zsh)\s+([^\n]+)$/gm,
    (_, cmd) => '\u0000INLINE_CMD\u0000' + cmd.trim() + '\u0000END_CMD\u0000'
  );

  // 3. Heredocs without fences: `cat << 'EOF' ... EOF` (or <<EOF) on its
  //    own lines, with no surrounding ``` ```. Convert to a single chip.
  src = src.replace(
    /^[ \t]*cat\s+<<[ \t]*['"]?(\w+)['"]?[ \t]*[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$/gm,
    (m) => '\u0000INLINE_CMD\u0000' + m.replace(/\n+$/, '') + '\u0000END_CMD\u0000'
  );

  // Lift the synthetic command placeholders into the same array so the
  // marker-substitution step below can render them as chips.
  src = src.replace(/\u0000INLINE_CMD\u0000([\s\S]*?)\u0000END_CMD\u0000/g, (_, code) => {
    const idx = placeholders.length;
    placeholders.push({ kind: 'inline', lang: 'bash', code });
    return `\u0000CODEBLOCK${idx}\u0000`;
  });

  // Escape HTML in the remaining text
  let html = escapeHtml(src);

  // Restore code blocks with their HTML
  html = html.replace(/\u0000CODEBLOCK(\d+)\u0000/g, (_, n) => {
    const entry = placeholders[Number(n)];
    if (!entry) return '';
    if (entry.lang === 'bash' || entry.lang === 'sh' || entry.lang === 'shell' || entry.lang === '') {
      return renderCommandChip(entry.code.replace(/\n+$/, ''));
    }
    return `<pre><code>${escapeHtml(entry.code.replace(/\n+$/, ''))}</code></pre>`;
  });

  // Inline code (single backticks). Be careful not to break the placeholder
  // markers (which use \u0000, not backticks).
  html = html.replace(/`([^`\n]+?)`/g, (_, code) => `<code>${code}</code>`);

  // Bold and italic
  html = html.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');

  // Autolinks
  html = html.replace(/(https?:\/\/[^\s<]+)(?=[.,!?)>\s]|$)/g, '<a href="$1" target="_blank" rel="noreferrer noopener">$1</a>');

  // Block-level: lists and paragraphs
  const lines = html.split('\n');
  const out = [];
  let listOpen = null; // 'ul' or 'ol'
  let para = [];
  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${para.join(' ')}</p>`);
      para = [];
    }
  };
  const closeList = () => {
    if (listOpen) { out.push(`</${listOpen}>`); listOpen = null; }
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flushPara(); closeList(); continue;
    }
    if (/^\u0000CODEBLOCK\d+\u0000$/.test(line)) {
      flushPara(); closeList();
      out.push(line);
      continue;
    }
    const ul = line.match(/^[-*]\s+(.*)$/);
    const ol = line.match(/^\d+\.\s+(.*)$/);
    if (ul) {
      flushPara();
      if (listOpen !== 'ul') { closeList(); out.push('<ul>'); listOpen = 'ul'; }
      out.push(`<li>${ul[1]}</li>`);
      continue;
    }
    if (ol) {
      flushPara();
      if (listOpen !== 'ol') { closeList(); out.push('<ol>'); listOpen = 'ol'; }
      out.push(`<li>${ol[1]}</li>`);
      continue;
    }
    closeList();
    para.push(line);
  }
  flushPara(); closeList();
  return out.join('\n');
}

function renderCommandChip(code) {
  // Render a fenced code block as a clean monospace block with a single
  // Copy button. The original (possibly multi-line) text is stashed on
  // a data-cmd attribute for the click handler to copy verbatim.
  return `<div class="code-block" data-cmd="${encodeURIComponent(code)}">
    <div class="code-block-actions">
      <button type="button" class="code-block-copy" data-cmd-action="copy" title="Copy" aria-label="Copy">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
        <span>Copy</span>
      </button>
    </div>
    <pre class="code-block-pre"><code class="code-block-code"></code></pre>
  </div>`;
}

// Wire up copy buttons inside a message body after the HTML is set.
function attachCommandChipHandlers(scope) {
  if (!scope) return;
  scope.querySelectorAll('.code-block').forEach((block) => {
    const cmd = block.getAttribute('data-cmd');
    if (cmd == null) return;
    const decoded = (() => { try { return decodeURIComponent(cmd); } catch (e) { return cmd; } })();
    const codeEl = block.querySelector('.code-block-code');
    if (codeEl && !codeEl.textContent) codeEl.textContent = decoded;

    const copyBtn = block.querySelector('[data-cmd-action="copy"]');
    if (copyBtn && !copyBtn.dataset.bound) {
      copyBtn.dataset.bound = '1';
      copyBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(decoded).then(
          () => {
            copyBtn.classList.add('copied');
            const span = copyBtn.querySelector('span');
            const orig = span ? span.textContent : '';
            if (span) span.textContent = 'Copied';
            setTimeout(() => {
              copyBtn.classList.remove('copied');
              if (span) span.textContent = orig || 'Copy';
            }, 1200);
          },
          () => { /* ignore */ }
        );
      });
    }
  });
}

async function sendChat() {
  const input = document.getElementById('chatInput');
  const sendBtn = document.getElementById('chatSendBtn');
  const text = input.value.trim();
  if (!text) return;
  if (!chat.settings?.model) {
    toast({ title: 'No model selected', msg: 'Open chat settings to pick an Ollama model.', type: 'warning' });
    return;
  }
  if (chat.streamingRequestId) {
    toast({ title: 'Busy', msg: 'Wait for the current response to finish.', type: 'warning' });
    return;
  }

  const ctx = buildContextBlock();
  const ctxLabel = ctx ? getContextLabel() : null;
  const userContent = ctx
    ? `${ctx}\n\n---\n\n${text}`
    : text;

  // Push to transcript and render
  chat.messages.push({ role: 'user', content: text });
  appendMessage('user', text, { contextLabel: ctxLabel });

  // Render an empty assistant bubble that we'll stream into
  const placeholder = appendMessage('assistant', '', { streaming: true });
  const placeholderBody = placeholder.body;
  let assistantText = '';
  let cancelled = false;

  input.value = '';
  input.style.height = 'auto';
  sendBtn.disabled = true;

  const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  chat.streamingRequestId = requestId;

  // Build the full message list we send to Ollama (system + history + new user)
  const ollamaMessages = [
    { role: 'system', content: CHAT_SYSTEM_PROMPT },
    ...chat.messages.map((m) => ({ role: m.role, content: m.content })),
  ];
  // Replace the last user content with the context-augmented one
  ollamaMessages[ollamaMessages.length - 1] = { role: 'user', content: userContent };

  // Show a stop button while streaming so the user can cancel mid-reply.
  showChatStopButton(() => {
    cancelled = true;
    try { window.api.ollamaAbort(requestId); } catch (e) { /* noop */ }
  });

  // Start the streaming request
  window.api.ollamaChat({
    requestId,
    model: chat.settings.model,
    messages: ollamaMessages,
  }).then(() => {
    // Stream complete (success or cancellation) — handler already updated the bubble.
  }).catch((err) => {
    if (err?.message && !cancelled) {
      assistantText += (assistantText ? '\n\n' : '') + `⚠ ${err.message}`;
      placeholderBody.innerHTML = renderMarkdown(assistantText);
      attachCommandChipHandlers(placeholderBody);
    }
  }).finally(() => {
    chat.streamingRequestId = null;
    placeholder.el.classList.remove('streaming');
    hideChatStopButton();
    sendBtn.disabled = !chat.settings?.model;
    input.disabled = !chat.settings?.model;
    // Promote "Copy so far" → "Copy as Markdown" once the stream settles.
    const copyLabel = placeholder.el.querySelector('.msg-copy span');
    if (copyLabel && copyLabel.textContent === 'Copy so far') {
      copyLabel.textContent = 'Copy as Markdown';
    }
    if (cancelled && assistantText) {
      assistantText += '\n\n_⏹ stopped_';
      if (document.body.contains(placeholderBody)) {
        placeholderBody.innerHTML = renderMarkdown(assistantText);
      }
    }
    // Persist the final markdown text to the message element so the
    // "Copy as Markdown" button copies the actual reply, not whatever
    // was current at appendMessage() time (which is empty for streams).
    if (document.body.contains(placeholder.el)) {
      placeholder.el.dataset.rawMarkdown = assistantText;
    }
    // Only persist to the transcript if the placeholder is still mounted.
    // performLockTransition() may have already cleared the chat between the
    // user hitting stop and this finally block running.
    if (document.body.contains(placeholder.el)) {
      chat.messages.push({ role: 'assistant', content: assistantText });
    }
  });
}

// Swap the send button for a stop button while a stream is in flight.
function showChatStopButton(onStop) {
  const sendBtn = document.getElementById('chatSendBtn');
  if (!sendBtn) return;
  if (sendBtn.dataset.mode === 'stop') return;
  sendBtn.dataset.mode = 'stop';
  sendBtn.dataset.originalHtml = sendBtn.innerHTML;
  sendBtn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
  `;
  sendBtn.title = 'Stop generating';
  sendBtn.setAttribute('aria-label', 'Stop generating');
  sendBtn.disabled = false;
  sendBtn.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onStop();
  };
}

function hideChatStopButton() {
  const sendBtn = document.getElementById('chatSendBtn');
  if (!sendBtn) return;
  if (sendBtn.dataset.mode !== 'stop') return;
  sendBtn.dataset.mode = '';
  sendBtn.innerHTML = sendBtn.dataset.originalHtml || sendBtn.innerHTML;
  sendBtn.title = 'Send';
  sendBtn.setAttribute('aria-label', 'Send');
  // Restore the inline handler so subsequent clicks go back to sendChat().
  sendBtn.onclick = null;
  sendBtn.setAttribute('onclick', 'sendChat()');
}

function handleChatChunk(data) {
  const messages = document.getElementById('chatMessages');
  const streaming = messages.querySelector('.msg.streaming');
  if (!streaming) return;
  const body = streaming.querySelector('.msg-body');
  if (data.error) {
    body.innerHTML = renderMarkdown((body.textContent || '') + `\n\n⚠ ${data.error}`);
    attachCommandChipHandlers(body);
    return;
  }
  if (data.chunk) {
    // Re-render the whole bubble for now — it's small enough that the cost
    // is negligible and it keeps markdown state coherent.
    const current = body.dataset.raw || '';
    const next = current + data.chunk;
    body.dataset.raw = next;
    body.innerHTML = renderMarkdown(next);
    attachCommandChipHandlers(body);
    // Keep the parent message's raw markdown in sync so the (now-visible)
    // Copy as Markdown button has the latest content even mid-stream.
    streaming.dataset.rawMarkdown = next;
    messages.scrollTop = messages.scrollHeight;
  }
  if (data.done) {
    streaming.classList.remove('streaming');
    // Promote the "Copy so far" button to "Copy as Markdown" now that the
    // stream is finished.
    const copyBtn = streaming.querySelector('.msg-copy span');
    if (copyBtn && copyBtn.textContent === 'Copy so far') {
      copyBtn.textContent = 'Copy as Markdown';
    }
  }
}

// Close chat popovers when clicking outside
document.addEventListener('click', (e) => {
  const settings = document.getElementById('chatSettings');
  const settingsBtn = document.getElementById('chatSettingsBtn');
  if (settings && !settings.classList.contains('hidden')
      && !settings.contains(e.target) && !settingsBtn.contains(e.target)) {
    settings.classList.add('hidden');
  }
  const ctx = document.getElementById('chatContextMenu');
  const ctxBtn = document.getElementById('chatContextBtn');
  if (ctx && !ctx.classList.contains('hidden')
      && !ctx.contains(e.target) && !ctxBtn.contains(e.target)) {
    ctx.classList.add('hidden');
  }
});

// Initialize
init();
