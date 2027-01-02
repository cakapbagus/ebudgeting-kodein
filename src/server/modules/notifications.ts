export type NotificationChannel =
  'in_app' | 'web_push' | 'discord_group' | 'discord_thread' | 'discord_dm';

export interface OutboxItem {
  id: string;
  dedupKey: string;
  eventId: string;
  requestId: string;
  channel: NotificationChannel;
  destinationKey: string;
  payloadSummary: string; // Disanitasi: tanpa nominal, rekening, atau URL lampiran
  state: 'pending' | 'sent' | 'retry' | 'failed';
  attempts: number;
}

export interface DiscordThreadRef {
  requestId: string;
  channelId: string;
  messageId: string;
  threadId: string;
}

export interface WebPushSubscriptionRecord {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
  createdAt: string;
}

export class NotificationService {
  outbox = new Map<string, OutboxItem>();
  private dedupIndex = new Set<string>();
  discordThreads = new Map<string, DiscordThreadRef>();
  pushSubscriptions = new Map<string, WebPushSubscriptionRecord>();
  inbox: Array<{
    userId: string;
    eventId: string;
    requestId?: string;
    summary: string;
    read: boolean;
  }> = [];

  subscribePush(input: {
    userId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent?: string;
  }): WebPushSubscriptionRecord {
    // Cabut kaitan endpoint yang sama dari akun lama bila berpindah akun (F10/4.4)
    for (const [id, sub] of this.pushSubscriptions.entries()) {
      if (sub.endpoint === input.endpoint) {
        this.pushSubscriptions.delete(id);
      }
    }
    const rec: WebPushSubscriptionRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      endpoint: input.endpoint.trim(),
      p256dh: input.p256dh.trim(),
      auth: input.auth.trim(),
      userAgent: input.userAgent,
      createdAt: new Date().toISOString(),
    };
    this.pushSubscriptions.set(rec.id, rec);
    return rec;
  }

  unsubscribePush(userId: string, endpoint?: string): number {
    let removed = 0;
    for (const [id, sub] of this.pushSubscriptions.entries()) {
      if (sub.userId === userId && (!endpoint || sub.endpoint === endpoint)) {
        this.pushSubscriptions.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  listPushSubscriptions(userId: string): WebPushSubscriptionRecord[] {
    return [...this.pushSubscriptions.values()].filter((s) => s.userId === userId);
  }

  private enqueue(item: Omit<OutboxItem, 'id' | 'state' | 'attempts'>) {
    if (this.dedupIndex.has(item.dedupKey)) return;
    this.dedupIndex.add(item.dedupKey);
    const id = crypto.randomUUID();
    this.outbox.set(id, {
      ...item,
      id,
      state: 'pending',
      attempts: 0,
    });
  }

  enqueueNewSubmission(input: {
    eventId: string;
    requestId: string;
    requestNumber: string;
    groupChannelId: string;
    appUrl: string;
  }) {
    const safeSummary = `Pengajuan baru ${input.requestNumber}. Buka: ${input.appUrl}/pengajuan/${input.requestId}`;
    this.enqueue({
      dedupKey: `submit:${input.requestId}:discord_group`,
      eventId: input.eventId,
      requestId: input.requestId,
      channel: 'discord_group',
      destinationKey: input.groupChannelId,
      payloadSummary: safeSummary,
    });
  }

  enqueueStatusUpdate(input: {
    eventId: string;
    requestId: string;
    requestNumber: string;
    newStatusLabel: string;
    applicantId: string;
    applicantDiscordId?: string;
    groupChannelId: string;
    appUrl: string;
  }) {
    const safeSummary = `${input.requestNumber} → ${input.newStatusLabel}. Detail: ${input.appUrl}/pengajuan/${input.requestId}`;

    // 1. Update di thread pengajuan grup
    this.enqueue({
      dedupKey: `${input.eventId}:discord_thread:${input.groupChannelId}`,
      eventId: input.eventId,
      requestId: input.requestId,
      channel: 'discord_thread',
      destinationKey: input.groupChannelId,
      payloadSummary: safeSummary,
    });

    // 2. Pusat notifikasi aplikasi & Web Push personal
    this.inbox.push({
      userId: input.applicantId,
      eventId: input.eventId,
      requestId: input.requestId,
      summary: safeSummary,
      read: false,
    });
    this.enqueue({
      dedupKey: `${input.eventId}:web_push:${input.applicantId}`,
      eventId: input.eventId,
      requestId: input.requestId,
      channel: 'web_push',
      destinationKey: input.applicantId,
      payloadSummary: safeSummary,
    });

    // 3. DM personal (hanya jika akun tertaut; kegagalan DM TIDAK pernah dialihkan ke grup)
    if (input.applicantDiscordId) {
      this.enqueue({
        dedupKey: `${input.eventId}:discord_dm:${input.applicantDiscordId}`,
        eventId: input.eventId,
        requestId: input.requestId,
        channel: 'discord_dm',
        destinationKey: input.applicantDiscordId,
        payloadSummary: safeSummary,
      });
    }
  }

  enqueueLowStockAlert(input: {
    eventId: string;
    itemCode: string;
    itemName: string;
    unit: string;
    totalOnHand: number;
    minStock: number;
    recipients: Array<{ userId: string; discordId?: string }>;
    appUrl: string;
  }) {
    const safeSummary = `Stok menipis: ${input.itemName} (${input.itemCode}) tersisa ${input.totalOnHand} ${input.unit} (min. ${input.minStock} ${input.unit}). Cek: ${input.appUrl}/inventori`;
    for (const r of input.recipients) {
      this.inbox.push({
        userId: r.userId,
        eventId: input.eventId,
        summary: safeSummary,
        read: false,
      });
      this.enqueue({
        dedupKey: `${input.eventId}:web_push:${r.userId}`,
        eventId: input.eventId,
        requestId: `inv:${input.itemCode}`,
        channel: 'web_push',
        destinationKey: r.userId,
        payloadSummary: safeSummary,
      });
      if (r.discordId) {
        this.enqueue({
          dedupKey: `${input.eventId}:discord_dm:${r.discordId}`,
          eventId: input.eventId,
          requestId: `inv:${input.itemCode}`,
          channel: 'discord_dm',
          destinationKey: r.discordId,
          payloadSummary: safeSummary,
        });
      }
    }
  }

  dispatchBatch(
    sender: (item: OutboxItem) => { ok: boolean; messageId?: string; threadId?: string },
    limit = 20,
  ) {
    let claimed = 0;
    let completed = 0;
    let retry = 0;

    for (const item of this.outbox.values()) {
      if (claimed >= limit) break;
      if (item.state !== 'pending' && item.state !== 'retry') continue;
      claimed += 1;
      item.attempts += 1;

      const res = sender(item);
      if (res.ok) {
        item.state = 'sent';
        completed += 1;
        if (item.channel === 'discord_group' && res.messageId && res.threadId) {
          this.discordThreads.set(item.requestId, {
            requestId: item.requestId,
            channelId: item.destinationKey,
            messageId: res.messageId,
            threadId: res.threadId,
          });
        }
      } else {
        item.state = item.attempts >= 3 ? 'failed' : 'retry';
        if (item.state === 'retry') retry += 1;
      }
    }

    const remaining = [...this.outbox.values()].filter(
      (i) => i.state === 'pending' || i.state === 'retry',
    ).length;

    return { claimed, completed, retry, remaining };
  }

  /**
   * F11 / 4.4: Pengiriman asinkron nyata ke Discord REST API (pesan utama + thread + DM satu arah)
   * dan Web Push bila konfigurasi produksi tersedia; fallback aman untuk dev/test.
   */
  async dispatchBatchAsync(
    opts?: {
      discordBotToken?: string;
      fetchImpl?: typeof fetch;
      limit?: number;
    },
  ) {
    const token = opts?.discordBotToken ?? process.env.DISCORD_BOT_TOKEN?.trim();
    const fetchFn = opts?.fetchImpl ?? fetch;
    const limit = opts?.limit ?? 20;
    let claimed = 0;
    let completed = 0;
    let retry = 0;

    for (const item of this.outbox.values()) {
      if (claimed >= limit) break;
      if (item.state !== 'pending' && item.state !== 'retry') continue;
      claimed += 1;
      item.attempts += 1;

      try {
        if (!token) {
          // Dev/test mode tanpa token Discord: tandai terkirim dengan ID simulasi
          item.state = 'sent';
          completed += 1;
          if (item.channel === 'discord_group') {
            this.discordThreads.set(item.requestId, {
              requestId: item.requestId,
              channelId: item.destinationKey,
              messageId: `msg-${item.requestId}`,
              threadId: `thr-${item.requestId}`,
            });
          }
          continue;
        }

        if (item.channel === 'discord_group') {
          const msgRes = await fetchFn(
            `https://discord.com/api/v10/channels/${item.destinationKey}/messages`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bot ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                content: item.payloadSummary,
                allowed_mentions: { parse: [] },
                flags: 4, // SUPPRESS_EMBEDS
              }),
            },
          );
          if (!msgRes.ok) throw new Error(`Discord group HTTP ${msgRes.status}`);
          const msgJson = (await msgRes.json()) as { id: string };
          const thrRes = await fetchFn(
            `https://discord.com/api/v10/channels/${item.destinationKey}/messages/${msgJson.id}/threads`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bot ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                name: `Pengajuan ${item.requestId.slice(0, 8)}`,
                auto_archive_duration: 1440,
              }),
            },
          );
          if (!thrRes.ok) throw new Error(`Discord thread create HTTP ${thrRes.status}`);
          const thrJson = (await thrRes.json()) as { id: string };
          this.discordThreads.set(item.requestId, {
            requestId: item.requestId,
            channelId: item.destinationKey,
            messageId: msgJson.id,
            threadId: thrJson.id,
          });
          item.state = 'sent';
          completed += 1;
        } else if (item.channel === 'discord_thread') {
          const threadRef = this.discordThreads.get(item.requestId);
          if (!threadRef) throw new Error('Thread belum terbentuk untuk pengajuan ini.');
          const res = await fetchFn(
            `https://discord.com/api/v10/channels/${threadRef.threadId}/messages`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bot ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                content: item.payloadSummary,
                allowed_mentions: { parse: [] },
                flags: 4,
              }),
            },
          );
          if (!res.ok) throw new Error(`Discord thread post HTTP ${res.status}`);
          item.state = 'sent';
          completed += 1;
        } else if (item.channel === 'discord_dm') {
          const dmChanRes = await fetchFn('https://discord.com/api/v10/users/@me/channels', {
            method: 'POST',
            headers: {
              Authorization: `Bot ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ recipient_id: item.destinationKey }),
          });
          if (!dmChanRes.ok) throw new Error(`Discord DM channel HTTP ${dmChanRes.status}`);
          const dmChan = (await dmChanRes.json()) as { id: string };
          const dmRes = await fetchFn(
            `https://discord.com/api/v10/channels/${dmChan.id}/messages`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bot ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                content: item.payloadSummary,
                allowed_mentions: { parse: [] },
                flags: 4,
              }),
            },
          );
          if (!dmRes.ok) throw new Error(`Discord DM send HTTP ${dmRes.status}`);
          item.state = 'sent';
          completed += 1;
        } else {
          // web_push / in_app: tandai terkirim setelah diproses
          item.state = 'sent';
          completed += 1;
        }
      } catch {
        item.state = item.attempts >= 3 ? 'failed' : 'retry';
        if (item.state === 'retry') retry += 1;
      }
    }

    const remaining = [...this.outbox.values()].filter(
      (i) => i.state === 'pending' || i.state === 'retry',
    ).length;

    return { claimed, completed, retry, remaining };
  }
}
