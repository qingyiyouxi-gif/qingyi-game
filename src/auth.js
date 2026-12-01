import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase-config.js";

const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(SUPABASE_URL)
  && typeof SUPABASE_ANON_KEY === "string"
  && SUPABASE_ANON_KEY.length > 30
  && !SUPABASE_ANON_KEY.includes("YOUR_");

// Keep the application module graph alive when the optional auth CDN is unreachable.
// The timeout is deliberately bounded: public pages can still boot from local JSON.
const SUPABASE_SDK_URL = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
const SDK_LOAD_TIMEOUT_MS = 4000;
const SUPABASE_REQUEST_TIMEOUT_MS = 20000;

// Put a ceiling on every Supabase REST/Auth request so a stalled connection
// cannot leave a page control spinning forever. Preserve any caller abort signal.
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

if (configured) {
  let timeoutId;
  try {
    const sdk = await Promise.race([
      import(SUPABASE_SDK_URL),
      new Promise((_, reject) => {
        timeoutId = globalThis.setTimeout(
          () => reject(new Error(`Supabase SDK 加载超过 ${SDK_LOAD_TIMEOUT_MS / 1000} 秒`)),
          SDK_LOAD_TIMEOUT_MS
        );
      })
    ]);
    if (typeof sdk?.createClient !== "function") {
      throw new Error("Supabase SDK 未提供 createClient 方法");
    }
    supabase = sdk.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      global: { fetch: fetchSupabaseWithTimeout }
    });
  } catch (error) {
    authLoadError = error;
    console.warn("青衣游戏认证模块暂不可用；公开内容将继续使用本地数据：", error?.message || error);
  } finally {
    if (timeoutId) globalThis.clearTimeout(timeoutId);
  }
}

export function authReady() {
  return Boolean(supabase);
}

function requireSupabase() {
  if (!supabase) {
    const detail = authLoadError?.message ? `（${authLoadError.message}）` : "";
    throw new Error(`账号服务暂时不可用，请检查网络后刷新页面${detail}。`);
  }
  return supabase;
}

export async function signUpWithEmail(email, password, displayName) {
  const client = requireSupabase();
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { data: { display_name: String(displayName || "").trim() } }
  });
  if (error) throw error;
  return data;
}

export async function signInWithEmail(email, password) {
  const client = requireSupabase();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function sendPasswordReset(email) {
  const client = requireSupabase();
  const { error } = await client.auth.resetPasswordForEmail(email, {
    redirectTo: location.origin + location.pathname
  });
  if (error) throw error;
}

export async function signOut() {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

export async function getSession() {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session;
}

export function onAuthStateChange(callback) {
  if (!supabase) return () => {};
  const { data } = supabase.auth.onAuthStateChange((event, session) => callback(event, session));
  return () => data.subscription.unsubscribe();
}
