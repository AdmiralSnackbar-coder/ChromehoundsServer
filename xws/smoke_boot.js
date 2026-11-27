const { MongoMemoryServer } = require('mongodb-memory-server');
const { spawn } = require('child_process');

(async () => {
  console.log('[boot] starting in-memory mongod (pinned port for the war bridge)...');
  const mongod = await MongoMemoryServer.create({
    instance: { port: 27317, ip: '127.0.0.1' },
  });
  const uri = mongod.getUri('xenia');
  console.log('[boot] mongo uri:', uri);
  require('fs').writeFileSync(
    require('path').join(__dirname, '..', 'mongo.uri'),
    uri,
  );
  const env = {
    ...process.env,
    MONGO_URI: uri,
    API_PORT: '36000',
    SSL: 'false',
    swagger_API: 'false',
    nginx: 'false',
    heroku_nginx: 'false',
    xstorage: 'true',
  };
  const app = spawn(process.execPath, ['dist\\main.js'], { env, stdio: 'inherit' });
  app.on('exit', (code) => {
    console.log('[boot] app exited with', code);
    process.exit(code ?? 0);
  });
})();
