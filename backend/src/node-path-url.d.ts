declare module 'node:path' {
  export function resolve(...paths: string[]): string;
}

declare module 'node:url' {
  export function pathToFileURL(path: string): URL;
}

declare module 'node:net' {
  export function isIP(input: string): 0 | 4 | 6;
}

declare module 'node:dns/promises' {
  interface LookupOptions {
    all: true;
    verbatim: true;
  }

  interface LookupAddress {
    address: string;
    family: number;
  }

  export function lookup(hostname: string, options: LookupOptions): Promise<LookupAddress[]>;
}
