const express = require('express');
const cors = require('cors');
const { buildRouter } = require('./routes');

async function createApp() {
  const app = express();

  app.use(cors({ methods: ['GET'] }));

  app.get('/_health', (req, res) => res.json({ ok: true }));

  const apiRouter = await buildRouter();
  app.use('/api', apiRouter);

  app.use((req, res) => {
    res.status(404).json({
      data: null,
      error: { status: 404, name: 'NotFoundError', message: 'Not Found', details: {} },
    });
  });

  return app;
}

module.exports = { createApp };
