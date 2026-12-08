// The input checks core gets from the TypeBox schemas of src/routes/schedule/model.ts (createBody, updateBody, listQuery).
// A plugin route has no schema, so the same rules live here and a refusal answers 422 with the same fields as core's
// error middleware does. Not reproduced: TypeBox's long `errors` array. The first failing field in schema order is reported.
//
//   createBody: date string (min 1), event string (min 1), time? string, notes? string, recurring? daily|weekly|monthly
//   updateBody: the same, none required, and status? pending|done|cancelled
//   listQuery:  date? from? to? filter? string, status? pending|done|cancelled|all, limit? string
// Unknown keys are ignored, as in core.

type Kind = 'string' | 'text' | 'enum';
type Field = { key: string; kind: Kind; required?: boolean; values?: string[]; summary?: string };
export type Shape = { on: 'body' | 'query'; fields: Field[] };
export type Refusal = { on: Shape['on']; property: string; message: string; summary: string };

const RECURRING = ['daily', 'weekly', 'monthly'];
const STATUS = ['pending', 'done', 'cancelled'];

export const CREATE: Shape = { on: 'body', fields: [
  { key: 'date', kind: 'text', required: true }, { key: 'event', kind: 'text', required: true },
  { key: 'time', kind: 'string' }, { key: 'notes', kind: 'string' }, { key: 'recurring', kind: 'enum', values: RECURRING },
] };
export const UPDATE: Shape = { on: 'body', fields: [
  { key: 'date', kind: 'text' }, { key: 'event', kind: 'text' }, { key: 'time', kind: 'string' }, { key: 'notes', kind: 'string' },
  { key: 'recurring', kind: 'enum', values: RECURRING }, { key: 'status', kind: 'enum', values: STATUS },
] };
export const LIST: Shape = { on: 'query', fields: [
  { key: 'date', kind: 'string' }, { key: 'from', kind: 'string' }, { key: 'to', kind: 'string' }, { key: 'filter', kind: 'string' },
  // TypeBox words the optional union of a union and a literal this way; it is what core answers.
  { key: 'status', kind: 'enum', values: [...STATUS, 'all'], summary: "Property 'status' should be one of: 'undefined', 'string'" },
  { key: 'limit', kind: 'string' },
] };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function check(field: Field, value: unknown, on: Shape['on']): Refusal | null {
  const at = { on, property: `/${field.key}` };
  if (field.kind === 'enum') {
    if (typeof value === 'string' && field.values!.includes(value)) return null;
    return { ...at, message: 'Expected union value', summary: field.summary ?? `Property '${field.key}' should be one of: ${field.values!.map(() => "'string'").join(', ')}` };
  }
  if (typeof value !== 'string') return { ...at, message: 'Expected string', summary: `Expected property '${field.key}' to be string but found: ${String(value)}` };
  if (field.kind === 'text' && value.length < 1) return { ...at, message: 'Expected string length greater or equal to 1', summary: 'Expected string length greater or equal to 1' };
  return null;
}

/** The first rule the value breaks, or null when it passes. `value` is what the route got as `body` or `query`. */
export function refuse(shape: Shape, value: unknown): Refusal | null {
  if (value === undefined || value === null) return { on: shape.on, property: 'root', message: 'Expected object', summary: 'Expected object' };
  const given = isObject(value) ? value : {};   // an array, a number or a string has none of the keys
  for (const field of shape.fields) {
    const v = given[field.key];
    if (v === undefined) {
      if (field.required) return { on: shape.on, property: `/${field.key}`, message: 'Expected string', summary: `Expected property '${field.key}' to be string but found: undefined` };
      continue;
    }
    const bad = check(field, v, shape.on);
    if (bad) return bad;
  }
  return null;
}

/** What core's 422 shows as `found`: the value cut to the schema's keys in the schema's order ({} for a non-object, null for null). */
function found(shape: Shape, value: unknown): unknown {
  if (value === null) return null;
  if (!isObject(value)) return {};
  return Object.fromEntries(shape.fields.filter((f) => f.key in value).map((f) => [f.key, value[f.key]]));
}

/** Elysia's own validation error as its `.message` carries it: the fields, pretty-printed, without the long `errors` array. */
export function validationMessage(shape: Shape, value: unknown, refusal: Refusal): string {
  const expected = Object.fromEntries(shape.fields.filter((f) => f.required).map((f) => [f.key, ' ']));
  const out: Record<string, unknown> = { type: 'validation', ...refusal, expected };
  if (value !== undefined) out.found = found(shape, value);
  return JSON.stringify(out, null, 2);
}

/** The 422 as the server shows it: core's error middleware (src/middleware/errors.ts) does not run for a plugin route, so the
 *  plugin builds the envelope. The correlation id is the request's own, else a new one, as in core. */
export function validationResponse(shape: Shape, value: unknown, refusal: Refusal, request?: Request): Response {
  const correlationId = request?.headers.get('x-request-id') ?? request?.headers.get('x-correlation-id') ?? crypto.randomUUID();
  const body = { success: false, error: 'Unprocessable Entity', code: 422, details: { message: validationMessage(shape, value, refusal), correlationId } };
  return new Response(JSON.stringify(body), { status: 422, headers: { 'content-type': 'application/json', 'x-request-id': correlationId, 'x-correlation-id': correlationId } });
}
