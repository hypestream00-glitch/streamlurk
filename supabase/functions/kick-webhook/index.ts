// StreamLurk Kick webhook endpoint (separate from OAuth callback)
// URL expected in Kick portal: /functions/v1/kick-webhook

Deno.serve(async (request) => {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  let payload: unknown = null;
  try {
    payload = await request.json();
  } catch {
    return new Response('Invalid payload', { status: 400 });
  }

  // TODO: validate Kick webhook signature when production secret is configured.
  // Keep response fast to avoid retries from provider.
  console.warn('[kick-webhook] event received', JSON.stringify({
    hasPayload: payload !== null,
    type: typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>).type ?? null : null
  }));

  // TODO: update live status cache, invalidate channel cache and trigger reconcile.
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
});
