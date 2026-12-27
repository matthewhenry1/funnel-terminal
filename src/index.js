export default {
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname !== "/" && pathname !== "/health") {
      return new Response("Not found", { status: 404 });
    }
    if (!["GET", "HEAD"].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    const response = pathname === "/health"
      ? Response.json({ status: "ok" })
      : new Response("Market overview · Data feeds disconnected");
    return request.method === "HEAD"
      ? new Response(null, { headers: response.headers })
      : response;
  },
};
