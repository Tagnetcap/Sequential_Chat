import { useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  extractExitCodeLine,
  formatElapsed,
  formatShortTimestamp,
  splitMessageParts,
} from "../lib/format";
import { extractStockSeriesFromRun } from "../lib/stockMetrics";
import CopyButton from "./CopyButton";
import { IconCopy, IconRefresh } from "./Icons";
import ActivityRibbon from "./reactbits/ActivityRibbon";
import HoldButton from "./reactbits/HoldButton";
import LatticeLoader from "./reactbits/LatticeLoader";
import SpotlightCard from "./reactbits/SpotlightCard";
import SlidingDisclosure from "./SlidingDisclosure";
import StatusStamp from "./StatusStamp";

function TranscriptMessage({ msg }) {
  const exitLine = extractExitCodeLine(msg.content);
  const parts = splitMessageParts(msg.content);
  const senderLabel = msg.sender || "Agent";
  const initial = senderLabel.slice(0, 1).toUpperCase();
  const isProxy = /user_proxy/i.test(senderLabel);

  return (
    <article className="transcript-msg" data-role={isProxy ? "proxy" : "agent"}>
      <div className="transcript-msg-header">
        <div className="transcript-sender-group">
          <span className="transcript-avatar" aria-hidden="true">
            {initial}
          </span>
          <span className="transcript-sender">{senderLabel}</span>
          <span className="transcript-role-pill">{isProxy ? "Proxy" : "Agent"}</span>
          {exitLine && <span className="transcript-exit-pill mono">{exitLine}</span>}
        </div>
        <span className="transcript-time mono">{formatShortTimestamp(msg.created_at)}</span>
      </div>
      <div className="transcript-msg-body">
        {parts.map((part, idx) => {
          if (part.type === "text") {
            const trimmed = part.value.trim();
            if (!trimmed) {
              return null;
            }
            return (
              <p key={idx} className="transcript-text">
                {trimmed}
              </p>
            );
          }
          return (
            <div key={idx} className="code-wrapper">
              <div className="code-toolbar">
                <span className="code-lang mono">{part.language}</span>
                <CopyButton
                  className="code-copy-btn"
                  label={
                    <>
                      <IconCopy size={13} />
                      <span>Copy</span>
                    </>
                  }
                  getText={() => part.value}
                />
              </div>
              <pre className="code-block" tabIndex={0}>
                <code>{part.value}</code>
              </pre>
            </div>
          );
        })}
      </div>
    </article>
  );
}

export function HitlReviewBox({ hitlState, onFeedbackInput, onSendFeedback, onApprove }) {
  const revision = Number(hitlState?.revision || 0);
  const canRevise = Boolean(hitlState?.canRevise);
  const submitting = Boolean(hitlState?.submitting);
  const feedbackText = hitlState?.feedbackText || "";
  const errorMessage = hitlState?.errorMessage || "";

  return (
    <div className="hitl-review-box notice notice-warning" aria-label="Stage 3 draft review">
      <div className="hitl-review-header">
        <strong>Waiting for human input</strong>
        <span className="helper-text">
          {canRevise
            ? `Revision ${revision} of 3`
            : "Revision 3 of 3 — maximum revisions reached. Hold to approve."}
        </span>
      </div>

      {canRevise && (
        <div className="field">
          <div className="label-row">
            <label className="field-label" htmlFor="hitl-feedback-input">
              Revision feedback
            </label>
            <span id="hitl-feedback-count" className="helper-text">
              {feedbackText.length} / 1000
            </span>
          </div>
          <textarea
            id="hitl-feedback-input"
            className="text-area"
            rows={3}
            maxLength={1000}
            placeholder="Request changes to structure, tone, or details..."
            value={feedbackText}
            disabled={submitting}
            aria-invalid={errorMessage ? "true" : "false"}
            aria-describedby={errorMessage ? "hitl-feedback-error" : undefined}
            onChange={(event) => onFeedbackInput(event.target.value)}
          />
          <p id="hitl-feedback-error" className="field-error" hidden={!errorMessage}>
            {errorMessage}
          </p>
        </div>
      )}

      <div className="hitl-review-actions">
        {canRevise && (
          <button
            id="hitl-send-btn"
            type="button"
            className="btn btn-secondary"
            disabled={submitting}
            onClick={onSendFeedback}
          >
            {submitting ? "Sending..." : "Send feedback"}
          </button>
        )}
        <HoldButton
          id="hitl-approve-btn"
          doneLabel="Approved"
          backgroundColor="var(--color-surface-elevated)"
          fillColor="var(--color-success)"
          textColor="var(--color-ink)"
          fillTextColor="var(--color-action-ink)"
          size="md"
          radius={6}
          fillDirection="right"
          holdTime={1500}
          releaseTime={280}
          pressScale={0.98}
          wave
          waveAmplitude={5}
          glow
          resetAfter={1400}
          disabled={submitting}
          onHold={onApprove}
        >
          {submitting ? "Submitting..." : "Hold to approve & finish"}
        </HoldButton>
      </div>
    </div>
  );
}

