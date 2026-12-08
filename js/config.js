// Fill these in from your Supabase project: Project Settings -> API.
// The anon/public key is designed to be exposed in browser code, so it is safe to commit.
window.KAHOOT_CONFIG = {
  SUPABASE_URL: "https://YOUR-PROJECT.supabase.co",
  SUPABASE_ANON_KEY: "YOUR-ANON-PUBLIC-KEY",

  // Simple client-side gate for admin.html. NOT real security (anyone can read this file).
  // Set to "" to disable the gate.
  ADMIN_PASSCODE: "teacher",
};
