// e2e/standin/serve.js
// Puts a stand-in server in place of fetch. Anything a page asks that no
// route answers is a 404, as it would be, and is listed so it gets noticed:
// window.__harnessRequests holds every request and how it was answered.

/**
 * @param {Array<{verb: string, pattern: RegExp, feed?: string|null, full?: boolean,
 *   answer: (match: RegExpExecArray, body: object, url: string, headers?: HeadersInit) => {status: number, body: object} | Promise<{status: number, body: object}>}>} routes
 *   first match wins; `full` routes are matched with the query string, the rest without
 * @param {{failing?: Set<string>, delay?: number}} [options]  feeds named in `failing` answer 500
 */
export function serve(routes, { failing = new Set(), delay = 0 } = {}) {
  window.__harnessRequests = [];
  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || 'GET').toUpperCase();
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const bare = path.split('?')[0];
    let sent = {};
    // A multipart upload reaches the route as the FormData it was sent as.
    if (init.body instanceof FormData) sent = init.body;
    else { try { sent = init.body ? JSON.parse(init.body) : {}; } catch { sent = {}; } }
    if (delay) await new Promise((r) => setTimeout(r, delay));
    for (const route of routes) {
      const match = route.verb === method ? route.pattern.exec(route.full ? path : bare) : null;
      if (!match) continue;
      const { status, body, text, contentType } = await (route.feed && failing.has(route.feed)
        ? { status: 500, body: { success: false, message: 'Internal error' } }
        : route.answer(match, sent, url, init.headers));
      window.__harnessRequests.push(`${status} ${method} ${path}`);
      // A file answer (a CSV export) is sent as it is, with its own type.
      if (text != null) return new Response(text, { status, headers: { 'Content-Type': contentType || 'text/plain' } });
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    }
    window.__harnessRequests.push(`404 ${method} ${path}`);
    return new Response(JSON.stringify({ success: false, message: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  };
}
