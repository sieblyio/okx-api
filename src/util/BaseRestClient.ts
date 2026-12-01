import axios, { AxiosRequestConfig, AxiosResponse, Method } from 'axios';
// NOTE: https.Agent is Node.js-only and not available in browser environments
// Browser builds (via webpack) exclude this module - see webpack.config.js fallback settings
import { Agent } from 'https';

import {
  CustomFetchRequestInit,
  RestClientOptions,
} from '../types/rest/client.js';
import {
  getRestBaseUrl,
  programId,
  programKey,
  serializeParams,
} from './requestUtils.js';
import { isRawAPIResponse } from './typeGuards.js';
import {
  checkWebCryptoAPISupported,
  SignAlgorithm,
  SignEncodeMethod,
  signMessage,
} from './webCryptoAPI.js';

// axios.interceptors.request.use((request) => {
//   console.log(new Date(), 'Starting Request', JSON.stringify(request, null, 2));
//   return request;
// });

// axios.interceptors.response.use((response) => {
//   // console.log(new Date(), 'Response:', JSON.stringify(response, null, 2));
//   console.log(
//     new Date(),
//     'Response:',
//     JSON.stringify(
//       {
//         data: response.data,
//         headers: response.headers,
//       },
//       null,
//       2,
//     ),
//   );
//   return response;
// });

export const MISSING_CREDENTIALS_ERROR =
  'Private endpoints require api and secret to be provided in the REST client constructor';

interface SignedRequest<T> {
  requestBody: T | undefined;
  method: Method;
  endpoint: string;
  sign: string;
}

export default abstract class BaseRestClient {
  private options: RestClientOptions;

  private baseUrl: string;

  private globalRequestOptions: AxiosRequestConfig;

  private apiKey: string | undefined;

  private apiSecret: string | undefined;

  private apiPassphrase: string | undefined;

  constructor(
    options: RestClientOptions = {},
    requestOptions: AxiosRequestConfig = {},
  ) {
    // this.environment = environment;

    this.options = {
      // if true, we'll throw errors if any params are undefined
      strict_param_validation: false,
      market: 'prod',
      ...options,
    };

    this.baseUrl = getRestBaseUrl(options.market || 'prod', options);

    const hasOneCredential =
      options.apiKey || options.apiSecret || options.apiPass;
    const hasAllCredentials =
      !!options.apiKey && !!options.apiSecret && !!options.apiPass;

    // Allow empty object
    if (hasOneCredential && !hasAllCredentials) {
      throw new Error(
        'API Key, Secret AND Passphrase are ALL required for private endpoints',
      );
    }

    if (hasAllCredentials && !this.options.customSignMessageFn) {
      // Provide a user friendly error message if the user is using an outdated Node.js version (where Web Crypto API is not available).
      // A few users have been caught out by using the end-of-life Node.js v18 release.
      checkWebCryptoAPISupported();
    }

    this.globalRequestOptions = {
      // in ms == 5 minutes by default
      timeout: 1000 * 60 * 5,
      // custom request options based on axios specs - see: https://github.com/axios/axios#request-config
      ...requestOptions,
    };

    if (!this.globalRequestOptions.headers) {
      this.globalRequestOptions.headers = {};
    }

    if ((options.market as any) === 'demo') {
      throw new Error(
        'ERROR: to use demo trading, set the "demoTrading: true" flag in the constructor',
      );
    }

    //  Note: `x-simulated-trading: 1` needs to be added to the header of the Demo Trading request.
    if (options.demoTrading) {
      this.globalRequestOptions.headers['x-simulated-trading'] = 1;
    }

    this.globalRequestOptions.headers['Content-Type'] = 'application/json';
    this.globalRequestOptions.headers['Accept'] = 'application/json';

    // If enabled, configure a https agent with keepAlive enabled
    // NOTE: This is Node.js-only functionality. In browser environments, this code is skipped
    // as the 'https' module is excluded via webpack fallback configuration.
    // Browser connection pooling is handled automatically by the browser itself.
    if (this.options.keepAlive && !this.options.customFetch) {
      // Extract existing https agent parameters, if provided, to prevent the keepAlive flag from overwriting an existing https agent completely
      const existingHttpsAgent = this.globalRequestOptions.httpsAgent as
        | Agent
        | undefined;
      const existingAgentOptions = existingHttpsAgent?.options || {};

      // For more advanced configuration, raise an issue on GitHub or use the "requestOptions"
      // parameter to define a custom httpsAgent with the desired properties
      this.globalRequestOptions.httpsAgent = new Agent({
        ...existingAgentOptions,
        keepAlive: true,
        keepAliveMsecs: this.options.keepAliveMsecs,
      });
    }

    this.apiKey = options?.apiKey;
    this.apiSecret = options?.apiSecret;
    this.apiPassphrase = options?.apiPass;
  }

