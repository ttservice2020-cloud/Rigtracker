import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type, x-rigtracker-worker",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: corsHeaders });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (request.method !== "POST") return reply(405, { message: "Use POST to delete your account." });

  const token = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return reply(503, { message: "Account deletion is unavailable." });

  const auth = { persistSession: false, autoRefreshToken: false };
  const service = createClient(url, serviceKey, { auth });
  const workerToken = request.headers.get("x-rigtracker-worker");
  if (workerToken) {
    const { data: due, error } = await service.rpc("claim_account_deletions", { worker_token: workerToken });
    if (error) return reply(error.code === "42501" ? 403 : 503, { message: "Could not claim queued deletions." });
    const results = await Promise.allSettled((due as string[]).map(id => service.auth.admin.deleteUser(id, true)));
    const failures = results.filter(result => result.status === "rejected" || result.value.error).length;
    if (failures) console.error("Queued driver deletions will be retried:", failures);
    return reply(failures ? 503 : 200, { processed: results.length - failures });
  }

  if (!token) return reply(401, { message: "Sign in again to manage account deletion." });
  const client = createClient(url, anonKey, { auth });
  const { data: { user }, error: authError } = await client.auth.getUser(token);
  if (authError || !user) return reply(401, { message: "Sign in again to delete your account." });
  if (user.app_metadata.account_type === "fleet_employee" || !user.email || /@fleet-login\.rigtrackerpro\.com$/i.test(user.email)) {
    return reply(403, { message: "Fleet-managed accounts are managed by their fleet." });
  }

  const { id: driverId, email } = user;
  const payload = await request.json().catch(() => null);
  const action = payload?.action;
  if (action !== "status" && action !== "reactivate" && action !== "schedule") {
    return reply(400, { message: "Choose a valid account deletion action." });
  }

  if (action === "schedule") {
    const failure = await verifyPassword();
    if (failure) return failure;
  }
  const { data: deleteAfter, error } = await service.rpc("standalone_account_deletion", {
    target: user.id, action,
  });
  if (error?.code === "42501") return reply(403, { message: "Fleet-managed accounts are managed by their fleet." });
  if (error) return reply(503, { message: "Could not update account deletion. Try again." });
  return reply(200, { deleteAfter, canReactivate: !!deleteAfter && Date.parse(deleteAfter) > Date.now() });

  async function verifyPassword() {
    const password = payload?.password;
    if (payload?.confirmation !== "DELETE" || typeof password !== "string" || !password || password.length > 1024) {
      return reply(400, { message: "Enter your current password and type DELETE to confirm." });
    }

    const { data: verified, error: passwordError } = await client.auth.signInWithPassword({ email, password });
    if (passwordError || verified.user?.id !== driverId) {
      return reply(passwordError?.status === 429 ? 429 : 403, {
        message: passwordError?.status === 429 ? "Too many attempts. Try again later." : "Could not verify your current password.",
      });
    }
    await client.auth.signOut({ scope: "local" });
    return null;
  }
});
