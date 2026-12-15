import { spawn } from 'node:child_process';
import electron from 'electron';
import { createServer } from 'vite';

const server = await createServer({ server: { port: 5183, strictPort: true } });
await server.listen();
const url = server.resolvedUrls?.local?.[0] || 'http://localhost:5183/';
console.log('Vite:', url);

const child = spawn(electron, ['.', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, JG_DEV_URL: url },
});

child.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
