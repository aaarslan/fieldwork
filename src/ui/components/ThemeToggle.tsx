import { useEffect, useState } from "react"

type ThemeMode = "light" | "dark"

function getInitialTheme(): ThemeMode {
  if (typeof document === "undefined") return "light"
  return document.documentElement.classList.contains("dark") ? "dark" : "light"
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme)

  useEffect(() => {
    const root = document.documentElement
    root.classList.remove("light", "dark")
    root.classList.add(theme)
    try {
      localStorage.setItem("fieldwork-theme", theme)
    } catch {
      // ignore storage failure in private contexts
    }
  }, [theme])

  return (
    <button
      type="button"
      className="fw-theme-btn mono"
      onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
      aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
    >
      {theme === "light" ? "Dark theme" : "Light theme"}
    </button>
  )
}
