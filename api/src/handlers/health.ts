// GET /health. Proves the function, the HTTP API and the deploy work.
export const handler = async () => ({
  statusCode: 200,
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ ok: true, at: new Date().toISOString() }),
});
