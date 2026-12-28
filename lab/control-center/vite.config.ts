import { defineConfig } from 'vite';
// The page takes the component from src/.
export default defineConfig({ server: { port: 5190, host: '127.0.0.1', fs: { allow: ['../..'] } } });
