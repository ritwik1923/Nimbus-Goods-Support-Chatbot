<script lang="ts">
  import { tick } from "svelte";
  import {
    sendMessage,
    fetchConversation,
    type ChatMessage,
  } from "./lib/api";

  const SESSION_KEY = "spur_chat_session_id";
  const MAX_CHARS = 4000;

  let messages = $state<ChatMessage[]>([]);
  let input = $state("");
  let sending = $state(false);
  let needsHuman = $state(false);
  let loadError = $state<string | null>(null);
  let sessionId = $state<string | undefined>(undefined);
  let listEl: HTMLDivElement | null = $state(null);

  const overLimit = $derived(input.length > MAX_CHARS);
  const canSend = $derived(input.trim().length > 0 && !sending && !overLimit);

  // Rehydrate a previous conversation from localStorage on load.
  $effect(() => {
    const saved = localStorage.getItem(SESSION_KEY);
    if (saved) void loadHistory(saved);
  });

  async function loadHistory(id: string) {
    try {
      const convo = await fetchConversation(id);
      if (convo) {
        sessionId = convo.sessionId;
        messages = convo.messages;
        needsHuman = convo.needsHuman;
        await scrollToBottom();
      } else {
        // Stale id (e.g. DB reset) — start fresh.
        localStorage.removeItem(SESSION_KEY);
      }
    } catch (err) {
      loadError = err instanceof Error ? err.message : "Could not load history.";
    }
  }

  async function scrollToBottom() {
    await tick();
    if (listEl) listEl.scrollTop = listEl.scrollHeight;
  }

  async function handleSend() {
    if (!canSend) return;
    const text = input.trim();
    input = "";
    loadError = null;

    // Optimistically render the user's message.
    const optimistic: ChatMessage = {
      id: `local-${Date.now()}`,
      sender: "user",
      text,
      createdAt: new Date().toISOString(),
    };
    messages = [...messages, optimistic];
    sending = true;
    await scrollToBottom();

    try {
      const result = await sendMessage(text, sessionId);
      sessionId = result.sessionId;
      localStorage.setItem(SESSION_KEY, result.sessionId);
      needsHuman = result.needsHuman;
      messages = [
        ...messages,
        {
          id: `ai-${Date.now()}`,
          sender: needsHuman ? "system" : "ai",
          text: result.reply,
          createdAt: new Date().toISOString(),
        },
      ];
    } catch (err) {
      // Network/server failure that never reached a reply — surface cleanly.
      messages = [
        ...messages,
        {
          id: `err-${Date.now()}`,
          sender: "system",
          text:
            err instanceof Error
              ? err.message
              : "Could not reach the server. Please try again.",
          createdAt: new Date().toISOString(),
        },
      ];
    } finally {
      sending = false;
      await scrollToBottom();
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

    <div class="messages" bind:this={listEl}>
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
        Message is too long ({input.length}/{MAX_CHARS}). Please shorten it.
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
