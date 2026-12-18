import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { loadConfig } from './config';
import { createApp } from './http/app';
import { createAuth } from './modules/identity';
import { createSuggestionService, createWardrobeService } from './modules/wardrobe';
import { createGarmentAttributeExtractor } from './platform/ai';
import { openDatabase } from './platform/db/client';
import { createEmailSender } from './platform/email';
import { createLocalDiskStorage } from './platform/storage/local-disk-storage';

/** The mobile app's URL scheme (apps/mobile/app.config.ts), trusted as an origin for its auth requests. */
const APP_SCHEME = 'fashionsaavy';

const config = loadConfig();
const database = await openDatabase(join(config.dataDir, 'pglite'));
const storage = createLocalDiskStorage({ rootDir: join(config.dataDir, 'uploads'), secret: config.signingSecret });
const wardrobe = createWardrobeService({ db: database.db, storage });

// The provider is chosen explicitly (EMAIL_PROVIDER); loadConfig refuses the development outbox in production, and a
// failed Resend send is reported as a failure, never retried through the outbox.
const emailSender = createEmailSender(config.email, { outboxFile: join(config.dataDir, 'dev-outbox', 'sign-in-codes.jsonl') });
if (emailSender.kind === 'resend') {
  console.log('Email delivery: Resend.');
} else {
  console.warn(`Email delivery: development outbox. Sign-in codes are written to ${config.dataDir}/dev-outbox/, not emailed.`);
}

const extractor = createGarmentAttributeExtractor(config.ai);
const suggestions = createSuggestionService({
  db: database.db,
  storage,
  extractor,
  limits: config.suggestionLimits,
  pendingTimeoutMs: (config.ai.provider === 'none' ? 0 : config.ai.timeoutMs) + 30_000,
});
console.log(
  extractor
    ? `AI garment suggestions: ${extractor.provider} (${extractor.model}).`
    : 'AI garment suggestions: off (AI_PROVIDER=none). Users fill in garment details themselves.',
);

const auth = createAuth({ db: database.db, secret: config.authSecret, emailSender, appScheme: APP_SCHEME });

const server = serve({ fetch: createApp({ auth, wardrobe, suggestions, storage }).fetch, port: config.port }, (info) => {
  console.log(`API listening on port ${info.port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => {
      void database.close().finally(() => process.exit(0));
    });
  });
}
