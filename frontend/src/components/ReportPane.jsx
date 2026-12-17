import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { renderSafeMarkdown } from "../lib/markdown";
import { extractNewsSourcesFromRun } from "../lib/newsSources";
import CopyButton from "./CopyButton";
import { IconCopy, IconDownload } from "./Icons";
import SourceStack from "./reactbits/SourceStack";

export default function ReportPane({ run, onDownload }) {
  const [activeTab, setActiveTab] = useState("preview");
  const [tocHeadings, setTocHeadings] = useState([]);
  const previewRef = useRef(null);
  const tabPreviewRef = useRef(null);
  const tabMarkdownRef = useRef(null);
  const prefersReducedMotion = useReducedMotion();

  const markdown = run && run.final_report_md ? run.final_report_md : "";
  const hasReport = Boolean(markdown.trim());
  const isFinal = run?.status === "completed";

  useEffect(() => {
    const headings = renderSafeMarkdown(previewRef.current, markdown);
    setTocHeadings(headings || []);
  }, [markdown]);

  const docMetrics = useMemo(() => {
    const words = markdown.trim() ? markdown.trim().split(/\s+/).length : 0;
    const readMinutes = Math.max(1, Math.round(words / 220));
    return { words, readMinutes };
  }, [markdown]);

  const newsSources = useMemo(() => extractNewsSourcesFromRun(run), [run]);

  const handleTabKeyDown = (event) => {
    if (
      event.key === "ArrowLeft" ||
      event.key === "ArrowRight" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      event.preventDefault();
      const next = activeTab === "preview" ? "markdown" : "preview";
      setActiveTab(next);
      if (next === "preview") {
        tabPreviewRef.current?.focus();
      } else {
        tabMarkdownRef.current?.focus();
      }
    }
  };

  const scrollToHeading = (headingId) => {
    const target = document.getElementById(headingId);
    if (target) {
      target.scrollIntoView({
        behavior: prefersReducedMotion ? "auto" : "smooth",
        block: "start",
      });
    }
  };

  const showOutline = hasReport && tocHeadings.length > 0;

  return (
    <section id="report-panel" className="report-surface" aria-label="Report preview">
      <div className="report-toolbar">
        <div className="report-toolbar-left">
          <div className="segmented-tabs" role="tablist" aria-label="Report format">
            {[
              { id: "preview", label: "Preview", ref: tabPreviewRef },
              { id: "markdown", label: "Markdown", ref: tabMarkdownRef },
            ].map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={tab.ref}
                  id={`tab-${tab.id}`}
                  type="button"
                  className="segmented-tab-btn"
                  role="tab"
                  aria-selected={selected ? "true" : "false"}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={handleTabKeyDown}
                >
                  {selected &&
                    (prefersReducedMotion ? (
                      <span className="segmented-tab-bg" aria-hidden="true" />
                    ) : (
                      <motion.span
                        layoutId="report-format-pill"
                        className="segmented-tab-bg"
                        aria-hidden="true"
                        transition={{ type: "spring", stiffness: 260, damping: 30 }}
                      />
                    ))}
                  <span className="segmented-tab-label">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {hasReport && (
            <span className="report-stats-inline helper-text mono">
              {docMetrics.words.toLocaleString()} words · ~{docMetrics.readMinutes} min read
            </span>
          )}
        </div>

        <div className="report-actions">
          <CopyButton
            id="copy-report-btn"
            label={
              <>
                <IconCopy />
                <span>Copy Markdown</span>
              </>
            }
            disabled={!hasReport}
            getText={() => markdown}
          />
          <button
            id="download-report-btn"
            type="button"
            className="btn btn-secondary btn-compact"
            disabled={!hasReport}
            onClick={onDownload}
          >
            <IconDownload />
            <span>Download .md</span>
          </button>
        </div>
      </div>

      <div
        id="panel-preview"
        className="tab-panel"
        role="tabpanel"
        aria-labelledby="tab-preview"
        tabIndex={activeTab === "preview" ? 0 : undefined}
        hidden={activeTab !== "preview"}
      >
        {!hasReport && (
          <div id="report-empty" className="report-empty-desk">
            <p className="helper-text">Completed reports will appear here once Stage 3 finishes.</p>
          </div>
        )}

        <div className={`report-layout ${showOutline ? "report-layout--with-toc" : ""}`.trim()}>
          <div className="report-document">
            {prefersReducedMotion ? (
              <div
                ref={previewRef}
                id="report-preview-content"
                className="report-body"
                hidden={!hasReport}
              />
            ) : (
              <motion.div
                key={hasReport ? `${run?.id}-${isFinal ? "final" : "draft"}` : "empty"}
                initial={hasReport ? { opacity: 0, y: 6 } : false}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                ref={previewRef}
                id="report-preview-content"
                className="report-body"
                hidden={!hasReport}
              />
            )}

            {newsSources.length > 0 && (
              <div className="report-sources-footer">
                <SourceStack
                  sources={newsSources}
                  label="Sources"
                  defaultOpen={false}
                  defaultIndex={0}
                  iconSize={30}
                  overlap={9}
                  showExcerpt
                  newTab
                  surfaceColor="var(--color-surface-elevated)"
                  color="var(--color-ink)"
                  duration={340}
                  width={380}
                  radius={22}
                  style={{ maxWidth: "100%" }}
                />
              </div>
            )}
          </div>

          {showOutline && (
            <aside className="report-toc-rail" aria-label="On this page">
              <span className="section-label">On this page</span>
              <nav className="report-toc-list" aria-label="Report sections">
                {tocHeadings.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`report-toc-btn report-toc-btn--lvl${item.level}`}
                    onClick={() => scrollToHeading(item.id)}
                  >
                    {item.text}
                  </button>
                ))}
              </nav>
            </aside>
          )}
        </div>
      </div>

      <div
        id="panel-markdown"
        className="tab-panel"
        role="tabpanel"
        aria-labelledby="tab-markdown"
        tabIndex={activeTab === "markdown" ? 0 : undefined}
        hidden={activeTab !== "markdown"}
      >
        <div className="report-markdown-wrap">
          {prefersReducedMotion ? (
            <pre id="report-markdown-raw" className="code-block report-raw" tabIndex={0}>
              {markdown}
            </pre>
          ) : (
            <motion.pre
              key={`raw-${activeTab}`}
              initial={{ opacity: 0, x: 6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              id="report-markdown-raw"
              className="code-block report-raw"
              tabIndex={0}
            >
              {markdown}
            </motion.pre>
          )}
        </div>
      </div>
    </section>
  );
}
