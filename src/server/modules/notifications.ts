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

export class NotificationService {
  outbox = new Map<string, OutboxItem>();
  private dedupIndex = new Set<string>();
  discordThreads = new Map<string, DiscordThreadRef>();
  inbox: Array<{ userId: string; eventId: string; summary: string; read: boolean }> = [];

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
}
