"use client";

import React from "react";
import { useTheme } from "@/theme/ThemeProvider";

/**
 * Notes chrome — shared header, status chips and the light/dark switch.
 *
 * The switch drives the site's own theme system (`data-mode` on <html>) rather
 * than a parallel one, so a student who picks dark here sees every other page
 * dark too, and the choice survives a reload.
 */

export function NotesThemeToggle() {
  const { mode, setMode } = useTheme();
  const isLight = mode === "light";

  return (
    <div className="notes-theme-toggle" role="group" aria-label="نمط الألوان">
      <button
        type="button"
        data-active={isLight}
        aria-pressed={isLight}
        aria-label="النمط الفاتح"
        title="النمط الفاتح"
        onClick={() => setMode("light")}
      >
        ☀
      </button>
      <button
        type="button"
        data-active={!isLight}
        aria-pressed={!isLight}
        aria-label="النمط الداكن"
        title="النمط الداكن"
        onClick={() => setMode("dark")}
      >
        ☾
      </button>
    </div>
  );
}

export function NotesChip({
  tone,
  children,
  title,
}: {
  tone?: "ok" | "warn" | "danger";
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <span className="notes-chip" data-tone={tone} title={title}>
      {children}
    </span>
  );
}

export function NotesHeader({
  title,
  subtitle,
  chips,
}: {
  title: string;
  subtitle?: string;
  chips?: React.ReactNode;
}) {
  return (
    <header className="notes-header">
      <h1 className="notes-title">{title}</h1>
      <div className="notes-spacer" />
      {chips}
      <NotesThemeToggle />
      {subtitle ? <p className="notes-sub">{subtitle}</p> : null}
    </header>
  );
}
