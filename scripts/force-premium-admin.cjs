/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('fs');
const path = require('path');
const { createClient } = require(path.resolve(__dirname, '../apps/desktop/node_modules/@supabase/supabase-js'));

function loadEnv(filePath) {
  const envRaw = fs.readFileSync(filePath, 'utf8');
  for (const line of envRaw.split(/\r?\n/)) {
    if (!line || line.trim().startsWith('#') || !line.includes('=')) continue;
    const idx = line.indexOf('=');
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim().replace(/^"|"$/g, '');
    process.env[key] = value;
  }
}

async function run() {
  const envPath = path.resolve(__dirname, '../apps/desktop/.env');
  loadEnv(envPath);

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRole) {
    throw new Error('SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY ausentes no .env.');
  }

  const userId = process.argv[2] || '945fbd9d-8447-4706-83e5-8541461e2dbf';
  const client = createClient(supabaseUrl, serviceRole, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  let lastError = null;
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    try {
      const idempotencyKey = `manual-${Date.now()}-${attempt}`;

      const settings = await client
        .from('premium_slot_settings')
        .update({ enabled: true, entry_cost_points: 10000, duration_seconds: 28800 })
        .eq('id', 1)
        .select('*')
        .single();
      if (settings.error) throw settings.error;

      const upsertState = await client
        .from('user_points_state')
        .upsert({ user_id: userId, total_points: 10000, reserved_points: 0 }, { onConflict: 'user_id' });
      if (upsertState.error) throw upsertState.error;

      const updateState = await client
        .from('user_points_state')
        .update({ total_points: 10000, reserved_points: 0 })
        .eq('user_id', userId);
      if (updateState.error) throw updateState.error;

      await client.rpc('premium_queue_leave', { p_user_id: userId, p_reason: 'reset_for_requeue' });

      const join = await client.rpc('premium_queue_join', {
        p_user_id: userId,
        p_idempotency_key: idempotencyKey
      });
      if (join.error) throw join.error;

      const points = await client.rpc('points_get_state', { p_user_id: userId });
      if (points.error) throw points.error;

      const premium = await client.rpc('premium_get_state', { p_user_id: userId });
      if (premium.error) throw premium.error;

      console.log(JSON.stringify({
        ok: true,
        attempt,
        totalPoints: points.data.totalPoints,
        reservedPoints: points.data.reservedPoints,
        availablePoints: points.data.availablePoints,
        premiumEnabled: premium.data.enabled,
        premiumCost: premium.data.entryCostPoints,
        premiumDuration: premium.data.durationSeconds,
        myStatus: premium.data.myStatus,
        queueSize: premium.data.queueSize
      }, null, 2));
      return;
    } catch (error) {
      lastError = error;
      console.log(JSON.stringify({
        ok: false,
        attempt,
        message: typeof error?.message === 'string' ? error.message : String(error),
        detail: error && typeof error === 'object' ? {
          name: error.name,
          status: error.status,
          code: error.code,
          hint: error.hint,
          details: error.details,
          rawMessage: error.message
        } : null
      }));
    }
  }

  throw lastError;
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
