import { useCallback, useEffect, useRef } from "react";
import { useReducedMotion } from "motion/react";
import { getEffectiveTheme, resolveThemeTokenColor } from "../../lib/theme";

/**
 * React Bits ClickSpark: crisp radial sparks on click over wrapped controls.
 */
export default function ClickSpark({
  children,
  sparkColor,
  sparkSize = 9,
  sparkRadius = 18,
  sparkCount = 8,
  duration = 380,
  fullWidth = false,
}) {
  const prefersReducedMotion = useReducedMotion();
  const canvasRef = useRef(null);
  const sparksRef = useRef([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || prefersReducedMotion) {
      return;
    }

    const parent = canvas.parentElement;
    if (!parent) {
      return;
    }

    const resize = () => {
      const rect = parent.getBoundingClientRect();
      const pad = 28;
      canvas.width = Math.max(1, Math.round(rect.width + pad));
      canvas.height = Math.max(1, Math.round(rect.height + pad));
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [prefersReducedMotion]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || prefersReducedMotion) {
      return;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    let rafId = 0;
    const draw = (now) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const resolvedColor =
        sparkColor || resolveThemeTokenColor("--color-spark", getEffectiveTheme(), "#52525B");

      sparksRef.current = sparksRef.current.filter((spark) => {
        const elapsed = now - spark.startTime;
        if (elapsed >= duration) {
          return false;
        }
        const progress = elapsed / duration;
        const eased = 1 - Math.pow(1 - progress, 3);
        const dist = eased * sparkRadius;
        const len = sparkSize * (1 - eased);
        const x1 = spark.x + dist * Math.cos(spark.angle);
        const y1 = spark.y + dist * Math.sin(spark.angle);
        const x2 = spark.x + (dist + len) * Math.cos(spark.angle);
        const y2 = spark.y + (dist + len) * Math.sin(spark.angle);

        ctx.strokeStyle = resolvedColor;
        ctx.globalAlpha = 1 - progress;
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.globalAlpha = 1;
        return true;
      });

      if (sparksRef.current.length > 0) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    const handleTrigger = () => {
      if (!rafId && sparksRef.current.length > 0) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    canvas._startSparkLoop = handleTrigger;
    return () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      delete canvas._startSparkLoop;
    };
  }, [duration, prefersReducedMotion, sparkColor, sparkRadius, sparkSize]);

  const handleClick = useCallback(
    (event) => {
      if (prefersReducedMotion || !canvasRef.current) {
        return;
      }
      const canvas = canvasRef.current;
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const now = performance.now();

      for (let i = 0; i < sparkCount; i += 1) {
        sparksRef.current.push({
          x,
          y,
          angle: (2 * Math.PI * i) / sparkCount,
          startTime: now,
        });
      }
      if (typeof canvas._startSparkLoop === "function") {
        canvas._startSparkLoop();
      }
    },
    [prefersReducedMotion, sparkCount],
  );

  return (
    <div
      className={`click-spark-wrap ${fullWidth ? "click-spark-wrap--full" : ""}`.trim()}
      onClick={handleClick}
    >
      {!prefersReducedMotion && (
        <canvas ref={canvasRef} className="click-spark-canvas" aria-hidden="true" />
      )}
      {children}
    </div>
  );
}
