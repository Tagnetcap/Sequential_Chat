import { useId } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { IconChevron } from "./Icons";

/**
 * Accessible sliding accordion box replacing abrupt native <details> snaps.
 */
export default function SlidingDisclosure({
  id,
  className = "",
  summary,
  open = false,
  onToggle,
  children,
  ...rest
}) {
  const prefersReducedMotion = useReducedMotion();
  const panelId = useId();

  const handleClick = () => {
    if (typeof onToggle === "function") {
      onToggle(!open);
    }
  };

  return (
    <div
      id={id}
      className={`sliding-disclosure ${className}`.trim()}
      data-open={open ? "true" : "false"}
      {...rest}
    >
      <button
        type="button"
        className="sliding-disclosure-trigger"
        aria-expanded={open ? "true" : "false"}
        aria-controls={panelId}
        onClick={handleClick}
      >
        <IconChevron className="sliding-disclosure-chevron" />
        <span className="sliding-disclosure-summary">{summary}</span>
      </button>

      {prefersReducedMotion ? (
        open && (
          <div id={panelId} className="sliding-disclosure-body">
            {children}
          </div>
        )
      ) : (
        <AnimatePresence initial={false}>
          {open && (
            <motion.div
              id={panelId}
              className="sliding-disclosure-panel"
              initial={{ height: 0, opacity: 0, y: -4 }}
              animate={{ height: "auto", opacity: 1, y: 0 }}
              exit={{ height: 0, opacity: 0, y: -4 }}
              transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
              style={{ overflow: "hidden" }}
            >
              <div className="sliding-disclosure-body">{children}</div>
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  );
}
