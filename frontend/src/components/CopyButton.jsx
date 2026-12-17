import { useEffect, useRef, useState } from "react";
import { copyTextToClipboard } from "../lib/format";

/**
 * Accessible copy button with inline "Copied" / "Copy failed" status feedback.
 */
export default function CopyButton({
  id,
  label = "Copy",
  getText,
  disabled = false,
  className = "btn btn-secondary btn-compact",
}) {
  const [copyState, setCopyState] = useState("idle");
  const [tipText, setTipText] = useState("");
  const timerRef = useRef(0);
  const toggleCountRef = useRef(0);

  useEffect(() => {
    return () => {
      window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    const text = typeof getText === "function" ? getText() : String(getText || "");
    if (!text) {
      return;
    }
    const ok = await copyTextToClipboard(text);
    window.clearTimeout(timerRef.current);
    toggleCountRef.current += 1;
    const baseMsg = ok ? "Copied" : "Copy failed";
    setCopyState(ok ? "copied" : "failed");
    setTipText(toggleCountRef.current % 2 === 0 ? `${baseMsg}\u00A0` : baseMsg);

    timerRef.current = window.setTimeout(() => {
      setCopyState("idle");
      setTipText("");
    }, 2000);
  };

  return (
    <span
      className="copy-control"
      data-state={copyState === "idle" ? undefined : copyState}
    >
      <button id={id} type="button" className={className} disabled={disabled} onClick={handleCopy}>
        {label}
      </button>
      <span className="copy-tip" role="status">
        {tipText}
      </span>
    </span>
  );
}