  public get(endpoint: string, params?: any) {
    return this._call('GET', endpoint, params, true);
  }

  public post(endpoint: string, params?: any) {
    return this._call('POST', endpoint, params, true);
  }

  public getPrivate(endpoint: string, params?: any) {
    return this._call('GET', endpoint, params, false);
  }

  public postPrivate(endpoint: string, params?: any) {
    // Validate before spreading params, which can hide binary/multipart types.
    try {
      this.validateCustomFetchParams(params);
    } catch (e) {
      return Promise.reject(e);
    }
    return this._call(
      'POST',
      endpoint,
      Array.isArray(params)
        ? params.map((p) => ({ ...p, [programKey]: programId }))
        : { ...params, [programKey]: programId },
      false,
    );
  }

  public deletePrivate(endpoint: string, params?: any) {
    return this._call('DELETE', endpoint, params, false);
  }

  /**
   * Make a HTTP request to a specific endpoint. Private endpoints are automatically signed.
   */
  private async _call(
    method: Method,
    endpoint: string,
    params: object | undefined,
    isPublicApi: boolean,
  ): Promise<any> {
    this.validateCustomFetchParams(params);

    const options: AxiosRequestConfig & {
      headers: NonNullable<AxiosRequestConfig['headers']>;
      json: boolean;
    } = {
      ...(this.options.customFetch ? {} : this.globalRequestOptions),
      timeout: this.globalRequestOptions.timeout,
      headers: {
        ...(this.options.customFetch
          ? {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              ...(this.options.demoTrading ? { 'x-simulated-trading': 1 } : {}),
            }
          : this.globalRequestOptions.headers),
      } as NonNullable<AxiosRequestConfig['headers']>,
      url: [this.baseUrl, endpoint].join(endpoint.startsWith('/') ? '' : '/'),
      method: method,
      json: true,
    };

    // Delete any params without value
    if (params) {
      for (const key in params) {
        if (typeof (params as any)[key] === 'undefined') {
          delete (params as any)[key];
        }
      }
    }

    const tsISO = new Date().toISOString();
    const signResult = await this.signRequest(
      isPublicApi,
      tsISO,
      method,
      endpoint,
      params,
    );

    if (!isPublicApi) {
      options.headers['OK-ACCESS-KEY'] = this.apiKey;
      options.headers['OK-ACCESS-SIGN'] = signResult.sign;
      options.headers['OK-ACCESS-TIMESTAMP'] = tsISO;
      options.headers['OK-ACCESS-PASSPHRASE'] = this.apiPassphrase;
    }

    if (method === 'GET') {
      options.params = signResult.requestBody;
    } else {
      options.data = signResult.requestBody;
    }

    // console.log(new Date(), 'request: ', {
    // url: options.url,
    // method,
    // params: signResult.requestBody,
    // sign: signResult.sign,
    //   options,
    // });

    // Await fetch outside the parser's catch so caller transport errors retain identity.
    const fetchResponse = this.options.customFetch
      ? await this.sendCustomFetch(options)
      : undefined;

    return (
      fetchResponse
        ? fetchResponse.status >= 200 && fetchResponse.status < 300
          ? Promise.resolve(fetchResponse)
          : Promise.reject({
              response: fetchResponse,
              message: `Request failed with status code ${fetchResponse.status}`,
            })
        : axios(options)
    )
      .then((response) => {
        // Check this is an API response without an error code.
        // If so, resolve the nested data property, else throw the full response body
        if (
          isRawAPIResponse(response.data) &&
          response.status == 200 &&
          response.data?.code === '0'
        ) {
          return response.data.data;
        }

        // console.log('request: ', JSON.stringify(options, null, 2));
        // console.log(
        //   'bad response: ',
        //   JSON.stringify(
        //     {
        //       data: response.data,
        //       headers: response.headers,
        //     },
        //     null,
        //     2
        //   )
        // );

        // Also throw if API returned error code
        // This API error thrown by the exchange will be post-processed by the exception parser
        throw { response };
      })
      .catch((e) => this.parseException(e));
  }

  private validateCustomFetchParams(params: unknown): void {
    if (!this.options.customFetch) {
      return;
    }

    const pending = [params];
    const seen = new Set<object>();
    while (pending.length) {
      const value = pending.pop();
      if (
        value === null ||
        (typeof value !== 'object' && typeof value !== 'function') ||
        seen.has(value)
      ) {
        continue;
      }
      seen.add(value);

      const stream = value as {
        pipe?: unknown;
        getReader?: unknown;
        [Symbol.asyncIterator]?: unknown;
      };
      if (
        (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) ||
        (typeof Blob !== 'undefined' && value instanceof Blob) ||
        (typeof FormData !== 'undefined' && value instanceof FormData) ||
        (typeof ArrayBuffer !== 'undefined' &&
          (value instanceof ArrayBuffer || ArrayBuffer.isView(value))) ||
        typeof stream.pipe === 'function' ||
        typeof stream.getReader === 'function' ||
        typeof stream[Symbol.asyncIterator] === 'function'
      ) {
        throw new Error(
          'customFetch does not support binary/multipart request bodies; use the default axios transport for this endpoint',
        );
      }

      for (const nested of Object.values(value)) {
        pending.push(nested);
      }
    }
  }

