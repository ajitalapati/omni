import { z } from 'zod';
import { OMNI_LIMITS } from '../constants.js';
import { ulidSchema } from '../ulid.js';
import { isoDateTimeSchema } from './domain.js';

export const urlIngestMessageSchema = z.object({
  userId: z.string().min(1),
  itemId: ulidSchema,
  url: z.string().url().max(OMNI_LIMITS.MAX_URL_LENGTH),
  requestedAt: isoDateTimeSchema,
  reason: z.enum(['INITIAL', 'REEXTRACT']).default('INITIAL'),
});
export type UrlIngestMessage = z.infer<typeof urlIngestMessageSchema>;
