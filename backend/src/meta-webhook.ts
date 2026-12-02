import { ForbiddenException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function verifyMetaChallenge(mode: unknown, token: unknown, challenge: unknown) {
  const expectedToken = process.env.META_WEBHOOK_VERIFY_TOKEN;
  if (!expectedToken || mode !== 'subscribe' || typeof token !== 'string' ||
      typeof challenge !== 'string' || !/^\d+$/.test(challenge) || !safeEqual(token, expectedToken)) {
    throw new ForbiddenException();
  }
  return challenge;
}

export function verifyMetaSignature(rawBody: Buffer | undefined, signature: unknown, secret: string | undefined) {
  if (!secret || !rawBody || typeof signature !== 'string') throw new ForbiddenException();
  const digest = createHmac('sha256', secret).update(rawBody).digest('hex');
  if (!safeEqual(signature, 'sha256=' + digest)) throw new ForbiddenException();
}
