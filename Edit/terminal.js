/* Integrated terminal panel (xterm.js + /ws/terminal PTY, multi-tab). */
(function () {
  const panel = document.querySelector('#terminal-panel');
  const tabsContainer = document.querySelector('#terminal-tabs-list');
  const host = document.querySelector('#terminal');
  if (!panel || !tabsContainer || !host) return;

  const desktop = window.novelDesktop;
  let terminals = []; // { id, term, fitAddon, socket, tabEl, paneEl, active }
  let activeId = null;
  let nextId = 1;
  let resizeObserver = null;

  function sendResize(t) {
    if (t.socket && t.socket.readyState === WebSocket.OPEN && t.term) {
      t.socket.send(JSON.stringify({ type: 'resize', cols: t.term.cols, rows: t.term.rows }));
    }
  }

  function refit(t) {
    if (!t.fitAddon || !t.paneEl || !t.paneEl.offsetParent) return;
    try { t.fitAddon.fit(); } catch (e) { console.warn('fit error:', e); }
    sendResize(t);
  }

  let fitRafId = null;
  function scheduleRefit() {
    if (fitRafId) cancelAnimationFrame(fitRafId);
    fitRafId = requestAnimationFrame(() => {
      fitRafId = null;
      refitActive();
    });
  }

  function refitActive() {
    const t = terminals.find((x) => x.id === activeId);
    if (t) refit(t);
  }

  // ElectronではOSのクリップボードをIPC経由で使い、ブラウザーではWeb Clipboard APIにフォールバックする。
  function readClipboard() {
    if (desktop?.readClipboardText) return desktop.readClipboardText().catch(() => '');
    if (navigator.clipboard?.readText) return navigator.clipboard.readText().catch(() => '');
    return Promise.resolve('');
  }

  function writeClipboard(text) {
    if (desktop?.writeClipboardText) return desktop.writeClipboardText(text).catch(() => {});
    if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).catch(() => {});
    return Promise.resolve();
  }

  function copySelection(t) {
    const text = t.term.getSelection();
    if (!text) return;
    writeClipboard(text);
    t.term.clearSelection();
  }

  function pasteClipboard(t) {
    readClipboard().then((text) => { if (text) t.term.paste(text); });
  }

  function createTerminal() {
    const id = nextId++;
    const paneEl = document.createElement('div');
    paneEl.className = 'terminal-pane';
    paneEl.dataset.terminalId = id;
    host.appendChild(paneEl);

    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: 'block',
      fontSize: 13,
      fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, "MS Gothic", monospace',
      scrollback: 10000,
      // VSCode Dark+ integrated terminal theme
      theme: {
        background: '#1e1e1e',
        foreground: '#cccccc',
        cursor: '#aeafad',
        cursorAccent: '#1e1e1e',
        selectionBackground: '#264f78',
        black: '#000000',
        red: '#cd3131',
        green: '#0dbc79',
        yellow: '#e5e510',
        blue: '#2472c8',
        magenta: '#bc3fbc',
        cyan: '#11a8cd',
        white: '#e5e5e5',
        brightBlack: '#666666',
        brightRed: '#f14c4c',
        brightGreen: '#23d18b',
        brightYellow: '#f5f543',
        brightBlue: '#3b8eea',
        brightMagenta: '#d670d6',
        brightCyan: '#29b8db',
        brightWhite: '#e5e5e5',
      },
    });
    const fitAddon = new FitAddon.FitAddon();
    term.loadAddon(fitAddon);
    term.open(paneEl);

    const t = { id, term, fitAddon, socket: null, paneEl, tabEl: null, active: false, shellName: 'terminal' };

    term.onData((data) => {
      if (t.socket && t.socket.readyState === WebSocket.OPEN) t.socket.send(data);
    });
    term.onResize(() => sendResize(t));

    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown' || event.altKey) return true;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key?.toLowerCase();
      const isC = key === 'c' || event.code === 'KeyC';
      const isV = key === 'v' || event.code === 'KeyV';
      const isInsert = event.code === 'Insert';
      // Ctrl+Shift+C / Ctrl+C(選択時) / Ctrl+Insert … コピー。選択がなければCtrl+Cは割り込みとしてPTYへ流す。
      if (mod && ((isC && (event.shiftKey || term.hasSelection())) || (!event.shiftKey && isInsert))) {
        copySelection(t);
        return false;
      }
      // Ctrl+V / Ctrl+Shift+V / Shift+Insert / Ctrl+Shift+Insert … ペースト。
      if ((mod && isV) || (event.shiftKey && isInsert)) {
        pasteClipboard(t);
        return false;
      }
      return true;
    });

    paneEl.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      if (term.hasSelection()) copySelection(t);
      else pasteClipboard(t);
    });

    // タブ要素を作成
    const tabEl = document.createElement('button');
    tabEl.type = 'button';
    tabEl.className = 'terminal-tab-item';
    tabEl.dataset.terminalId = id;
    // 最初のターミナルはelectron、それ以降はシェル名+番号
    const isFirst = terminals.length === 0;
    const initialLabel = isFirst ? 'electron' : `terminal-${id}`;
    tabEl.innerHTML = `<span class="terminal-tab-label">${initialLabel}</span><span class="terminal-tab-close" title="閉じる">×</span>`;
    tabEl.addEventListener('click', (e) => {
      if (e.target.closest('.terminal-tab-close')) {
        closeTerminal(id);
      } else {
        activateTerminal(id);
      }
    });
    tabsContainer.appendChild(tabEl);
    t.tabEl = tabEl;

    terminals.push(t);
    connectTerminal(t);
    activateTerminal(id);
    return t;
  }

  function connectTerminal(t) {
    if (t.socket && (t.socket.readyState === WebSocket.OPEN || t.socket.readyState === WebSocket.CONNECTING)) return;
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    t.socket = new WebSocket(`${protocol}://${location.host}/ws/terminal`);
    t.socket.binaryType = 'arraybuffer';
    t.socket.onopen = () => {
      requestAnimationFrame(() => { refit(t); if (t.active) t.term.focus(); });
    };
    t.socket.onmessage = (event) => {
      if (typeof event.data === 'string') t.term.write(event.data);
      else t.term.write(new Uint8Array(event.data));
    };
    t.socket.onclose = () => {
      if (!panel.hidden && t.active) t.term.write('\r\n\x1b[90m— terminal closed —\x1b[0m\r\n');
    };
    t.socket.onerror = () => {
      t.term.write('\r\n\x1b[31mterminal connection failed\x1b[0m\r\n');
    };
  }

  function activateTerminal(id) {
    const t = terminals.find((x) => x.id === id);
    if (!t) return;
    terminals.forEach((x) => {
      x.active = x.id === id;
      x.paneEl.classList.toggle('active', x.active);
      x.tabEl?.classList.toggle('active', x.active);
    });
    activeId = id;
    requestAnimationFrame(() => { refit(t); t.term.focus(); });
  }

  function closeTerminal(id) {
    const idx = terminals.findIndex((x) => x.id === id);
    if (idx === -1) return;
    const t = terminals[idx];
    // WebSocketを閉じるとサーバー側でPTYも終了する
    try { t.socket?.close(); } catch {}
    try { t.term.dispose(); } catch {}
    t.paneEl.remove();
    t.tabEl?.remove();
    terminals.splice(idx, 1);

    if (terminals.length === 0) {
      activeId = null;
      window.toggleTerminal(false);
      return;
    }

    if (activeId === id) {
      const next = terminals[Math.min(idx, terminals.length - 1)];
      activateTerminal(next.id);
    }
  }

  function ensureResizeObserver() {
    if (resizeObserver) return;
    resizeObserver = new ResizeObserver(() => scheduleRefit());
    resizeObserver.observe(host);
    resizeObserver.observe(panel);
  }

  window.toggleTerminal = function (force) {
    const show = force === undefined ? panel.hidden : Boolean(force);
    if (!show) {
      panel.hidden = true;
      syncActivityButton();
      return;
    }
    panel.hidden = false;
    if (terminals.length === 0) createTerminal();
    else {
      const t = terminals.find((x) => x.id === activeId) || terminals[0];
      activateTerminal(t.id);
    }
    ensureResizeObserver();
    syncActivityButton();
  };

  window.newTerminal = function () {
    if (panel.hidden) window.toggleTerminal(true);
    else createTerminal();
  };

  function syncActivityButton() {
    document.querySelector('[data-activity="terminal"]')?.classList.toggle('active', !panel.hidden);
  }

  const resizer = document.querySelector('#terminal-resizer');
  if (resizer) {
    let drag = null;
    resizer.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      drag = { y: event.clientY, height: panel.getBoundingClientRect().height };
      resizer.setPointerCapture(event.pointerId);
      resizer.classList.add('dragging');
    });
    resizer.addEventListener('pointermove', (event) => {
      if (!drag) return;
      const maxHeight = window.innerHeight * 0.7;
      const minHeight = 140;
      const next = Math.min(maxHeight, Math.max(minHeight, drag.height + (drag.y - event.clientY)));
      panel.style.height = `${next}px`;
      scheduleRefit();
    });
    const endDrag = () => { drag = null; resizer.classList.remove('dragging'); };
    resizer.addEventListener('pointerup', endDrag);
    resizer.addEventListener('pointercancel', endDrag);
    resizer.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      const current = panel.getBoundingClientRect().height;
      const maxHeight = window.innerHeight * 0.7;
      const minHeight = 140;
      panel.style.height = `${Math.min(maxHeight, Math.max(minHeight, current + (event.key === 'ArrowUp' ? 24 : -24)))}px`;
      scheduleRefit();
    });
  }

  document.querySelector('#terminal-close')?.addEventListener('click', () => window.toggleTerminal(false));
  document.querySelector('#terminal-clear')?.addEventListener('click', () => {
    const t = terminals.find((x) => x.id === activeId);
    if (t) t.term.clear();
  });
  document.querySelector('#terminal-new')?.addEventListener('click', () => window.newTerminal());
})();
