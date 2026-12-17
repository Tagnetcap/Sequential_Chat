import { useEffect, useRef } from "react";
import { useReducedMotion } from "motion/react";
import { resolveThemeTokenColor } from "../../lib/theme";

/**
 * React Bits TechText: editorial display typography that calmly reveals dashed vector paths,
 * selection guides, and spring-damped letter interactions on pointer proximity or gentle sweep.
 */
export default function TechText({
  text = "Workflow Studio",
  fontWeight = 600,
  fontSize = 54,
  reveal = "letter",
  dashLength = 4,
  dashGap = 2,
  specks = 14,
  clickKick = true,
  guides = false,
  fontFamily = "",
  letterSpacing = -0.04,
  accentColor = "currentColor",
  reach = 180,
  softness = 0.75,
  lineStyle = "dashed",
  strokeWidth = 1.5,
  speed = 0.55,
  bounce = 0.22,
  selection = true,
  labels = true,
  color = "currentColor",
  align = "center",
  draggable = true,
  sweep = true,
  themeKey = "light",
  className = "",
}) {
  const prefersReducedMotion = useReducedMotion();
  const stageRef = useRef(null);
  const canvasRef = useRef(null);

  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) {
      return undefined;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return undefined;
    }

    let width = 0;
    let height = 0;
    let dpr = 1;
    let glyphs = [];
    let pointer = { x: -9999, y: -9999, inside: false };
    let draggedIdx = -1;
    let dragOffset = { x: 0, y: 0 };
    let rafId = 0;
    let sweepProgress = -0.3;

    const resolveColors = () => {
      const isDark = String(themeKey || "").startsWith("dark");
      const ink = resolveThemeTokenColor("--color-ink", themeKey, isDark ? "#F3F2ED" : "#141413");
      const action = resolveThemeTokenColor(
        "--color-action",
        themeKey,
        isDark ? "#E5A93C" : "#A16207",
      );
      const muted = resolveThemeTokenColor(
        "--color-muted",
        themeKey,
        isDark ? "#A0A2B0" : "#59564D",
      );
      return {
        ink: color === "currentColor" ? ink : color,
        accent: accentColor === "currentColor" ? action : accentColor,
        selection: action,
        muted,
      };
    };

    let palette = resolveColors();

    const measureLayout = () => {
      const rect = stage.getBoundingClientRect();
      width = Math.max(240, rect.width);
      height = Math.max(58, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      palette = resolveColors();
      const family = fontFamily || '"Newsreader", Georgia, serif';
      const maxSizeByWidth = Math.max(24, Math.floor((width - 40) / Math.max(6, text.length * 0.56)));
      const resolvedFontSize = Math.min(fontSize, maxSizeByWidth);
      ctx.font = `${fontWeight} ${resolvedFontSize}px ${family}`;

      const chars = String(text).split("");
      const tracking = resolvedFontSize * letterSpacing;
      const widths = chars.map((ch) => ctx.measureText(ch).width);
      const totalWidth =
        widths.reduce((acc, w) => acc + w, 0) + Math.max(0, chars.length - 1) * tracking;

      let cursorX = 16;
      if (align === "center") {
        cursorX = (width - totalWidth) / 2;
      } else if (align === "right") {
        cursorX = width - totalWidth - 16;
      }
      const baselineY = height * 0.72;

      glyphs = chars.map((ch, idx) => {
        const w = widths[idx];
        const cx = cursorX + w / 2;
        const entry = {
          ch,
          ox: cursorX,
          oy: baselineY,
          x: cursorX,
          y: baselineY,
          vx: 0,
          vy: 0,
          w,
          h: resolvedFontSize * 0.78,
          cx,
          cy: baselineY - resolvedFontSize * 0.3,
          energy: 0,
          fontSize: resolvedFontSize,
          family,
          speckOffsets: Array.from({ length: Math.min(4, Math.ceil(specks / 4)) }, (_, sIdx) => ({
            dx: ((idx * 17 + sIdx * 31) % Math.max(12, Math.round(w))) - w * 0.1,
            dy: -((idx * 13 + sIdx * 23) % Math.max(12, Math.round(resolvedFontSize * 0.65))),
          })),
        };
        cursorX += w + tracking;
        return entry;
      });
    };

    const drawStatic = () => {
      ctx.clearRect(0, 0, width, height);
      if (glyphs.length === 0) {
        return;
      }
      ctx.font = `${fontWeight} ${glyphs[0].fontSize}px ${glyphs[0].family}`;
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = palette.ink;
      for (const g of glyphs) {
        ctx.fillText(g.ch, g.ox, g.oy);
      }
    };

    measureLayout();

    if (prefersReducedMotion) {
      drawStatic();
      const onResize = () => {
        measureLayout();
        drawStatic();
      };
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }

    let lastTime = performance.now();

    const step = (now) => {
      if (document.hidden) {
        rafId = 0;
        return;
      }
      const dt = Math.min(32, now - lastTime) / 1000;
      lastTime = now;

      ctx.clearRect(0, 0, width, height);
      if (glyphs.length === 0) {
        rafId = window.requestAnimationFrame(step);
        return;
      }

      if (sweep) {
        sweepProgress += dt * 0.14 * speed;
        if (sweepProgress > 1.45) {
          sweepProgress = -0.35;
        }
      }

      const sweepX = sweepProgress * width;
      const damping = Math.max(0.72, Math.min(0.92, 0.88 - bounce * 0.08));
      const stiffness = 0.08 * speed;

      ctx.font = `${fontWeight} ${glyphs[0].fontSize}px ${glyphs[0].family}`;
      ctx.textBaseline = "alphabetic";

      if (guides) {
        ctx.save();
        ctx.strokeStyle = palette.muted;
        ctx.globalAlpha = 0.25;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(20, glyphs[0].oy);
        ctx.lineTo(width - 20, glyphs[0].oy);
        ctx.stroke();
        ctx.restore();
      }

      glyphs.forEach((g, idx) => {
        const dx = pointer.x - (g.x + g.w / 2);
        const dy = pointer.y - (g.y - g.h * 0.35);
        const dist = Math.hypot(dx, dy);

        let targetEnergy = 0;
        if (pointer.inside && dist < reach) {
          const raw = 1 - dist / reach;
          targetEnergy = Math.pow(raw, Math.max(0.45, softness));
        }
        if (sweep) {
          const sDist = Math.abs(g.cx - sweepX);
          if (sDist < reach * 0.65) {
            targetEnergy = Math.max(targetEnergy, (1 - sDist / (reach * 0.65)) * 0.68);
          }
        }
        if (draggedIdx === idx) {
          targetEnergy = 1;
        }

        const easeRate = reveal === "letter" ? 0.1 : 0.07;
        g.energy += (targetEnergy - g.energy) * easeRate;

        if (draggedIdx === idx && draggable) {
          g.x = pointer.x - dragOffset.x;
          g.y = pointer.y - dragOffset.y;
          g.vx = 0;
          g.vy = 0;
        } else {
          let pushX = 0;
          let pushY = 0;
          if (pointer.inside && dist > 1 && dist < reach * 0.75) {
            const pFactor = (1 - dist / (reach * 0.75)) * 0.35;
            pushX = -(dx / dist) * pFactor;
            pushY = -(dy / dist) * pFactor;
          }
          g.vx = (g.vx + (g.ox - g.x) * stiffness + pushX) * damping;
          g.vy = (g.vy + (g.oy - g.y) * stiffness + pushY) * damping;
          g.x += g.vx;
          g.y += g.vy;
        }

        const solidAlpha = Math.max(0.42, 1 - g.energy * 0.58);
        ctx.save();
        ctx.globalAlpha = solidAlpha;
        ctx.fillStyle = palette.ink;
        ctx.fillText(g.ch, g.x, g.y);
        ctx.restore();

        if (g.energy > 0.04 && g.ch.trim()) {
          ctx.save();
          ctx.globalAlpha = Math.min(1, g.energy * 1.05);
          ctx.strokeStyle = palette.accent;
          ctx.lineWidth = strokeWidth;
          if (lineStyle === "dashed") {
            ctx.setLineDash([dashLength, dashGap]);
          }
          ctx.strokeText(g.ch, g.x, g.y);

          if (specks > 0 && g.energy > 0.25) {
            ctx.setLineDash([]);
            ctx.fillStyle = palette.accent;
            for (const sp of g.speckOffsets) {
              ctx.fillRect(g.x + sp.dx, g.y + sp.dy, 1.5, 1.5);
            }
          }

          if (selection && g.energy > 0.48) {
            ctx.setLineDash([2, 3]);
            ctx.strokeStyle = palette.selection;
            ctx.lineWidth = 0.9;
            ctx.globalAlpha = (g.energy - 0.45) * 0.75;
            ctx.strokeRect(g.x - 2, g.y - g.h, g.w + 4, g.h + 6);
            if (labels) {
              ctx.font = '500 9px "IBM Plex Mono", monospace';
              ctx.fillStyle = palette.selection;
              ctx.fillText(`0${idx + 1}`.slice(-2), g.x, g.y - g.h - 4);
              ctx.font = `${fontWeight} ${g.fontSize}px ${g.family}`;
            }
          }
          ctx.restore();
        }
      });

      rafId = window.requestAnimationFrame(step);
    };

    const startLoop = () => {
      if (!rafId && !document.hidden) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(step);
      }
    };

    const toLocal = (event) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
    };

    const onPointerMove = (event) => {
      const pt = toLocal(event);
      pointer.x = pt.x;
      pointer.y = pt.y;
      pointer.inside = true;
    };

    const onPointerLeave = () => {
      pointer.inside = false;
      draggedIdx = -1;
    };

    const onPointerDown = (event) => {
      const pt = toLocal(event);
      pointer.x = pt.x;
      pointer.y = pt.y;
      pointer.inside = true;

      if (draggable) {
        const hit = glyphs.findIndex(
          (g) => pt.x >= g.x - 4 && pt.x <= g.x + g.w + 4 && pt.y >= g.y - g.h - 6 && pt.y <= g.y + 8,
        );
        if (hit !== -1) {
          draggedIdx = hit;
          dragOffset = { x: pt.x - glyphs[hit].x, y: pt.y - glyphs[hit].y };
        }
      }

      if (clickKick) {
        for (const g of glyphs) {
          const dx = g.x + g.w / 2 - pt.x;
          const dy = g.y - g.h * 0.35 - pt.y;
          const dist = Math.max(18, Math.hypot(dx, dy));
          if (dist < reach * 1.2) {
            const kick = (1 - dist / (reach * 1.2)) * 4.5;
            g.vx += (dx / dist) * kick;
            g.vy += (dy / dist) * kick;
          }
        }
      }
    };

    const onPointerUp = () => {
      draggedIdx = -1;
    };

    const onResize = () => {
      measureLayout();
    };

    const onVisibility = () => {
      if (!document.hidden) {
        palette = resolveColors();
        startLoop();
      }
    };

    canvas.addEventListener("pointermove", onPointerMove, { passive: true });
    canvas.addEventListener("pointerleave", onPointerLeave);
    canvas.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVisibility);

    startLoop();

    return () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [
    accentColor,
    align,
    bounce,
    clickKick,
    color,
    dashGap,
    dashLength,
    draggable,
    fontFamily,
    fontSize,
    fontWeight,
    guides,
    labels,
    letterSpacing,
    lineStyle,
    prefersReducedMotion,
    reach,
    reveal,
    selection,
    softness,
    specks,
    speed,
    strokeWidth,
    sweep,
    text,
    themeKey,
  ]);

  return (
    <div ref={stageRef} className={`tech-text-stage ${className}`.trim()}>
      <canvas ref={canvasRef} className="tech-text-canvas" aria-hidden="true" />
    </div>
  );
}
