import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function signPayload(payload: Record<string, unknown>, secret: string) {
  const encoded = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(encoded)));
  return encoded + "." + bytesToBase64Url(signature);
}

async function readSignedPayload(token: string, secret: string) {
  const [encoded, suppliedSignature] = token.split(".");
  if (!encoded || !suppliedSignature) throw new Error("Invalid processing session.");
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(encoded)));
  const supplied = base64UrlToBytes(suppliedSignature);
  if (expected.length !== supplied.length || !expected.every((value, index) => value === supplied[index])) {
    throw new Error("Invalid processing session.");
  }
  const payload = JSON.parse(decoder.decode(base64UrlToBytes(encoded)));
  if (!payload.uid || !payload.rid || !payload.exp || payload.exp < Date.now()) {
    throw new Error("This processing session has expired. Please start again.");
  }
  return payload as { uid: string; rid: string; path: string | null; exp: number };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const publishableKeysRaw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
    const publishableKey = Deno.env.get("SUPABASE_ANON_KEY")
      || (publishableKeysRaw ? JSON.parse(publishableKeysRaw).default : "");
    const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
      || (secretKeysRaw ? JSON.parse(secretKeysRaw).default : "");
    const falKey = Deno.env.get("FAL_KEY");

    if (!supabaseUrl || !publishableKey || !serviceKey || !falKey) {
      return json({ error: "STEM service is not configured yet. Check the Edge Function secrets." }, 503);
    }

    const authorization = request.headers.get("Authorization");
    if (!authorization) return json({ error: "Please sign in to Frequency first." }, 401);

    const userClient = createClient(supabaseUrl, publishableKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) return json({ error: "Your Frequency session has expired. Sign in again." }, 401);
    const user = userData.user;
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const body = await request.json();
    const action = body?.action;

    const removeTemporaryUpload = async (path: string | null) => {
      if (path && path.startsWith(user.id + "/stem-temp/")) {
        await admin.storage.from("stem-temp").remove([path]);
      }
    };

    if (action === "submit") {
      const audioUrl = String(body.audioUrl || "");
      const storagePath = body.storagePath ? String(body.storagePath) : null;
      if (![supabaseUrl + "/storage/v1/object/sign/audio/", supabaseUrl + "/storage/v1/object/sign/stem-temp/"].some(prefix => audioUrl.startsWith(prefix))) {
        return json({ error: "The selected audio source is not a valid private Frequency audio file." }, 400);
      }
      if (storagePath && (!storagePath.startsWith(user.id + "/") || storagePath.includes("..") || storagePath.includes("\\"))) {
        return json({ error: "Invalid temporary upload path." }, 403);
      }

      const falResponse = await fetch("https://queue.fal.run/fal-ai/demucs", {
        method: "POST",
        headers: {
          Authorization: "Key " + falKey,
          "Content-Type": "application/json",
          "X-Fal-Store-IO": "0",
          "X-Fal-Object-Lifecycle-Preference": JSON.stringify({ expiration_duration_seconds: 3600 }),
        },
        body: JSON.stringify({
          audio_url: audioUrl,
          model: "htdemucs",
          output_format: "mp3",
          shifts: 1,
          overlap: 0.25,
        }),
      });

      const queueData = await falResponse.json().catch(() => ({}));
      if (!falResponse.ok || !queueData.request_id) {
        await removeTemporaryUpload(storagePath);
        return json({ error: queueData.detail || queueData.message || "The separation service could not accept this audio. Please try again." }, 502);
      }

      const jobToken = await signPayload({
        uid: user.id,
        rid: queueData.request_id,
        path: storagePath,
        exp: Date.now() + 6 * 60 * 60 * 1000,
      }, falKey);

      return json({ jobToken, status: "IN_QUEUE" });
    }

    if (action === "status") {
      const job = await readSignedPayload(String(body.jobToken || ""), falKey);
      if (job.uid !== user.id) return json({ error: "This processing session belongs to another account." }, 403);

      const base = "https://queue.fal.run/fal-ai/demucs/requests/" + encodeURIComponent(job.rid);
      const statusResponse = await fetch(base + "/status", {
        headers: { Authorization: "Key " + falKey },
      });
      const statusData = await statusResponse.json().catch(() => ({}));
      if (!statusResponse.ok) {
        return json({ error: statusData.detail || statusData.message || "Could not check separation progress." }, 502);
      }

      if (statusData.status !== "COMPLETED") {
        return json({ status: statusData.status || "IN_PROGRESS", queuePosition: statusData.queue_position || null });
      }
      if (statusData.error || statusData.error_type) {
        await removeTemporaryUpload(job.path);
        return json({ status: "FAILED", error: statusData.error || statusData.error_type || "Audio separation failed." });
      }

      const resultResponse = await fetch(base, {
        headers: { Authorization: "Key " + falKey },
      });
      const resultData = await resultResponse.json().catch(() => ({}));
      if (!resultResponse.ok) {
        return json({ error: resultData.detail || resultData.message || "The separated audio could not be retrieved." }, 502);
      }

      await removeTemporaryUpload(job.path);
      const stems = {
        vocals: resultData.vocals?.url || null,
        drums: resultData.drums?.url || null,
        bass: resultData.bass?.url || null,
        other: resultData.other?.url || null,
      };
      if (Object.values(stems).some((url) => !url)) {
        return json({ error: "The separation service returned an incomplete set of four stems." }, 502);
      }
      return json({ status: "COMPLETED", stems });
    }

    if (action === "cancel") {
      const job = await readSignedPayload(String(body.jobToken || ""), falKey);
      if (job.uid !== user.id) return json({ error: "This processing session belongs to another account." }, 403);
      const cancelResponse = await fetch(
        "https://queue.fal.run/fal-ai/demucs/requests/" + encodeURIComponent(job.rid) + "/cancel",
        { method: "PUT", headers: { Authorization: "Key " + falKey } },
      );
      const cancelData = await cancelResponse.json().catch(() => ({}));
      await removeTemporaryUpload(job.path);
      return json({ status: cancelData.status || "CANCEL_REQUESTED" });
    }

    return json({ error: "Unknown STEM action." }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected STEM processing error." }, 500);
  }
});
