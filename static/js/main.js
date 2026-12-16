import { apiGet } from "./api.js";
import { announceStatus, clearElement, createElement } from "./dom.js";

async function loadSettingsBanner() {
  const container = document.getElementById("settings-status");
  if (!container) {
    return;
  }

  try {
    const settings = await apiGet("/api/settings");
    clearElement(container);

    const statusBadge = createElement("span", {
      className: "status-label",
      text: settings.key_configured
        ? `Ready (${settings.model})`
        : `Missing API key (${settings.model})`,
      attrs: {
        "data-status": settings.key_configured ? "completed" : "warning",
      },
    });
    container.appendChild(statusBadge);

    if (!settings.key_configured) {
      const notice = createElement("p", {
        className: "helper-text",
        text: "No model API key found. Add it to your .env file and restart.",
      });
      container.appendChild(notice);
    }

    announceStatus(`Loaded settings for model ${settings.model}`);
  } catch (err) {
    clearElement(container);
    container.appendChild(
      createElement("p", {
        className: "field-error",
        text: err.message || "Unable to reach the local app.",
      }),
    );
  }
}

document.addEventListener("DOMContentLoaded", () => {
  void loadSettingsBanner();
});
