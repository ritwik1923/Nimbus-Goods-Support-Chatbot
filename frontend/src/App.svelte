<script lang="ts">
  import { tick } from "svelte";
  import {
    sendMessage,
    fetchConversation,
    fetchConfig,
    type ChatMessage,
    type Sender,
  } from "./lib/api";

  const SESSION_KEY = "spur_chat_session_id";
  // Fallback only — the authoritative limit is fetched from the backend (which
  // owns validation/truncation) so the two can never drift apart.
  const FALLBACK_MAX_CHARS = 4000;

  let messages = $state<ChatMessage[]>([]);
  let input = $state("");
  let sending = $state(false);
  let needsHuman = $state(false);
  let loadError = $state<string | null>(null);
  let sessionId = $state<string | undefined>(undefined);
  let maxChars = $state(FALLBACK_MAX_CHARS);
  let listEl: HTMLDivElement | null = $state(null);
  // Whether the view is pinned to the bottom. Stays true until the user scrolls
  // up to read earlier messages, at which point auto-scroll politely pauses.
  let atBottom = $state(true);

  const overLimit = $derived(input.length > maxChars);
  const canSend = $derived(input.trim().length > 0 && !sending && !overLimit);

  // Build a client-side ChatMessage. Centralises the id/timestamp shape so the
  // optimistic, reply, and error messages below stay consistent.
  function makeMessage(sender: Sender, text: string, idPrefix: string): ChatMessage {
    return {
      id: `${idPrefix}-${Date.now()}`,
      sender,
      text,
      createdAt: new Date().toISOString(),
    };
  }

  // On load: pull the server's message limit and rehydrate any prior conversation.
  $effect(() => {
    void loadConfig();
    const saved = localStorage.getItem(SESSION_KEY);
    if (saved) void loadHistory(saved);
  });

  async function loadConfig() {
    try {
      const config = await fetchConfig();
      maxChars = config.maxMessageChars;
    } catch {
      // Keep the fallback limit; the server still enforces the real one.
    }
  }

  // Auto-scroll to the latest message. Re-runs whenever a message is added or
  // the typing indicator toggles (the reads below register those dependencies).
  // We only force-scroll when the user is already at the bottom, so scrolling up
  // to read history isn't interrupted by incoming replies.
  $effect(() => {
    messages.length; // track: new messages
    sending; // track: typing indicator appearing/disappearing
    void scrollToBottom();
  });

  // Track how close the user is to the bottom (within a small threshold).
  function onScroll() {
    if (!listEl) return;
    atBottom = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 80;
  }

  async function loadHistory(id: string) {
    try {
      const convo = await fetchConversation(id);
      if (convo) {
        sessionId = convo.sessionId;
        messages = convo.messages;
        needsHuman = convo.needsHuman;
        // The auto-scroll effect lands us at the latest message on load.
      } else {
        // Stale id (e.g. DB reset) — start fresh.
        localStorage.removeItem(SESSION_KEY);
      }
    } catch (err) {
      loadError = err instanceof Error ? err.message : "Could not load history.";
    }
  }

  // Reads `atBottom` only after `tick()` so this never registers as a
  // dependency of the auto-scroll effect (which would cause it to loop).
  async function scrollToBottom(force = false) {
    await tick();
    if (listEl && (force || atBottom)) {
      listEl.scrollTop = listEl.scrollHeight;
      atBottom = true;
    }
  }

  async function handleSend() {
    if (!canSend) return;
    const text = input.trim();
    input = "";
    loadError = null;

    // Optimistically render the user's message.
    messages = [...messages, makeMessage("user", text, "local")];
    sending = true;
    // Sending re-pins the view: the user always wants to see their own message
    // and the reply, even if they'd scrolled up. The auto-scroll effect (which
    // fires on the messages/sending change above) does the actual scrolling.
    atBottom = true;

    try {
      const result = await sendMessage(text, sessionId);
      sessionId = result.sessionId;
      localStorage.setItem(SESSION_KEY, result.sessionId);
      needsHuman = result.needsHuman;
      messages = [...messages, makeMessage(needsHuman ? "system" : "ai", result.reply, "ai")];
    } catch (err) {
      // Network/server failure that never reached a reply — surface cleanly.
      const errText =
        err instanceof Error ? err.message : "Could not reach the server. Please try again.";
      messages = [...messages, makeMessage("system", errText, "err")];
    } finally {
      sending = false;
    }
  }

  function onKeydown(e: KeyboardEvent) {
    // Enter sends; Shift+Enter inserts a newline.
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  }

  function startNewChat() {
    localStorage.removeItem(SESSION_KEY);
    sessionId = undefined;
    messages = [];
    needsHuman = false;
    loadError = null;
    atBottom = true;
  }
</script>

