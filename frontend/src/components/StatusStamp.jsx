import { STATUS_META } from "../lib/format";

function StatusGlyph({ status }) {
  if (status === "completed") {
    return (
      <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2.5 6.2 4.9 8.6 9.5 3.4" />
      </svg>
    );
  }
  if (status === "failed") {
    return (
      <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="m3 3 6 6M9 3 3 9" />
      </svg>
    );
  }
  return <span className="status-dot" />;
}

export default function StatusStamp({ status = "pending", overrideText = null, id }) {
  const normalized = status || "pending";
  const meta = STATUS_META[normalized] || STATUS_META.pending;

  return (
    <span id={id} className="status-label" data-status={normalized}>
      <span className="status-indicator" aria-hidden="true">
        <StatusGlyph status={normalized} />
      </span>
      <span className="status-text">{overrideText || meta.label}</span>
    </span>
  );
}
