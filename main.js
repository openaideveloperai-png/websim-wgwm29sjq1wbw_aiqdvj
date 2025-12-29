import DOMPurify from "dompurify";

const room = new WebsimSocket(); // provided by environment

// Stronger client-side protections: enforce limits, clamp cursors, and ensure sanitization everywhere.
const SEND_COOLDOWN_MS = 700;
const MAX_MESSAGE_LENGTH = 1000;

let sendCooldown = false;

// Utility: clamp between 0 and 1
function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

// Safe text renderer (always sets textContent to avoid HTML injection)
function safeTextNode(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div;
}

async function init() {
  await room.initialize();

  const messagesEl = document.getElementById('messages');
  const messageForm = document.getElementById('messageForm');
  const messageInput = document.getElementById('messageInput');
  const usersPanel = document.getElementById('usersPanel');
  const cursorLayer = document.getElementById('cursorLayer');
  const canvasArea = document.getElementById('canvasArea');

  // Initial presence: use clamped default
  room.updatePresence({
    cursor: { x: 0.5, y: 0.5 },
    typing: false,
  });

  // Render users safely
  function renderUsers() {
    usersPanel.innerHTML = '';
    const peers = room.peers || {};
    Object.keys(peers).forEach((id) => {
      const p = peers[id];
      const item = document.createElement('div');
      item.className = 'user';
      // Always use textContent (no innerHTML)
      item.textContent = p.username || 'Anonymous';
      usersPanel.appendChild(item);
    });
  }

  // Chat collection
  const chatCollection = room.collection('chat_v1');

  // Render messages safely; input is sanitized on create, and we still treat it as plain text
  function renderMessages(list) {
    messagesEl.innerHTML = '';
    const msgs = list.slice().reverse();
    for (const rec of msgs) {
      const item = document.createElement('div');
      item.className = 'message';

      const author = document.createElement('div');
      author.className = 'meta';
      const time = new Date(rec.created_at || Date.now()).toLocaleTimeString();
      author.textContent = `${rec.username || 'Unknown'} • ${time}`;

      const body = document.createElement('div');
      body.className = 'body';
      // Defensive: if server mistakenly stored HTML, treat it as text
      const safeText = String(rec.message || '').slice(0, MAX_MESSAGE_LENGTH);
      body.textContent = DOMPurify.sanitize(safeText, {ALLOWED_TAGS: [], ALLOWED_ATTR: []});

      item.appendChild(author);
      item.appendChild(body);
      messagesEl.appendChild(item);
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  // Subscribe to chat updates
  chatCollection.subscribe((list) => {
    renderMessages(list);
  });

  // Render cursors from presence, clamped to [0,1]
  function renderCursors() {
    cursorLayer.innerHTML = '';
    const pres = room.presence || {};
    Object.keys(pres).forEach((clientId) => {
      const p = pres[clientId];
      const peer = room.peers[clientId] || {};
      if (!p || !p.cursor) return;

      const x = clamp01(Number(p.cursor.x) || 0);
      const y = clamp01(Number(p.cursor.y) || 0);

      const el = document.createElement('div');
      el.className = 'cursor';
      el.style.left = (x * 100) + '%';
      el.style.top = (y * 100) + '%';

      const label = document.createElement('div');
      label.className = 'cursor-label';
      label.textContent = peer.username || 'You';
      el.appendChild(label);

      cursorLayer.appendChild(el);
    });
  }

  room.subscribePresence(() => {
    renderCursors();
    renderUsers();
  });

  // Update presence from a screen point, clamped
  function updateCursorFromPoint(clientX, clientY) {
    const rect = canvasArea.getBoundingClientRect();
    const nx = clamp01((clientX - rect.left) / Math.max(1, rect.width));
    const ny = clamp01((clientY - rect.top) / Math.max(1, rect.height));
    room.updatePresence({
      cursor: { x: nx, y: ny },
      typing: false
    });
  }

  // Desktop mouse
  canvasArea.addEventListener('mousemove', (ev) => {
    updateCursorFromPoint(ev.clientX, ev.clientY);
  });

  // Mobile touch
  canvasArea.addEventListener('touchmove', (ev) => {
    if (!ev.touches || ev.touches.length === 0) return;
    const t = ev.touches[0];
    updateCursorFromPoint(t.clientX, t.clientY);
  }, { passive: true });

  // Form submit with strict client-side validation and cooldown
  messageForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (sendCooldown) return;

    let text = String(messageInput.value || '').trim();
    if (!text) return;

    // Enforce maximum length
    if (text.length > MAX_MESSAGE_LENGTH) {
      text = text.slice(0, MAX_MESSAGE_LENGTH);
    }

    // Sanitize aggressively (strip all tags/attributes)
    const safe = DOMPurify.sanitize(text, {ALLOWED_TAGS: [], ALLOWED_ATTR: []});

    try {
      // Create record with sanitized text; server should also validate
      await chatCollection.create({
        message: safe,
      });

      messageInput.value = '';
      sendCooldown = true;
      setTimeout(() => { sendCooldown = false; }, SEND_COOLDOWN_MS);
    } catch (err) {
      console.error('Send failed', err);
    }
  });

  // Escape clears input
  messageInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') messageInput.value = '';
  });

  // Initial UI
  renderUsers();
  renderCursors();
}

init().catch((err) => {
  console.error('Initialization failed', err);
});