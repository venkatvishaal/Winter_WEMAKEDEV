export interface Reply {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export const json = (statusCode: number, body: unknown): Reply => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** Every error reply has the shape {"error":{"code","message"}}. */
export const fail = (statusCode: number, code: string, message: string): Reply =>
  json(statusCode, { error: { code, message } });

/** The fields we read from an API Gateway HTTP API (payload 2.0) event. */
export interface ApiEvent {
  routeKey: string;
  headers: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined>;
  pathParameters?: Record<string, string | undefined>;
  body?: string;
  requestContext?: { http?: { sourceIp?: string } };
  isBase64Encoded?: boolean;
}

/** Parsed JSON body, or undefined if it is not JSON (zod then refuses it). */
export function readBody(event: ApiEvent): unknown {
  try {
    return JSON.parse(event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString() : (event.body ?? ""));
  } catch {
    return undefined;
  }
}
