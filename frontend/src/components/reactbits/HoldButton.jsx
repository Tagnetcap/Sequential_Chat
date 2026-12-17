import { useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";

/**
 * React Bits HoldButton: deliberate press-and-hold confirmation with liquid wave progress fill.
 */
export default function HoldButton({
  id,
  doneLabel = "Approved",
  backgroundColor = "var(--color-surface-elevated)",
  fillColor = "var(--color-action-bg)",
  textColor = "var(--color-ink)",
  fillTextColor = "var(--color-action-ink)",
  size = "md",
  radius = 6,
  fillDirection = "right",
  holdTime = 1500,
  releaseTime = 280,
  pressScale = 0.98,
  wave = true,
  waveAmplitude = 5,
  glow = true,
  resetAfter = 1400,
  disabled = false,
  onHold,
  className = "",
  children,
}) {
  const prefersReducedMotion = useReducedMotion();
  const [progress, setProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  const [done, setDone] = useState(false);

  const progressRef = useRef(0);
  const holdingRef = useRef(false);
  const doneRef = useRef(false);
  const rafRef = useRef(0);
  const resetTimerRef = useRef(0);
  const lastFrameRef = useRef(0);

  useEffect(() => {
    return () => {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
      }
      window.clearTimeout(resetTimerRef.current);
    };
  }, []);

  const triggerConfirmed = useCallback(() => {
    doneRef.current = true;
    holdingRef.current = false;
    setHolding(false);
    setDone(true);
    setProgress(1);
    if (typeof onHold === "function") {
      onHold();
    }
    if (resetAfter > 0) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = window.setTimeout(() => {
        doneRef.current = false;
        progressRef.current = 0;
        setDone(false);
        setProgress(0);
      }, resetAfter);
    }
  }, [onHold, resetAfter]);

  const stepAnimation = useCallback(
    (now) => {
      const dt = Math.min(40, Math.max(0, now - lastFrameRef.current));
      lastFrameRef.current = now;

      if (holdingRef.current) {
        progressRef.current = Math.min(1, progressRef.current + dt / Math.max(200, holdTime));
        setProgress(progressRef.current);
        if (progressRef.current >= 1) {
          rafRef.current = 0;
          triggerConfirmed();
          return;
        }
        rafRef.current = window.requestAnimationFrame(stepAnimation);
      } else {
        progressRef.current = Math.max(0, progressRef.current - dt / Math.max(80, releaseTime));
        setProgress(progressRef.current);
        if (progressRef.current > 0) {
          rafRef.current = window.requestAnimationFrame(stepAnimation);
        } else {
          rafRef.current = 0;
        }
      }
    },
    [holdTime, releaseTime, triggerConfirmed],
  );

  const startHold = () => {
    if (disabled || doneRef.current) {
      return;
    }
    if (prefersReducedMotion) {
      triggerConfirmed();
      return;
    }
    holdingRef.current = true;
    setHolding(true);
    lastFrameRef.current = performance.now();
    if (!rafRef.current) {
      rafRef.current = window.requestAnimationFrame(stepAnimation);
    }
  };

  const cancelHold = () => {
    if (!holdingRef.current) {
      return;
    }
    holdingRef.current = false;
    setHolding(false);
    lastFrameRef.current = performance.now();
    if (!rafRef.current && progressRef.current > 0) {
      rafRef.current = window.requestAnimationFrame(stepAnimation);
    }
  };

  const pct = Math.round(progress * 100);
  const waveOffset =
    wave && holding && progress > 0 && progress < 1
      ? Math.sin(progress * Math.PI * 6) * waveAmplitude
      : 0;

  const clipStyle =
    fillDirection === "left"
      ? { clipPath: `inset(0 0 0 ${100 - pct}%)` }
      : { clipPath: `inset(0 ${Math.max(0, 100 - pct - waveOffset * 0.4)}% 0 0)` };

  return (
    <button
      id={id}
      type="button"
      disabled={disabled}
      className={`hold-btn hold-btn--${size} ${glow && holding ? "is-glowing" : ""} ${done ? "is-done" : ""} ${className}`.trim()}
      style={{
        "--hold-bg": backgroundColor,
        "--hold-fill": fillColor,
        "--hold-text": textColor,
        "--hold-fill-text": fillTextColor,
        "--hold-radius": `${radius}px`,
        transform: holding ? `scale(${pressScale})` : "scale(1)",
      }}
      onPointerDown={startHold}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onKeyDown={(event) => {
        if ((event.key === " " || event.key === "Enter") && !event.repeat) {
          event.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(event) => {
        if (event.key === " " || event.key === "Enter") {
          event.preventDefault();
          cancelHold();
        }
      }}
    >
      <span
        className="hold-btn-fill"
        style={{
          transform:
            fillDirection === "left"
              ? `translateX(${100 - pct}%)`
              : `translateX(${pct - 100}%)`,
        }}
        aria-hidden="true"
      />
      <span className="hold-btn-label">{done ? doneLabel : children}</span>
      <span className="hold-btn-label hold-btn-label--filled" style={clipStyle} aria-hidden="true">
        {done ? doneLabel : children}
      </span>
    </button>
  );
}
