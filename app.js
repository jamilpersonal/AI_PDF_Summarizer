"use strict";

(() => {
  const API = "/api";
  const TOKEN_KEY = "pdfsummarizer.token";

  const $ = (selector) => document.querySelector(selector);
  const els = {
    authView: $("#auth-view"), appView: $("#app-view"), userbar: $("#userbar"), userEmail: $("#user-email"),
    logout: $("#logout"), authForm: $("#auth-form"), email: $("#email"), password: $("#password"),
    passwordHint: $("#password-hint"), authError: $("#auth-error"), authSubmit: $("#auth-submit"),
    modeLogin: $("#mode-login"), modeSignup: $("#mode-signup"),
    docSearch: $("#doc-search"), chips: document.querySelectorAll(".chip"), docList: $("#doc-list"), docEmpty: $("#doc-empty"),
    banner: $("#mode-banner"), dropzone: $("#dropzone"), fileInput: $("#file-input"), maxMb: $("#max-mb"),
    processing: $("#processing"), processingText: $("#processing-text"),
    result: $("#result"), resultTitle: $("#result-title"), resultMeta: $("#result-meta"),
    copy: $("#copy"), download: $("#download"), remove: $("#delete"),
    tabs: document.querySelectorAll(".tab"), noteTools: $("#note-tools"), noteFilter: $("#note-filter"),
    panel: $("#panel"), placeholder: $("#placeholder"), toast: $("#toast"),
  };

  const state = {
    token: sessionStorage.getItem(TOKEN_KEY),
    docs: [],
    activeId: null,
    tab: "summary",
    query: "",
    engine: "all",
    noteQuery: "",
    mode: "login",
    config: { max_upload_mb: 15, ai_enabled: false },
  };

  /* ---------- Small helpers ---------- */

  function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === false || value == null) continue;
      if (key === "class") el.className = value;
      else if (key === "text") el.textContent = value;
      else if (key.startsWith("on")) el.addEventListener(key.slice(2).toLowerCase(), value);
      else el.setAttribute(key, value === true ? "" : value);
    }
    for (const child of children.flat()) {
      if (child == null || child === false) continue;
      el.append(child.nodeType ? child : document.createTextNode(child));
    }
    return el;
  }

  function highlight(text, query) {
    const q = query.trim().toLowerCase();
    if (!q) return document.createTextNode(text);
    const fragment = document.createDocumentFragment();
    const lower = text.toLowerCase();
    let from = 0;
    for (let at = lower.indexOf(q, from); at !== -1; at = lower.indexOf(q, from)) {
      if (at > from) fragment.append(text.slice(from, at));
      fragment.append(h("mark", { text: text.slice(at, at + q.length) }));
      from = at + q.length;
    }
    if (from < text.length) fragment.append(text.slice(from));
    return fragment;
  }

  let toastTimer;
  function toast(message, kind = "ok") {
    els.toast.textContent = message;
    els.toast.className = `toast is-${kind}`;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, 4200);
  }

  function formatDate(iso) {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  }

  const isAI = (doc) => doc.engine !== "extractive";
  const activeDoc = () => state.docs.find((d) => d.id === state.activeId) || null;

  /* ---------- API ---------- */

  function errorMessage(data, status) {
    const detail = data && data.detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) return detail.map((e) => e.msg).join(" ");
    if (status === 429) return "Too many requests. Wait a minute and try again.";
    if (status === 413) return "That file is too large.";
    return "Something went wrong. Try again.";
  }

  async function api(path, { method = "GET", body, form } = {}) {
    const options = { method, headers: {} };
    if (state.token) options.headers.Authorization = `Bearer ${state.token}`;
    if (form) {
      options.body = form;
    } else if (body) {
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    const response = await fetch(API + path, options);
    if (response.status === 204) return null;
    let data = null;
    try { data = await response.json(); } catch { /* non-JSON error body */ }
    if (!response.ok) {
      if (response.status === 401 && state.token && !path.startsWith("/auth/login")) logout();
      throw new Error(errorMessage(data, response.status));
    }
    return data;
  }

  /* ---------- Auth ---------- */

  function setMode(mode) {
    state.mode = mode;
    const signup = mode === "signup";
    els.modeLogin.setAttribute("aria-pressed", String(!signup));
    els.modeSignup.setAttribute("aria-pressed", String(signup));
    els.authSubmit.textContent = signup ? "Create account" : "Log in";
    els.password.autocomplete = signup ? "new-password" : "current-password";
    els.passwordHint.hidden = !signup;
    els.authError.hidden = true;
  }

  async function submitAuth(event) {
    event.preventDefault();
    els.authError.hidden = true;
    const email = els.email.value.trim();
    const password = els.password.value;
    if (!email || !password) {
      showAuthError("Enter your email and password.");
      return;
    }
    els.authSubmit.disabled = true;
    try {
      if (state.mode === "signup") await api("/auth/signup", { method: "POST", body: { email, password } });
      const token = await api("/auth/login", { method: "POST", form: new URLSearchParams({ username: email, password }) });
      state.token = token.access_token;
      sessionStorage.setItem(TOKEN_KEY, state.token);
      els.password.value = "";
      await enterApp();
    } catch (error) {
      showAuthError(error.message);
    } finally {
      els.authSubmit.disabled = false;
    }
  }

  function showAuthError(message) {
    els.authError.textContent = message;
    els.authError.hidden = false;
  }

  async function enterApp() {
    const [user, docs] = await Promise.all([api("/auth/me"), api("/documents")]);
    state.docs = docs;
    state.activeId = docs.length ? docs[0].id : null;
    els.userEmail.textContent = user.email;
    els.userbar.hidden = false;
    els.authView.hidden = true;
    els.appView.hidden = false;
    renderAll();
  }

  function logout() {
    state.token = null;
    state.docs = [];
    state.activeId = null;
    sessionStorage.removeItem(TOKEN_KEY);
    els.userbar.hidden = true;
    els.appView.hidden = true;
    els.authView.hidden = false;
  }

  /* ---------- Rendering ---------- */

  function filteredDocs() {
    const q = state.query.trim().toLowerCase();
    return state.docs.filter((doc) => {
      if (state.engine === "ai" && !isAI(doc)) return false;
      if (state.engine === "extractive" && isAI(doc)) return false;
      if (!q) return true;
      return (
        doc.filename.toLowerCase().includes(q) ||
        doc.summary.toLowerCase().includes(q) ||
        doc.key_terms.some((term) => term.toLowerCase().includes(q))
      );
    });
  }

  function renderHistory() {
    const docs = filteredDocs();
    els.docList.replaceChildren(
      ...docs.map((doc) =>
        h("li", {},
          h("button", {
            class: "doc-item", type: "button",
            "aria-current": String(doc.id === state.activeId),
            onClick: () => { state.activeId = doc.id; state.tab = "summary"; state.noteQuery = ""; renderAll(); },
          },
            h("span", { class: "doc-name", text: doc.filename }),
            h("span", { class: "doc-sub" },
              h("span", { text: `${doc.page_count} ${doc.page_count === 1 ? "page" : "pages"}` }),
              h("span", { text: formatDate(doc.created_at) }),
            ),
          ),
        ),
      ),
    );
    let message = "";
    if (!state.docs.length) message = "No documents yet. Upload your first PDF.";
    else if (!docs.length) message = "No documents match your search.";
    els.docEmpty.textContent = message;
    els.docEmpty.hidden = !message;
  }

  function notesToMarkdown(doc) {
    return doc.notes.map((s) => `## ${s.heading}\n${s.points.map((p) => `- ${p}`).join("\n")}`).join("\n\n");
  }

  function textForTab(doc, tab) {
    if (tab === "notes") return notesToMarkdown(doc);
    if (tab === "terms") return doc.key_terms.join(", ");
    return doc.summary;
  }

  function renderPanel(doc) {
    if (state.tab === "summary") {
      const paragraphs = doc.summary.split(/\n{2,}/).filter(Boolean);
      els.panel.replaceChildren(...paragraphs.map((p) => h("p", { class: "reading", text: p })));
      return;
    }

    if (state.tab === "notes") {
      const q = state.noteQuery.trim().toLowerCase();
      const sections = doc.notes
        .map((section) => {
          const headingHit = section.heading.toLowerCase().includes(q);
          const points = !q || headingHit ? section.points : section.points.filter((p) => p.toLowerCase().includes(q));
          return { heading: section.heading, points };
        })
        .filter((section) => section.points.length);
      if (!doc.notes.length) {
        els.panel.replaceChildren(h("p", { class: "empty", text: "This document is too short to split into notes. The summary has everything." }));
      } else if (!sections.length) {
        els.panel.replaceChildren(h("p", { class: "empty", text: `No notes match "${state.noteQuery.trim()}".` }));
      } else {
        els.panel.replaceChildren(
          ...sections.map((section) =>
            h("section", { class: "note" },
              h("h3", {}, highlight(section.heading, state.noteQuery)),
              h("ul", {}, ...section.points.map((point) => h("li", {}, highlight(point, state.noteQuery)))),
            ),
          ),
        );
      }
      return;
    }

    if (!doc.key_terms.length) {
      els.panel.replaceChildren(h("p", { class: "empty", text: "No key terms were found." }));
      return;
    }
    els.panel.replaceChildren(
      h("p", { class: "terms-help", text: "Select a term to find it in your notes." }),
      h("div", { class: "terms" },
        ...doc.key_terms.map((term) =>
          h("button", {
            class: "term", type: "button", text: term,
            onClick: () => { state.tab = "notes"; state.noteQuery = term; els.noteFilter.value = term; renderResult(); },
          }),
        ),
      ),
    );
  }

  function renderResult() {
    const doc = activeDoc();
    els.result.hidden = !doc;
    els.placeholder.hidden = Boolean(doc) || !els.processing.hidden;
    if (!doc) return;

    els.resultTitle.textContent = doc.filename;
    els.resultMeta.replaceChildren(
      h("span", { class: "tag", text: `${doc.page_count} ${doc.page_count === 1 ? "page" : "pages"}` }),
      h("span", { class: "tag", text: `${doc.word_count.toLocaleString()} words` }),
      h("span", { class: `tag${isAI(doc) ? " tag-ai" : ""}`, text: isAI(doc) ? "AI summary" : "Basic summary" }),
      h("span", { class: "tag", text: formatDate(doc.created_at) }),
    );
    els.tabs.forEach((tab) => tab.setAttribute("aria-selected", String(tab.dataset.tab === state.tab)));
    els.noteTools.hidden = state.tab !== "notes" || !doc.notes.length;
    els.copy.textContent = { summary: "Copy summary", notes: "Copy notes", terms: "Copy terms" }[state.tab];
    renderPanel(doc);
  }

  function renderAll() {
    renderHistory();
    renderResult();
  }

  /* ---------- Actions ---------- */

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = h("textarea", { "aria-hidden": "true" });
      area.value = text;
      document.body.append(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
  }

  async function copyActive() {
    const doc = activeDoc();
    if (!doc) return;
    await copyText(textForTab(doc, state.tab));
    toast("Copied to clipboard.");
  }

  function downloadActive() {
    const doc = activeDoc();
    if (!doc) return;
    const markdown = [
      `# ${doc.filename}`,
      `## Summary\n\n${doc.summary}`,
      doc.notes.length ? `## Notes\n\n${notesToMarkdown(doc).replace(/^## /gm, "### ")}` : "",
      doc.key_terms.length ? `## Key terms\n\n${doc.key_terms.join(", ")}` : "",
    ].filter(Boolean).join("\n\n") + "\n";
    const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown" }));
    const link = h("a", { href: url, download: `${doc.filename.replace(/\.pdf$/i, "") || "document"}-notes.md` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function deleteActive() {
    const doc = activeDoc();
    if (!doc || !window.confirm(`Delete "${doc.filename}" and its notes?`)) return;
    try {
      await api(`/documents/${doc.id}`, { method: "DELETE" });
      state.docs = state.docs.filter((d) => d.id !== doc.id);
      state.activeId = state.docs.length ? state.docs[0].id : null;
      renderAll();
      toast("Document deleted.");
    } catch (error) {
      toast(error.message, "error");
    }
  }

  function setBusy(busy, name = "") {
    els.processing.hidden = !busy;
    els.dropzone.classList.toggle("is-busy", busy);
    if (busy) els.processingText.textContent = `Reading ${name} and writing notes…`;
    renderResult();
  }

  async function handleFile(file) {
    if (!file) return;
    const maxMb = state.config.max_upload_mb;
    if (!(file.type === "application/pdf" || /\.pdf$/i.test(file.name))) {
      toast("Choose a PDF file.", "error");
      return;
    }
    if (file.size > maxMb * 1024 * 1024) {
      toast(`That file is over ${maxMb} MB.`, "error");
      return;
    }
    setBusy(true, file.name);
    try {
      const form = new FormData();
      form.append("file", file);
      const doc = await api("/documents/upload", { method: "POST", form });
      state.docs.unshift(doc);
      state.activeId = doc.id;
      state.tab = "summary";
      state.noteQuery = "";
      els.noteFilter.value = "";
      toast("Summary ready.");
    } catch (error) {
      toast(error.message, "error");
    } finally {
      els.fileInput.value = "";
      setBusy(false);
      renderAll();
    }
  }

  /* ---------- Wiring ---------- */

  function bindEvents() {
    els.modeLogin.addEventListener("click", () => setMode("login"));
    els.modeSignup.addEventListener("click", () => setMode("signup"));
    els.authForm.addEventListener("submit", submitAuth);
    els.logout.addEventListener("click", logout);

    els.docSearch.addEventListener("input", () => { state.query = els.docSearch.value; renderHistory(); });
    els.chips.forEach((chip) =>
      chip.addEventListener("click", () => {
        state.engine = chip.dataset.engine;
        els.chips.forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
        renderHistory();
      }),
    );

    els.tabs.forEach((tab) =>
      tab.addEventListener("click", () => { state.tab = tab.dataset.tab; renderResult(); }),
    );
    els.noteFilter.addEventListener("input", () => { state.noteQuery = els.noteFilter.value; renderResult(); });

    els.copy.addEventListener("click", copyActive);
    els.download.addEventListener("click", downloadActive);
    els.remove.addEventListener("click", deleteActive);

    els.fileInput.addEventListener("change", () => handleFile(els.fileInput.files[0]));
    ["dragenter", "dragover"].forEach((type) =>
      els.dropzone.addEventListener(type, (event) => { event.preventDefault(); els.dropzone.classList.add("is-over"); }),
    );
    ["dragleave", "drop"].forEach((type) =>
      els.dropzone.addEventListener(type, (event) => { event.preventDefault(); els.dropzone.classList.remove("is-over"); }),
    );
    els.dropzone.addEventListener("drop", (event) => handleFile(event.dataTransfer.files[0]));
  }

  async function loadConfig() {
    try {
      const response = await fetch(`${API}/config`);
      if (response.ok) state.config = await response.json();
    } catch { /* keep defaults */ }
    els.maxMb.textContent = state.config.max_upload_mb;
    if (!state.config.ai_enabled) {
      els.banner.textContent = "Basic mode: summaries pick the most important sentences from your document.";
      els.banner.hidden = false;
    }
  }

  async function init() {
    bindEvents();
    setMode("login");
    await loadConfig();
    if (state.token) {
      try {
        await enterApp();
      } catch {
        logout();
      }
    }
  }

  init();
})();
