import axios, {
  AxiosError,
  AxiosRequestConfig,
  AxiosResponse,
  Method,
} from 'axios';
// NOTE: https.Agent is Node.js-only and not available in browser environments
// Browser builds (via webpack) exclude this module - see webpack.config.js fallback settings
import { Agent } from 'https';

import { RestClientOptions } from '../types/rest/client.js';
import {
  assertCustomFetchFnParamsSupported,
  CustomFetchFnResult,
  getRestBaseUrl,
  programId,
  programKey,
  sendCustomFetchFn,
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
        'API Key, Secret AND Passphrase are ALL required for private enpoints',
      );
    }

    if (hasAllCredentials && !this.options.customSignMessageFn) {
      // Provide a user friendly error message if the user is using an outdated Node.js version (where Web Crypto API is not available).
      // A few users have been caught out by using the end-of-life Node.js v18 release.
      checkWebCryptoAPISupported();
    }

    const hasCustomFetchFn = typeof this.options.customFetchFn === 'function';
    this.globalRequestOptions = {
      // in ms == 5 minutes by default
      timeout: 1000 * 60 * 5,
      // custom request options based on axios specs - see: https://github.com/axios/axios#request-config
      ...(hasCustomFetchFn
        ? { timeout: requestOptions.timeout ?? 1000 * 60 * 5 }
        : requestOptions),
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
    if (this.options.keepAlive && !hasCustomFetchFn) {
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

  public get(endpoint: string, params?: any): Promise<any> {
    return this._call('GET', endpoint, params, true);
  }

  public post(endpoint: string, params?: any): Promise<any> {
    return this._call('POST', endpoint, params, true);
  }

  public getPrivate(endpoint: string, params?: any): Promise<any> {
    return this._call('GET', endpoint, params, false);
  }

  public postPrivate(endpoint: string, params?: any): Promise<any> {
    return this._call(
      'POST',
      endpoint,
      Array.isArray(params)
        ? params.map((p) => ({ ...p, [programKey]: programId }))
        : { ...params, [programKey]: programId },
      false,
    );
  }

  public deletePrivate(endpoint: string, params?: any): Promise<any> {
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
    if (typeof this.options.customFetchFn === 'function') {
      assertCustomFetchFnParamsSupported(params);
    }

    const options = {
      ...this.globalRequestOptions,
      headers: { ...this.globalRequestOptions.headers } as NonNullable<
        AxiosRequestConfig['headers']
      >,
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

    let request: Promise<CustomFetchFnResult | AxiosResponse>;
    if (typeof this.options.customFetchFn === 'function') {
      const fetchFn = this.options.customFetchFn;
      const headers = { ...options.headers };
      if (
        options.data !== undefined &&
        !Object.entries(headers).some(
          ([key, value]) =>
            key.toLowerCase() === 'content-type' && value != null,
        )
      ) {
        headers['content-type'] = 'application/json';
      }

      // Await fetch outside the parsing catch so caller-supplied errors retain identity.
      const response = await sendCustomFetchFn(fetchFn, {
        url: axios.getUri({ url: options.url, params: options.params }),
        method: options.method,
        headers,
        data: options.data,
        timeout: options.timeout,
      });
      if (response.status < 200 || response.status >= 300) {
        this.parseException({
          response,
          message: `Request failed with status code ${response.status}`,
        });
      }
      request = Promise.resolve(response);
    } else {
      request = axios(options);
    }
    return request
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
      if (!e.request && e.message) {
        throw e.message;
      }

      // Exchange results and other non-axios values pass through untouched.
      if (!axios.isAxiosError(e)) {
        throw e;
      }

      // request made but no response received.
      // Throw a fresh AxiosError so axios.isAxiosError() still holds, without
      // the original config, request or cause (signed headers, keys, URLs).
      const redactedError = new AxiosError(e.message, e.code);
      redactedError.stack = e.stack;
      throw Object.assign(redactedError, {
        requestOptions: this.getDiagnosticRequestOptions(),
      });
    }

    // The request was made and the server responded with a status code
    // that falls out of the range of 2xx
    const response: AxiosResponse = e.response;
    throw response.data;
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
