import type { Request } from 'express';

export const clientIp = (req: Request) => req.ip ?? req.socket.remoteAddress ?? null;
export const userAgent = (req: Request) => (req.get('user-agent') ?? '').slice(0, 500) || null;
