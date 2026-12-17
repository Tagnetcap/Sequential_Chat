import { useEffect, useState } from "react";
import { useReducedMotion } from "motion/react";

const ORBIT_SEQ = [0, 1, 2, 5, 8, 7, 6, 3];

/**
 * React Bits LatticeLoader: calm 3x3 lattice indicator with orbit pulse, status colors, and optional timer.
 */
export default function LatticeLoader({
  status = "working",
  label = "Thinking",
  doneLabel = "Done",
  errorLabel = "Failed",
  pattern = "orbit",
  grid = 3,
  shape = "round",
  doneColor = "var(--color-success)",
  errorColor = "var(--color-danger)",
  cellSize = 6,
  gap = 2,
  fontSize = 13,
  step = 140,
  idleOpacity = 0.18,
  glow = false,
  glowColor = "",
  showTimer = false,
  color = "var(--color-carry)",
  className = "",
}) {
  const prefersReducedMotion = useReducedMotion();
  const [tick, setTick] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (status !== "working" || prefersReducedMotion) {
      return undefined;
    }
    const interval = window.setInterval(() => {
      setTick((prev) => (prev + 1) % ORBIT_SEQ.length);
    }, step);
    return () => window.clearInterval(interval);
  }, [prefersReducedMotion, status, step]);

  useEffect(() => {
    if (!showTimer || status !== "working") {
      setElapsedSec(0);
      return undefined;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [showTimer, status]);

  const totalCells = grid * grid;
  const resolvedColor =
    status === "done" ? doneColor : status === "error" ? errorColor : color;

  const displayText =
    status === "done" ? doneLabel : status === "error" ? errorLabel : label;

  return (
    <span
      className={`lattice-loader ${className}`.trim()}
      data-status={status}
      style={{
        "--ll-color": resolvedColor,
        "--ll-font-size": `${fontSize}px`,
      }}
    >
      <span
        className="lattice-grid"
        aria-hidden="true"
        style={{
          gridTemplateColumns: `repeat(${grid}, ${cellSize}px)`,
          gap: `${gap}px`,
        }}
      >
        {Array.from({ length: totalCells }, (_, idx) => {
          let opacity = idleOpacity;
          if (status === "done") {
            opacity = idx === 4 ? 1 : 0.72;
          } else if (status === "error") {
            opacity = idx === 0 || idx === 2 || idx === 4 || idx === 6 || idx === 8 ? 0.95 : 0.15;
          } else if (status === "working") {
            if (prefersReducedMotion) {
              opacity = idx % 2 === 0 ? 0.75 : 0.25;
            } else if (pattern === "orbit") {
              const pos = ORBIT_SEQ.indexOf(idx);
              if (pos !== -1) {
                const dist = (tick - pos + ORBIT_SEQ.length) % ORBIT_SEQ.length;
                if (dist === 0) opacity = 1;
                else if (dist === 1) opacity = 0.65;
                else if (dist === 2) opacity = 0.38;
              } else {
                opacity = 0.28;
              }
            }
          }

          return (
            <span
              key={idx}
              className="lattice-cell"
              style={{
                width: `${cellSize}px`,
                height: `${cellSize}px`,
                borderRadius: shape === "round" ? "999px" : "1px",
                backgroundColor: resolvedColor,
                opacity,
                boxShadow:
                  glow && opacity > 0.7
                    ? `0 0 6px ${glowColor || resolvedColor}`
                    : undefined,
              }}
            />
          );
        })}
      </span>

      <span className="lattice-label">
        {displayText}
        {showTimer && status === "working" ? ` (${elapsedSec}s)` : ""}
      </span>
    </span>
  );
}
