import { useEffect, useRef } from "react";

import { cn } from "@/lib/utils";

export type WaveformMode = "idle" | "listening" | "thinking" | "speaking";

interface VoiceWaveformProps {
  mode: WaveformMode;
  /** Live loudness between 0 and 1; read through a ref so it never re-renders. */
  levelRef: React.RefObject<number>;
  bars?: number;
  className?: string;
}

const BASE_ENERGY: Record<WaveformMode, number> = {
  idle: 0.06,
  listening: 0.22,
  thinking: 0.14,
  speaking: 0.35,
};

/** Animated audio bars driven by real levels when available, otherwise by a gentle rhythm. */
export function VoiceWaveform({ mode, levelRef, bars = 28, className }: VoiceWaveformProps) {
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let energy = 0.1;
    let frame = 0;
    const draw = (time: number) => {
      const current = modeRef.current;
      const level = levelRef.current ?? 0;
      const target = BASE_ENERGY[current] + level * 0.75;
      energy += (target - energy) * 0.12;
      // Let reported peaks fade so bursts look natural.
      if (levelRef.current) levelRef.current = level * 0.9;
      barRefs.current.forEach((bar, index) => {
        if (!bar) return;
        const position = index / (bars - 1);
        const envelope = Math.sin(Math.PI * position) ** 0.8;
        const wave =
          current === "thinking"
            ? 0.5 + 0.5 * Math.sin(time / 260 - position * 6)
            : 0.55 +
              0.25 * Math.sin(time / 140 + index * 1.7) +
              0.2 * Math.sin(time / 230 + index * 0.6);
        const height = reduceMotion ? 0.25 : Math.max(0.06, envelope * wave * energy * 2.2);
        bar.style.transform = `scaleY(${Math.min(1, height)})`;
      });
      frame = window.requestAnimationFrame(draw);
    };
    frame = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(frame);
  }, [bars, levelRef]);

  return (
    <div
      aria-hidden="true"
      className={cn("flex h-24 items-center justify-center gap-[5px]", className)}
    >
      {Array.from({ length: bars }, (_, index) => (
        <span
          key={index}
          ref={(element) => {
            barRefs.current[index] = element;
          }}
          className={cn(
            "h-full w-[4px] origin-center rounded-full transition-colors duration-500",
            mode === "speaking"
              ? "bg-primary"
              : mode === "listening"
                ? "bg-primary/80"
                : "bg-muted-foreground/50",
          )}
          style={{ transform: "scaleY(0.06)" }}
        />
      ))}
    </div>
  );
}
