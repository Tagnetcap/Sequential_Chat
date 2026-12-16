/**
 * Application controller for the Workflow Studio workspace.
 */

import { apiGet, apiPost, openRunEvents } from "./api.js";
import {
  describeRunStatus,
  renderHistoryList,
  renderReportViewer,
  renderStages,
  renderTickerChips,
  updateElapsedTick,
} from "./components.js";
import {
  announceStatus,
  clearElement,
  copyTextWithFeedback,
  createElement,
  createStatusLabel,
  formatShortTimestamp,
} from "./dom.js";

const TICKER_RE = /^[A-Z0-9][A-Z0-9.\-]{0,14}$/;
const NARROW_MEDIA_QUERY = "(max-width: 899px)";

function safeParseJson(raw) {
  if (typeof raw !== "string" || !raw) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function initStudio() {
  const els = {
    shell: document.getElementById("studio-shell"),
    historyToggleBtn: document.getElementById("history-toggle-btn"),
    sidebarDrawer: document.getElementById("sidebar-drawer"),
    newRunBtn: document.getElementById("new-run-btn"),
    settingsStatus: document.getElementById("settings-status"),
    historyEmpty: document.getElementById("history-empty"),
    historyList: document.getElementById("history-list"),
    openSettingsBtn: document.getElementById("open-settings-btn"),
    setupToggleBtn: document.getElementById("setup-toggle-btn"),
    setupBody: document.getElementById("setup-body"),
    runForm: document.getElementById("run-form"),
    tickerChips: document.getElementById("ticker-chips"),
    tickerInput: document.getElementById("ticker-input"),
    tickersError: document.getElementById("tickers-error"),
    timeframeInput: document.getElementById("timeframe-input"),
    timeframeError: document.getElementById("timeframe-error"),
    instructionsInput: document.getElementById("instructions-input"),
    instructionsCount: document.getElementById("instructions-count"),
    instructionsError: document.getElementById("instructions-error"),
    hitlToggle: document.getElementById("hitl-toggle"),
    runSubmitBtn: document.getElementById("run-submit-btn"),
    runDisabledReason: document.getElementById("run-disabled-reason"),
    promptsDisclosure: document.getElementById("prompts-disclosure"),
    promptStage1: document.getElementById("prompt-stage1"),
    promptStage2: document.getElementById("prompt-stage2"),
    promptStage3: document.getElementById("prompt-stage3"),
    promptsError: document.getElementById("prompts-error"),
    resetPromptsBtn: document.getElementById("reset-prompts-btn"),
    missingKeyBanner: document.getElementById("missing-key-banner"),
    connectionBanner: document.getElementById("connection-banner"),
    reconnectBtn: document.getElementById("reconnect-btn"),
    welcomeCard: document.getElementById("welcome-card"),
    runView: document.getElementById("run-view"),
    runTitle: document.getElementById("run-title"),
    runMeta: document.getElementById("run-meta"),
    runStatusPill: document.getElementById("run-status-pill"),
    stagesContainer: document.getElementById("stages-container"),
    reportBadge: document.getElementById("report-badge"),
    reportExpandBtn: document.getElementById("report-expand-btn"),
    copyReportBtn: document.getElementById("copy-report-btn"),
    downloadReportBtn: document.getElementById("download-report-btn"),
    tabPreview: document.getElementById("tab-preview"),
    tabMarkdown: document.getElementById("tab-markdown"),
    panelPreview: document.getElementById("panel-preview"),
    panelMarkdown: document.getElementById("panel-markdown"),
    reportEmpty: document.getElementById("report-empty"),
    reportPreviewContent: document.getElementById("report-preview-content"),
    reportMarkdownRaw: document.getElementById("report-markdown-raw"),
    settingsDialog: document.getElementById("settings-dialog"),
    modalModelName: document.getElementById("modal-model-name"),
    modalKeyStatus: document.getElementById("modal-key-status"),
    themeToggleBtn: document.getElementById("theme-toggle-btn"),
    themeSystemLabel: document.getElementById("theme-system-label"),
    themeRadios: document.querySelectorAll('input[name="theme-preference"]'),
    colorSchemeMeta: document.querySelector('meta[name="color-scheme"]'),
  };

  const COLOR_SCHEME_KEY = "color-scheme";
  const darkMediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

  function getStoredTheme() {
    try {
      const value = window.localStorage.getItem(COLOR_SCHEME_KEY);
      return value === "light" || value === "dark" ? value : null;
    } catch {
      return null;
    }
  }

  function setStoredTheme(value) {
    try {
      if (value === "light" || value === "dark") {
        window.localStorage.setItem(COLOR_SCHEME_KEY, value);
      } else {
        window.localStorage.removeItem(COLOR_SCHEME_KEY);
      }
    } catch {
      // Ignore storage access errors while still applying in-page scheme.
    }
  }

  function getSystemTheme() {
    return darkMediaQuery.matches ? "dark" : "light";
  }

  function getEffectiveTheme(stored = getStoredTheme()) {
    return stored || getSystemTheme();
  }

  function syncThemeControls(stored = getStoredTheme()) {
    const sys = getSystemTheme();
    const effective = getEffectiveTheme(stored);
    if (els.colorSchemeMeta) {
      els.colorSchemeMeta.setAttribute("content", stored || "light dark");
    }
    if (els.themeToggleBtn) {
      const nextLabel = effective === "dark" ? "Light mode" : "Dark mode";
      els.themeToggleBtn.textContent = nextLabel;
      els.themeToggleBtn.setAttribute(
        "aria-label",
        effective === "dark" ? "Switch to light theme" : "Switch to dark theme",
      );
    }
    if (els.themeSystemLabel) {
      els.themeSystemLabel.textContent = `System (${sys})`;
    }
    const targetRadio = stored || "system";
    for (const radio of els.themeRadios) {
      radio.checked = radio.value === targetRadio;
    }
  }

  function applyThemePreference(pref) {
    const value = pref === "light" || pref === "dark" ? pref : null;
    setStoredTheme(value);
    syncThemeControls(value);
  }

  function toggleRenderedTheme() {
    const currentEffective = getEffectiveTheme();
    const target = currentEffective === "dark" ? "light" : "dark";
    // Revert to "light dark" (unset override) when toggling back to the OS preference.
    if (target === getSystemTheme()) {
      applyThemePreference(null);
    } else {
      applyThemePreference(target);
    }
  }

  const state = {
    settings: { model: "", key_configured: false },
    defaultPrompts: { stage1: "", stage2: "", stage3: "" },
    tickers: [],
    runs: [],
    activeRun: null,
    lastEventId: 0,
    eventSource: null,
    expandedDisclosures: new Set(),
    elapsedTimer: null,
    submitting: false,
    hitl: {
      revision: 0,
      canRevise: true,
      feedbackText: "",
      errorMessage: "",
      submitting: false,
    },
  };

  function isActiveRunStatus(status) {
    return status === "running" || status === "waiting_input";
  }

  function hasAnyActiveRun() {
    if (state.activeRun && isActiveRunStatus(state.activeRun.status)) {
      return true;
    }
    return state.runs.some((item) => isActiveRunStatus(item.status));
  }

  function syncFieldError(fieldEl, errorEl, message) {
    if (!fieldEl || !errorEl) {
      return;
    }
    const errorId = errorEl.id;
    const existingIds = (fieldEl.getAttribute("aria-describedby") || "")
      .split(/\s+/)
      .filter((id) => id && id !== errorId);

    if (message) {
      errorEl.textContent = message;
      errorEl.hidden = false;
      fieldEl.setAttribute("aria-invalid", "true");
      existingIds.push(errorId);
    } else {
      errorEl.textContent = "";
      errorEl.hidden = true;
      fieldEl.setAttribute("aria-invalid", "false");
    }

    if (existingIds.length > 0) {
      fieldEl.setAttribute("aria-describedby", existingIds.join(" "));
    } else {
      fieldEl.removeAttribute("aria-describedby");
    }
  }

  function validateTickersField() {
    const draft = els.tickerInput.value.trim();
    const candidates = [...state.tickers];
    if (draft) {
      for (const token of draft.split(",")) {
        const cleaned = token.trim().toUpperCase();
        if (cleaned) {
          candidates.push(cleaned);
        }
      }
    }
    const unique = [];
    for (const symbol of candidates) {
      if (!TICKER_RE.test(symbol)) {
        syncFieldError(
          els.tickerInput,
          els.tickersError,
          `Invalid ticker "${symbol}". Use letters, digits, dots, or hyphens.`,
        );
        return false;
      }
      if (!unique.includes(symbol)) {
        unique.push(symbol);
      }
    }
    if (unique.length < 1 || unique.length > 5) {
      syncFieldError(els.tickerInput, els.tickersError, "Enter 1 to 5 tickers.");
      return false;
    }
    syncFieldError(els.tickerInput, els.tickersError, "");
    return true;
  }

  function validateTimeframeField() {
    const raw = els.timeframeInput.value.trim();
    const num = Number(raw);
    if (!raw || !Number.isInteger(num) || num < 1 || num > 365) {
      syncFieldError(
        els.timeframeInput,
        els.timeframeError,
        "Enter a whole number between 1 and 365.",
      );
      return false;
    }
    syncFieldError(els.timeframeInput, els.timeframeError, "");
    return true;
  }

  function validateInstructionsField() {
    const text = els.instructionsInput.value.trim();
    if (text.length > 500) {
      syncFieldError(
        els.instructionsInput,
        els.instructionsError,
        "Instructions must be 500 characters or fewer.",
      );
      return false;
    }
    syncFieldError(els.instructionsInput, els.instructionsError, "");
    return true;
  }

  function validatePromptsFields() {
    const fields = [els.promptStage1, els.promptStage2, els.promptStage3];
    for (const field of fields) {
      const len = field.value.trim().length;
      if (len < 1 || len > 4000) {
        syncFieldError(
          field,
          els.promptsError,
          "Each stage prompt must be between 1 and 4000 characters.",
        );
        return false;
      }
      syncFieldError(field, els.promptsError, "");
    }
    return true;
  }

  function commitTickerDraft() {
    const raw = els.tickerInput.value;
    if (!raw.trim()) {
      return true;
    }
    const tokens = raw
      .split(",")
      .map((part) => part.trim().toUpperCase())
      .filter(Boolean);

    for (const symbol of tokens) {
      if (!TICKER_RE.test(symbol)) {
        syncFieldError(
          els.tickerInput,
          els.tickersError,
          `Invalid ticker "${symbol}". Use letters, digits, dots, or hyphens.`,
        );
        return false;
      }
      if (!state.tickers.includes(symbol)) {
        if (state.tickers.length >= 5) {
          syncFieldError(els.tickerInput, els.tickersError, "Maximum of 5 tickers allowed.");
          return false;
        }
        state.tickers.push(symbol);
      }
    }

    els.tickerInput.value = "";
    renderTickerChips(els.tickerChips, state.tickers, removeTicker);
    syncFieldError(els.tickerInput, els.tickersError, "");
    return true;
  }

  function removeTicker(symbol) {
    state.tickers = state.tickers.filter((item) => item !== symbol);
    renderTickerChips(els.tickerChips, state.tickers, removeTicker);
    validateTickersField();
  }

  function updateInstructionsCounter() {
    els.instructionsCount.textContent = `${els.instructionsInput.value.length} / 500`;
  }

  function updateRunControls() {
    const active = hasAnyActiveRun();
    const missingKey = !state.settings.key_configured;
    els.runSubmitBtn.disabled = state.submitting || active || missingKey;

    if (active) {
      els.runDisabledReason.textContent = "Wait for the active run to finish before starting another.";
      els.runDisabledReason.hidden = false;
    } else if (missingKey) {
      els.runDisabledReason.textContent = "Add a model API key to .env and restart to run.";
      els.runDisabledReason.hidden = false;
    } else {
      els.runDisabledReason.textContent = "";
      els.runDisabledReason.hidden = true;
    }
  }

  function setNarrowLayoutDefaults() {
    const isNarrow = window.matchMedia(NARROW_MEDIA_QUERY).matches;
    if (!isNarrow) {
      els.sidebarDrawer.removeAttribute("data-collapsed");
      els.setupBody.removeAttribute("data-collapsed");
      els.historyToggleBtn.setAttribute("aria-expanded", "true");
      els.setupToggleBtn.setAttribute("aria-expanded", "true");
    } else {
      if (!els.sidebarDrawer.hasAttribute("data-collapsed")) {
        els.sidebarDrawer.setAttribute("data-collapsed", "true");
        els.historyToggleBtn.setAttribute("aria-expanded", "false");
      }
      if (!els.setupBody.hasAttribute("data-collapsed")) {
        els.setupBody.setAttribute("data-collapsed", "false");
        els.setupToggleBtn.setAttribute("aria-expanded", "true");
      }
    }
  }

  function setSetupCollapsed(collapsed) {
    if (!window.matchMedia(NARROW_MEDIA_QUERY).matches) {
      return;
    }
    els.setupBody.setAttribute("data-collapsed", collapsed ? "true" : "false");
    els.setupToggleBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    els.setupToggleBtn.textContent = collapsed ? "Show setup" : "Hide setup";
  }

  function renderSettingsStatus() {
    clearElement(els.settingsStatus);
    const badge = createStatusLabel(
      state.settings.key_configured ? "completed" : "warning",
      state.settings.key_configured
        ? `Ready (${state.settings.model})`
        : `Missing API key (${state.settings.model})`,
    );
    els.settingsStatus.appendChild(badge);
    els.missingKeyBanner.hidden = state.settings.key_configured;

    els.modalModelName.textContent = state.settings.model || "Unavailable";
    els.modalKeyStatus.textContent = state.settings.key_configured
      ? "Configured (key kept on server)"
      : "Missing (add LLM_API_KEY to .env and restart)";
    updateRunControls();
  }

  function renderHistory() {
    renderHistoryList(
      els.historyList,
      els.historyEmpty,
      state.runs,
      state.activeRun ? state.activeRun.id : null,
      (runId) => {
        void loadRun(runId);
        if (window.matchMedia(NARROW_MEDIA_QUERY).matches) {
          els.sidebarDrawer.setAttribute("data-collapsed", "true");
          els.historyToggleBtn.setAttribute("aria-expanded", "false");
        }
      },
    );
    updateRunControls();
  }

  function renderActiveWorkspace() {
    const run = state.activeRun;
    const showWelcome = !run;
    els.welcomeCard.hidden = !showWelcome;
    els.runView.hidden = showWelcome;

    if (!run) {
      renderReportViewer(
        {
          badgeEl: els.reportBadge,
          emptyEl: els.reportEmpty,
          previewEl: els.reportPreviewContent,
          rawEl: els.reportMarkdownRaw,
          copyBtn: els.copyReportBtn,
          downloadBtn: els.downloadReportBtn,
        },
        null,
      );
      updateRunControls();
      return;
    }

    els.runTitle.textContent = run.title;
    els.runMeta.textContent = `Started ${formatShortTimestamp(run.created_at)}`;
    const nextStatusPill = createStatusLabel(run.status, describeRunStatus(run));
    nextStatusPill.id = "run-status-pill";
    els.runStatusPill.replaceWith(nextStatusPill);
    els.runStatusPill = nextStatusPill;

    renderStages(els.stagesContainer, run, {
      expandedDisclosures: state.expandedDisclosures,
      hitlState: state.hitl,
      onFeedbackInput: (value) => {
        state.hitl.feedbackText = value;
        state.hitl.errorMessage = "";
      },
      onSendFeedback: () => {
        void submitStage3Feedback("revise");
      },
      onApprove: () => {
        void submitStage3Feedback("approve");
      },
      onRetry: (failedRun) => {
        void retryRun(failedRun);
      },
    });

    renderReportViewer(
      {
        badgeEl: els.reportBadge,
        emptyEl: els.reportEmpty,
        previewEl: els.reportPreviewContent,
        rawEl: els.reportMarkdownRaw,
        copyBtn: els.copyReportBtn,
        downloadBtn: els.downloadReportBtn,
      },
      run,
    );
    updateRunControls();
  }

  function stopElapsedTimer() {
    if (state.elapsedTimer !== null) {
      window.clearInterval(state.elapsedTimer);
      state.elapsedTimer = null;
    }
  }

  function syncElapsedTimer() {
    if (state.activeRun && isActiveRunStatus(state.activeRun.status)) {
      if (state.elapsedTimer === null) {
        state.elapsedTimer = window.setInterval(() => {
          updateElapsedTick(els.stagesContainer);
        }, 1000);
      }
    } else {
      stopElapsedTimer();
    }
  }

  function closeEventStream() {
    if (state.eventSource) {
      state.eventSource.close();
      state.eventSource = null;
    }
  }

  function populateFormFromInputs(inputs, hitlEnabled = null) {
    state.tickers = Array.isArray(inputs.tickers) ? [...inputs.tickers] : [];
    els.tickerInput.value = "";
    renderTickerChips(els.tickerChips, state.tickers, removeTicker);
    syncFieldError(els.tickerInput, els.tickersError, "");

    els.timeframeInput.value = String(inputs.timeframe_days || 30);
    syncFieldError(els.timeframeInput, els.timeframeError, "");

    els.instructionsInput.value = inputs.instructions || "";
    updateInstructionsCounter();
    syncFieldError(els.instructionsInput, els.instructionsError, "");

    if (hitlEnabled !== null) {
      els.hitlToggle.checked = Boolean(hitlEnabled);
    }

    if (inputs.prompts) {
      els.promptStage1.value = inputs.prompts.stage1 || state.defaultPrompts.stage1;
      els.promptStage2.value = inputs.prompts.stage2 || state.defaultPrompts.stage2;
      els.promptStage3.value = inputs.prompts.stage3 || state.defaultPrompts.stage3;
    }
    syncFieldError(els.promptStage1, els.promptsError, "");
  }

  function setActiveRunHash(runId) {
    const targetHash = runId ? `#run=${encodeURIComponent(runId)}` : "";
    if (window.location.hash !== targetHash) {
      window.history.replaceState(null, "", targetHash || window.location.pathname);
    }
  }

  function getRunIdFromHash() {
    const hash = window.location.hash || "";
    if (!hash.startsWith("#run=")) {
      return null;
    }
    try {
      return decodeURIComponent(hash.slice(5)) || null;
    } catch {
      return null;
    }
  }

  async function refreshHistory() {
    try {
      const data = await apiGet("/api/runs?limit=50&offset=0");
      state.runs = data.items || [];
      renderHistory();
    } catch {
      // Keep current history list if refresh fails transiently.
    }
  }

  function connectStream(runId, afterId) {
    closeEventStream();
    els.connectionBanner.hidden = true;
    const source = openRunEvents(runId, afterId);
    state.eventSource = source;

    const handleEventId = (ev) => {
      const parsedId = Number(ev.lastEventId);
      if (Number.isFinite(parsedId) && parsedId > state.lastEventId) {
        state.lastEventId = parsedId;
      }
    };

    source.addEventListener("stage_status", (ev) => {
      handleEventId(ev);
      if (!state.activeRun || state.activeRun.id !== runId) {
        return;
      }
      const payload = safeParseJson(ev.data);
      if (!payload) {
        return;
      }
      const stage = state.activeRun.stages.find((s) => s.stage_number === payload.stage_number);
      if (stage) {
        stage.status = payload.status;
        if (payload.status === "running" && !stage.started_at) {
          stage.started_at = new Date().toISOString();
        }
        if (payload.status === "completed" || payload.status === "failed") {
          stage.ended_at = new Date().toISOString();
        }
        announceStatus(`Stage ${stage.stage_number} ${stage.stage_name}: ${payload.status}`);
      }
      if (payload.status === "waiting_input") {
        state.activeRun.status = "waiting_input";
      } else if (payload.status === "running" && state.activeRun.status === "waiting_input") {
        state.activeRun.status = "running";
      }
      renderActiveWorkspace();
      syncElapsedTimer();
    });

    source.addEventListener("message", (ev) => {
      handleEventId(ev);
      if (!state.activeRun || state.activeRun.id !== runId) {
        return;
      }
      const payload = safeParseJson(ev.data);
      if (!payload) {
        return;
      }
      const stage = state.activeRun.stages.find((s) => s.stage_number === payload.stage_number);
      if (stage && !stage.messages.some((m) => m.seq === payload.seq)) {
        stage.messages.push({
          seq: payload.seq,
          sender: payload.sender,
          content: payload.content,
          created_at: payload.created_at,
        });
        renderActiveWorkspace();
      }
    });

    source.addEventListener("summary", (ev) => {
      handleEventId(ev);
      if (!state.activeRun || state.activeRun.id !== runId) {
        return;
      }
      const payload = safeParseJson(ev.data);
      if (!payload) {
        return;
      }
      const stage = state.activeRun.stages.find((s) => s.stage_number === payload.stage_number);
      if (stage) {
        stage.carryover_summary = payload.carryover_summary;
        renderActiveWorkspace();
      }
    });

    source.addEventListener("waiting_input", (ev) => {
      handleEventId(ev);
      if (!state.activeRun || state.activeRun.id !== runId) {
        return;
      }
      const payload = safeParseJson(ev.data);
      if (!payload) {
        return;
      }
      state.activeRun.status = "waiting_input";
      state.activeRun.revisions_used = payload.revision;
      state.activeRun.final_report_md = payload.draft_md;
      const stage3 = state.activeRun.stages.find((s) => s.stage_number === 3);
      if (stage3) {
        stage3.status = "waiting_input";
      }
      state.hitl = {
        revision: Number(payload.revision || 0),
        canRevise: Boolean(payload.can_revise),
        feedbackText: "",
        errorMessage: "",
        submitting: false,
      };
      announceStatus("Stage 3 is waiting for your review.");
      renderActiveWorkspace();
      syncElapsedTimer();
    });

    source.addEventListener("run_completed", (ev) => {
      handleEventId(ev);
      closeEventStream();
      els.connectionBanner.hidden = true;
      if (state.activeRun && state.activeRun.id === runId) {
        const payload = safeParseJson(ev.data);
        if (!payload) {
          return;
        }
        state.activeRun.status = "completed";
        state.activeRun.final_report_md = payload.final_report_md;
        announceStatus("Workflow completed. Report is ready.");
        renderActiveWorkspace();
        syncElapsedTimer();
      }
      void refreshHistory();
    });

    source.addEventListener("run_failed", (ev) => {
      handleEventId(ev);
      closeEventStream();
      els.connectionBanner.hidden = true;
      if (state.activeRun && state.activeRun.id === runId) {
        const payload = safeParseJson(ev.data);
        if (!payload) {
          return;
        }
        state.activeRun.status = "failed";
        state.activeRun.error_code = payload.code;
        const stage = state.activeRun.stages.find((s) => s.stage_number === payload.stage_number);
        if (stage) {
          stage.status = "failed";
          stage.error_code = payload.code;
          stage.error_message = payload.message;
        }
        announceStatus(`Workflow failed at stage ${payload.stage_number}.`);
        renderActiveWorkspace();
        syncElapsedTimer();
      }
      void refreshHistory();
    });

    source.onerror = () => {
      if (state.activeRun && state.activeRun.id === runId && isActiveRunStatus(state.activeRun.status)) {
        closeEventStream();
        els.connectionBanner.hidden = false;
        announceStatus("Connection to the local app was lost.");
      } else {
        closeEventStream();
      }
    };
  }

  async function loadRun(runId) {
    closeEventStream();
    els.connectionBanner.hidden = true;
    try {
      const run = await apiGet(`/api/runs/${encodeURIComponent(runId)}`);
      state.activeRun = run;
      state.lastEventId = run.last_event_id || 0;
      if (run.status === "waiting_input") {
        const used = Number(run.revisions_used || 0);
        state.hitl = {
          revision: used,
          canRevise: used < 3,
          feedbackText: "",
          errorMessage: "",
          submitting: false,
        };
      } else {
        state.hitl.submitting = false;
        state.hitl.errorMessage = "";
      }
      setActiveRunHash(run.id);
      populateFormFromInputs(run.inputs || {}, run.hitl_enabled);
      renderHistory();
      renderActiveWorkspace();
      syncElapsedTimer();
      if (isActiveRunStatus(run.status)) {
        connectStream(run.id, state.lastEventId);
      }
    } catch (err) {
      announceStatus(err.message || "Unable to load saved run.");
    }
  }

  async function launchRun(payload) {
    state.submitting = true;
    updateRunControls();
    try {
      const created = await apiPost("/api/runs", payload);
      setSetupCollapsed(true);
      await refreshHistory();
      await loadRun(created.id);
      announceStatus("Workflow running.");
    } catch (err) {
      const code = err.error?.code;
      if (code === "missing_key") {
        state.settings.key_configured = false;
        renderSettingsStatus();
      } else if (code === "run_active") {
        await refreshHistory();
        updateRunControls();
      } else if (code === "validation_error") {
        syncFieldError(els.tickerInput, els.tickersError, err.message);
        els.tickerInput.focus();
      }
      announceStatus(err.message || "Unable to start workflow.");
    } finally {
      state.submitting = false;
      updateRunControls();
    }
  }

  async function submitStage3Feedback(action) {
    if (!state.activeRun || state.hitl.submitting) {
      return;
    }
    const text = state.hitl.feedbackText.trim();
    if (action === "revise") {
      if (!text || text.length > 1000) {
        state.hitl.errorMessage = "Enter 1 to 1000 characters of feedback.";
        renderActiveWorkspace();
        const inputEl = document.getElementById("hitl-feedback-input");
        if (inputEl) {
          inputEl.focus();
        }
        return;
      }
    }

    state.hitl.submitting = true;
    state.hitl.errorMessage = "";
    renderActiveWorkspace();

    try {
      await apiPost(`/api/runs/${encodeURIComponent(state.activeRun.id)}/feedback`, {
        action,
        text: action === "revise" ? text : "",
        revision: state.hitl.revision,
      });
      state.hitl.feedbackText = "";
      announceStatus(
        action === "approve"
          ? "Draft approved. Finalizing report."
          : "Feedback sent. Writer is revising the draft.",
      );
    } catch (err) {
      state.hitl.submitting = false;
      const code = err.error?.code;
      if (code === "not_waiting") {
        await loadRun(state.activeRun.id);
        announceStatus(err.message || "Run state updated.");
        return;
      }
      state.hitl.errorMessage = err.message || "Unable to submit feedback.";
      renderActiveWorkspace();
      announceStatus(state.hitl.errorMessage);
    }
  }

  async function retryRun(failedRun) {
    const inputs = failedRun.inputs || {};
    populateFormFromInputs(inputs, failedRun.hitl_enabled);
    await launchRun({
      tickers: inputs.tickers || [],
      timeframe_days: inputs.timeframe_days || 30,
      instructions: inputs.instructions || "",
      hitl_enabled: Boolean(failedRun.hitl_enabled),
      prompts: inputs.prompts || null,
    });
  }

  function resetPromptsToDefault() {
    els.promptStage1.value = state.defaultPrompts.stage1;
    els.promptStage2.value = state.defaultPrompts.stage2;
    els.promptStage3.value = state.defaultPrompts.stage3;
    syncFieldError(els.promptStage1, els.promptsError, "");
    announceStatus("Stage prompts reset to default.");
  }

  function selectReportTab(targetTab) {
    const isPreview = targetTab === els.tabPreview;
    els.tabPreview.setAttribute("aria-selected", isPreview ? "true" : "false");
    els.tabMarkdown.setAttribute("aria-selected", isPreview ? "false" : "true");
    els.panelPreview.hidden = !isPreview;
    els.panelMarkdown.hidden = isPreview;
    if (isPreview) {
      els.panelPreview.setAttribute("tabindex", "0");
      els.panelMarkdown.removeAttribute("tabindex");
    } else {
      els.panelMarkdown.setAttribute("tabindex", "0");
      els.panelPreview.removeAttribute("tabindex");
    }
  }

  function downloadActiveReport() {
    if (!state.activeRun || !state.activeRun.final_report_md) {
      return;
    }
    const tickers = state.activeRun.inputs?.tickers?.join("-") || "report";
    const filename = `${tickers.toLowerCase()}-report.md`;
    const blob = new Blob([state.activeRun.final_report_md], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = createElement("a", {
      attrs: { href: url, download: filename },
    });
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function wireDialogBehavior() {
    const dialog = els.settingsDialog;
    els.openSettingsBtn.addEventListener("click", () => {
      dialog.showModal();
    });
    dialog.addEventListener("close", () => {
      dialog.returnValue = "";
    });

    if (!("closedBy" in HTMLDialogElement.prototype)) {
      const outside = (event) => {
        const rect = dialog.getBoundingClientRect();
        return (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        );
      };
      let pressedOutside = false;
      dialog.addEventListener("pointerdown", (event) => {
        pressedOutside = outside(event);
      });
      dialog.addEventListener("pointerup", (event) => {
        if (pressedOutside && outside(event)) {
          dialog.close();
        }
      });
    }
  }

  function bindEvents() {
    els.tickerInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === ",") {
        event.preventDefault();
        commitTickerDraft();
      } else if (
        event.key === "Backspace" &&
        !els.tickerInput.value &&
        state.tickers.length > 0
      ) {
        removeTicker(state.tickers[state.tickers.length - 1]);
      }
    });

    els.tickerInput.addEventListener("blur", () => {
      commitTickerDraft();
      validateTickersField();
    });
    els.tickerInput.addEventListener("input", () => {
      if (els.tickerInput.getAttribute("aria-invalid") === "true") {
        validateTickersField();
      }
    });

    els.timeframeInput.addEventListener("blur", validateTimeframeField);
    els.timeframeInput.addEventListener("input", () => {
      if (els.timeframeInput.getAttribute("aria-invalid") === "true") {
        validateTimeframeField();
      }
    });

    els.instructionsInput.addEventListener("input", () => {
      updateInstructionsCounter();
      if (els.instructionsInput.getAttribute("aria-invalid") === "true") {
        validateInstructionsField();
      }
    });
    els.instructionsInput.addEventListener("blur", validateInstructionsField);

    for (const promptEl of [els.promptStage1, els.promptStage2, els.promptStage3]) {
      promptEl.addEventListener("blur", validatePromptsFields);
      promptEl.addEventListener("input", () => {
        if (promptEl.getAttribute("aria-invalid") === "true") {
          validatePromptsFields();
        }
      });
    }

    els.resetPromptsBtn.addEventListener("click", resetPromptsToDefault);

    els.runForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const tickersCommitted = commitTickerDraft();
      const tickersValid = tickersCommitted && validateTickersField();
      const timeframeValid = validateTimeframeField();
      const instructionsValid = validateInstructionsField();
      const promptsValid = validatePromptsFields();

      if (!tickersValid) {
        els.tickerInput.focus();
        return;
      }
      if (!timeframeValid) {
        els.timeframeInput.focus();
        return;
      }
      if (!instructionsValid) {
        els.instructionsInput.focus();
        return;
      }
      if (!promptsValid) {
        els.promptsDisclosure.open = true;
        els.promptStage1.focus();
        return;
      }

      const customPrompts = {
        stage1: els.promptStage1.value.trim(),
        stage2: els.promptStage2.value.trim(),
        stage3: els.promptStage3.value.trim(),
      };
      const promptsUnchanged =
        customPrompts.stage1 === state.defaultPrompts.stage1 &&
        customPrompts.stage2 === state.defaultPrompts.stage2 &&
        customPrompts.stage3 === state.defaultPrompts.stage3;

      void launchRun({
        tickers: [...state.tickers],
        timeframe_days: Number(els.timeframeInput.value.trim()),
        instructions: els.instructionsInput.value.trim(),
        hitl_enabled: Boolean(els.hitlToggle.checked),
        prompts: promptsUnchanged ? null : customPrompts,
      });
    });

    els.newRunBtn.addEventListener("click", () => {
      closeEventStream();
      stopElapsedTimer();
      state.activeRun = null;
      state.lastEventId = 0;
      els.connectionBanner.hidden = true;
      setActiveRunHash(null);
      populateFormFromInputs(
        {
          tickers: [],
          timeframe_days: 30,
          instructions: "",
          prompts: state.defaultPrompts,
        },
        true,
      );
      setSetupCollapsed(false);
      renderHistory();
      renderActiveWorkspace();
      els.tickerInput.focus();
    });

    for (const presetBtn of document.querySelectorAll(".preset-btn")) {
      presetBtn.addEventListener("click", () => {
        const tickers = (presetBtn.getAttribute("data-tickers") || "")
          .split(",")
          .map((t) => t.trim().toUpperCase())
          .filter(Boolean);
        const timeframe = Number(presetBtn.getAttribute("data-timeframe") || "30");
        const instructions = presetBtn.getAttribute("data-instructions") || "";
        populateFormFromInputs(
          {
            tickers,
            timeframe_days: timeframe,
            instructions,
            prompts: state.defaultPrompts,
          },
          null,
        );
        els.tickerInput.focus();
      });
    }

    els.reconnectBtn.addEventListener("click", () => {
      if (state.activeRun) {
        void loadRun(state.activeRun.id);
      }
    });

    els.tabPreview.addEventListener("click", () => selectReportTab(els.tabPreview));
    els.tabMarkdown.addEventListener("click", () => selectReportTab(els.tabMarkdown));

    for (const tab of [els.tabPreview, els.tabMarkdown]) {
      tab.addEventListener("keydown", (event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
          event.preventDefault();
          const nextTab = tab === els.tabPreview ? els.tabMarkdown : els.tabPreview;
          selectReportTab(nextTab);
          nextTab.focus();
        }
      });
    }

    els.reportExpandBtn.addEventListener("click", () => {
      const expanded = els.shell.classList.toggle("report-expanded");
      els.reportExpandBtn.setAttribute("aria-pressed", expanded ? "true" : "false");
      els.reportExpandBtn.textContent = expanded ? "Restore width" : "Expand";
    });

    els.copyReportBtn.addEventListener("click", () => {
      void copyTextWithFeedback(
        els.copyReportBtn,
        () => state.activeRun?.final_report_md || "",
        els.copyReportBtn.closest(".copy-control"),
      );
    });
    els.downloadReportBtn.addEventListener("click", downloadActiveReport);

    els.historyToggleBtn.addEventListener("click", () => {
      const collapsed = els.sidebarDrawer.getAttribute("data-collapsed") === "true";
      els.sidebarDrawer.setAttribute("data-collapsed", collapsed ? "false" : "true");
      els.historyToggleBtn.setAttribute("aria-expanded", collapsed ? "true" : "false");
    });

    els.setupToggleBtn.addEventListener("click", () => {
      const collapsed = els.setupBody.getAttribute("data-collapsed") === "true";
      setSetupCollapsed(!collapsed);
    });

    window.addEventListener("resize", setNarrowLayoutDefaults);
    if (els.themeToggleBtn) {
      els.themeToggleBtn.addEventListener("click", toggleRenderedTheme);
    }
    for (const radio of els.themeRadios) {
      radio.addEventListener("change", () => {
        if (radio.checked) {
          applyThemePreference(radio.value);
        }
      });
    }
    darkMediaQuery.addEventListener("change", () => {
      syncThemeControls();
    });
    window.addEventListener("storage", (event) => {
      if (event.key === COLOR_SCHEME_KEY || event.key === null) {
        syncThemeControls();
      }
    });
    wireDialogBehavior();
  }

  async function bootstrap() {
    syncThemeControls();
    setNarrowLayoutDefaults();
    bindEvents();
    updateInstructionsCounter();

    try {
      const [settings, prompts, history] = await Promise.all([
        apiGet("/api/settings"),
        apiGet("/api/prompts"),
        apiGet("/api/runs?limit=50&offset=0"),
      ]);
      state.settings = settings;
      state.defaultPrompts = prompts;
      state.runs = history.items || [];

      renderSettingsStatus();
      resetPromptsToDefault();
      renderHistory();

      const hashRunId = getRunIdFromHash();
      const activeHistoryItem = state.runs.find((item) => isActiveRunStatus(item.status));
      const initialRunId = hashRunId || (activeHistoryItem ? activeHistoryItem.id : null);
      if (initialRunId) {
        await loadRun(initialRunId);
      } else {
        renderActiveWorkspace();
      }
    } catch (err) {
      clearElement(els.settingsStatus);
      els.settingsStatus.appendChild(
        createElement("p", {
          className: "field-error",
          text: err.message || "Unable to reach the local app.",
        }),
      );
    }
  }

  void bootstrap();
}

document.addEventListener("DOMContentLoaded", initStudio);