<main class="page">
  <div class="widget">
    <header class="header">
      <div>
        <div class="title">Nimbus Goods Support</div>
        <div class="subtitle">AI agent · available 24/7</div>
      </div>
      <button class="new-chat" onclick={startNewChat} title="Start a new chat">New chat</button>
    </header>

    <div class="messages" bind:this={listEl} onscroll={onScroll}>
      {#if messages.length === 0}
        <div class="empty">
          <p>👋 Hi! Ask me about shipping, returns, payment methods, or support hours.</p>
        </div>
      {/if}

      {#each messages as m (m.id)}
        <div class="row {m.sender}">
          <div class="bubble {m.sender}">{m.text}</div>
        </div>
      {/each}

      {#if sending}
        <div class="row ai">
          <div class="bubble ai typing">
            <span></span><span></span><span></span>
          </div>
        </div>
      {/if}
    </div>

    {#if !atBottom && messages.length > 0}
      <button class="jump" onclick={() => scrollToBottom(true)} title="Scroll to latest">
        ↓ Latest
      </button>
    {/if}

    {#if needsHuman}
      <div class="banner">A human agent has been notified and will follow up.</div>
    {/if}
    {#if loadError}
      <div class="banner error">{loadError}</div>
    {/if}

    <div class="composer">
      <textarea
        rows="1"
        placeholder="Type your message…"
        bind:value={input}
        onkeydown={onKeydown}
        disabled={sending}
      ></textarea>
      <button class="send" onclick={handleSend} disabled={!canSend}>
        {sending ? "…" : "Send"}
      </button>
    </div>
    {#if overLimit}
      <div class="hint error">
        Message is too long ({input.length}/{maxChars}). Please shorten it.
      </div>
    {/if}
  </div>
</main>

<style>
  .page {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1rem;
  }

  .widget {
    position: relative;
    width: 100%;
    max-width: 420px;
    height: 640px;
    max-height: 90vh;
    display: flex;
    flex-direction: column;
    background: #fff;
    border-radius: 16px;
    box-shadow: 0 10px 40px rgba(0, 0, 0, 0.12);
    overflow: hidden;
  }

  /* Appears only when auto-scroll is paused (user scrolled up). */
  .jump {
    position: absolute;
    left: 50%;
    bottom: 76px;
    transform: translateX(-50%);
    background: #4f46e5;
    color: #fff;
    border: none;
    border-radius: 999px;
    padding: 6px 14px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    box-shadow: 0 4px 12px rgba(79, 70, 229, 0.4);
    z-index: 2;
  }
  .jump:hover {
    background: #4338ca;
  }

  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 16px;
    background: #4f46e5;
    color: #fff;
  }
  .title {
    font-weight: 600;
  }
  .subtitle {
    font-size: 12px;
    opacity: 0.85;
  }
  .new-chat {
    background: rgba(255, 255, 255, 0.15);
    color: #fff;
    border: none;
    border-radius: 8px;
    padding: 6px 10px;
    font-size: 12px;
    cursor: pointer;
  }
  .new-chat:hover {
    background: rgba(255, 255, 255, 0.25);
  }

  .messages {
    flex: 1;
    overflow-y: auto;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: #f9fafb;
  }

  .empty {
    margin: auto;
    color: #6b7280;
    text-align: center;
    font-size: 14px;
    padding: 0 12px;
  }

  .row {
    display: flex;
  }
  .row.user {
    justify-content: flex-end;
  }
  .row.ai,
  .row.system {
    justify-content: flex-start;
  }

  .bubble {
    max-width: 80%;
    padding: 10px 13px;
    border-radius: 14px;
    font-size: 14px;
    line-height: 1.45;
    white-space: pre-wrap;
    word-wrap: break-word;
  }
  .bubble.user {
    background: #4f46e5;
    color: #fff;
    border-bottom-right-radius: 4px;
  }
  .bubble.ai {
    background: #fff;
    color: #111827;
    border: 1px solid #e5e7eb;
    border-bottom-left-radius: 4px;
  }
  .bubble.system {
    background: #fef3c7;
    color: #92400e;
    border: 1px solid #fde68a;
    font-size: 13px;
  }

  .typing {
    display: flex;
    gap: 4px;
    align-items: center;
  }
  .typing span {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #9ca3af;
    animation: blink 1.2s infinite both;
  }
  .typing span:nth-child(2) {
    animation-delay: 0.2s;
  }
  .typing span:nth-child(3) {
    animation-delay: 0.4s;
  }
  @keyframes blink {
    0%,
    80%,
    100% {
      opacity: 0.2;
    }
    40% {
      opacity: 1;
    }
  }

  .banner {
    padding: 8px 16px;
    font-size: 13px;
    background: #ecfdf5;
    color: #065f46;
    border-top: 1px solid #d1fae5;
  }
  .banner.error {
    background: #fef2f2;
    color: #991b1b;
    border-top: 1px solid #fecaca;
  }

  .composer {
    display: flex;
    gap: 8px;
    padding: 12px;
    border-top: 1px solid #e5e7eb;
    background: #fff;
  }
  textarea {
    flex: 1;
    resize: none;
    border: 1px solid #d1d5db;
    border-radius: 10px;
    padding: 10px 12px;
    font: inherit;
    font-size: 14px;
    max-height: 120px;
  }
  textarea:focus {
    outline: none;
    border-color: #4f46e5;
  }
  .send {
    background: #4f46e5;
    color: #fff;
    border: none;
    border-radius: 10px;
    padding: 0 18px;
    font-weight: 600;
    cursor: pointer;
  }
  .send:disabled {
    background: #c7d2fe;
    cursor: not-allowed;
  }

  .hint {
    padding: 0 16px 10px;
    font-size: 12px;
  }
  .hint.error {
    color: #991b1b;
  }
</style>
