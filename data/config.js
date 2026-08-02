// Conexión a Supabase.
//
// Los dos valores salen de tu proyecto en supabase.com → Settings → API:
//   url      = Project URL
//   anonKey  = anon public
//
// La 'anon key' es pública por diseño: viaja en el navegador y quien abra la
// app la puede ver. Lo que protege los datos son las políticas RLS del archivo
// supabase/esquema.sql. La 'service_role key' NUNCA va aquí.
//
// Si dejas esto vacío, la app funciona igual pero guarda solo en este
// navegador, como antes.

window.CONFIG_SUPABASE = {
  // Va sin '/rest/v1/' al final: el cliente arma esa parte solo.
  url: 'https://zzhmegnyymibaugbbred.supabase.co',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inp6aG1lZ255eW1pYmF1Z2JicmVkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU2MTk3NTIsImV4cCI6MjEwMTE5NTc1Mn0.oFnqUnO2sU-d258ug82U1Tk25SBbKcPJkJCLTgA86a4',
  perfil: 'dossis',
};
