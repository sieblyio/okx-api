import { APIMarket } from '../shared.js';

export interface CustomFetchRequestInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

export interface CustomFetchResponse {
  status: number;
  statusText: string;
  headers: { forEach(callback: (value: string, key: string) => void): void };
  text(): Promise<string>;
}

export type CustomFetch = (
  url: string,
  init: CustomFetchRequestInit,
) => Promise<CustomFetchResponse>;

export interface RestClientOptions {
  apiKey?: string;
  apiSecret?: string;
  apiPass?: string;

  /**
   * The API group this client should connect to:
   * - market: 'prod' (default: connects to OKX global) https://www.okx.com/docs-v5/en/#overview-production-trading-services
   * - market: 'OPENAPI_GLOBAL' // OKX Global REST at https://openapi.okx.com
   * - market: 'EEA' // also known as "my.okx.com" https://my.okx.com/docs-v5/en/#overview-production-trading-services
   * - market: 'US' // also known as "app.okx.com" https://app.okx.com/docs-v5/en/#overview-production-trading-services
   */
  market?: APIMarket;

  /**
   * Set to `true` to use OKX's demo trading functionality
   */
  demoTrading?: boolean;

  // Default: false. If true, we'll throw errors if any params are undefined
  strict_param_validation?: boolean;

  // Optionally override REST API base URL (e.g. 'https://www.okx.com' or 'https://openapi.okx.com').
  // Note: to use my.okx or app.okx or eea.okx or us.okx, use the "market" parameter
  // e.g 'https://eea.okx.com'
  baseUrl?: string;

  /**
   * Default: true. Whether to post-process request exceptions.
   *
   * By default, HTTP/API failures reject with the raw response body with the same enumerable properties.
   * OKX JSON errors are plain objects with `code`, `msg`, and optional `data`,
   * not Error instances. Use isOKXAPIError() to narrow to OKXAPIError.
   * Plain bodies with msg and no message gain a non-enumerable message equal
   * to msg; JSON serialization is unchanged. No stack or HTTP status is added.
   * Other rejections can include non-JSON bodies, network errors, request
   * setup message strings, and local validation/signing errors.
   *
   * If false, Axios errors are rethrown unchanged. Unsuccessful responses
   * accepted by Axios (including HTTP 200 with a nonzero code) reject with
   * `{ response }`, containing the Axios response. No Error conversion occurs.
   */
  parse_exceptions?: boolean;

  /**
   * Enable keep alive for REST API requests (via axios).
   */
  keepAlive?: boolean;

  /**
   * When using HTTP KeepAlive, how often to send TCP KeepAlive packets over sockets being kept alive. Default = 1000.
   * Only relevant if keepAlive is set to true.
   * Default: 1000 (defaults comes from https agent)
   */
  keepAliveMsecs?: number;

  /**
   * Allows you to provide a custom "signMessage" function, e.g. to use node's much faster createHmac method
   *
   * Look in the examples folder for a demonstration on using node's createHmac instead.
   */
  customSignMessageFn?: (message: string, secret: string) => Promise<string>;

  /**
   * Optional fetch-compatible transport instead of axios. Pass native fetch or
   * a wrapper (e.g. for Cloudflare Workers, cache settings or an AbortSignal).
   * Axios-only requestOptions, adapters, agents and interceptors are ignored,
   * except timeout, which uses AbortSignal.timeout() when available.
   * Errors thrown by customFetchFn are rethrown unchanged. Default: unset (axios).
   */
  customFetchFn?: (
    url: string,
    init: CustomFetchRequestInit,
  ) => Promise<CustomFetchResponse>;
}
