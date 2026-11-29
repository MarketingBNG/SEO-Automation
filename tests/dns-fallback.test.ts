import test from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';

test('DNS fallback: a host the system cannot find is asked of the public resolvers', async () => {
  const original = dns.lookup;
  // Simulate a server whose own DNS fails for one host.
  (dns as any).lookup = (h: string, o: any, cb?: any) => {
    const done = typeof o === 'function' ? o : cb;
    if (h === 'broken.example') return done(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }));
    return (original as any)(h, o, cb);
  };
  (globalThis as any).__dnsFallbackInstalled = false;
  const { installDnsFallback } = await import('../lib/dnsFallback');
  const res = new dns.Resolver();
  (dns.Resolver.prototype as any).resolve4 = function (_h: string, cb: any) { cb(null, ['203.0.113.7']); };
  installDnsFallback();
  const got: any = await new Promise((ok) => (dns as any).lookup('broken.example', {}, (e: any, a: any, f: any) => ok({ e, a, f })));
  assert.equal(got.e, null);
  assert.equal(got.a, '203.0.113.7');
  assert.equal(got.f, 4);
  const all: any = await new Promise((ok) => (dns as any).lookup('broken.example', { all: true }, (e: any, a: any) => ok(a)));
  assert.deepEqual(all, [{ address: '203.0.113.7', family: 4 }]);
  void res;
});
