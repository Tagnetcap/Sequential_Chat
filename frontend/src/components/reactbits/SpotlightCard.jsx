import { useRef, useState } from "react";

/**
 * React Bits SpotlightCard: dual-layer cursor-following surface sheen and illuminated border rim.
 */
export default function SpotlightCard({
  as = "div",
  children,
  className = "",
  spotlightColor,
  borderGlowColor,
  onMouseMove,
  onMouseEnter,
  onMouseLeave,
  ...rest
}) {
  const containerRef = useRef(null);
  const [hovered, setHovered] = useState(false);
  const Tag = as;

  const updatePointer = (event) => {
    const el = containerRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--mouse-x", `${event.clientX - rect.left}px`);
    el.style.setProperty("--mouse-y", `${event.clientY - rect.top}px`);
    if (spotlightColor) {
      el.style.setProperty("--spotlight-color", spotlightColor);
    }
    if (borderGlowColor) {
      el.style.setProperty("--border-glow-color", borderGlowColor);
    }
  };

  return (
    <Tag
      ref={containerRef}
      className={`spotlight-card ${className}`.trim()}
      data-hovered={hovered ? "true" : "false"}
      onMouseEnter={(event) => {
        setHovered(true);
        updatePointer(event);
        if (typeof onMouseEnter === "function") {
          onMouseEnter(event);
        }
      }}
      onMouseMove={(event) => {
        updatePointer(event);
        if (typeof onMouseMove === "function") {
          onMouseMove(event);
        }
      }}
      onMouseLeave={(event) => {
        setHovered(false);
        if (typeof onMouseLeave === "function") {
          onMouseLeave(event);
        }
      }}
      {...rest}
    >
      {children}
    </Tag>
  );
}
