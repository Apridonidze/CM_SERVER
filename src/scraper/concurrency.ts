export interface Limiter { run<T>(operation: () => Promise<T>): Promise<T> }

export function createLimiter(limit: number): Limiter {

  if (!Number.isInteger(limit) || limit < 1) throw new RangeError("Concurrency must be a positive integer");
  
  let active = 0;
  const waiters: Array<() => void> = [];
  
  return { async run<T>(operation: () => Promise<T>): Promise<T> {
  
    if (active >= limit) await new Promise<void>((resolve) => waiters.push(resolve));
    active += 1;
  
    try { return await operation(); }
    finally { active -= 1; waiters.shift()?.(); }
  
  } };
};

export function createDomainLimiter(limit: number) {
  
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError("Per-domain concurrency must be a positive integer");
  
  const limiters = new Map<string, Limiter>();
  
  return { run<T>(domain: string, operation: () => Promise<T>): Promise<T> {
  
    let limiter = limiters.get(domain);
  
    if (!limiter) { limiter = createLimiter(limit); limiters.set(domain, limiter); }
    return limiter.run(operation);
  } };

};

export async function mapConcurrent<T, R>(items: readonly T[], concurrency: number, mapper: (item: T, index: number) => Promise<R>): Promise<R[]> {

  if (!Number.isInteger(concurrency) || concurrency < 1) throw new RangeError("Concurrency must be a positive integer");

  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < items.length) {

      const index = nextIndex++;
      results[index] = await mapper(items[index] as T, index);
      
    }
  }
  
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;

};