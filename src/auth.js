import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase-config.js";

const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(SUPABASE_URL)
  && SUPABASE_ANON_KEY.length > 30
  && !SUPABASE_ANON_KEY.includes("YOUR_");
export const supabase = configured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    })
  : null;

export { supabase };

export function authReady(){ return Boolean(supabase); }
export async function signUpWithEmail(email,password,displayName){
  if(!supabase) throw new Error("尚未配置 Supabase。请先编辑 src/supabase-config.js。");
  const {data,error}=await supabase.auth.signUp({
    email,password,
    options:{data:{display_name:displayName.trim()}}
  });
  if(error)throw error;
  return data;
}
export async function signInWithEmail(email,password){
  if(!supabase)throw new Error("尚未配置 Supabase。请先编辑 src/supabase-config.js。");
  const {data,error}=await supabase.auth.signInWithPassword({email,password});
  if(error)throw error;
  return data;
}
export async function sendPasswordReset(email){
  if(!supabase)throw new Error("尚未配置 Supabase。请先编辑 src/supabase-config.js。");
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
