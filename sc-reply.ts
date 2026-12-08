// How a response is written. Core's JSON answers are `application/json`; a route that returns a string is text.
export function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** core's response-format hook (src/middleware/response-format.ts) wraps a 2xx object that has no boolean `success`: { success, data, ...body }.
 *  It does not run for a plugin route, so the list route does it itself. */
export const standard = (body: object): Response => reply({ success: true, data: body, ...body });

/** The markdown route returns a string; core's server labels it `application/json` (measured, tests/wire.test.ts), so the plugin does too. */
export const text = (body: string): Response => new Response(body, { headers: { 'content-type': 'application/json' } });
