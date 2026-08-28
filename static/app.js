/* ==========================================================================
   NexoraAI — Frontend logic
   Talks to: GET /conversations, GET /history/{thread_id},
             POST /upload, POST /chat/stream (SSE via fetch stream),
             DELETE /conversations/{id}, POST /conversations/{id}/pin,
             POST|DELETE /conversations/{id}/share

   NOTE: every DOM element lookup below is guarded. If an id is missing or
   renamed in index.html, that one feature quietly no-ops instead of
   throwing and killing the rest of the script.
   ========================================================================== */

(function () {
  "use strict";

  /* Safe helpers ---------------------------------------------------------- */
  function on(el, event, handler) {
    if (el) el.addEventListener(event, handler);
  }

  function $(id) {
    return document.getElementById(id);
  }

  // crypto.randomUUID() only works in secure contexts (HTTPS or localhost).
  // On plain HTTP the browser disables it — this fallback generates an
  // equivalent random ID either way.
  function generateId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  /* ---------------- DOM refs ---------------- */
  const sidebar = $("sidebar");
  const sidebarOverlay = $("sidebarOverlay");
  const collapseSidebarBtn = $("collapseSidebarBtn");
  const openSidebarBtn = $("openSidebarBtn");
  const newChatBtn = $("newChatBtn");
  const conversationList = $("conversationList");

  const themeToggleBtn = $("themeToggleBtn");
  const themeLabel = $("themeLabel");
  const themeIcon = $("themeIcon");

  const modelSelect = $("modelSelect");
  const chatWindow = $("chatWindow");
  const dropOverlay = $("dropOverlay");
  const welcomeScreen = $("welcomeScreen");
  const messagesEl = $("messages");
  const suggestions = $("suggestions");

  const profileBtn = $("profileBtn");
  const profileMenu = $("profileMenu");
  const profileAvatar = $("profileAvatar");
  const profileName = $("profileName");
  const profileEmail = $("profileEmail");
  const logoutBtn = $("logoutBtn");

  const messageInput = $("messageInput");
  const sendBtn = $("sendBtn");
  const stopBtn = $("stopBtn");
  const micBtn = $("micBtn");
  const attachBtn = $("attachBtn");
  const fileInput = $("fileInput");
  const attachmentPreview = $("attachmentPreview");
  const toast = $("toast");

  const shareModalOverlay = $("shareModalOverlay");
  const shareLinkInput = $("shareLinkInput");
  const shareCopyBtn = $("shareCopyBtn");
  const closeShareModalBtn = $("closeShareModalBtn");
  const stopSharingBtn = $("stopSharingBtn");

  const DEFAULT_MODEL = "gemini-2.5-flash";

  /* ---------------- State ---------------- */
  let currentThreadId = localStorage.getItem("nexora_last_thread") || generateId();
  let isStreaming = false;
  let abortController = null;
  // Tracks files attached for the *next* message: [{ chipId, name, status }]
  // status: "uploading" | "done" | "error"
  let pendingAttachments = [];
  let currentUser = null;
  let shareModalThreadId = null;

  const MODEL_LABELS = {
    "gemini-2.5-flash": "Gemini 2.5 Flash",
    "gemini-2.5-pro": "Gemini 2.5 Pro",
    "llama-3.3-70b-versatile": "Llama 3.3 70B",
    "llama-3.1-8b-instant": "Llama 3.1 8B",
    "mistral-large-latest": "Mistral Large",
    "mistral-small-latest": "Mistral Small",
  };

  function getSelectedModel() {
    return (modelSelect && modelSelect.value) || DEFAULT_MODEL;
  }

  function readyAttachmentCount() {
    return pendingAttachments.filter((a) => a.status === "done").length;
  }

  /* ---------------- Icons ---------------- */
  const ICON_PIN = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 2l1.5 5.5L19 9l-5 3.5L15 19l-3-4-3 4 1-6.5-5-3.5 5.5-1.5L12 2z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  const ICON_SHARE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7M16 6l-4-4-4 4M12 2v13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_TRASH = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M3 6h18M8 6V4a1 1 0 011-1h6a1 1 0 011 1v2m2 0v14a1 1 0 01-1 1H7a1 1 0 01-1-1V6h12z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_SPEAKER = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M11 5L6 9H2v6h4l5 4V5z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M15.5 8.5a5 5 0 010 7M19 5.5a9 9 0 010 13" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  const ICON_SPEAKER_STOP = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M11 5L6 9H2v6h4l5 4V5z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M23 9l-6 6M17 9l6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  const ICON_PAPERCLIP = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M21.44 11.05l-9.19 9.19a5.5 5.5 0 01-7.78-7.78l9.2-9.19a3.5 3.5 0 014.95 4.95l-9.2 9.19a1.5 1.5 0 01-2.12-2.12l8.49-8.48" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  /* ---------------- Markdown setup ---------------- */
  if (window.marked) {
    marked.setOptions({
      breaks: true,
      gfm: true,
    });
  }

  function renderMarkdown(rawText) {
    let html = "";
    try {
      html = window.marked ? marked.parse(rawText || "") : escapeHtml(rawText);
    } catch (e) {
      html = escapeHtml(rawText);
    }
    if (window.DOMPurify) {
      html = DOMPurify.sanitize(html, { ADD_ATTR: ["target"] });
    }
    return html;
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str || "";
    return div.innerHTML;
  }

  function enhanceCodeBlocks(container) {
    if (!container) return;
    const blocks = container.querySelectorAll("pre code");
    blocks.forEach((codeEl) => {
      const pre = codeEl.parentElement;
      if (pre.parentElement.classList.contains("code-block")) return;

      let lang = "";
      const langMatch = (codeEl.className || "").match(/language-(\w+)/);
      if (langMatch) lang = langMatch[1];

      if (window.hljs) {
        try { hljs.highlightElement(codeEl); } catch (e) { /* ignore */ }
      }

      const wrapper = document.createElement("div");
      wrapper.className = "code-block";

      const header = document.createElement("div");
      header.className = "code-block-header";
      header.innerHTML = `<span>${lang || "code"}</span>`;

      const copyBtn = document.createElement("button");
      copyBtn.className = "code-copy-btn";
      copyBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><rect x="9" y="9" width="12" height="12" rx="2" stroke="currentColor" stroke-width="2"/><path d="M5 15V5a2 2 0 012-2h10" stroke="currentColor" stroke-width="2"/></svg> Copy`;
      copyBtn.addEventListener("click", () => {
        navigator.clipboard.writeText(codeEl.textContent || "").then(() => {
          copyBtn.innerHTML = "Copied!";
          setTimeout(() => {
            copyBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><rect x="9" y="9" width="12" height="12" rx="2" stroke="currentColor" stroke-width="2"/><path d="M5 15V5a2 2 0 012-2h10" stroke="currentColor" stroke-width="2"/></svg> Copy`;
          }, 1500);
        });
      });

      header.appendChild(copyBtn);

      pre.parentNode.insertBefore(wrapper, pre);
      wrapper.appendChild(header);
      wrapper.appendChild(pre);
    });
  }

  /* ---------------- Theme ---------------- */
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("nexora_theme", theme);
    const isDark = theme === "dark";

    if (themeLabel) themeLabel.textContent = isDark ? "Light mode" : "Dark mode";

    const iconPath = isDark
      ? '<path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>'
      : '<circle cx="12" cy="12" r="5" stroke="currentColor" stroke-width="2"/><path d="M12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';

    if (themeIcon) themeIcon.innerHTML = iconPath;
  }

  function initTheme() {
    const saved = localStorage.getItem("nexora_theme");
    if (saved) {
      applyTheme(saved);
    } else {
      const prefersLight = window.matchMedia("(prefers-color-scheme: light)").matches;
      applyTheme(prefersLight ? "light" : "dark");
    }
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "dark" ? "light" : "dark");
  }

  on(themeToggleBtn, "click", toggleTheme);

  /* ---------------- Sidebar ---------------- */
  function isMobile() {
    return window.innerWidth <= 860;
  }

  on(collapseSidebarBtn, "click", () => {
    if (isMobile()) {
      sidebar && sidebar.classList.remove("mobile-open");
      sidebarOverlay && sidebarOverlay.classList.remove("show");
    } else {
      sidebar && sidebar.classList.toggle("collapsed");
    }
  });

  on(openSidebarBtn, "click", () => {
    sidebar && sidebar.classList.add("mobile-open");
    sidebarOverlay && sidebarOverlay.classList.add("show");
  });

  on(sidebarOverlay, "click", () => {
    sidebar && sidebar.classList.remove("mobile-open");
    sidebarOverlay.classList.remove("show");
  });

  /* ---------------- Toast ---------------- */
  let toastTimer = null;
  function showToast(msg, isError) {
    if (!toast) return;
    toast.textContent = msg;
    toast.style.borderColor = isError ? "var(--danger)" : "var(--border-color)";
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 3200);
  }

  /* ---------------- Auth / profile ---------------- */
  async function checkAuth() {
    try {
      const res = await fetch("/auth/me", { credentials: "same-origin" });

      if (res.status === 401) {
        window.location.href = "/login";
        return null;
      }

      const data = await res.json();
      if (!data.success) {
        window.location.href = "/login";
        return null;
      }

      currentUser = data.user;
      renderProfile(currentUser);
      return currentUser;
    } catch (e) {
      window.location.href = "/login";
      return null;
    }
  }

  function renderProfile(user) {
    if (!user) return;
    const initial = (user.name || user.email || "?").trim().charAt(0).toUpperCase();
    if (profileAvatar) profileAvatar.textContent = initial || "?";
    if (profileName) profileName.textContent = user.name || user.email;
    if (profileEmail) profileEmail.textContent = user.email;
  }

  on(profileBtn, "click", (e) => {
    e.stopPropagation();
    profileMenu && profileMenu.classList.toggle("open");
  });

  document.addEventListener("click", (e) => {
    if (!profileMenu || !profileBtn) return;
    if (!profileMenu.contains(e.target) && !profileBtn.contains(e.target)) {
      profileMenu.classList.remove("open");
    }
  });

  on(logoutBtn, "click", async () => {
    try {
      await fetch("/auth/logout", { method: "POST" });
    } finally {
      localStorage.removeItem("nexora_last_thread");
      window.location.href = "/login";
    }
  });

  /* ---------------- Conversations ---------------- */
  async function loadConversations() {
    if (!conversationList) return;
    try {
      const res = await fetch("/conversations");
      const data = await res.json();
      renderConversationList(data.conversations || []);
    } catch (e) {
      console.error("Failed to load conversations", e);
    }
  }

  function renderConversationList(items) {
    if (!conversationList) return;
    conversationList.innerHTML = "";

    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "conversation-empty";
      empty.textContent = "No conversations yet";
      conversationList.appendChild(empty);
      return;
    }

    const pinnedItems = items.filter((item) => item.pinned);
    const recentItems = items.filter((item) => !item.pinned);

    if (pinnedItems.length) {
      appendSectionLabel("Pinned");
      pinnedItems.forEach((item) => conversationList.appendChild(buildConversationItem(item)));
    }

    if (recentItems.length) {
      appendSectionLabel("Recent");
      recentItems.forEach((item) => conversationList.appendChild(buildConversationItem(item)));
    }
  }

  function appendSectionLabel(text) {
    const label = document.createElement("div");
    label.className = "sidebar-section-label";
    label.textContent = text;
    conversationList.appendChild(label);
  }

  function buildConversationItem(item) {
    const el = document.createElement("div");
    el.className = "conversation-item"
      + (item.thread_id === currentThreadId ? " active" : "")
      + (item.pinned ? " pinned" : "");
    el.dataset.threadId = item.thread_id;

    const titleSpan = document.createElement("span");
    titleSpan.className = "conv-title";
    titleSpan.textContent = item.title || "New Chat";
    el.appendChild(titleSpan);

    const actions = document.createElement("div");
    actions.className = "conv-actions";

    const pinBtn = document.createElement("button");
    pinBtn.className = "conv-action-btn" + (item.pinned ? " active" : "");
    pinBtn.title = item.pinned ? "Unpin" : "Pin";
    pinBtn.innerHTML = ICON_PIN;
    pinBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePin(item.thread_id, !item.pinned);
    });

    const shareBtn = document.createElement("button");
    shareBtn.className = "conv-action-btn";
    shareBtn.title = "Share";
    shareBtn.innerHTML = ICON_SHARE;
    shareBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openShareModal(item.thread_id);
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.className = "conv-action-btn danger";
    deleteBtn.title = "Delete";
    deleteBtn.innerHTML = ICON_TRASH;
    deleteBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      handleDeleteConversation(item.thread_id);
    });

    actions.appendChild(pinBtn);
    actions.appendChild(shareBtn);
    actions.appendChild(deleteBtn);
    el.appendChild(actions);

    el.addEventListener("click", () => selectConversation(item.thread_id));

    return el;
  }

  function setActiveConversationInList(threadId) {
    document.querySelectorAll(".conversation-item").forEach((el) => {
      el.classList.toggle("active", el.dataset.threadId === threadId);
    });
  }

  async function selectConversation(threadId) {
    if (isStreaming) return;
    currentThreadId = threadId;
    localStorage.setItem("nexora_last_thread", threadId);
    setActiveConversationInList(threadId);
    closeMobileSidebar();
    stopSpeaking();

    try {
      const res = await fetch(`/history/${encodeURIComponent(threadId)}`);
      const data = await res.json();
      const msgs = data.messages || [];

      if (messagesEl) messagesEl.innerHTML = "";

      if (!msgs.length) {
        if (welcomeScreen) welcomeScreen.style.display = "flex";
        return;
      }

      if (welcomeScreen) welcomeScreen.style.display = "none";
      msgs.forEach((m) => {
        addMessage(m.role === "user" ? "user" : "assistant", m.content, m.model_label);
      });
      scrollToBottom();
    } catch (e) {
      showToast("Failed to load conversation history", true);
    }
  }

  function closeMobileSidebar() {
    sidebar && sidebar.classList.remove("mobile-open");
    sidebarOverlay && sidebarOverlay.classList.remove("show");
  }

  on(newChatBtn, "click", () => {
    if (isStreaming) return;
    stopSpeaking();
    currentThreadId = generateId();
    localStorage.setItem("nexora_last_thread", currentThreadId);
    if (messagesEl) messagesEl.innerHTML = "";
    if (welcomeScreen) welcomeScreen.style.display = "flex";
    setActiveConversationInList(currentThreadId);
    closeMobileSidebar();
    messageInput && messageInput.focus();
  });

  /* ---------------- Pin ---------------- */
  async function togglePin(threadId, pinned) {
    try {
      const res = await fetch(`/conversations/${encodeURIComponent(threadId)}/pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned }),
      });
      const data = await res.json();

      if (data.success) {
        loadConversations();
      } else {
        showToast(data.message || "Could not update pin.", true);
      }
    } catch (e) {
      showToast("Could not update pin.", true);
    }
  }

  /* ---------------- Delete ---------------- */
  async function handleDeleteConversation(threadId) {
    const confirmed = window.confirm("Delete this chat? This can't be undone.");
    if (!confirmed) return;

    try {
      const res = await fetch(`/conversations/${encodeURIComponent(threadId)}`, {
        method: "DELETE",
      });
      const data = await res.json();

      if (data.success) {
        if (threadId === currentThreadId) {
          currentThreadId = generateId();
          localStorage.setItem("nexora_last_thread", currentThreadId);
          if (messagesEl) messagesEl.innerHTML = "";
          if (welcomeScreen) welcomeScreen.style.display = "flex";
        }
        showToast("Chat deleted");
        loadConversations();
      } else {
        showToast(data.message || "Could not delete chat.", true);
      }
    } catch (e) {
      showToast("Could not delete chat.", true);
    }
  }

  /* ---------------- Share modal ---------------- */
  async function openShareModal(threadId) {
    if (!shareModalOverlay || !shareLinkInput) return;

    shareModalThreadId = threadId;
    shareLinkInput.value = "Generating link...";
    shareModalOverlay.classList.add("show");

    try {
      const res = await fetch(`/conversations/${encodeURIComponent(threadId)}/share`, {
        method: "POST",
      });
      const data = await res.json();

      if (data.success) {
        shareLinkInput.value = data.share_url;
      } else {
        shareLinkInput.value = "";
        showToast(data.message || "Could not create share link.", true);
      }
    } catch (e) {
      shareLinkInput.value = "";
      showToast("Could not create share link.", true);
    }
  }

  function closeShareModal() {
    shareModalOverlay && shareModalOverlay.classList.remove("show");
    shareModalThreadId = null;
  }

  on(closeShareModalBtn, "click", closeShareModal);

  on(shareModalOverlay, "click", (e) => {
    if (e.target === shareModalOverlay) closeShareModal();
  });

  on(shareCopyBtn, "click", () => {
    if (!shareLinkInput || !shareLinkInput.value || shareLinkInput.value === "Generating link...") return;
    navigator.clipboard.writeText(shareLinkInput.value).then(() => {
      shareCopyBtn.textContent = "Copied!";
      setTimeout(() => { shareCopyBtn.textContent = "Copy"; }, 1500);
    });
  });

  on(stopSharingBtn, "click", async () => {
    if (!shareModalThreadId) return;

    try {
      const res = await fetch(`/conversations/${encodeURIComponent(shareModalThreadId)}/share`, {
        method: "DELETE",
      });
      const data = await res.json();

      if (data.success) {
        showToast("Link disabled");
        closeShareModal();
      } else {
        showToast(data.message || "Could not disable link.", true);
      }
    } catch (e) {
      showToast("Could not disable link.", true);
    }
  });

  /* ---------------- Suggestions ---------------- */
  on(suggestions, "click", (e) => {
    const card = e.target.closest(".suggestion-card");
    if (!card || !messageInput) return;
    messageInput.value = card.dataset.prompt || "";
    autoResizeInput();
    updateSendButtonState();
    messageInput.focus();
  });

  /* ---------------- Voice output (read aloud) ---------------- */
  const speechSupported = "speechSynthesis" in window;

  function stopSpeaking() {
    if (speechSupported && speechSynthesis.speaking) {
      speechSynthesis.cancel();
    }
    document.querySelectorAll(".msg-action-btn.speaking").forEach((b) => {
      b.classList.remove("speaking");
      b.innerHTML = `${ICON_SPEAKER} Listen`;
    });
  }

  function speakText(text, btn) {
    if (!speechSupported) {
      showToast("Voice output isn't supported in this browser.", true);
      return;
    }

    const wasSpeakingThisBtn = btn.classList.contains("speaking");
    stopSpeaking();

    if (wasSpeakingThisBtn) {
      return;
    }

    const clean = (text || "").trim();
    if (!clean) return;

    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.rate = 1;
    utterance.pitch = 1;

    utterance.onend = () => {
      btn.classList.remove("speaking");
      btn.innerHTML = `${ICON_SPEAKER} Listen`;
    };
    utterance.onerror = () => {
      btn.classList.remove("speaking");
      btn.innerHTML = `${ICON_SPEAKER} Listen`;
    };

    btn.classList.add("speaking");
    btn.innerHTML = `${ICON_SPEAKER_STOP} Stop`;
    speechSynthesis.speak(utterance);
  }

  /* ---------------- Message rendering ---------------- */
  function addMessage(role, content, modelLabel, attachmentNames) {
    if (!messagesEl) return { row: null, bubble: null };

    if (welcomeScreen) welcomeScreen.style.display = "none";

    const row = document.createElement("div");
    row.className = "message-row " + role;

    const avatar = document.createElement("div");
    avatar.className = "avatar";
    if (role === "user") {
      avatar.textContent = (currentUser && currentUser.name ? currentUser.name : "You").trim().charAt(0).toUpperCase();
    } else {
      avatar.textContent = "N";
    }

    const wrap = document.createElement("div");
    wrap.className = "message-content-wrap";

    if (role === "assistant") {
      const meta = document.createElement("div");
      meta.className = "message-meta";
      meta.innerHTML = `<span class="assistant-name">NexoraAI</span>` +
        (modelLabel ? `<span class="model-tag">${escapeHtml(modelLabel)}</span>` : "");
      wrap.appendChild(meta);
    }

    // Show attached files (e.g. an uploaded PDF) as small chips above the
    // message text, the way ChatGPT/Claude show what was attached.
    if (role === "user" && attachmentNames && attachmentNames.length) {
      const attWrap = document.createElement("div");
      attWrap.className = "message-attachments";
      attachmentNames.forEach((name) => {
        const chip = document.createElement("div");
        chip.className = "message-attachment-chip";
        chip.innerHTML = `${ICON_PAPERCLIP}<span>${escapeHtml(name)}</span>`;
        attWrap.appendChild(chip);
      });
      wrap.appendChild(attWrap);
    }

    const bubble = document.createElement("div");
    bubble.className = "message-bubble";

    if (role === "user") {
      bubble.textContent = content;
    } else {
      bubble.innerHTML = renderMarkdown(content);
      bubble.dataset.raw = content;
      enhanceCodeBlocks(bubble);
    }

    // Skip an empty bubble if the message was attachments-only.
    if (role !== "user" || (content && content.trim())) {
      wrap.appendChild(bubble);
    }

    const actions = document.createElement("div");
    actions.className = "message-actions";

    const copyBtn = document.createElement("button");
    copyBtn.className = "msg-action-btn";
    copyBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><rect x="9" y="9" width="12" height="12" rx="2" stroke="currentColor" stroke-width="2"/><path d="M5 15V5a2 2 0 012-2h10" stroke="currentColor" stroke-width="2"/></svg> Copy`;
    copyBtn.addEventListener("click", () => {
      navigator.clipboard.writeText(bubble.dataset.raw || content).then(() => {
        copyBtn.innerHTML = "Copied";
        setTimeout(() => {
          copyBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><rect x="9" y="9" width="12" height="12" rx="2" stroke="currentColor" stroke-width="2"/><path d="M5 15V5a2 2 0 012-2h10" stroke="currentColor" stroke-width="2"/></svg> Copy`;
        }, 1500);
      });
    });
    actions.appendChild(copyBtn);

    if (role === "assistant") {
      const speakBtn = document.createElement("button");
      speakBtn.className = "msg-action-btn speak-btn";
      speakBtn.innerHTML = `${ICON_SPEAKER} Listen`;
      speakBtn.addEventListener("click", () => {
        const textToSpeak = bubble.dataset.raw || bubble.textContent || "";
        speakText(textToSpeak, speakBtn);
      });
      actions.appendChild(speakBtn);
    }

    wrap.appendChild(actions);

    row.appendChild(avatar);
    row.appendChild(wrap);
    messagesEl.appendChild(row);

    return { row, bubble };
  }

  function addTypingIndicator() {
    if (!messagesEl) return null;

    const row = document.createElement("div");
    row.className = "message-row assistant";
    row.id = "typingIndicatorRow";

    const avatar = document.createElement("div");
    avatar.className = "avatar";
    avatar.textContent = "N";

    const wrap = document.createElement("div");
    wrap.className = "message-content-wrap";
    wrap.innerHTML = `<div class="typing-dots"><span></span><span></span><span></span></div>`;

    row.appendChild(avatar);
    row.appendChild(wrap);
    messagesEl.appendChild(row);
    scrollToBottom();
    return row;
  }

  function scrollToBottom() {
    if (chatWindow) chatWindow.scrollTop = chatWindow.scrollHeight;
  }

  /* ---------------- Input handling ---------------- */
  function autoResizeInput() {
    if (!messageInput) return;
    messageInput.style.height = "auto";
    messageInput.style.height = Math.min(messageInput.scrollHeight, 200) + "px";
  }

  function updateSendButtonState() {
    if (!sendBtn) return;
    const hasText = messageInput && messageInput.value.trim();
    sendBtn.disabled = !hasText && readyAttachmentCount() === 0;
  }

  on(messageInput, "input", () => {
    autoResizeInput();
    updateSendButtonState();
  });

  on(messageInput, "keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (sendBtn && !sendBtn.disabled && !isStreaming) sendMessage();
    }
  });

  /* ---------------- Voice input (speech-to-text) ---------------- */
  const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;
  let isRecording = false;
  let recordingBaseText = "";
  let recordingStoppedManually = false;

  if (SpeechRecognitionCtor) {
    recognition = new SpeechRecognitionCtor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-US";

    recognition.onresult = (event) => {
      let interim = "";
      let finalChunk = "";

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalChunk += transcript;
        } else {
          interim += transcript;
        }
      }

      if (finalChunk) {
        recordingBaseText = (recordingBaseText + " " + finalChunk).trim();
      }

      if (messageInput) {
        messageInput.value = (recordingBaseText + " " + interim).trim();
        autoResizeInput();
        updateSendButtonState();
      }
    };

    recognition.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        showToast("Microphone access denied. Please allow mic permission.", true);
        recordingStoppedManually = true;
      } else if (e.error !== "no-speech" && e.error !== "aborted") {
        showToast("Voice input error: " + e.error, true);
      }
    };

    recognition.onend = () => {
      if (isRecording && !recordingStoppedManually) {
        try { recognition.start(); } catch (e) { /* ignore */ }
      } else {
        isRecording = false;
        micBtn && micBtn.classList.remove("recording");
      }
    };
  } else if (micBtn) {
    micBtn.title = "Voice input not supported in this browser";
  }

  function startRecording() {
    if (!recognition) {
      showToast("Voice input isn't supported in this browser. Try Chrome or Edge.", true);
      return;
    }
    recordingBaseText = messageInput ? messageInput.value.trim() : "";
    recordingStoppedManually = false;
    isRecording = true;
    micBtn && micBtn.classList.add("recording");
    try {
      recognition.start();
    } catch (e) {
      // already started — ignore
    }
  }

  function stopRecording() {
    recordingStoppedManually = true;
    isRecording = false;
    micBtn && micBtn.classList.remove("recording");
    if (recognition) {
      try { recognition.stop(); } catch (e) { /* ignore */ }
    }
  }

  on(micBtn, "click", () => {
    if (isStreaming) return;
    if (isRecording) {
      stopRecording();
    } else {
      stopSpeaking();
      startRecording();
    }
  });

  /* ---------------- File upload (multiple + drag & drop) ---------------- */
  on(attachBtn, "click", () => fileInput && fileInput.click());

  on(fileInput, "change", async () => {
    await uploadFiles(fileInput.files);
    fileInput.value = "";
  });

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    for (const file of files) {
      await uploadSingleFile(file);
    }
  }

  async function uploadSingleFile(file) {
    const chipId = "chip_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);

    pendingAttachments.push({ chipId, name: file.name, status: "uploading" });
    renderAttachmentChip(chipId, file.name, "uploading");

    const formData = new FormData();
    formData.append("file", file);
    formData.append("thread_id", currentThreadId);

    try {
      const res = await fetch("/upload", { method: "POST", body: formData });
      const data = await res.json();

      const entry = pendingAttachments.find((a) => a.chipId === chipId);

      if (data.success) {
        if (entry) entry.status = "done";
        renderAttachmentChip(chipId, file.name, "done");
        showToast(data.message || `Uploaded ${file.name}`);
        loadConversations();
      } else {
        if (entry) entry.status = "error";
        renderAttachmentChip(chipId, file.name, "error");
        showToast(data.message || `Upload failed: ${file.name}`, true);
      }
    } catch (e) {
      const entry = pendingAttachments.find((a) => a.chipId === chipId);
      if (entry) entry.status = "error";
      renderAttachmentChip(chipId, file.name, "error");
      showToast(`Upload failed: ${file.name}. Check your connection.`, true);
    }

    updateSendButtonState();
  }

  function renderAttachmentChip(chipId, filename, status) {
    if (!attachmentPreview) return;

    let chip = document.getElementById(chipId);
    if (!chip) {
      chip = document.createElement("div");
      chip.id = chipId;
      chip.className = "attachment-chip";
      attachmentPreview.appendChild(chip);
    }

    chip.classList.remove("uploading", "error");
    let label = filename;
    if (status === "uploading") {
      chip.classList.add("uploading");
      label = `Uploading ${filename}...`;
    } else if (status === "error") {
      chip.classList.add("error");
      label = `Failed: ${filename}`;
    } else {
      label = `📎 ${filename}`;
    }

    chip.innerHTML = `<span>${escapeHtml(label)}</span>`;
    const removeBtn = document.createElement("button");
    removeBtn.className = "remove-chip";
    removeBtn.innerHTML = "&times;";
    removeBtn.addEventListener("click", () => {
      chip.remove();
      pendingAttachments = pendingAttachments.filter((a) => a.chipId !== chipId);
      updateSendButtonState();
    });
    chip.appendChild(removeBtn);
  }

  function clearAttachments() {
    if (attachmentPreview) attachmentPreview.innerHTML = "";
    pendingAttachments = [];
  }

  // Drag & drop onto the chat window
  let dragDepth = 0;

  ["dragover", "drop"].forEach((evt) => {
    window.addEventListener(evt, (e) => e.preventDefault());
  });

  on(chatWindow, "dragenter", (e) => {
    e.preventDefault();
    dragDepth++;
    dropOverlay && dropOverlay.classList.add("show");
  });

  on(chatWindow, "dragover", (e) => {
    e.preventDefault();
  });

  on(chatWindow, "dragleave", (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      dropOverlay && dropOverlay.classList.remove("show");
    }
  });

  on(chatWindow, "drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropOverlay && dropOverlay.classList.remove("show");
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) {
      uploadFiles(files);
    }
  });

  /* ---------------- Streaming chat ---------------- */
  async function sendMessage() {
    if (!messageInput) return;

    const text = messageInput.value.trim();
    const attachmentNames = pendingAttachments
      .filter((a) => a.status === "done")
      .map((a) => a.name);

    if ((!text && attachmentNames.length === 0) || isStreaming) return;

    if (isRecording) stopRecording();
    stopSpeaking();

    addMessage("user", text, null, attachmentNames);
    messageInput.value = "";
    autoResizeInput();
    clearAttachments();
    updateSendButtonState();
    scrollToBottom();

    setStreamingState(true);
    const typingRow = addTypingIndicator();

    let assistantBubble = null;
    let rawText = "";
    let firstToken = true;
    const selectedModel = getSelectedModel();
    let streamModelLabel = MODEL_LABELS[selectedModel] || selectedModel;

    abortController = new AbortController();

    try {
      const response = await fetch("/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          thread_id: currentThreadId,
          model: selectedModel,
        }),
        signal: abortController.signal,
      });

      if (response.status === 401) {
        window.location.href = "/login";
        return;
      }

      if (!response.ok || !response.body) {
        throw new Error("Stream request failed");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop();

        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith("data:")) continue;

          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;

          let payload;
          try {
            payload = JSON.parse(jsonStr);
          } catch (e) {
            continue;
          }

          if (payload.model_label) {
            streamModelLabel = payload.model_label;
          }

          if (payload.token) {
            if (firstToken) {
              if (typingRow) typingRow.remove();
              const created = addMessage("assistant", "", streamModelLabel);
              assistantBubble = created.bubble;
              firstToken = false;
            }
            rawText += payload.token;
            if (assistantBubble) assistantBubble.textContent = rawText;
            scrollToBottom();
          }

          if (payload.error) {
            showToast(payload.error, true);
          }
        }
      }

      if (assistantBubble) {
        assistantBubble.dataset.raw = rawText;
        assistantBubble.innerHTML = renderMarkdown(rawText);
        enhanceCodeBlocks(assistantBubble);
      } else if (typingRow) {
        typingRow.remove();
      }
    } catch (e) {
      if (e.name !== "AbortError") {
        if (typingRow) typingRow.remove();
        if (!assistantBubble) {
          showToast("Something went wrong while generating a response.", true);
        }
      } else {
        if (assistantBubble) {
          assistantBubble.dataset.raw = rawText;
          assistantBubble.innerHTML = renderMarkdown(rawText + "\n\n*Generation stopped.*");
          enhanceCodeBlocks(assistantBubble);
        }
      }
    } finally {
      setStreamingState(false);
      abortController = null;
      scrollToBottom();
      loadConversations();
    }
  }

  function setStreamingState(streaming) {
    isStreaming = streaming;
    if (sendBtn) sendBtn.hidden = streaming;
    if (stopBtn) stopBtn.hidden = !streaming;
    if (messageInput) messageInput.disabled = streaming;
    if (micBtn) micBtn.disabled = streaming;
  }

  on(sendBtn, "click", sendMessage);

  on(stopBtn, "click", () => {
    if (abortController) abortController.abort();
  });

  /* ---------------- Init ---------------- */
  async function init() {
    initTheme();
    updateSendButtonState();

    const user = await checkAuth();
    if (!user) return; // checkAuth already redirected to /login

    loadConversations().then(() => {
      const saved = localStorage.getItem("nexora_last_thread");
      if (saved) {
        currentThreadId = saved;
        fetch(`/history/${encodeURIComponent(saved)}`)
          .then((r) => r.json())
          .then((data) => {
            if (data.messages && data.messages.length) {
              selectConversation(saved);
            }
          })
          .catch(() => {});
      }
    });
  }

  init();
})();