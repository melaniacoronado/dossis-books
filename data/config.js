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
  url: '',
  anonKey: '',
  perfil: 'dossis',
};
