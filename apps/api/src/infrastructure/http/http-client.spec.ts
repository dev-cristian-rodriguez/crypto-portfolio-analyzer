import { z } from 'zod';
import { HttpClient, HttpError, mapWithConcurrency } from './http-client';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('HttpClient', () => {
  it('retries 429 and 5xx, then returns the parsed body', async () => {
    const responses = [json({}, 429), json({}, 503), json({ value: 7 })];
    const fetchMock = jest.fn(() => Promise.resolve(responses.shift()!));
    const client = new HttpClient(fetchMock, 1);
    await expect(client.json('https://x.test/a?key=secret', z.object({ value: z.number() }))).resolves.toEqual({ value: 7 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not retry a 4xx and keeps query strings out of the message', async () => {
    const fetchMock = jest.fn(() => Promise.resolve(json({}, 401)));
    const client = new HttpClient(fetchMock, 1);
    const error = await client.json('https://x.test/a?key=secret', z.object({})).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(401);
    expect((error as HttpError).message).not.toContain('secret');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects a response with an unexpected shape', async () => {
    const client = new HttpClient(() => Promise.resolve(json({ value: 'x' })), 1);
    await expect(client.json('https://x.test', z.object({ value: z.number() }))).rejects.toThrow(/Unexpected response shape/);
  });

  it('retries network errors', async () => {
    const fetchMock = jest
      .fn<Promise<Response>, [string, RequestInit?]>()
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValueOnce(json({ ok: true }));
    const client = new HttpClient(fetchMock, 1);
    await expect(client.json('https://x.test', z.object({ ok: z.boolean() }))).resolves.toEqual({ ok: true });
  });
});

describe('mapWithConcurrency', () => {
  it('keeps order and caps in-flight calls', async () => {
    let inFlight = 0;
    let peak = 0;
    const result = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return n * 10;
    });
    expect(result).toEqual([10, 20, 30, 40, 50]);
    expect(peak).toBe(2);
  });
});
