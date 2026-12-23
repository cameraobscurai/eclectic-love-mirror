// A server function that refuses a request with `throw new Response(...)` hands
// that Response back to the browser as an ordinary return value, so the caller
// carries on as if it had saved. This turns it into a thrown Error.

export async function throwIfRefused(result: unknown): Promise<void> {
  if (typeof Response === "undefined" || !(result instanceof Response) || result.status < 400) {
    return;
  }
  const message = await result
    .clone()
    .text()
    .catch(() => "");
  throw new Error(message.trim() || `The request was refused (${result.status}).`);
}
