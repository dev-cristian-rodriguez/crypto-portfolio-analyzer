import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const safeEqual = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/**
 * HTTP basic auth for everything the server sends (API, event stream, static web app).
 * Applied as Express middleware so it also covers static files, which bypass Nest guards.
 * The health check stays open for container probes.
 */
export function basicAuth(user: string, password: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api/health') return next();
    const header = req.headers.authorization ?? '';
    if (header.startsWith('Basic ')) {
      const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
      const separator = decoded.indexOf(':');
      if (
        separator > 0 &&
        safeEqual(decoded.slice(0, separator), user) &&
        safeEqual(decoded.slice(separator + 1), password)
      ) {
        return next();
      }
    }
    res.setHeader('WWW-Authenticate', 'Basic realm="Crypto portfolio", charset="UTF-8"');
    res.status(401).send('Authentication required');
  };
}
