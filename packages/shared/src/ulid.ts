import { decodeTime, monotonicFactory, ulid } from 'ulidx';
import { z } from 'zod';

export const ULID_REGEX = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export const ulidSchema = z
  .string()
  .regex(ULID_REGEX, 'Must be a valid 26-character Crockford Base32 ULID');

const monotonicUlid = monotonicFactory();

export function newId(seedTime?: number): string {
  return ulid(seedTime);
}

export function newMonotonicId(seedTime?: number): string {
  return monotonicUlid(seedTime);
}

export function isValidUlid(value: string): boolean {
  return ULID_REGEX.test(value);
}

export function decodeIdTime(id: string): number {
  if (!isValidUlid(id)) {
    throw new Error(`Invalid ULID: ${id}`);
  }
  return decodeTime(id);
}
