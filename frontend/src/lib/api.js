/**
 * HTTP and SSE client helpers for the local studio API.
 */

export function safeParseJson(raw) {
  if (typeof raw !== "string" || !raw) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function parseErrorResponse(response) {
  try {
    const payload = await response.json();
    if (payload && payload.error) {
      return payload.error;
    }
  } catch {
    // Fall back to status text when response body is not JSON.
  }
  return {
    code: "unknown",
    message: response.statusText || "Request failed.",
  };
}

export async function apiGet(path) {
  const response = await fetch(path, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    const error = await parseErrorResponse(response);
    throw Object.assign(new Error(error.message), { error, status: response.status });
  }
  return response.json();
}

export async function apiPost(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await parseErrorResponse(response);
    throw Object.assign(new Error(error.message), { error, status: response.status });
  }
  return response.json();
}

export async function apiPatch(path, body) {
  const response = await fetch(path, {
    method: "PATCH",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await parseErrorResponse(response);
    throw Object.assign(new Error(error.message), { error, status: response.status });
  }
  return response.json();
}

export async function apiDelete(path) {
  const response = await fetch(path, {
    method: "DELETE",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    const error = await parseErrorResponse(response);
    throw Object.assign(new Error(error.message), { error, status: response.status });
  }
  return response.json();
}

export function openRunEvents(runId, afterEventId = 0) {
  const safeAfter = Math.max(0, Number(afterEventId) || 0);
  const url = `/api/runs/${encodeURIComponent(runId)}/events?after=${safeAfter}`;
  return new EventSource(url);
}