  private async sendCustomFetch(options: AxiosRequestConfig): Promise<{
    data: unknown;
    status: number;
    statusText: string;
    headers: Record<string, string>;
  }> {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(options.headers || {})) {
      if (value !== undefined && value !== null) {
        headers[key] = String(value);
      }
    }
    if (!Object.keys(headers).some((key) => key.toLowerCase() === 'accept')) {
      headers.Accept = 'application/json, text/plain, */*';
    }

    const init: CustomFetchRequestInit = {
      method: options.method!,
      headers,
    };
    if (options.data !== undefined) {
      init.body =
        typeof options.data === 'string'
          ? options.data
          : JSON.stringify(options.data);
    }
    if (
      options.timeout &&
      typeof AbortSignal !== 'undefined' &&
      typeof AbortSignal.timeout === 'function'
    ) {
      init.signal = AbortSignal.timeout(options.timeout);
    }

    const fetchFn = this.options.customFetch!;
    const response = await fetchFn(axios.getUri(options), init);
    const body = await response.text();
    let data: unknown = body;
    try {
      data = JSON.parse(body);
    } catch {
      // Preserve non-JSON bodies, as axios does.
    }
    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key.toLowerCase()] = value;
    });
    return {
      data,
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    };
  }

  private async signMessage(
    paramsStr: string,
    secret: string,
    method: SignEncodeMethod,
    algorithm: SignAlgorithm,
  ): Promise<string> {
    if (typeof this.options.customSignMessageFn === 'function') {
      return this.options.customSignMessageFn(paramsStr, secret);
    }
    return await signMessage(paramsStr, secret, method, algorithm);
  }

  /**
   * Sign request
   */
  private async signRequest<T extends object>(
    isPublicApi: boolean,
    tsISO: string,
    method: Method,
    endpoint: string,
    params: T | undefined,
  ): Promise<SignedRequest<T>> {
    const res: SignedRequest<T> = {
      requestBody: params,
      method,
      endpoint,
      sign: '',
    };

    if (isPublicApi) {
      return res;
    }

    if (!this.apiKey || !this.apiSecret || !this.apiPassphrase) {
      throw new Error(MISSING_CREDENTIALS_ERROR);
    }

    const serializedParams = serializeParams(
      params,
      method,
      this.options.strict_param_validation,
    );

    const message = tsISO + method + endpoint + serializedParams;
    // console.log(new Date(), `Sign params: `, {
    //   message,
    //   secret: this.apiSecret,
    // });

    return {
      ...res,
      sign: await this.signMessage(
        message,
        this.apiSecret,
        'base64',
        'SHA-256',
      ),
    };
  }

  /**
   * Generic handler to parse request exceptions
   */
  private parseException(e: any): unknown {
    if (this.options.parse_exceptions === false) {
      throw e;
    }

    // Something happened in setting up the request that triggered an Error
    if (!e.response) {
      if (!e.request) {
        throw e.message;
      }

      // Preserve non-axios values without changing their shape or identity.
      if (!axios.isAxiosError(e)) {
        throw e;
      }

      // request made but no response received
      throw Object.assign(new Error(e.message), {
        code: e.code,
        name: e.name,
        stack: e.stack,
        requestOptions: this.getDiagnosticRequestOptions(),
      });
    }

    // The request was made and the server responded with a status code
    // that falls out of the range of 2xx
    const response: AxiosResponse = e.response;
    const body = response.data;
    if (
      body &&
      typeof body === 'object' &&
      (Object.getPrototypeOf(body) === Object.prototype ||
        Object.getPrototypeOf(body) === null) &&
      typeof body.msg === 'string' &&
      !('message' in body) &&
      Object.isExtensible(body)
    ) {
      Object.defineProperty(body, 'message', {
        value: body.msg,
        enumerable: false,
        configurable: true,
        writable: true,
      });
    }
    throw body;
    // throw {
    //   status: response.status,
    //   statusText: response.statusText,
    //   data: response.data,
    //   headers: response.headers,
    //   requestOptions: this.options,
    // };
  }

  private getDiagnosticRequestOptions() {
    // Only include known diagnostic settings. Credentials, custom signers,
    // URLs (which may contain credentials), and unknown options must not leak.
    return {
      market: this.options.market,
      demoTrading: this.options.demoTrading,
      strict_param_validation: this.options.strict_param_validation,
      parse_exceptions: this.options.parse_exceptions,
      keepAlive: this.options.keepAlive,
      keepAliveMsecs: this.options.keepAliveMsecs,
    };
  }
}
