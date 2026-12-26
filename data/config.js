// Supabase connection.
//
// Both values come from the project in supabase.com → Settings → API:
//   url      = Project URL
//   anonKey  = anon public
//
// The anon key is public by design: it ships to the browser and anyone who
// opens the app can see it. What protects the data are the RLS policies in
// supabase/esquema.sql. The service_role key must NEVER go here.
//
// With these left empty the app still works, but it only saves in this browser.

window.CONFIG_SUPABASE = {
  // Without a trailing '/rest/v1/': the client adds that part itself.
  url: 'https://zzhmegnyymibaugbbred.supabase.co',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inp6aG1lZ255eW1pYmF1Z2JicmVkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU2MTk3NTIsImV4cCI6MjEwMTE5NTc1Mn0.oFnqUnO2sU-d258ug82U1Tk25SBbKcPJkJCLTgA86a4',
  perfil: 'dossis',
};