export default function StagePipeline({
  run,
  nowMs,
  expandedDisclosures,
  onToggleDisclosure,
  onRetry,
}) {
  const prefersReducedMotion = useReducedMotion();
  const [selectedTickerIdx, setSelectedTickerIdx] = useState(0);

  const stockSeries = useMemo(() => extractStockSeriesFromRun(run), [run]);

  useEffect(() => {
    setSelectedTickerIdx(0);
  }, [run?.id]);

  if (!run) {
    return null;
  }

  const activeSeries = stockSeries[selectedTickerIdx] || stockSeries[0] || null;
  const activeColor = activeSeries
    ? activeSeries.pctChange > 0
      ? "var(--color-success)"
      : activeSeries.pctChange < 0
        ? "var(--color-danger)"
        : "var(--color-carry)"
    : "var(--color-carry)";

  return (
    <section id="run-view" className="run-view" aria-label="Workflow stages and traces">
      <div id="stages-container" className="stages-stepper">
        {run.stages.map((stage, idx) => {
          const elapsed = formatElapsed(stage.started_at, stage.ended_at, nowMs);
          const transcriptKey = `transcript-${stage.stage_number}`;
          const carryKey = `carry-${stage.stage_number}`;
          const latestMsg = stage.messages[stage.messages.length - 1];
          const passed = Boolean(stage.carryover_summary && stage.carryover_summary.trim());

          const latticeStatus = passed
            ? "done"
            : stage.status === "failed"
              ? "error"
              : stage.status === "running"
                ? "working"
                : "idle";

          const cardContent = (
            <SpotlightCard
              as="article"
              className="stage-card"
              data-stage={String(stage.stage_number)}
              data-status={stage.status}
            >
              <div className="stage-header">
                <div className="stage-heading-group">
                  <span className="stage-numeral" aria-hidden="true">
                    {String(stage.stage_number).padStart(2, "0")}
                  </span>
                  <div className="stage-heading-text">
                    <h3>{stage.stage_name}</h3>
                    <span className="helper-text mono">
                      {stage.sender_agent} → {stage.recipient_agent}
                    </span>
                  </div>
                </div>

                <div className="stage-meta-group">
                  {elapsed && <span className="helper-text mono">{elapsed}</span>}
                  <StatusStamp status={stage.status} />
                </div>
              </div>

              {stage.status === "running" && (
                <p className="helper-text">
                  {latestMsg ? `Latest message from ${latestMsg.sender}` : "Waiting for the model"}
                </p>
              )}

              {stage.carryover_summary && (
                <div className="stage-summary-box">{stage.carryover_summary}</div>
              )}

              {stage.stage_number === 1 && activeSeries && (
                <div className="activity-ribbon-panel">
                  {stockSeries.length > 1 && (
                    <div className="activity-ribbon-tabs" role="group" aria-label="Select ticker trajectory">
                      {stockSeries.map((series, sIdx) => (
                        <button
                          key={series.ticker}
                          type="button"
                          className={`activity-ticker-pill mono ${
                            sIdx === selectedTickerIdx ? "is-active" : ""
                          }`.trim()}
                          onClick={() => setSelectedTickerIdx(sIdx)}
                        >
                          {series.ticker} ({series.pctChange >= 0 ? "+" : ""}
                          {series.pctChange.toFixed(2)}%)
                        </button>
                      ))}
                    </div>
                  )}
                  <ActivityRibbon
                    key={activeSeries.ticker}
                    label={`${activeSeries.ticker} · Period trajectory`}
                    unit={activeSeries.currency}
                    data={activeSeries.data}
                    formatValue={(val) =>
                      Number(val).toLocaleString("en-US", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })
                    }
                    color={activeColor}
                    width="100%"
                    height={115}
                    strokeWidth={2.25}
                    rounded
                    showGrid
                    showDelta
                    showRange
                  />
                </div>
              )}

              {stage.status === "failed" && (
                <div className="notice notice-error">
                  <p className="notice-text">
                    {stage.error_message ||
                      `Stage ${stage.stage_number} failed (${stage.error_code || "unknown"}).`}
                  </p>
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    onClick={() => onRetry(run)}
                  >
                    <IconRefresh />
                    <span>Retry run</span>
                  </button>
                </div>
              )}

              <SlidingDisclosure
                className="stage-transcript"
                summary={`Transcript (${stage.messages.length})`}
                open={expandedDisclosures.has(transcriptKey)}
                onToggle={(isOpen) => onToggleDisclosure(transcriptKey, isOpen)}
              >
                <div className="transcript-list">
                  {stage.messages.length === 0 ? (
                    <p className="helper-text">No messages yet.</p>
                  ) : (
                    stage.messages.map((msg) => <TranscriptMessage key={msg.seq} msg={msg} />)
                  )}
                </div>
              </SlidingDisclosure>
            </SpotlightCard>
          );

          return (
            <div key={`${run.id}-stage-${stage.stage_number}`}>
              {prefersReducedMotion ? (
                cardContent
              ) : (
                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.36, delay: idx * 0.08, ease: [0.22, 1, 0.36, 1] }}
                >
                  {cardContent}
                </motion.div>
              )}

              {stage.stage_number < 3 && (
                <SlidingDisclosure
                  className="carryover-thread"
                  data-passed={passed ? "true" : "false"}
                  summary={
                    <LatticeLoader
                      status={latticeStatus}
                      label={`Waiting to pass summary to stage ${stage.stage_number + 1}`}
                      doneLabel={`Passes summary to stage ${stage.stage_number + 1}`}
                      errorLabel={`Summary unavailable for stage ${stage.stage_number + 1}`}
                      pattern="orbit"
                      grid={3}
                      shape="round"
                      doneColor="var(--color-success)"
                      errorColor="var(--color-danger)"
                      cellSize={5}
                      gap={2}
                      fontSize={13}
                      step={140}
                      idleOpacity={0.22}
                      glow={false}
                      showTimer={stage.status === "running"}
                      color="var(--color-carry)"
                    />
                  }
                  open={expandedDisclosures.has(carryKey)}
                  onToggle={(isOpen) => onToggleDisclosure(carryKey, isOpen)}
                >
                  <p className="carryover-text">
                    {passed ? stage.carryover_summary : "No summary passed yet."}
                  </p>
                </SlidingDisclosure>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
