import { useMemo, useState } from "react";
import { formatShortTimestamp } from "../lib/format";
import {
  IconCheck,
  IconClose,
  IconEdit,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconTrash,
} from "./Icons";
import AnimatedList from "./reactbits/AnimatedList";

function getRunStatusIcon(status) {
  if (status === "completed") return IconCheck;
  if (status === "running" || status === "waiting_input") return IconPlay;
  if (status === "failed") return IconRefresh;
  return null;
}

function getRunShortMeta(status) {
  if (status === "completed") return "Done";
  if (status === "running") return "Live";
  if (status === "waiting_input") return "Review";
  if (status === "failed") return "Failed";
  return "Queued";
}

export default function Sidebar({
  runs,
  activeRunId,
  historyCollapsed,
  historyQuery,
  historyStatusFilter,
  historyError,
  onHistoryQueryChange,
  onHistoryStatusFilterChange,
  onDismissHistoryError,
  onNewRun,
  onSelectRun,
  onRenameRun,
  onDeleteRun,
  onClearFinished,
}) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [editingRunId, setEditingRunId] = useState(null);
  const [editDraft, setEditDraft] = useState("");
  const [confirmDeleteRunId, setConfirmDeleteRunId] = useState(null);

  const filteredRuns = useMemo(() => {
    const q = String(historyQuery || "").trim().toLowerCase();
    return (runs || []).filter((item) => {
      if (historyStatusFilter !== "all" && item.status !== historyStatusFilter) {
        return false;
      }
      if (q && !String(item.title || "").toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [runs, historyQuery, historyStatusFilter]);

  const finishedCount = useMemo(
    () => (runs || []).filter((r) => r.status === "completed" || r.status === "failed").length,
    [runs],
  );

  const activeIndex = useMemo(
    () => filteredRuns.findIndex((item) => item.id === activeRunId),
    [filteredRuns, activeRunId],
  );

  const commitRename = (item) => {
    const trimmed = editDraft.trim();
    setEditingRunId(null);
    if (trimmed && trimmed !== item.title && typeof onRenameRun === "function") {
      onRenameRun(item.id, trimmed);
    }
  };

  return (
    <aside className="studio-sidebar" aria-label="Run history">
      <div
        id="sidebar-drawer"
        className="sidebar-drawer"
        data-collapsed={historyCollapsed === null ? undefined : historyCollapsed ? "true" : "false"}
      >
        <button
          id="new-run-btn"
          type="button"
          className={`btn btn-secondary btn-full sidebar-new-run-btn ${
            !activeRunId ? "is-active" : ""
          }`.trim()}
          onClick={onNewRun}
        >
          <IconPlus />
          <span>New run</span>
        </button>

        <div className="history-section">
          <div className="history-section-header">
            <div className="history-heading-group">
              <h2 className="section-label">Run history</h2>
              <span className="history-count-pill mono">{runs.length}</span>
            </div>
            {finishedCount > 0 &&
              (confirmClear ? (
                <div className="history-clear-confirm">
                  <button
                    type="button"
                    className="history-clear-btn is-danger"
                    onClick={() => {
                      setConfirmClear(false);
                      onClearFinished();
                    }}
                  >
                    Clear {finishedCount}?
                  </button>
                  <button
                    type="button"
                    className="history-clear-btn"
                    onClick={() => setConfirmClear(false)}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  id="clear-history-btn"
                  type="button"
                  className="history-clear-btn"
                  onClick={() => setConfirmClear(true)}
                >
                  Clear finished
                </button>
              ))}
          </div>

          {runs.length > 0 && (
            <div className="history-toolbar">
              <div className="history-search-wrap">
                <IconSearch size={13} className="history-search-icon" />
                <input
                  id="history-search-input"
                  type="search"
                  className="history-search-input"
                  placeholder="Filter runs..."
                  aria-label="Filter run history"
                  value={historyQuery}
                  onChange={(event) => onHistoryQueryChange(event.target.value)}
                />
                {historyQuery && (
                  <button
                    type="button"
                    className="history-search-clear"
                    aria-label="Clear filter"
                    onClick={() => onHistoryQueryChange("")}
                  >
                    <IconClose size={12} />
                  </button>
                )}
              </div>

              <div className="history-filter-pills" role="group" aria-label="Filter by status">
                {[
                  { id: "all", label: "All" },
                  { id: "completed", label: "Done" },
                  { id: "failed", label: "Failed" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`history-filter-pill mono ${
                      historyStatusFilter === opt.id ? "is-active" : ""
                    }`.trim()}
                    onClick={() => onHistoryStatusFilterChange(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {historyError && (
            <div className="history-error-banner" role="alert">
              <span>{historyError}</span>
              <button
                type="button"
                className="history-error-dismiss"
                aria-label="Dismiss run history error"
                onClick={onDismissHistoryError}
              >
                <IconClose size={12} />
              </button>
            </div>
          )}

          <p id="history-empty" className="helper-text" hidden={runs.length > 0}>
            No runs yet.
          </p>
          {runs.length > 0 && filteredRuns.length === 0 && (
            <p className="helper-text">No matching runs.</p>
          )}
          {filteredRuns.length > 0 && (
            <AnimatedList
              id="history-list"
              items={filteredRuns}
              activeIndex={activeIndex}
              selectOnHover
              enableArrowNavigation
              animation="slide"
              stagger={0.04}
              showGradients
              fadeSize={40}
              displayScrollbar
              accentColor="var(--color-action)"
              radius={6}
              gap={6}
              width="100%"
              maxHeight="100%"
              onItemSelect={(item) => {
                if (editingRunId !== item.id && confirmDeleteRunId !== item.id) {
                  onSelectRun(item.id);
                }
              }}
              renderItem={(item) => {
                if (editingRunId === item.id) {
                  return (
                    <form
                      className="history-al-rename-form"
                      onClick={(event) => event.stopPropagation()}
                      onSubmit={(event) => {
                        event.preventDefault();
                        commitRename(item);
                      }}
                    >
                      <input
                        type="text"
                        className="history-al-rename-input"
                        value={editDraft}
                        maxLength={120}
                        autoFocus
                        aria-label={`Rename ${item.title}`}
                        onChange={(event) => setEditDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            event.stopPropagation();
                            setEditingRunId(null);
                          }
                        }}
                      />
                      <button
                        type="submit"
                        className="branched-action-btn"
                        aria-label="Save name"
                        title="Save"
                      >
                        <IconCheck size={13} />
                      </button>
                      <button
                        type="button"
                        className="branched-action-btn"
                        aria-label="Cancel rename"
                        title="Cancel"
                        onClick={() => setEditingRunId(null)}
                      >
                        <IconClose size={13} />
                      </button>
                    </form>
                  );
                }

                const StatusIcon = getRunStatusIcon(item.status);
                const statusMeta = getRunShortMeta(item.status);
                const isConfirmingDelete = confirmDeleteRunId === item.id;
                const isActiveRun = item.status === "running" || item.status === "waiting_input";

                return (
                  <div className="history-al-row">
                    <div className="history-al-main">
                      <div className="history-al-top">
                        {StatusIcon && <StatusIcon className="history-al-icon" size={13} />}
                        <span className="history-al-title">{item.title}</span>
                      </div>
                      <div className="history-al-meta-row">
                        <span className="history-al-time">
                          {formatShortTimestamp(item.created_at)}
                        </span>
                        <span className={`branched-item-badge mono is-${item.status}`}>
                          {statusMeta}
                        </span>
                      </div>
                    </div>

                    {isConfirmingDelete ? (
                      <div
                        className="history-al-confirm"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <button
                          type="button"
                          className="branched-action-btn is-danger"
                          aria-label={`Confirm delete ${item.title}`}
                          title="Confirm delete"
                          onClick={() => {
                            setConfirmDeleteRunId(null);
                            if (typeof onDeleteRun === "function") {
                              onDeleteRun(item.id);
                            }
                          }}
                        >
                          <IconCheck size={13} />
                        </button>
                        <button
                          type="button"
                          className="branched-action-btn"
                          aria-label="Cancel delete"
                          title="Cancel"
                          onClick={() => setConfirmDeleteRunId(null)}
                        >
                          <IconClose size={13} />
                        </button>
                      </div>
                    ) : (
                      (onRenameRun || onDeleteRun) && (
                        <div
                          className="history-al-actions"
                          onClick={(event) => event.stopPropagation()}
                        >
                          {onRenameRun && (
                            <button
                              type="button"
                              className="branched-action-btn"
                              aria-label={`Rename ${item.title}`}
                              title="Rename run"
                              onClick={() => {
                                setConfirmDeleteRunId(null);
                                setEditingRunId(item.id);
                                setEditDraft(item.title);
                              }}
                            >
                              <IconEdit size={13} />
                            </button>
                          )}
                          {onDeleteRun && !isActiveRun && (
                            <button
                              type="button"
                              className="branched-action-btn is-danger"
                              aria-label={`Delete ${item.title}`}
                              title="Delete run"
                              onClick={() => {
                                setEditingRunId(null);
                                setConfirmDeleteRunId(item.id);
                              }}
                            >
                              <IconTrash size={13} />
                            </button>
                          )}
                        </div>
                      )
                    )}
                  </div>
                );
              }}
            />
          )}
        </div>

        <div className="sidebar-meta-footer">
          <span className="helper-text mono">Local · 127.0.0.1</span>
        </div>
      </div>
    </aside>
  );
}
