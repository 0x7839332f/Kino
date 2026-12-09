const { listenRooms } = require('./rooms.cjs');

listenRooms({
  host: process.env.SEYIR_LISTEN_ADDRESS || '0.0.0.0',
  port: Number(process.env.SEYIR_PORT ?? 47880),
  createKey: process.env.SEYIR_CREATE_KEY,
}).then(service => {
  console.log(`Kino signaling is listening on port ${service.port} (/seyir).`);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => service.close().then(() => process.exit(0)));
  }
}).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
