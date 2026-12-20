import React, { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";

/**
 * Smooth rolling odometer number display.
 * Hydrates immediately on initial non-zero mount, rolls smoothly via RAF cubic ease-out on updates,
 * and always lands on the exact target number.
 */
export default function RollingNumber({
  value = 0,
  formatter,
  masked = false,
  maskFn,
  prefix = "",
  className = ""
}) {
  const numVal = Number.isFinite(Number(value)) ? Number(value) : 0;
  const shouldReduceMotion = useReducedMotion();
  const [displayNum, setDisplayNum] = useState(numVal);
  const currentRef = useRef(numVal);
  const hydratedRef = useRef(numVal !== 0);
  const rafRef = useRef(null);

  useEffect(() => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const from = currentRef.current;
    const to = numVal;

    // Snap immediately when masked, reduced motion, unchanged, or first non-zero hydration from 0
    if (masked || shouldReduceMotion || from === to || (!hydratedRef.current && to !== 0)) {
      if (to !== 0) hydratedRef.current = true;
      currentRef.current = to;
      setDisplayNum(to);
      return;
    }

    const duration = 360;
    const startTs = performance.now();

    const step = (now) => {
      const t = Math.min(1, (now - startTs) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = t >= 1 ? to : from + (to - from) * eased;
      currentRef.current = next;
      setDisplayNum(next);
      if (t < 1) {
        rafRef.current = window.requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = window.requestAnimationFrame(step);

    return () => {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [numVal, masked, shouldReduceMotion]);

  const rawFormatted = formatter ? formatter(displayNum) : String(Math.round(displayNum));
  const finalText =
    masked && maskFn
      ? maskFn(formatter ? formatter(numVal) : String(Math.round(numVal)))
      : rawFormatted;

  const combined = `${prefix}${finalText}`;
  const rpMatch = !masked ? combined.match(/^([+\-−]?)(Rp\s+)(.+)$/) : null;

  return (
    <span className={`num-cell ${className}`}>
      {rpMatch ? (
        <>
          {rpMatch[1] && <span className="rp-sign">{rpMatch[1]}</span>}
          <span className="rp-prefix">{rpMatch[2].trim()}</span>
          <span className="rp-digits">{rpMatch[3]}</span>
        </>
      ) : (
        combined
      )}
    </span>
  );
}
