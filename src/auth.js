import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase-config.js";

// Supabase SDK is loaded as an optional dependency. A CDN/network failure must
// not abort the entire app module graph: public pages can still use local JSON.
export let supabase = null;
export let authLoadError = null;

const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(SUPABASE_URL)
  && SUPABASE_ANON_KEY.length > 30
  && !SUPABASE_ANON_KEY.includes("YOUR_");

if (configured) {
  let timeoutId = null;
  try {
    const sdkResult = await Promise.race([
      import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm")
        .then(module => ({ module }), error => ({ error })),
      new Promise(resolve => {
        timeoutId = window.setTimeout(() => resolve({ timeout: true }), 7000);
      })
    ]);
    if (timeoutId !== null) window.clearTimeout(timeoutId);
    if (!sdkResult.module) {
      throw sdkResult.error || new Error("Supabase SDK 加载超时（7 秒）。");
    }
    supabase = sdkResult.module.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
  } catch (error) {
    authLoadError = error instanceof Error ? error.message : String(error || "未知加载错误");
    console.warn("Supabase SDK 暂不可用；青衣游戏将尝试使用本地内容数据：", authLoadError);
  }
}

export function authReady(){ return Boolean(supabase); }
export async function signUpWithEmail(email,password,displayName){
  if(!supabase) throw new Error(authLoadError ? "身份验证服务暂时无法加载，请稍后重试；网站公开内容仍可浏览。" : "尚未配置 Supabase。请先编辑 src/supabase-config.js。");
  const {data,error}=await supabase.auth.signUp({
    email,password,
    options:{data:{display_name:displayName.trim()}}
  });
  if(error)throw error;
  return data;
}
export async function signInWithEmail(email,password){
  if(!supabase)throw new Error(authLoadError ? "身份验证服务暂时无法加载，请稍后重试；网站公开内容仍可浏览。" : "尚未配置 Supabase。请先编辑 src/supabase-config.js。");
  const {data,error}=await supabase.auth.signInWithPassword({email,password});
  if(error)throw error;
  return data;
}
export async function sendPasswordReset(email){
  if(!supabase)throw new Error(authLoadError ? "身份验证服务暂时无法加载，请稍后重试。" : "尚未配置 Supabase。请先编辑 src/supabase-config.js。");
  const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname});
  if(error)throw error;
}
export async function signOut(){
  if(!supabase)return;
  const {error}=await supabase.auth.signOut();
  if(error)throw error;
}
export async function getSession(){
  if(!supabase)return null;
  const {data,error}=await supabase.auth.getSession();
  if(error)throw error;
  return data.session;
}

export function onAuthStateChange(callback){
  if(!supabase)return ()=>{};
  const {data}=supabase.auth.onAuthStateChange((event,session)=>callback(event,session));
  return ()=>data.subscription.unsubscribe();
}
