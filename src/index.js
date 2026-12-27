import { queryOverview } from "./overview/fixtures.js";

export default {
  fetch(request, env) {
    const { pathname, searchParams } = new URL(request.url);
    if (!["/", "/health", "/api/overview"].includes(pathname)) {
      return new Response("Not found", { status: 404 });
    }
    if (!["GET", "HEAD"].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    if (pathname === "/") return env.ASSETS.fetch(request);

    let response;
    if (pathname === "/health") {
      response = Response.json({ status: "ok" });
    } else {
      const cursor = searchParams.get("cursor") ?? "0";
      response = /^[0-3]$/.test(cursor)
        ? Response.json(queryOverview(Number(cursor)))
        : Response.json({ error: "cursor must be an integer from 0 through 3" }, { status: 400 });
    }

    return request.method === "HEAD"
      ? new Response(null, { status: response.status, headers: response.headers })
      : response;
  },
};
