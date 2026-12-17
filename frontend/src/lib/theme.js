/**
 * Color-scheme preference persistence, <meta name="color-scheme"> sync,
 * and concrete CSS color resolution for Canvas & WebGL2 components.
 */

export const COLOR_SCHEME_KEY = "color-scheme";

export const BRASS_DOT_COLORS = {
  dark: { baseColor: "#262833", activeColor: "#E5A93C", crosshairColor: "#A0A2B0" },
  light: { baseColor: "#D8D3C2", activeColor: "#A16207", crosshairColor: "#6B675C" },
};

export function getStoredTheme() {
  try {
    const value = window.localStorage.getItem(COLOR_SCHEME_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

export function setStoredTheme(value) {
  try {
    if (value === "light" || value === "dark") {
      window.localStorage.setItem(COLOR_SCHEME_KEY, value);
    } else {
      window.localStorage.removeItem(COLOR_SCHEME_KEY);
    }
  } catch {
    // Ignore storage access errors while still applying in-page scheme.
  }
}

export function getSystemTheme() {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function getEffectiveTheme(stored = getStoredTheme(), system = getSystemTheme()) {
  return stored || system;
}

export function applyMetaColorScheme(stored) {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute("content", stored || "light dark");
  }
}

export function computeNextTogglePreference(stored, system) {
  const currentEffective = getEffectiveTheme(stored, system);
  const target = currentEffective === "dark" ? "light" : "dark";
  return target === system ? null : target;
}

export function resolveThemeTokenColor(
  varName,
  effectiveTheme = getEffectiveTheme(),
  fallback = "#1A1714",
) {
  const isDark = String(effectiveTheme || "").startsWith("dark");
  const suffix = isDark ? "-dark" : "-light";
  const styles = getComputedStyle(document.documentElement);
  const concrete = styles.getPropertyValue(`${varName}${suffix}`).trim();
  if (concrete && !concrete.includes("light-dark(")) {
    return concrete;
  }

  const probe = document.createElement("span");
  probe.style.color = `var(${varName})`;
  probe.style.display = "none";
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  return computed || fallback;
}
