(function () {
  try {
    var saved = localStorage.getItem("fieldwork-theme")
    var prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches
    var cls =
      saved === "dark" || saved === "light"
        ? saved
        : prefersDark
          ? "dark"
          : "light"
    document.documentElement.classList.add(cls)
  } catch {
    // ignore storage errors
  }
})()
