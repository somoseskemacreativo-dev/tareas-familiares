import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

export const SUPABASE_URL = "https://dwgppbquidjbrcllwitw.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_z8HrNfAY7ue8--_Avf_uUA_e2fmOIDP";

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storageKey: "tareas-familiares-auth"
  }
});
