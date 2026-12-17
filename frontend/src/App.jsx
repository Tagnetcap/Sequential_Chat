import { useCallback, useEffect, useRef, useState } from "react";
import { apiDelete, apiGet, apiPatch, apiPost, openRunEvents, safeParseJson } from "./lib/api";
import {
  isActiveRunStatus,
  NARROW_MEDIA_QUERY,
  TICKER_RE,
} from "./lib/format";
import {
  applyMetaColorScheme,
  BRASS_DOT_COLORS,
  COLOR_SCHEME_KEY,
  computeNextTogglePreference,
  getEffectiveTheme,
  getStoredTheme,
  getSystemTheme,
  setStoredTheme,
} from "./lib/theme";
import Crosshair from "./components/reactbits/Crosshair";
import DotGrid from "./components/reactbits/DotGrid";
import AppHeader from "./components/AppHeader";
import RunWorkbench from "./components/RunWorkbench";
import SettingsDialog from "./components/SettingsDialog";
import Sidebar from "./components/Sidebar";
import WelcomeDesk from "./components/WelcomeDesk";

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

export default function App() {
  const [settings, setSettings] = useState({ model: "", key_configured: false });
  const [settingsError, setSettingsError] = useState("");
  const [defaultPrompts, setDefaultPrompts] = useState({ stage1: "", stage2: "", stage3: "" });

  const [tickers, setTickers] = useState([]);
  const [tickerDraft, setTickerDraft] = useState("");
  const [timeframe, setTimeframe] = useState("30");
  const [instructions, setInstructions] = useState("");
  const [hitlEnabled, setHitlEnabled] = useState(true);
  const [prompts, setPrompts] = useState({ stage1: "", stage2: "", stage3: "" });
  const [promptsOpen, setPromptsOpen] = useState(false);

  const [errors, setErrors] = useState({
    tickers: "",
    timeframe: "",
    instructions: "",
    prompts: "",
  });

  const [runs, setRuns] = useState([]);
  const [activeRun, setActiveRun] = useState(null);
  const [connectionLost, setConnectionLost] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [workspaceTab, setWorkspaceTab] = useState("report");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [liveStatus, setLiveStatus] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [expandedDisclosures, setExpandedDisclosures] = useState(() => new Set());

  const [hitlState, setHitlState] = useState({
    revision: 0,
    canRevise: true,
    feedbackText: "",
    errorMessage: "",
    submitting: false,
  });

  const [isNarrow, setIsNarrow] = useState(() =>
    window.matchMedia(NARROW_MEDIA_QUERY).matches,
  );
  const [historyCollapsed, setHistoryCollapsed] = useState(true);
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyStatusFilter, setHistoryStatusFilter] = useState("all");
  const [historyError, setHistoryError] = useState("");

  const [themePreference, setThemePreference] = useState(() => getStoredTheme());
  const [systemTheme, setSystemTheme] = useState(() => getSystemTheme());
  const effectiveTheme = getEffectiveTheme(themePreference, systemTheme);
  const brassDotColors = BRASS_DOT_COLORS[effectiveTheme === "light" ? "light" : "dark"];

  const eventSourceRef = useRef(null);
  const lastEventIdRef = useRef(0);
  const activeRunIdRef = useRef(null);
  const userPickedTabRunIdRef = useRef(null);
  const tickerInputRef = useRef(null);
  const timeframeInputRef = useRef(null);
  const instructionsInputRef = useRef(null);
  const promptStage1Ref = useRef(null);

  useEffect(() => {
    activeRunIdRef.current = activeRun?.id || null;
  }, [activeRun?.id]);

  const announce = useCallback((msg) => {
    if (!msg) {
      return;
    }
    setLiveStatus("");
    window.requestAnimationFrame(() => {
      setLiveStatus(msg);
    });
  }, []);

  useEffect(() => {
    applyMetaColorScheme(themePreference);
  }, [themePreference]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onMediaChange = () => {
      setSystemTheme(media.matches ? "dark" : "light");
    };
    const onStorage = (event) => {
      if (event.key === COLOR_SCHEME_KEY || event.key === null) {
        setThemePreference(getStoredTheme());
      }
    };
    media.addEventListener("change", onMediaChange);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", onMediaChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    const media = window.matchMedia(NARROW_MEDIA_QUERY);
    const updateNarrow = () => {
      const narrow = media.matches;
      setIsNarrow(narrow);
      if (narrow) {
        setHistoryCollapsed((prev) => (prev === null ? true : prev));
      }
    };
    updateNarrow();
    window.addEventListener("resize", updateNarrow);
    return () => window.removeEventListener("resize", updateNarrow);
  }, []);

  useEffect(() => {
    if (!activeRun || !isActiveRunStatus(activeRun.status)) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeRun?.id, activeRun?.status]);

  const closeEventStream = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      closeEventStream();
    };
  }, [closeEventStream]);

  const refreshHistory = useCallback(async () => {
    try {
      const data = await apiGet("/api/runs?limit=50&offset=0");
      setRuns(data.items || []);
    } catch {
      // Keep current history list if refresh fails transiently.
    }
  }, []);

  const connectStream = useCallback(
    (runId, afterId) => {
      closeEventStream();
      setConnectionLost(false);
      const source = openRunEvents(runId, afterId);
      eventSourceRef.current = source;

      const handleEventId = (ev) => {
        const parsedId = Number(ev.lastEventId);
        if (Number.isFinite(parsedId) && parsedId > lastEventIdRef.current) {
          lastEventIdRef.current = parsedId;
        }
      };

      source.addEventListener("stage_status", (ev) => {
        handleEventId(ev);
        const payload = safeParseJson(ev.data);
        if (!payload) {
          return;
        }
        setActiveRun((prev) => {
          if (!prev || prev.id !== runId) {
            return prev;
          }
          let announcedStage = null;
          const nextStages = prev.stages.map((stage) => {
            if (stage.stage_number !== payload.stage_number) {
              return stage;
            }
            announcedStage = stage;
            const updated = { ...stage, status: payload.status };
            if (payload.status === "running" && !updated.started_at) {
              updated.started_at = new Date().toISOString();
            }
            if (payload.status === "completed" || payload.status === "failed") {
              updated.ended_at = new Date().toISOString();
            }
            return updated;
          });
          if (announcedStage) {
            announce(`Stage ${announcedStage.stage_number} ${announcedStage.stage_name}: ${payload.status}`);
          }
          let nextRunStatus = prev.status;
          if (payload.status === "waiting_input") {
            nextRunStatus = "waiting_input";
          } else if (payload.status === "running" && prev.status === "waiting_input") {
            nextRunStatus = "running";
          }
          return { ...prev, status: nextRunStatus, stages: nextStages };
        });
      });

      source.addEventListener("message", (ev) => {
        handleEventId(ev);
        const payload = safeParseJson(ev.data);
        if (!payload) {
          return;
        }
        setActiveRun((prev) => {
          if (!prev || prev.id !== runId) {
            return prev;
          }
          const nextStages = prev.stages.map((stage) => {
            if (stage.stage_number !== payload.stage_number) {
              return stage;
            }
            if (stage.messages.some((m) => m.seq === payload.seq)) {
              return stage;
            }
            return {
              ...stage,
              messages: [
                ...stage.messages,
                {
                  seq: payload.seq,
                  sender: payload.sender,
                  content: payload.content,
                  created_at: payload.created_at,
                },
              ],
            };
          });
          return { ...prev, stages: nextStages };
        });
      });

      source.addEventListener("summary", (ev) => {
        handleEventId(ev);
        const payload = safeParseJson(ev.data);
        if (!payload) {
          return;
        }
        setActiveRun((prev) => {
          if (!prev || prev.id !== runId) {
            return prev;
          }
          const nextStages = prev.stages.map((stage) =>
            stage.stage_number === payload.stage_number
              ? { ...stage, carryover_summary: payload.carryover_summary }
              : stage,
          );
          return { ...prev, stages: nextStages };
        });
      });

      source.addEventListener("waiting_input", (ev) => {
        handleEventId(ev);
        const payload = safeParseJson(ev.data);
        if (!payload) {
          return;
        }
        setActiveRun((prev) => {
          if (!prev || prev.id !== runId) {
            return prev;
          }
          return {
            ...prev,
            status: "waiting_input",
            revisions_used: payload.revision,
            final_report_md: payload.draft_md,
            stages: prev.stages.map((stage) =>
              stage.stage_number === 3 ? { ...stage, status: "waiting_input" } : stage,
            ),
          };
        });
        setHitlState({
          revision: Number(payload.revision || 0),
          canRevise: Boolean(payload.can_revise),
          feedbackText: "",
          errorMessage: "",
          submitting: false,
        });
        setWorkspaceTab("report");
        announce("Stage 3 is waiting for your review.");
      });

      source.addEventListener("run_completed", (ev) => {
        handleEventId(ev);
        closeEventStream();
        setConnectionLost(false);
        const payload = safeParseJson(ev.data);
        if (payload) {
          setActiveRun((prev) => {
            if (!prev || prev.id !== runId) {
              return prev;
            }
            return {
              ...prev,
              status: "completed",
              final_report_md: payload.final_report_md,
            };
          });
          setWorkspaceTab("report");
          announce("Workflow completed. Report is ready.");
        }
        void refreshHistory();
      });

      source.addEventListener("run_failed", (ev) => {
        handleEventId(ev);
        closeEventStream();
        setConnectionLost(false);
        const payload = safeParseJson(ev.data);
        if (payload) {
          setActiveRun((prev) => {
            if (!prev || prev.id !== runId) {
              return prev;
            }
            return {
              ...prev,
              status: "failed",
              error_code: payload.code,
              stages: prev.stages.map((stage) =>
                stage.stage_number === payload.stage_number
                  ? {
                      ...stage,
                      status: "failed",
                      error_code: payload.code,
                      error_message: payload.message,
                    }
                  : stage,
              ),
            };
          });
          setWorkspaceTab("pipeline");
          announce(`Workflow failed at stage ${payload.stage_number}.`);
        }
        void refreshHistory();
      });

      source.onerror = () => {
        setActiveRun((prev) => {
          if (prev && prev.id === runId && isActiveRunStatus(prev.status)) {
            closeEventStream();
            setConnectionLost(true);
            announce("Connection to the local app was lost.");
          } else {
            closeEventStream();
          }
          return prev;
        });
      };
    },
    [announce, closeEventStream, refreshHistory],
  );

  function resolveEditablePrompts(inputs, fallbackPrompts) {
    const base = {
      stage1: fallbackPrompts?.stage1 || "",
      stage2: fallbackPrompts?.stage2 || "",
      stage3: fallbackPrompts?.stage3 || "",
    };
    if (!inputs?.prompts) {
      return base;
    }
    const tickersCsv = Array.isArray(inputs.tickers) ? inputs.tickers.join(", ") : "";
    const days = String(inputs.timeframe_days || 30);
    const resolved = {};
    for (const key of ["stage1", "stage2", "stage3"]) {
      const saved = String(inputs.prompts[key] || "").trim();
      const tpl = base[key];
      const renderedDefault = tpl
        .replace(/\{tickers\}/g, tickersCsv)
        .replace(/\{timeframe_days\}/g, days)
        .trim();
      resolved[key] = !saved || saved === renderedDefault ? tpl : saved;
    }
    return resolved;
  }

  const populateFormFromInputs = useCallback(
    (inputs, nextHitl = null, fallbackPrompts = defaultPrompts) => {
      setTickers(Array.isArray(inputs?.tickers) ? [...inputs.tickers] : []);
      setTickerDraft("");
      setTimeframe(String(inputs?.timeframe_days || 30));
      setInstructions(inputs?.instructions || "");
      if (nextHitl !== null) {
        setHitlEnabled(Boolean(nextHitl));
      }
      setPrompts(resolveEditablePrompts(inputs, fallbackPrompts));
      setErrors({ tickers: "", timeframe: "", instructions: "", prompts: "" });
    },
    [defaultPrompts],
  );

  const loadRun = useCallback(
    async (runId, fallbackPrompts = defaultPrompts) => {
      closeEventStream();
      setConnectionLost(false);
      try {
        const run = await apiGet(`/api/runs/${encodeURIComponent(runId)}`);
        lastEventIdRef.current = run.last_event_id || 0;
        setActiveRun(run);
        if (run.status === "waiting_input") {
          const used = Number(run.revisions_used || 0);
          setHitlState({
            revision: used,
            canRevise: used < 3,
            feedbackText: "",
            errorMessage: "",
            submitting: false,
          });
        } else {
          setHitlState((prev) => ({ ...prev, submitting: false, errorMessage: "" }));
        }
        setActiveRunHash(run.id);
        populateFormFromInputs(run.inputs || {}, run.hitl_enabled, fallbackPrompts);
        userPickedTabRunIdRef.current = null;
        setSetupOpen(false);
        setWorkspaceTab(
          run.status === "completed" || run.status === "waiting_input" ? "report" : "pipeline",
        );
        await refreshHistory();
        if (isActiveRunStatus(run.status)) {
          connectStream(run.id, lastEventIdRef.current);
        }
      } catch (err) {
        announce(err.message || "Unable to load saved run.");
      }
    },
    [announce, closeEventStream, connectStream, defaultPrompts, populateFormFromInputs, refreshHistory],
  );

  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      try {
        const [loadedSettings, loadedPrompts, history] = await Promise.all([
          apiGet("/api/settings"),
          apiGet("/api/prompts"),
          apiGet("/api/runs?limit=50&offset=0"),
        ]);
        if (!mounted) {
          return;
        }
        setSettings(loadedSettings);
        setDefaultPrompts(loadedPrompts);
        setPrompts(loadedPrompts);
        const items = history.items || [];
        setRuns(items);

        const hashRunId = getRunIdFromHash();
        const activeHistoryItem = items.find((item) => isActiveRunStatus(item.status));
        const initialRunId = hashRunId || (activeHistoryItem ? activeHistoryItem.id : null);
        if (initialRunId) {
          await loadRun(initialRunId, loadedPrompts);
        }
      } catch (err) {
        if (mounted) {
          setSettingsError(err.message || "Unable to reach the local app.");
        }
      }
    }
    void bootstrap();
    return () => {
      mounted = false;
    };
  }, []);

  const validateTickers = (currentTickers = tickers, draft = tickerDraft) => {
    const candidates = [...currentTickers];
    if (draft.trim()) {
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
        setErrors((prev) => ({
          ...prev,
          tickers: `Invalid ticker "${symbol}". Use letters, digits, dots, or hyphens.`,
        }));
        return false;
      }
      if (!unique.includes(symbol)) {
        unique.push(symbol);
      }
    }
    if (unique.length < 1 || unique.length > 5) {
      setErrors((prev) => ({ ...prev, tickers: "Enter 1 to 5 tickers." }));
      return false;
    }
    setErrors((prev) => ({ ...prev, tickers: "" }));
    return true;
  };

  const commitTickerDraft = () => {
    if (!tickerDraft.trim()) {
      return { ok: true, committed: tickers };
    }
    const tokens = tickerDraft
      .split(",")
      .map((part) => part.trim().toUpperCase())
      .filter(Boolean);

    const next = [...tickers];
    for (const symbol of tokens) {
      if (!TICKER_RE.test(symbol)) {
        setErrors((prev) => ({
          ...prev,
          tickers: `Invalid ticker "${symbol}". Use letters, digits, dots, or hyphens.`,
        }));
        return { ok: false, committed: next };
      }
      if (!next.includes(symbol)) {
        if (next.length >= 5) {
          setErrors((prev) => ({ ...prev, tickers: "Maximum of 5 tickers allowed." }));
          return { ok: false, committed: next };
        }
        next.push(symbol);
      }
    }
    setTickers(next);
    setTickerDraft("");
    setErrors((prev) => ({ ...prev, tickers: "" }));
    return { ok: true, committed: next };
  };

  const validateTimeframe = (val = timeframe) => {
    const raw = String(val).trim();
    const num = Number(raw);
    if (!raw || !Number.isInteger(num) || num < 1 || num > 365) {
      setErrors((prev) => ({ ...prev, timeframe: "Enter a whole number between 1 and 365." }));
      return false;
    }
    setErrors((prev) => ({ ...prev, timeframe: "" }));
    return true;
  };

  const validateInstructions = (val = instructions) => {
    if (val.trim().length > 500) {
      setErrors((prev) => ({ ...prev, instructions: "Instructions must be 500 characters or fewer." }));
      return false;
    }
    setErrors((prev) => ({ ...prev, instructions: "" }));
    return true;
  };

  const validatePrompts = (val = prompts) => {
    for (const text of [val.stage1, val.stage2, val.stage3]) {
      const len = String(text || "").trim().length;
      if (len < 1 || len > 4000) {
        setErrors((prev) => ({
          ...prev,
          prompts: "Each stage prompt must be between 1 and 4000 characters.",
        }));
        return false;
      }
    }
    setErrors((prev) => ({ ...prev, prompts: "" }));
    return true;
  };

  const launchRun = async (payload) => {
    setSubmitting(true);
    try {
      const created = await apiPost("/api/runs", payload);
      setSetupOpen(false);
      await refreshHistory();
      await loadRun(created.id);
      announce("Workflow running.");
    } catch (err) {
      const code = err.error?.code;
      if (code === "missing_key") {
        setSettings((prev) => ({ ...prev, key_configured: false }));
      } else if (code === "run_active") {
        await refreshHistory();
      } else if (code === "validation_error") {
        setErrors((prev) => ({ ...prev, tickers: err.message }));
        tickerInputRef.current?.focus();
      }
      announce(err.message || "Unable to start workflow.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitRun = (event) => {
    event.preventDefault();
    const { ok, committed } = commitTickerDraft();
    const tickersValid = ok && validateTickers(committed, "");
    const timeframeValid = validateTimeframe();
    const instructionsValid = validateInstructions();
    const promptsValid = validatePrompts();

    if (!tickersValid) {
      tickerInputRef.current?.focus();
      return;
    }
    if (!timeframeValid) {
      timeframeInputRef.current?.focus();
      return;
    }
    if (!instructionsValid) {
      instructionsInputRef.current?.focus();
      return;
    }
    if (!promptsValid) {
      setPromptsOpen(true);
      promptStage1Ref.current?.focus();
      return;
    }

    const customPrompts = {
      stage1: prompts.stage1.trim(),
      stage2: prompts.stage2.trim(),
      stage3: prompts.stage3.trim(),
    };
    const promptsUnchanged =
      customPrompts.stage1 === defaultPrompts.stage1 &&
      customPrompts.stage2 === defaultPrompts.stage2 &&
      customPrompts.stage3 === defaultPrompts.stage3;

    void launchRun({
      tickers: committed,
      timeframe_days: Number(timeframe.trim()),
      instructions: instructions.trim(),
      hitl_enabled: Boolean(hitlEnabled),
      prompts: promptsUnchanged ? null : customPrompts,
    });
  };

  const submitStage3Feedback = async (action) => {
    if (!activeRun || hitlState.submitting) {
      return;
    }
    const text = hitlState.feedbackText.trim();
    if (action === "revise" && (!text || text.length > 1000)) {
      setHitlState((prev) => ({
        ...prev,
        errorMessage: "Enter 1 to 1000 characters of feedback.",
      }));
      document.getElementById("hitl-feedback-input")?.focus();
      return;
    }

    setHitlState((prev) => ({ ...prev, submitting: true, errorMessage: "" }));
    try {
      await apiPost(`/api/runs/${encodeURIComponent(activeRun.id)}/feedback`, {
        action,
        text: action === "revise" ? text : "",
        revision: hitlState.revision,
      });
      setHitlState((prev) => ({ ...prev, feedbackText: "" }));
      announce(
        action === "approve"
          ? "Draft approved. Finalizing report."
          : "Feedback sent. Writer is revising the draft.",
      );
    } catch (err) {
      const code = err.error?.code;
      if (code === "not_waiting") {
        setHitlState((prev) => ({ ...prev, submitting: false }));
        await loadRun(activeRun.id);
        announce(err.message || "Run state updated.");
        return;
      }
      const message = err.message || "Unable to submit feedback.";
      setHitlState((prev) => ({ ...prev, submitting: false, errorMessage: message }));
      announce(message);
    }
  };

  const handleRetryRun = (failedRun) => {
    const inputs = failedRun.inputs || {};
    const resolvedPrompts = resolveEditablePrompts(inputs, defaultPrompts);
    const promptsUnchanged =
      resolvedPrompts.stage1 === defaultPrompts.stage1 &&
      resolvedPrompts.stage2 === defaultPrompts.stage2 &&
      resolvedPrompts.stage3 === defaultPrompts.stage3;
    populateFormFromInputs(inputs, failedRun.hitl_enabled);
    void launchRun({
      tickers: inputs.tickers || [],
      timeframe_days: inputs.timeframe_days || 30,
      instructions: inputs.instructions || "",
      hitl_enabled: Boolean(failedRun.hitl_enabled),
      prompts: promptsUnchanged ? null : resolvedPrompts,
    });
  };

  const handleNewRun = () => {
    closeEventStream();
    setActiveRun(null);
    lastEventIdRef.current = 0;
    setConnectionLost(false);
    setActiveRunHash(null);
    populateFormFromInputs(
      {
        tickers: [],
        timeframe_days: 30,
        instructions: "",
        prompts: defaultPrompts,
      },
      true,
    );
    setSetupOpen(false);
    tickerInputRef.current?.focus();
  };

  const formatHistoryError = (err, fallback) => {
    const baseMsg = err?.message || fallback;
    return err?.status === 405
      ? `${baseMsg} Restart the local server to load updated API routes.`
      : baseMsg;
  };

  const handleRenameRun = async (runId, newTitle) => {
    setHistoryError("");
    try {
      const updated = await apiPatch(`/api/runs/${encodeURIComponent(runId)}`, {
        title: newTitle,
      });
      setRuns((prev) =>
        prev.map((item) => (item.id === runId ? { ...item, title: updated.title } : item)),
      );
      setActiveRun((prev) => (prev && prev.id === runId ? { ...prev, title: updated.title } : prev));
      announce(`Renamed run to ${updated.title}.`);
    } catch (err) {
      const message = formatHistoryError(err, "Unable to rename run.");
      setHistoryError(message);
      announce(message);
    }
  };

  const handleDeleteRun = async (runId) => {
    setHistoryError("");
    try {
      await apiDelete(`/api/runs/${encodeURIComponent(runId)}`);
      if (activeRun && activeRun.id === runId) {
        closeEventStream();
        setActiveRun(null);
        lastEventIdRef.current = 0;
        setConnectionLost(false);
        setActiveRunHash(null);
        setSetupOpen(false);
      }
      await refreshHistory();
      announce("Run deleted.");
    } catch (err) {
      const message = formatHistoryError(err, "Unable to delete run.");
      setHistoryError(message);
      announce(message);
    }
  };

  const handleClearFinished = async () => {
    setHistoryError("");
    try {
      const result = await apiDelete("/api/runs");
      if (activeRun && !isActiveRunStatus(activeRun.status)) {
        closeEventStream();
        setActiveRun(null);
        lastEventIdRef.current = 0;
        setConnectionLost(false);
        setActiveRunHash(null);
        setSetupOpen(false);
      }
      await refreshHistory();
      announce(`Cleared ${result.deleted || 0} finished runs.`);
    } catch (err) {
      const message = formatHistoryError(err, "Unable to clear finished runs.");
      setHistoryError(message);
      announce(message);
    }
  };

  const handleDownloadReport = () => {
    if (!activeRun || !activeRun.final_report_md) {
      return;
    }
    const symbolPart = activeRun.inputs?.tickers?.join("-") || "report";
    const filename = `${symbolPart.toLowerCase()}-report.md`;
    const blob = new Blob([activeRun.final_report_md], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleToggleDisclosure = useCallback((key, isOpen) => {
    setExpandedDisclosures((prev) => {
      const has = prev.has(key);
      if (isOpen === has) {
        return prev;
      }
      const next = new Set(prev);
      if (isOpen) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  }, []);

  const handleSelectWorkspaceTab = (tab) => {
    userPickedTabRunIdRef.current = activeRun?.id || null;
    setWorkspaceTab(tab);
  };

  const handleSelectStage = (stageNumber) => {
    userPickedTabRunIdRef.current = activeRun?.id || null;
    setWorkspaceTab("pipeline");
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const target = document.querySelector(`[data-stage="${stageNumber}"]`);
        if (target) {
          target.scrollIntoView({
            behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
              ? "auto"
              : "smooth",
            block: "start",
          });
        }
      });
    });
  };

  const hasAnyActiveRun =
    (activeRun && isActiveRunStatus(activeRun.status)) ||
    runs.some((item) => isActiveRunStatus(item.status));
  const missingKey = !settings.key_configured;
  const runDisabled = submitting || hasAnyActiveRun || missingKey;
  const runDisabledReason = hasAnyActiveRun
    ? "Wait for the active run to finish before starting another."
    : missingKey
      ? "Add a model API key to .env and restart to run."
      : "";

  const composerProps = {
    tickers,
    tickerDraft,
    timeframe,
    instructions,
    hitlEnabled,
    prompts,
    promptsOpen,
    errors,
    runDisabled,
    runDisabledReason,
    tickerInputRef,
    timeframeInputRef,
    instructionsInputRef,
    promptStage1Ref,
    onTickerDraftChange: (value) => {
      setTickerDraft(value);
      if (errors.tickers) {
        validateTickers(tickers, value);
      }
    },
    onTickerKeyDown: (event) => {
      if (event.key === "Enter" || event.key === ",") {
        event.preventDefault();
        commitTickerDraft();
      } else if (event.key === "Backspace" && !tickerDraft && tickers.length > 0) {
        const next = tickers.slice(0, -1);
        setTickers(next);
        validateTickers(next, tickerDraft);
      }
    },
    onTickerBlur: () => {
      const { ok, committed } = commitTickerDraft();
      if (ok) {
        validateTickers(committed, "");
      }
    },
    onRemoveTicker: (symbol) => {
      const next = tickers.filter((item) => item !== symbol);
      setTickers(next);
      validateTickers(next, tickerDraft);
    },
    onTimeframeChange: (value) => {
      setTimeframe(value);
      if (errors.timeframe) {
        validateTimeframe(value);
      }
    },
    onTimeframeBlur: () => validateTimeframe(),
    onInstructionsChange: (value) => {
      setInstructions(value);
      if (errors.instructions) {
        validateInstructions(value);
      }
    },
    onInstructionsBlur: () => validateInstructions(),
    onHitlChange: (checked) => setHitlEnabled(checked),
    onPromptChange: (key, value) => {
      const next = { ...prompts, [key]: value };
      setPrompts(next);
      if (errors.prompts) {
        validatePrompts(next);
      }
    },
    onPromptBlur: () => validatePrompts(),
    onPromptsToggle: (isOpen) => setPromptsOpen(isOpen),
    onResetPrompts: () => {
      setPrompts(defaultPrompts);
      setErrors((prev) => ({ ...prev, prompts: "" }));
      announce("Stage prompts reset to default.");
    },
    onSubmit: handleSubmitRun,
  };

  return (
    <div className="studio-root">
      <a className="skip-link" href="#main-workspace">
        Skip to workspace
      </a>
      <div id="live-status" className="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      <DotGrid
        className="dot-grid-bg"
        baseColor={brassDotColors.baseColor}
        activeColor={brassDotColors.activeColor}
        shape="circle"
        dotSize={5}
        gap={18}
        proximity={140}
        strength={1}
        bounce={0.6}
        tension={0.4}
        returnDuration={0.8}
        shockRadius={320}
        shockStrength={5}
        swell={0.8}
        stretch={0.5}
        glow={0.5}
        fade={0}
        intro
        opacity={effectiveTheme === "dark" ? 0.52 : 0.58}
        mouseInteraction
        clickShock
      />

      <Crosshair
        color={brassDotColors.crosshairColor}
        targetEffect="lock"
        thickness={1}
        opacity={0.28}
        smoothing={0.35}
        showCoordinates={false}
        lineStyle="solid"
        blendMode="normal"
        gap={12}
        fade={0.82}
        clickPulse
        hideCursor={false}
        className="crosshair-canvas"
      />

      <div id="studio-shell" className="studio-shell">
        <AppHeader
          activeRun={activeRun}
          settings={settings}
          settingsError={settingsError}
          effectiveTheme={effectiveTheme}
          historyCollapsed={historyCollapsed}
          onToggleHistoryDrawer={() => setHistoryCollapsed((prev) => !prev)}
          onNewRun={handleNewRun}
          onToggleTheme={() => {
            const nextPref = computeNextTogglePreference(themePreference, systemTheme);
            setStoredTheme(nextPref);
            setThemePreference(nextPref);
          }}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <div className="workbench-body">
          <Sidebar
            runs={runs}
            activeRunId={activeRun?.id || null}
            historyCollapsed={isNarrow ? historyCollapsed : null}
            historyQuery={historyQuery}
            historyStatusFilter={historyStatusFilter}
            historyError={historyError}
            onHistoryQueryChange={setHistoryQuery}
            onHistoryStatusFilterChange={setHistoryStatusFilter}
            onDismissHistoryError={() => setHistoryError("")}
            onNewRun={handleNewRun}
            onSelectRun={(runId) => {
              void loadRun(runId);
              if (isNarrow) {
                setHistoryCollapsed(true);
              }
            }}
            onRenameRun={(runId, title) => void handleRenameRun(runId, title)}
            onDeleteRun={(runId) => void handleDeleteRun(runId)}
            onClearFinished={() => void handleClearFinished()}
          />

          <main id="main-workspace" className="workbench-main">
            <div className="workbench-inner">
              <div
                id="missing-key-banner"
                className="notice notice-warning"
                hidden={settings.key_configured}
              >
                <p className="notice-text">
                  No model API key found. Add it to your .env file and restart.
                </p>
              </div>

              <div id="connection-banner" className="notice notice-error" hidden={!connectionLost}>
                <p className="notice-text">Connection to the local app was lost.</p>
                <button
                  id="reconnect-btn"
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={() => {
                    if (activeRun) {
                      void loadRun(activeRun.id);
                    }
                  }}
                >
                  Reconnect
                </button>
              </div>

              {!activeRun ? (
                <WelcomeDesk
                  effectiveTheme={effectiveTheme}
                  composerProps={composerProps}
                  onSelectPreset={(preset) => {
                    populateFormFromInputs(
                      {
                        tickers: preset.tickers,
                        timeframe_days: preset.timeframe,
                        instructions: preset.instructions,
                        prompts: defaultPrompts,
                      },
                      null,
                    );
                    tickerInputRef.current?.focus();
                  }}
                />
              ) : (
                <RunWorkbench
                  run={activeRun}
                  nowMs={nowMs}
                  workspaceTab={workspaceTab}
                  setupOpen={setupOpen}
                  expandedDisclosures={expandedDisclosures}
                  hitlState={hitlState}
                  composerProps={composerProps}
                  onSelectWorkspaceTab={handleSelectWorkspaceTab}
                  onSelectStage={handleSelectStage}
                  onToggleSetup={() => setSetupOpen((prev) => !prev)}
                  onToggleDisclosure={handleToggleDisclosure}
                  onFeedbackInput={(val) =>
                    setHitlState((prev) => ({ ...prev, feedbackText: val, errorMessage: "" }))
                  }
                  onSendFeedback={() => void submitStage3Feedback("revise")}
                  onApprove={() => void submitStage3Feedback("approve")}
                  onRetry={handleRetryRun}
                  onDownload={handleDownloadReport}
                />
              )}
            </div>
          </main>
        </div>
      </div>

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        themePreference={themePreference}
        systemTheme={systemTheme}
        onSelectThemePreference={(pref) => {
          const next = pref === "light" || pref === "dark" ? pref : null;
          setStoredTheme(next);
          setThemePreference(next);
        }}
      />
    </div>
  );
}
