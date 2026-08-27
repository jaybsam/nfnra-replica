require('dotenv').config();
const { createApp } = require('./app');

const PORT = process.env.PORT || 1337;
const HOST = process.env.HOST || '0.0.0.0';

createApp()
  .then((app) => {
    app.listen(PORT, HOST, () => {
      // eslint-disable-next-line no-console
      console.log(`API server listening on http://${HOST}:${PORT}`);
    });
  })
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error('Failed to start server:', err);
    process.exit(1);
  });
