# AGENTS.md: rules for the coding agent

## Source of truth

Read the relevant parts of `docs/` before changing code: `PRD.md`, `DESIGN.md`, `ARCHITECTURE.md`, `DATABASE.md`, `API.md`, `IMPLEMENTATION_PLAN.md`. If they conflict or something blocking is unclear, stop and ask. Do not change requirements silently.

## Working method

1. Inspect existing code and reuse its patterns.
2. Do one task from the implementation plan at a time.
3. Keep the change small. No unrelated rewrites, renames or reformatting.
4. Run the tests and report what changed, what passed and what is left.

## Code quality and naming

* Python: `snake_case` functions, `PascalCase` classes, `UPPER_CASE` constants. Format and lint with `ruff`.
* JavaScript: ES modules, `camelCase`, no global variables.
* Short functions, one responsibility each. Comments explain why.
* Add type hints to all Python functions. Validate API data with Pydantic models.

## Structure and reuse

* Follow the folders in `ARCHITECTURE.md`.
* Routes hold no agent logic. `agents/` imports nothing from the web layer. Only `repository.py` runs SQL.
* Reuse existing UI components and the design tokens in `DESIGN.md`. No one-off colors or spacing.

## Dependencies

* Lock exact versions in `requirements.txt`.
* Ask before adding a package. Do not upgrade AutoGen without approval.
* Do not use the AutoGen 0.4 or AG2 1.x APIs.

## Agent rules

* Keep `initiate_chats` and the three agent pairs.
* Verify AutoGen method signatures in the installed package before overriding or hooking them.
* Keep every turn cap. Never pass an empty summary forward.
* Do not add LLM function calling without approval.

## Errors

* Use the error codes in the documents. Never swallow exceptions.
* Show the user a readable message; log the traceback locally.

## Security and secrets

* Never hardcode, print, log, store or commit keys. Never put the key into process environment variables.
* `.env`, `data/` and `workspace/` are in `.gitignore`.
* Bind only to `127.0.0.1`. Keep the `Host`, `Origin` and content type checks.
* Use parameterized SQL.
* Sanitize Markdown with DOMPurify. Never insert unsanitized text as HTML.
* Treat headlines and model output as untrusted.
* Generated code runs only in the run's work folder, with the timeout.

## Testing

* Add tests with each feature. Automated tests never call a real LLM or the internet.
* Do not delete or weaken a test to make it pass.

## Documentation

Update the matching document when behaviour, schema or API changes, after approval. Keep `README.md` setup steps working on Windows.

## Git

* One branch or commit per task, with a clear message.
* Review the diff before committing.
* No force push, history rewrite or destructive command without permission.

## Commands

```
py -3.11 -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
ruff check .
pytest
python -m app.main
```
