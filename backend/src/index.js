import * as dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import cors from 'cors';
import swaggerUi from 'swagger-ui-express';
import { createServer } from 'http';

import db from './db.js';
import { ensureSchema } from './schema.js';
import apiRoutes from './routes/index.js';
import { createMediaRoutes, startMediaServer, clearHLSFiles } from './mediaServer.mjs';
import swaggerDocument from './swagger.js';
import { initChatSocket } from './chatSocket.js';
import { applySecurity } from './middleware/security.js';
import { requestLogger } from './middleware/requestLogger.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createLogger } from './logger.js';

const PORT = process.env.PORT || 4000;
const log = createLogger('server');

const app = express();
app.use(cors());
app.use(requestLogger);
applySecurity(app);

// Mount media routes (HLS and FFmpeg endpoints)
const mediaRouter = createMediaRoutes();
app.use(mediaRouter);

app.get('/', (req, res) => res.json({ ok: true, message: 'FOV backend running' }));
app.get('/api-docs.json', (req, res) => res.json(swaggerDocument));
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));

// Mount API routes under /api
app.use('/api', apiRoutes);

app.use(errorHandler);

async function start() {
    try {
        // verify PostgreSQL connection
        await db.query('SELECT 1');
        log.info('Connected to PostgreSQL');
        // ensure profile-related schema exists on already-initialised databases
        await ensureSchema();
        // Clear HLS files on server start
        clearHLSFiles();

        // initialize media server
        await startMediaServer(app);

        const httpServer = createServer(app);
        const io = initChatSocket(httpServer);
        app.set('io', io);

        const server = httpServer.listen(PORT, () => {
            log.info('Server listening', { url: `http://localhost:${PORT}` });
            log.info('HLS available', { url: `http://localhost:${PORT}/api/hls` });
        });

        // Handle server errors
        server.on('error', (err) => {
            log.error('Server error', { code: err.code, message: err.message, stack: err.stack });
            process.exit(1);
        });
    } catch (err) {
        log.error('Unable to start backend', { code: err.code, message: err.message, stack: err.stack });
        process.exit(1);
    }
}

start();
