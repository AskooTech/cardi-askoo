import { BadGatewayException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InvalidPhotoError, photoLimit } from './photo';

@Injectable()
export class WhatsAppClient {
  private async graph<T>(path: string, token: string, body?: object): Promise<T> {
    const version = process.env.META_GRAPH_VERSION ?? 'v27.0';
    if (!/^v\d+\.0$/.test(version)) throw new ServiceUnavailableException('Versi Meta Graph tidak valid.');
    try {
      const response = await fetch(`https://graph.facebook.com/${version}/${path}`, {
        method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      if (!response.ok) throw new Error();
      return await response.json() as T;
    } catch {
      throw new BadGatewayException('WhatsApp API gagal. Periksa akses dan konfigurasi Meta.');
    }
  }

  async checkPhone(phoneId: string, token: string) {
    const result = await this.graph<{ id?: string }>(`${phoneId}?fields=id`, token);
    if (result.id !== phoneId) throw new BadGatewayException('WhatsApp Phone Number ID tidak valid.');
  }

  async connectWaba(wabaId: string, phoneId: string, token: string) {
    const result = await this.graph<{ data?: Array<{ id?: string }> }>(
      `${wabaId}/phone_numbers?fields=id`, token,
    );
    if (!result.data?.some((phone) => phone.id === phoneId)) {
      throw new BadGatewayException('Nomor WhatsApp tidak cocok dengan akun bisnis yang dipilih.');
    }
    await this.graph(`${wabaId}/subscribed_apps`, token, {});
  }

  async createGroup(phoneId: string, token: string, subject: string) {
    const result = await this.graph<{ request_id?: string }>(`${phoneId}/groups`, token, {
      messaging_product: 'whatsapp',
      subject,
    });
    if (!result.request_id || typeof result.request_id !== 'string') {
      throw new BadGatewayException('WhatsApp belum mengembalikan ID permintaan grup.');
    }
    return result.request_id;
  }

  async downloadPhoto(phoneId: string, token: string, mediaId: string) {
    const query = new URLSearchParams({ phone_number_id: phoneId });
    const { url } = await this.graph<{ url: string }>(`${encodeURIComponent(mediaId)}?${query}`, token);
    const source = new URL(url);
    const trusted = source.hostname === 'lookaside.fbsbx.com' ||
      source.hostname.endsWith('.fbcdn.net');
    if (source.protocol !== 'https:' || !trusted || source.port || source.username || source.password) {
      throw new BadGatewayException('Host media WhatsApp tidak valid.');
    }
    const response = await fetch(source, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(12_000),
      redirect: 'error',
    });
    if (!response.ok || !response.body) throw new BadGatewayException('Media WhatsApp tidak tersedia.');
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > photoLimit) throw new InvalidPhotoError('Foto melebihi 5 MB.');
        chunks.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
    return Buffer.concat(chunks);
  }
}
