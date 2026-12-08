// Types for the globals the app uses but does not import. Read by editors and `npm run typecheck`;
// the browser never loads this file.

/** Three.js r128, loaded as a classic script from the CDN (docs/DECISIONS.md ADR-001). Untyped on purpose. */
declare const THREE: any;

/** Public Supabase settings from site/config.js. Empty values mean local-only mode. */
interface Window {
  GALLERY_CONFIG?: { supabaseUrl: string; supabaseAnonKey: string };
  /** Supabase library (UMD build), added by storage/cloud-auth.js only when a backend is configured. */
  supabase?: typeof import('@supabase/supabase-js');
}
