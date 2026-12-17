import { useEffect, useState } from "react";
import { useReducedMotion } from "motion/react";

const DEFAULT_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/**
 * React Bits DecryptedText: brief ticker-tape decode effect when text changes.
 */
export default function DecryptedText({
  text = "",
  speed = 55,
  maxIterations = 8,
  sequential = true,
  characters = DEFAULT_CHARS,
  className = "",
}) {
  const prefersReducedMotion = useReducedMotion();
  const [displayText, setDisplayText] = useState(text);

  useEffect(() => {
    const target = String(text || "");
    if (prefersReducedMotion || !target) {
      setDisplayText(target);
      return;
    }

    let revealedCount = 0;
    let iteration = 0;

    const timer = window.setInterval(() => {
      if (sequential) {
        revealedCount += 1;
        if (revealedCount >= target.length) {
          setDisplayText(target);
          window.clearInterval(timer);
          return;
        }
        const next = target
          .split("")
          .map((char, idx) => {
            if (char === " " || char === "," || char === "(" || char === ")" || idx < revealedCount) {
              return char;
            }
            return characters[Math.floor(Math.random() * characters.length)];
          })
          .join("");
        setDisplayText(next);
      } else {
        iteration += 1;
        if (iteration >= maxIterations) {
          setDisplayText(target);
          window.clearInterval(timer);
          return;
        }
        const next = target
          .split("")
          .map((char) => {
            if (char === " " || char === "," || char === "(" || char === ")") {
              return char;
            }
            return characters[Math.floor(Math.random() * characters.length)];
          })
          .join("");
        setDisplayText(next);
      }
    }, speed);

    return () => window.clearInterval(timer);
  }, [text, speed, maxIterations, sequential, characters, prefersReducedMotion]);

  return (
    <span className={className} aria-label={text}>
      <span aria-hidden="true">{displayText}</span>
    </span>
  );
}
