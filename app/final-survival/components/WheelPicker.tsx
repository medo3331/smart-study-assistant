"use client";

import { useEffect, useRef } from "react";

export interface WheelOption<T extends string | number> {
  value: T;
  label: string;
  hint?: string;
}

interface WheelPickerProps<T extends string | number> {
  options: WheelOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  itemHeight?: number;
  accentClass?: string;
}

export function WheelPicker<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
  itemHeight = 52,
  accentClass = "border-amber-400/60 bg-amber-400/10 text-ink",
}: WheelPickerProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const selectedIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const targetTop = selectedIndex * itemHeight;
    if (Math.abs(el.scrollTop - targetTop) > 4) {
      el.scrollTo({ top: targetTop, behavior: "smooth" });
    }
  }, [selectedIndex, itemHeight]);

  const handleScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    const idx = Math.round(el.scrollTop / itemHeight);
    const clamped = Math.max(0, Math.min(options.length - 1, idx));
    const next = options[clamped];
    if (next && next.value !== value) {
      onChange(next.value);
    }
  };

  return (
    <div
      className="relative mx-auto w-full max-w-xs select-none overflow-hidden rounded-3xl border border-rule bg-paper-2/90 shadow-inner"
      style={{ height: itemHeight * 5 }}
    >
      {/* Top & bottom fade masks */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-20 bg-gradient-to-b from-paper-2 via-paper-2/80 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-20 bg-gradient-to-t from-paper-2 via-paper-2/80 to-transparent" />

      {/* Center selection lens */}
      <div
        className={`pointer-events-none absolute inset-x-3 top-1/2 z-0 -translate-y-1/2 rounded-2xl border-2 transition-colors duration-300 ${accentClass}`}
        style={{ height: itemHeight }}
      />

      {/* Scrollable wheel */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        role="listbox"
        aria-label={ariaLabel}
        className="relative z-20 h-full snap-y snap-mandatory overflow-y-auto scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{
          paddingTop: itemHeight * 2,
          paddingBottom: itemHeight * 2,
        }}
      >
        {options.map((opt) => {
          const isSelected = opt.value === value;
          return (
            <button
              key={String(opt.value)}
              type="button"
              role="option"
              aria-selected={isSelected}
              onClick={() => onChange(opt.value)}
              className={`flex w-full snap-center flex-col items-center justify-center transition-all duration-200 ${
                isSelected
                  ? "scale-105 font-extrabold text-ink"
                  : "scale-95 font-medium text-ink-soft/55 hover:text-ink-soft"
              }`}
              style={{ height: itemHeight }}
            >
              <span className="text-base leading-tight">{opt.label}</span>
              {opt.hint && isSelected && (
                <span className="mono text-[10px] font-bold text-ink-soft">{opt.hint}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
