import { loadConfig } from './config.js';
import { JsonStore } from './store.js';
import { createApp } from './app.js';

const config = loadConfig();
const store = new JsonStore(config.dataFile);
await store.init();

const server = createApp({ store, config });

server.listen(config.port, config.host, () => {
  console.log(
    `[openworld-rp-server] ${config.serverName} слушает http://${config.host}:${config.port} ` +
      `(env=${config.nodeEnv}, data=${config.dataFile})`,
  );
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`[openworld-rp-server] ${signal}: завершение...`);
    server.close(() => process.exit(0));
    // Never hang forever on shutdown.
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
