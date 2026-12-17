import { useRef } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  describeRunStatus,
  formatElapsed,
  formatShortTimestamp,
  isActiveRunStatus,
} from "../lib/format";
import { IconCheck, IconClose, IconRefresh, IconSliders } from "./Icons";
import DecryptedText from "./reactbits/DecryptedText";
import ReportPane from "./ReportPane";
import RunComposer from "./RunComposer";
import StagePipeline, { HitlReviewBox } from "./StagePipeline";
import StatusStamp from "./StatusStamp";

function getStepSubtext(stage) {
  if (stage.status === "running") {
    return "Running...";
  }
  if (stage.status === "waiting_input") {
    return "Needs review";
  }
  return `${stage.sender_agent} → ${stage.recipient_agent}`;
}

export default function RunWorkbench({
  run,
  nowMs,
  workspaceTab,
  setupOpen,
  expandedDisclosures,
  hitlState,
  composerProps,
  onSelectWorkspaceTab,
  onSelectStage,
  onToggleSetup,
  onToggleDisclosure,
  onFeedbackInput,
  onSendFeedback,
  onApprove,
  onRetry,
  onDownload,
}) {
  const prefersReducedMotion = useReducedMotion();
  const reportTabRef = useRef(null);
  const pipelineTabRef = useRef(null);

  if (!run) {
    return null;
  }

  const tickers = Array.isArray(run.inputs?.tickers) ? run.inputs.tickers : [];
  const timeframeDays = run.inputs?.timeframe_days || 30;
  const hasReport = Boolean(run.final_report_md && run.final_report_md.trim());
  const isFinal = run.status === "completed";
  const isRunning = isActiveRunStatus(run.status);

  const handleTabKeyDown = (event) => {
    if (
      event.key === "ArrowLeft" ||
      event.key === "ArrowRight" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      event.preventDefault();
      const next = workspaceTab === "report" ? "pipeline" : "report";
      onSelectWorkspaceTab(next);
      if (next === "report") {
        reportTabRef.current?.focus();
      } else {
        pipelineTabRef.current?.focus();
      }
    }
  };

  return (
    <div className="run-workbench">
      <div className="run-hero-bar">
        <div className="run-hero-info">
          <h1 id="run-title" className="run-hero-title">
            <DecryptedText text={run.title} speed={55} />
          </h1>
          <div className="run-hero-meta">
            {tickers.map((symbol) => (
              <span key={symbol} className="preset-ticker-pill">
                {symbol}
              </span>
            ))}
            <span className="preset-timeframe-pill">{timeframeDays}D</span>
            <span id="run-meta" className="helper-text">
              Started {formatShortTimestamp(run.created_at)}
            </span>
            <span className="run-meta-dot" aria-hidden="true">
              ·
            </span>
            <span className="helper-text">
              {run.hitl_enabled ? "Human review on" : "Auto-complete"}
            </span>
          </div>
        </div>

        <div className="run-hero-actions">
          <StatusStamp
            id="run-status-pill"
            status={run.status}
            overrideText={describeRunStatus(run)}
          />
          {run.status === "failed" && (
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={() => onRetry(run)}
            >
              <IconRefresh />
              <span>Retry run</span>
            </button>
          )}
          <button
            id="setup-toggle-btn"
            type="button"
            className="btn btn-secondary btn-compact"
            aria-expanded={setupOpen ? "true" : "false"}
            aria-controls="configure-drawer"
            onClick={onToggleSetup}
          >
            {setupOpen ? <IconClose /> : <IconSliders />}
            <span>{setupOpen ? "Close setup" : "Configure"}</span>
          </button>
        </div>
      </div>

      {setupOpen && (
        <div id="configure-drawer" className="configure-drawer">
          <RunComposer {...composerProps} submitLabel="Start new run" compact />
        </div>
      )}

      <div className="pipeline-stepper-strip" role="group" aria-label="Pipeline stages">
        {run.stages.map((stage) => {
          const elapsed = formatElapsed(stage.started_at, stage.ended_at, nowMs);
          return (
            <button
              key={stage.stage_number}
              type="button"
              className="stepper-step"
              data-status={stage.status}
              onClick={() => onSelectStage(stage.stage_number)}
            >
              <div className="stepper-step-top">
                <span className="stepper-step-id">
                  <span className="stepper-step-dot" aria-hidden="true">
                    {stage.status === "completed" ? (
                      <IconCheck size={13} />
                    ) : stage.status === "failed" ? (
                      <IconClose size={13} />
                    ) : null}
                  </span>
                  <span className="stepper-step-num mono">
                    {String(stage.stage_number).padStart(2, "0")}
                  </span>
                  <span className="stepper-step-name">{stage.stage_name}</span>
                </span>
                {elapsed && <span className="stepper-step-elapsed mono">{elapsed}</span>}
              </div>
              <span className="stepper-step-sub mono">{getStepSubtext(stage)}</span>
            </button>
          );
        })}
      </div>

      {run.status === "waiting_input" && (
        <HitlReviewBox
          hitlState={hitlState}
          onFeedbackInput={onFeedbackInput}
          onSendFeedback={onSendFeedback}
          onApprove={onApprove}
        />
      )}

      <div className="workspace-tabs-bar" role="tablist" aria-label="Workspace view">
        <button
          ref={reportTabRef}
          id="workspace-tab-report"
          type="button"
          className="workspace-tab-btn"
          role="tab"
          aria-selected={workspaceTab === "report" ? "true" : "false"}
          aria-controls="workspace-panel-report"
          onClick={() => onSelectWorkspaceTab("report")}
          onKeyDown={handleTabKeyDown}
        >
          <span>Report</span>
          {hasReport && (
            <span
              id="report-badge"
              className="report-badge"
              data-state={isFinal ? "final" : "draft"}
            >
              {isFinal ? "Final" : "Draft"}
            </span>
          )}
          {workspaceTab === "report" &&
            (prefersReducedMotion ? (
              <span className="workspace-tab-indicator" aria-hidden="true" />
            ) : (
              <motion.span
                layoutId="workspace-tab-indicator"
                className="workspace-tab-indicator"
                aria-hidden="true"
                transition={{ type: "spring", stiffness: 260, damping: 30 }}
              />
            ))}
        </button>

        <button
          ref={pipelineTabRef}
          id="workspace-tab-pipeline"
          type="button"
          className="workspace-tab-btn"
          role="tab"
          aria-selected={workspaceTab === "pipeline" ? "true" : "false"}
          aria-controls="workspace-panel-pipeline"
          onClick={() => onSelectWorkspaceTab("pipeline")}
          onKeyDown={handleTabKeyDown}
        >
          <span>Pipeline &amp; Traces</span>
          {isRunning ? (
            <span className="workspace-tab-live-dot" aria-label="Running" />
          ) : run.status === "failed" ? (
            <span className="workspace-tab-tag is-error mono">Error</span>
          ) : (
            <span className="workspace-tab-tag mono">3 stages</span>
          )}
          {workspaceTab === "pipeline" &&
            (prefersReducedMotion ? (
              <span className="workspace-tab-indicator" aria-hidden="true" />
            ) : (
              <motion.span
                layoutId="workspace-tab-indicator"
                className="workspace-tab-indicator"
                aria-hidden="true"
                transition={{ type: "spring", stiffness: 260, damping: 30 }}
              />
            ))}
        </button>
      </div>

      {workspaceTab === "report" ? (
        <div
          id="workspace-panel-report"
          className="workspace-tabpanel"
          role="tabpanel"
          aria-labelledby="workspace-tab-report"
        >
          <ReportPane run={run} onDownload={onDownload} />
        </div>
      ) : (
        <div
          id="workspace-panel-pipeline"
          className="workspace-tabpanel"
          role="tabpanel"
          aria-labelledby="workspace-tab-pipeline"
        >
          <StagePipeline
            run={run}
            nowMs={nowMs}
            expandedDisclosures={expandedDisclosures}
            onToggleDisclosure={onToggleDisclosure}
            onRetry={onRetry}
          />
        </div>
      )}
    </div>
  );
}
