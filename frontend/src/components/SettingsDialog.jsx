import { useEffect, useRef } from "react";
import { motion, useReducedMotion } from "motion/react";

export default function SettingsDialog({
  open,
  onClose,
  settings,
  themePreference,
  systemTheme,
  onSelectThemePreference,
}) {
  const dialogRef = useRef(null);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    const handleClose = () => {
      dialog.returnValue = "";
      onClose();
    };
    dialog.addEventListener("close", handleClose);

    if ("closedBy" in HTMLDialogElement.prototype) {
      return () => {
        dialog.removeEventListener("close", handleClose);
      };
    }

    const outside = (event) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const handlePointerDown = (event) => {
      pressedOutside = outside(event);
    };
    const handlePointerUp = (event) => {
      if (pressedOutside && outside(event)) {
        dialog.close();
      }
    };

    dialog.addEventListener("pointerdown", handlePointerDown);
    dialog.addEventListener("pointerup", handlePointerUp);
    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("pointerdown", handlePointerDown);
      dialog.removeEventListener("pointerup", handlePointerUp);
    };
  }, [onClose]);

  const currentChoice = themePreference || "system";

  return (
    <dialog
      ref={dialogRef}
      id="settings-dialog"
      closedby="any"
      aria-labelledby="settings-dialog-title"
    >
      <div className="dialog-body">
        <h2 id="settings-dialog-title">Settings</h2>
        <p className="helper-text">
          Read-only configuration loaded from your local .env file. Keys are never exposed to the
          browser.
        </p>
        <dl className="settings-list">
          <div className="settings-row">
            <dt>Active model</dt>
            <dd id="modal-model-name" className="mono">
              {settings.model || "Unavailable"}
            </dd>
          </div>
          <div className="settings-row">
            <dt>API key status</dt>
            <dd id="modal-key-status">
              {settings.key_configured
                ? "Configured (key kept on server)"
                : "Missing (add LLM_API_KEY to .env and restart)"}
            </dd>
          </div>
          <div className="settings-row settings-row-appearance">
            <dt>Appearance</dt>
            <dd>
              <div className="theme-segmented" role="radiogroup" aria-label="Appearance theme">
                {[
                  { value: "system", label: `System (${systemTheme})`, id: "theme-system-label" },
                  { value: "light", label: "Light" },
                  { value: "dark", label: "Dark" },
                ].map((opt) => {
                  const selected = currentChoice === opt.value;
                  return (
                    <label key={opt.value} className="theme-option">
                      {selected &&
                        (prefersReducedMotion ? (
                          <span className="theme-option-pill" aria-hidden="true" />
                        ) : (
                          <motion.span
                            layoutId="theme-segmented-pill"
                            className="theme-option-pill"
                            aria-hidden="true"
                            transition={{ type: "spring", stiffness: 220, damping: 28 }}
                          />
                        ))}
                      <input
                        type="radio"
                        name="theme-preference"
                        value={opt.value}
                        checked={selected}
                        onChange={() => onSelectThemePreference(opt.value)}
                      />
                      <span id={opt.id}>{opt.label}</span>
                    </label>
                  );
                })}
              </div>
            </dd>
          </div>
        </dl>
        <p className="helper-text">
          To switch providers or update keys, edit .env and restart the server.
        </p>
        <form method="dialog" className="dialog-actions">
          <button type="submit" className="btn btn-primary btn-sheen" value="close" autoFocus>
            Close
          </button>
        </form>
      </div>
    </dialog>
  );
}
