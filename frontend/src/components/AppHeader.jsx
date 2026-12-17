import { IconMoon, IconSliders, IconSun } from "./Icons";
import StatusStamp from "./StatusStamp";

function BrandMark() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="app-brand-mark"
    >
      <circle cx="3.5" cy="9" r="2" />
      <circle cx="9" cy="4.5" r="2" />
      <circle cx="14.5" cy="12" r="2" />
      <path d="M5.2 7.7 7.4 5.8M10.6 6l2.6 4.3" />
    </svg>
  );
}

export default function AppHeader({
  activeRun,
  settings,
  settingsError,
  effectiveTheme,
  historyCollapsed,
  onToggleHistoryDrawer,
  onNewRun,
  onToggleTheme,
  onOpenSettings,
}) {
  const statusBadge = settingsError ? (
    <StatusStamp status="failed" overrideText={settingsError} />
  ) : !settings.model ? (
    <StatusStamp status="pending" overrideText="Checking model..." />
  ) : (
    <StatusStamp
      status={settings.key_configured ? "completed" : "warning"}
      overrideText={
        settings.key_configured
          ? `Ready (${settings.model})`
          : `Missing API key (${settings.model})`
      }
    />
  );

  return (
    <header className="app-header">
      <div className="app-header-left">
        <button
          id="history-toggle-btn"
          type="button"
          className="btn btn-secondary btn-compact mobile-only"
          aria-expanded={historyCollapsed ? "false" : "true"}
          aria-controls="sidebar-drawer"
          onClick={onToggleHistoryDrawer}
        >
          History
        </button>

        <button
          type="button"
          className="app-brand-btn"
          onClick={onNewRun}
          title="Return to New workflow"
        >
          <BrandMark />
          <span className="app-brand-name">Workflow Studio</span>
        </button>

        <span className="app-breadcrumb-sep" aria-hidden="true">
          /
        </span>
        <span className="app-breadcrumb-context">
          {activeRun ? activeRun.title : "New workflow"}
        </span>
      </div>

      <div className="app-header-right">
        <button
          id="settings-status"
          type="button"
          className="app-status-btn"
          aria-label="Model connection status"
          onClick={onOpenSettings}
        >
          {statusBadge}
        </button>

        <button
          id="theme-toggle-btn"
          type="button"
          className="btn btn-secondary btn-compact"
          aria-label={effectiveTheme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          onClick={onToggleTheme}
        >
          {effectiveTheme === "dark" ? <IconSun /> : <IconMoon />}
          <span className="app-header-btn-label">
            {effectiveTheme === "dark" ? "Light" : "Dark"}
          </span>
        </button>

        <button
          id="open-settings-btn"
          type="button"
          className="btn btn-secondary btn-compact"
          onClick={onOpenSettings}
        >
          <IconSliders />
          <span className="app-header-btn-label">Settings</span>
        </button>
      </div>
    </header>
  );
}
