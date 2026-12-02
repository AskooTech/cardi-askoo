import { BadRequestException } from '@nestjs/common';
import { Channel } from '@prisma/client';

export function text(value: unknown, name: string, max = 128): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new BadRequestException(`Invalid ${name}.`);
  }
  return value.trim();
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('Expected an object.');
  return value as Record<string, unknown>;
}
function single(value: unknown) {
  if (!Array.isArray(value) || value.length !== 1) throw new BadRequestException('Send one message per simulation callback.');
  return record(value[0]);
}
export function channel(value: string): Channel {
  const result = value.toUpperCase();
  if (result !== 'WHATSAPP' && result !== 'INSTAGRAM' && result !== 'SHOPEE') throw new BadRequestException('Unknown channel.');
  return result;
}

// Meta-shaped text fixtures; Shopee uses an explicitly local envelope, not a production API contract.
export function parseCallback(provider: Channel, input: unknown) {
  const payload = record(input);
  let accountId: string, sender: string, recipient: string, externalId: string, body: string;
  let milliseconds: number, businessId: string | undefined, groupId: string | undefined;
  if (provider === 'WHATSAPP') {
    if (payload.object !== 'whatsapp_business_account') throw new BadRequestException('Invalid WhatsApp object.');
    const entry = single(payload.entry), change = single(entry.changes), value = record(change.value);
    if (change.field !== 'messages') throw new BadRequestException('Expected a messages event.');
    const meta = record(value.metadata), message = single(value.messages);
    if (message.type !== 'text') throw new BadRequestException('This simulation accepts text messages.');
    accountId = text(meta.phone_number_id, 'phone number ID');
    recipient = text(meta.display_phone_number, 'business phone');
    businessId = text(entry.id, 'business ID');
    sender = text(message.from, 'sender');
    if (!/^[1-9]\d{6,14}$/.test(sender)) throw new BadRequestException('Invalid sender phone.');
    externalId = text(message.id, 'message ID', 200);
    body = text(record(message.text).body, 'message text', 4096);
    if (typeof message.timestamp !== 'string' || !/^\d{10,12}$/.test(message.timestamp)) throw new BadRequestException('Invalid timestamp.');
    milliseconds = Number(message.timestamp) * 1000;
    if (message.group_id !== undefined) groupId = text(message.group_id, 'group ID');
  } else if (provider === 'INSTAGRAM') {
    if (payload.object !== 'instagram') throw new BadRequestException('Invalid Instagram object.');
    const entry = single(payload.entry), event = single(entry.messaging), message = record(event.message);
    if (message.is_echo || message.is_deleted) throw new BadRequestException('Expected an incoming text message.');
    accountId = text(entry.id, 'Instagram account');
    sender = text(record(event.sender).id, 'sender');
    recipient = text(record(event.recipient).id, 'recipient');
    if (recipient !== accountId || sender === accountId) throw new BadRequestException('Invalid recipient.');
    externalId = text(message.mid, 'message ID', 200);
    body = text(message.text, 'message text', 4096);
    milliseconds = typeof event.timestamp === 'number' ? event.timestamp : NaN;
  } else {
    if (payload.event !== 'simulation.shopee.message') throw new BadRequestException('Invalid local Shopee event.');
    const message = record(payload.message);
    accountId = text(payload.shop_id, 'shop ID');
    sender = text(message.buyer_id, 'buyer ID');
    recipient = accountId;
    externalId = text(message.id, 'message ID', 200);
    body = text(message.text, 'message text', 4096);
    milliseconds = typeof message.timestamp === 'number' ? message.timestamp : NaN;
  }
  if (!Number.isSafeInteger(milliseconds) || milliseconds <= 0 || Math.abs(Date.now() - milliseconds) > 86400_000) {
    throw new BadRequestException('Timestamp must be within 24 hours.');
  }
  if (externalId.startsWith('bot:')) throw new BadRequestException('Reserved message ID.');
  return { accountId, sender, recipient, externalId, body, businessId, groupId, sentAt: new Date(milliseconds) };
}
