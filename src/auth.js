import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase-config.js?v=20261202-module-syntax-fix-01";

const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(SUPABASE_URL)
  && typeof SUPABASE_ANON_KEY === "string"
  && SUPABASE_ANON_KEY.length > 30
  && !SUPABASE_ANON_KEY.includes("YOUR_");

// Load the optional Supabase SDK in the background. Do not block the application
// module graph on a third-party CDN; public business content is fetched directly
// from Supabase REST/RPC and never comes from local JSON.
const SUPABASE_SDK_CANDIDATES = [
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm",
  "https://esm.sh/@supabase/supabase-js@2?bundle"
];
const SDK_LOAD_TIMEOUT_MS = 4000;
const SUPABASE_REQUEST_TIMEOUT_MS = 12000;

async function fetchSupabaseWithTimeout(input, init = {}) {
  if (typeof AbortController !== "function") return fetch(input, init);
  const controller = new AbortController();
  let didTimeout = false;
  const upstreamSignal = init?.signal;
  const abortFromCaller = () => controller.abort(upstreamSignal?.reason);
  if (upstreamSignal?.aborted) abortFromCaller();
  else upstreamSignal?.addEventListener("abort", abortFromCaller, { once: true });
  const timeoutId = globalThis.setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, SUPABASE_REQUEST_TIMEOUT_MS);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (didTimeout) throw new Error(`Supabase 请求超过 ${SUPABASE_REQUEST_TIMEOUT_MS / 1000} 秒，请检查网络后重试。`);
    throw error;
  } finally {
    globalThis.clearTimeout(timeoutId);
    upstreamSignal?.removeEventListener("abort", abortFromCaller);
  }
}

export let supabase = null;
export let authLoadError = null;
let supabaseInitPromise = null;
let sdkLoadAttempt = 0;

function timeoutPromise(ms, label) {
  let timeoutId;
  const promise = new Promise((_, reject) => {
    timeoutId = globalThis.setTimeout(() => reject(new Error(`${label}超过 ${ms / 1000} 秒`)), ms);
  });
  return { promise, clear: () => globalThis.clearTimeout(timeoutId) };
}

export function ensureSupabaseReady() {
  if (supabase) return Promise.resolve(supabase);
  if (!configured) {
    authLoadError = new Error("Supabase URL 或 Publishable key 尚未正确配置。");
    return Promise.resolve(null);
  }
  if (supabaseInitPromise) return supabaseInitPromise;

  supabaseInitPromise = (async () => {
    const failures = [];
    const sdkAttempts = SUPABASE_SDK_CANDIDATES.map(async baseUrl => {
      sdkLoadAttempt += 1;
      const attemptUrl = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}qy_retry=${Date.now()}-${sdkLoadAttempt}`;
      const timeout = timeoutPromise(SDK_LOAD_TIMEOUT_MS, "Supabase SDK 加载");
      try {
        const sdk = await Promise.race([import(attemptUrl), timeout.promise]);
        if (typeof sdk?.createClient !== "function") throw new Error("Supabase SDK 未提供 createClient 方法");
        return sdk;
      } catch (error) {
        failures.push(error?.message || String(error));
        throw error;
      } finally {
        timeout.clear();
      }
    });
    try {
      // Race the two CDN mirrors so a slow or blocked primary source does not
      // hold the content sync for two sequential timeout windows.
      const sdk = await Promise.any(sdkAttempts);
      supabase = sdk.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
        global: { fetch: fetchSupabaseWithTimeout }
      });
      authLoadError = null;
      console.info("青衣游戏 Supabase SDK 已连接。");
      return supabase;
    } catch {
      authLoadError = new Error(`Supabase SDK 暂时无法加载：${failures.join("；")}`);
      console.warn("Supabase SDK 暂时无法加载；公开内容仍需从 Supabase REST/RPC 读取，登录及 SDK 专属功能可能暂不可用。", authLoadError.message);
      return null;
    }
  })().finally(() => {
    supabaseInitPromise = null;
  });

  return supabaseInitPromise;
}

// Start downloading immediately, but do not use top-level await. Public content
// is fetched directly from Supabase REST/RPC and never falls back to local JSON.
if (configured) ensureSupabaseReady().catch(error => {
  authLoadError = error;
  console.warn("Supabase SDK 后台初始化失败：", error?.message || error);
});

export function authReady() {
  return Boolean(supabase);
}

async function requireSupabase() {
  const client = supabase || await ensureSupabaseReady();
  if (!client) {
    const detail = authLoadError?.message ? `（${authLoadError.message}）` : "";
    throw new Error(`账号服务暂时不可用，请检查网络后重试${detail}。`);
  }
  return client;
}

export async function signUpWithEmail(email, password, displayName) {
  const client = await requireSupabase();
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { data: { display_name: String(displayName || "").trim() } }
  });
  if (error) throw error;
  return data;
}

export async function signInWithEmail(email, password) {
  const client = await requireSupabase();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function sendPasswordReset(email) {
  const client = await requireSupabase();
  const { error } = await client.auth.resetPasswordForEmail(email, {
    redirectTo: location.origin + location.pathname
  });
  if (error) throw error;
}

export async function signOut() {
  const client = supabase || await ensureSupabaseReady();
  if (!client) return;
  const { error } = await client.auth.signOut();
  if (error) throw error;
}

export async function getSession() {
  const client = supabase || await ensureSupabaseReady();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session;
}

export function onAuthStateChange(callback) {
  if (!supabase) return () => {};
  const { data } = supabase.auth.onAuthStateChange((event, session) => callback(event, session));
  return () => data.subscription.unsubscribe();
}
