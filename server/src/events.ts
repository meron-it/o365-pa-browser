import { EventEmitter } from 'node:events';
import type { FastifyInstance } from 'fastify';
import type { ServerEvent } from '@pab/shared';

export class EventBus {
  private ee = new EventEmitter().setMaxListeners(100);
  emit(e: ServerEvent) { this.ee.emit('event', e); }
  on(fn: (e: ServerEvent) => void) { this.ee.on('event', fn); return () => this.ee.off('event', fn); }
}

/** GET /api/events: Server-Sent Events stream of cache/auth changes. */
export function registerEvents(app: FastifyInstance, bus: EventBus) {
  app.get('/api/events', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    const off = bus.on((e) => res.write(`data: ${JSON.stringify(e)}\n\n`));
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.raw.on('close', () => { off(); clearInterval(ping); });
  });
}
