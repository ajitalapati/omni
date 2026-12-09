import { z } from 'zod';
import { OMNI_LIMITS } from './constants.js';

export const TAG_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const tagSlugSchema = z
  .string()
  .min(1)
  .max(OMNI_LIMITS.MAX_TAG_LABEL_LENGTH)
  .regex(TAG_SLUG_REGEX, 'Tag slug must be lowercase alphanumeric with hyphens');

export function normalizeTagSlug(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, OMNI_LIMITS.MAX_TAG_LABEL_LENGTH)
    .replace(/-+$/g, '');

  if (!slug || !TAG_SLUG_REGEX.test(slug)) {
    throw new Error(`Cannot derive valid tag slug from: "${raw}"`);
  }
  return slug;
}
