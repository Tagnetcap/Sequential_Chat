import { IconPlay } from "./Icons";
import ClickSpark from "./reactbits/ClickSpark";
import SlidingDisclosure from "./SlidingDisclosure";

export default function RunComposer({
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
  submitLabel = "Run workflow",
  compact = false,
  tickerInputRef,
  timeframeInputRef,
  instructionsInputRef,
  promptStage1Ref,
  onTickerDraftChange,
  onTickerKeyDown,
  onTickerBlur,
  onRemoveTicker,
  onTimeframeChange,
  onTimeframeBlur,
  onInstructionsChange,
  onInstructionsBlur,
  onHitlChange,
  onPromptChange,
  onPromptBlur,
  onPromptsToggle,
  onResetPrompts,
  onSubmit,
}) {
  return (
    <form
      id="run-form"
      className={`composer-card ${compact ? "composer-card--compact" : ""}`.trim()}
      noValidate
      onSubmit={onSubmit}
    >
      <div className="composer-body">
        <div className="composer-row-top">
          <div className="field field-tickers">
            <label className="field-label" htmlFor="ticker-input">
              Tickers
            </label>
            <div id="ticker-box" className="ticker-box">
              <div id="ticker-chips" className="ticker-chips">
                {tickers.map((symbol) => (
                  <span key={symbol} className="ticker-chip">
                    <span>{symbol}</span>
                    <button
                      type="button"
                      className="ticker-chip-remove"
                      aria-label={`Remove ${symbol}`}
                      onClick={() => onRemoveTicker(symbol)}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <input
                ref={tickerInputRef}
                id="ticker-input"
                type="text"
                autoComplete="off"
                placeholder="NVDA, TSLA"
                value={tickerDraft}
                aria-invalid={errors.tickers ? "true" : "false"}
                aria-describedby={errors.tickers ? "tickers-error" : undefined}
                onChange={(event) => onTickerDraftChange(event.target.value)}
                onKeyDown={onTickerKeyDown}
                onBlur={onTickerBlur}
              />
            </div>
            <p className="helper-text">1 to 5 symbols, comma or Enter.</p>
            <p id="tickers-error" className="field-error" hidden={!errors.tickers}>
              {errors.tickers}
            </p>
          </div>

          <div className="field field-timeframe">
            <label className="field-label" htmlFor="timeframe-input">
              Timeframe (days)
            </label>
            <input
              ref={timeframeInputRef}
              id="timeframe-input"
              className="text-input"
              type="number"
              min="1"
              max="365"
              value={timeframe}
              aria-invalid={errors.timeframe ? "true" : "false"}
              aria-describedby={errors.timeframe ? "timeframe-error" : undefined}
              onChange={(event) => onTimeframeChange(event.target.value)}
              onBlur={onTimeframeBlur}
            />
            <p className="helper-text">1 to 365 days.</p>
            <p id="timeframe-error" className="field-error" hidden={!errors.timeframe}>
              {errors.timeframe}
            </p>
          </div>
        </div>

        <div className="field field-instructions">
          <div className="label-row">
            <label className="field-label" htmlFor="instructions-input">
              Carryover instructions (optional)
            </label>
            <span id="instructions-count" className="helper-text mono">
              {instructions.length} / 500
            </span>
          </div>
          <input
            ref={instructionsInputRef}
            id="instructions-input"
            className="text-input"
            type="text"
            maxLength={500}
            placeholder="Include a data table"
            value={instructions}
            aria-invalid={errors.instructions ? "true" : "false"}
            aria-describedby={errors.instructions ? "instructions-error" : undefined}
            onChange={(event) => onInstructionsChange(event.target.value)}
            onBlur={onInstructionsBlur}
          />
          <p id="instructions-error" className="field-error" hidden={!errors.instructions}>
            {errors.instructions}
          </p>
        </div>

        <SlidingDisclosure
          id="prompts-disclosure"
          className="prompts-disclosure"
          summary="Stage prompts"
          open={promptsOpen}
          onToggle={onPromptsToggle}
        >
          <div className="prompts-grid">
            <div className="field">
              <label className="field-label" htmlFor="prompt-stage1">
                Stage 1 prompt (Stock data)
              </label>
              <textarea
                ref={promptStage1Ref}
                id="prompt-stage1"
                className="text-area"
                rows={3}
                maxLength={4000}
                value={prompts.stage1}
                aria-invalid={errors.prompts && !prompts.stage1.trim() ? "true" : "false"}
                aria-describedby={errors.prompts ? "prompts-error" : undefined}
                onChange={(event) => onPromptChange("stage1", event.target.value)}
                onBlur={onPromptBlur}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="prompt-stage2">
                Stage 2 prompt (Research)
              </label>
              <textarea
                id="prompt-stage2"
                className="text-area"
                rows={3}
                maxLength={4000}
                value={prompts.stage2}
                aria-invalid={errors.prompts && !prompts.stage2.trim() ? "true" : "false"}
                aria-describedby={errors.prompts ? "prompts-error" : undefined}
                onChange={(event) => onPromptChange("stage2", event.target.value)}
                onBlur={onPromptBlur}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="prompt-stage3">
                Stage 3 prompt (Writing)
              </label>
              <textarea
                id="prompt-stage3"
                className="text-area"
                rows={3}
                maxLength={4000}
                value={prompts.stage3}
                aria-invalid={errors.prompts && !prompts.stage3.trim() ? "true" : "false"}
                aria-describedby={errors.prompts ? "prompts-error" : undefined}
                onChange={(event) => onPromptChange("stage3", event.target.value)}
                onBlur={onPromptBlur}
              />
            </div>
            <div className="prompts-footer">
              <p id="prompts-error" className="field-error" hidden={!errors.prompts}>
                {errors.prompts}
              </p>
              <button
                id="reset-prompts-btn"
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={onResetPrompts}
              >
                Reset to default
              </button>
            </div>
          </div>
        </SlidingDisclosure>
      </div>

      <div className="composer-footer">
        <div className="composer-footer-meta">
          <label className="checkbox-field" htmlFor="hitl-toggle">
            <input
              id="hitl-toggle"
              type="checkbox"
              checked={hitlEnabled}
              onChange={(event) => onHitlChange(event.target.checked)}
            />
            <span>Human review (Stage 3)</span>
          </label>
          <span className="helper-text">This runs AI-generated code on your computer.</span>
        </div>

        <div className="composer-footer-actions">
          <span id="run-disabled-reason" className="helper-text" hidden={!runDisabledReason}>
            {runDisabledReason}
          </span>
          <ClickSpark>
            <button
              id="run-submit-btn"
              type="submit"
              className="btn btn-primary btn-sheen"
              disabled={runDisabled}
            >
              <IconPlay />
              <span>{submitLabel}</span>
            </button>
          </ClickSpark>
        </div>
      </div>
    </form>
  );
}
