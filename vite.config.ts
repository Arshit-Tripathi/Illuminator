import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// https://vitejs.dev/config/
// MV3 extension pages forbid inline scripts (no 'unsafe-inline'). Fail the build
// if anything ever injects one into index.html.
function forbidInlineScripts(): Plugin {
  return {
    name: 'forbid-inline-scripts',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml(html) {
      const inline = html.match(/<script(?![^>]*\ssrc=)[^>]*>[\s\S]*?<\/script>/gi);
      if (inline) throw new Error('Inline <script> found in index.html (violates extension CSP):\n' + inline.join('\n'));
    },
  };
}

export default defineConfig({
  // Relative asset URLs: the build is served from chrome-extension://<id>/app/
  base: './',
  plugins: [react(), forbidInlineScripts()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
