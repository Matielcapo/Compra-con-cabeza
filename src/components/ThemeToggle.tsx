"use client";

import { useEffect, useState } from "react";

type ThemeMode = "light" | "dark";

const STORAGE_KEY = "ccc-theme";

function readDomTheme(): ThemeMode {
  if (typeof document === "undefined") return "light";
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setTheme(readDomTheme());
    setMounted(true);

    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handleMediaChange = (event: MediaQueryListEvent) => {
      try {
        const stored = window.localStorage.getItem(STORAGE_KEY);
        if (stored === "light" || stored === "dark") return;
      } catch {
        // Ignorar si localStorage no está disponible
      }
      const next: ThemeMode = event.matches ? "dark" : "light";
      document.documentElement.dataset.theme = next;
      setTheme(next);
    };

    mq.addEventListener?.("change", handleMediaChange);
    return () => {
      mq.removeEventListener?.("change", handleMediaChange);
    };
  }, []);

  const isDark = mounted && theme === "dark";
  const label = isDark ? "Activar modo claro" : "Activar modo oscuro";

  const handleToggle = () => {
    const current = readDomTheme();
    const next: ThemeMode = current === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignorar si localStorage está bloqueado
    }
    setTheme(next);
  };

  return (
    <button
      type="button"
      className="theme-toggle-btn"
      onClick={handleToggle}
      aria-label={label}
      title={label}
      aria-pressed={isDark}
    >
      <span className="theme-toggle-icon-stage" aria-hidden="true">
        {/* Lunita creciente (visible en modo claro) */}
        <svg
          className="theme-toggle-svg theme-toggle-moon"
          viewBox="0 0 28 28"
          width="22"
          height="22"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M19.8 16.9A7.6 7.6 0 0 1 11.1 8.2a7.6 7.6 0 0 1 .55-2.85A8.2 8.2 0 1 0 22.65 16.35a7.6 7.6 0 0 1-2.85.55Z"
            fill="#ebe1c8"
            stroke="#334155"
            strokeWidth="1.85"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Estrellita grande */}
          <path
            d="M20.2 5.2v3.4M18.5 6.9h3.4"
            stroke="#d49b4b"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
          {/* Chispita pequeña */}
          <circle cx="23.2" cy="11.1" r="1.2" fill="#d49b4b" />
        </svg>

        {/* Solcito cálido (visible en modo oscuro) */}
        <svg
          className="theme-toggle-svg theme-toggle-sun"
          viewBox="0 0 28 28"
          width="22"
          height="22"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <circle
            cx="14"
            cy="14"
            r="5.2"
            fill="#f3c979"
            stroke="#f7dca3"
            strokeWidth="1.5"
          />
          <circle cx="12.5" cy="12.5" r="1.15" fill="#fff4d6" opacity="0.85" />
          <g stroke="#f3c979" strokeWidth="1.95" strokeLinecap="round">
            <line x1="14" y1="3.4" x2="14" y2="5.7" />
            <line x1="14" y1="22.3" x2="14" y2="24.6" />
            <line x1="3.4" y1="14" x2="5.7" y2="14" />
            <line x1="22.3" y1="14" x2="24.6" y2="14" />
            <line x1="6.5" y1="6.5" x2="8.15" y2="8.15" />
            <line x1="19.85" y1="19.85" x2="21.5" y2="21.5" />
            <line x1="21.5" y1="6.5" x2="19.85" y2="8.15" />
            <line x1="8.15" y1="19.85" x2="6.5" y2="21.5" />
          </g>
        </svg>
      </span>
    </button>
  );
}
