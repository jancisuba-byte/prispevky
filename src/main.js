import { CONFIG } from './config.js';
import { start } from './app.js';

(CONFIG.SUPABASE_URL ? import('./data-supabase.js') : import('./data-demo.js')).then(start);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
