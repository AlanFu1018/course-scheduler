// Same-origin gateway for the scheduler and the syllabus service.
const PlannerAPI = (() => {
  async function request(path, { params, method = "GET", body, signal } = {}) {
    const url = "/api/" + path + (params ? "?" + new URLSearchParams(params) : "");
    const response = await fetch(url, {
      method, signal, cache: "no-store",
      ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const json = response.headers.get("content-type")?.includes("application/json");
    const data = json ? await response.json() : null;
    if (!response.ok || !json) {
      const error = new Error(data?.error || `API 無法使用（HTTP ${response.status}）`);
      error.status = response.status;
      error.missingRoute = !json && (response.status === 404 || response.ok);
      throw error;
    }
    return data;
  }

  const get = (path, user_id, signal) => request(path, { params: { user_id }, signal });
  const post = (path, body) => request(path, { method: "POST", body });
  async function analyzePlan(body, onProgress, path = "plans") {
    const controller = new AbortController();
    let timer;
    async function poll() {
      try {
        const snapshot = await get("planning-progress", body.user_id, controller.signal);
        if (snapshot && !controller.signal.aborted) onProgress?.(snapshot.message, snapshot);
      } catch { /* The POST determines the outcome even if a progress read fails. */ }
      if (!controller.signal.aborted) timer = setTimeout(poll, 1000);
    }
    try {
      const result = post(path, body);
      poll();
      return await result;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }
  return { request, get, post, provider: "api", analyzePlan };
})();
window.NCUAnalysisEngine = PlannerAPI;
