import {
  type ConfirmPdfUploadRequest,
  type ConfirmPdfUploadResponse,
  type CreateUrlItemRequest,
  type CreateUrlItemResponse,
  type GetItemContentUrlResponse,
  type HealthResponse,
  type InitPdfUploadRequest,
  type InitPdfUploadResponse,
  type PutItemContentRequest,
  type PutItemContentResponse,
  type ReextractItemResponse,
  type SyncMutationsRequest,
  type SyncMutationsResponse,
  type SyncResponse,
  confirmPdfUploadResponseSchema,
  createUrlItemResponseSchema,
  getItemContentUrlResponseSchema,
  healthResponseSchema,
  initPdfUploadResponseSchema,
  putItemContentResponseSchema,
  reextractItemResponseSchema,
  syncMutationsResponseSchema,
  syncResponseSchema,
} from '@omni/shared';

export class ApiRequestError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }
}

export interface OmniApiClient {
  getHealth(): Promise<HealthResponse>;
  sync(params: {
    since?: string;
    cursor?: string;
    limit?: number;
  }): Promise<SyncResponse>;
  syncMutations(request: SyncMutationsRequest): Promise<SyncMutationsResponse>;
  createUrlItem(request: CreateUrlItemRequest): Promise<CreateUrlItemResponse>;
  reextractItem(itemId: string): Promise<ReextractItemResponse>;
  putItemContent(
    itemId: string,
    request: PutItemContentRequest,
  ): Promise<PutItemContentResponse>;
  initPdfUpload(request: InitPdfUploadRequest): Promise<InitPdfUploadResponse>;
  uploadToPresignedUrl(
    uploadUrl: string,
    file: Blob,
    headers: Record<string, string>,
    onProgress?: (percent: number) => void,
  ): Promise<void>;
  confirmPdfUpload(
    itemId: string,
    request?: ConfirmPdfUploadRequest,
  ): Promise<ConfirmPdfUploadResponse>;
  getItemContentUrl(itemId: string): Promise<GetItemContentUrlResponse>;
  fetchArticleHtml(contentUrl: string): Promise<string>;
  fetchPdfBlob(contentUrl: string): Promise<Blob>;
}

export class HttpApiClient implements OmniApiClient {
  private readonly apiBaseUrl: string;
  private readonly getAccessToken: () => Promise<string>;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    apiBaseUrl: string;
    getAccessToken: () => Promise<string>;
    fetchImpl?: typeof fetch;
  }) {
    this.apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, '');
    this.getAccessToken = options.getAccessToken;
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
  }

  private async requestJson<T>(
    path: string,
    options: {
      method?: string;
      body?: unknown;
      auth?: boolean;
    } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {
      accept: 'application/json',
    };
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    if (options.auth !== false) {
      const token = await this.getAccessToken();
      headers.authorization = `Bearer ${token}`;
    }

    const res = await this.fetchImpl(`${this.apiBaseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    const text = await res.text();
    let json: unknown = undefined;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }

    if (!res.ok) {
      const errObj =
        json && typeof json === 'object' && 'error' in json
          ? (json as { error?: { code?: string; message?: string } }).error
          : undefined;
      throw new ApiRequestError(
        res.status,
        errObj?.code ?? 'HTTP_ERROR',
        errObj?.message ?? `Request failed with HTTP ${res.status}`,
      );
    }

    return json as T;
  }

  public async getHealth(): Promise<HealthResponse> {
    const data = await this.requestJson<unknown>('/health', { auth: false });
    return healthResponseSchema.parse(data);
  }

  public async sync(params: {
    since?: string;
    cursor?: string;
    limit?: number;
  }): Promise<SyncResponse> {
    const query = new URLSearchParams();
    if (params.since) query.set('since', params.since);
    if (params.cursor) query.set('cursor', params.cursor);
    if (params.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    const data = await this.requestJson<unknown>(`/sync${qs ? `?${qs}` : ''}`);
    return syncResponseSchema.parse(data);
  }

  public async syncMutations(
    request: SyncMutationsRequest,
  ): Promise<SyncMutationsResponse> {
    const data = await this.requestJson<unknown>('/sync/mutations', {
      method: 'POST',
      body: request,
    });
    return syncMutationsResponseSchema.parse(data);
  }

  public async createUrlItem(
    request: CreateUrlItemRequest,
  ): Promise<CreateUrlItemResponse> {
    const data = await this.requestJson<unknown>('/items/url', {
      method: 'POST',
      body: request,
    });
    return createUrlItemResponseSchema.parse(data);
  }

  public async reextractItem(itemId: string): Promise<ReextractItemResponse> {
    const data = await this.requestJson<unknown>(
      `/items/${encodeURIComponent(itemId)}/reextract`,
      { method: 'POST' },
    );
    return reextractItemResponseSchema.parse(data);
  }

  public async putItemContent(
    itemId: string,
    request: PutItemContentRequest,
  ): Promise<PutItemContentResponse> {
    const data = await this.requestJson<unknown>(
      `/items/${encodeURIComponent(itemId)}/content`,
      { method: 'PUT', body: request },
    );
    return putItemContentResponseSchema.parse(data);
  }

  public async initPdfUpload(
    request: InitPdfUploadRequest,
  ): Promise<InitPdfUploadResponse> {
    const data = await this.requestJson<unknown>('/items/pdf/init', {
      method: 'POST',
      body: request,
    });
    return initPdfUploadResponseSchema.parse(data);
  }

  public async uploadToPresignedUrl(
    uploadUrl: string,
    file: Blob,
    headers: Record<string, string>,
    onProgress?: (percent: number) => void,
  ): Promise<void> {
    if (typeof XMLHttpRequest === 'undefined') {
      const res = await this.fetchImpl(uploadUrl, {
        method: 'PUT',
        headers,
        body: file,
      });
      if (!res.ok) {
        throw new ApiRequestError(
          res.status,
          'UPLOAD_FAILED',
          `Direct S3 upload failed (${res.status})`,
        );
      }
      onProgress?.(100);
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', uploadUrl, true);
      for (const [key, value] of Object.entries(headers)) {
        // Content-Length is managed automatically by browsers.
        if (key.toLowerCase() === 'content-length') continue;
        xhr.setRequestHeader(key, value);
      }
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
        }
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress?.(100);
          resolve();
        } else {
          reject(
            new ApiRequestError(
              xhr.status,
              'UPLOAD_FAILED',
              `Direct S3 upload failed (HTTP ${xhr.status})`,
            ),
          );
        }
      };
      xhr.onerror = () =>
        reject(new ApiRequestError(0, 'NETWORK_ERROR', 'Upload network error'));
      xhr.send(file);
    });
  }

  public async confirmPdfUpload(
    itemId: string,
    request?: ConfirmPdfUploadRequest,
  ): Promise<ConfirmPdfUploadResponse> {
    const data = await this.requestJson<unknown>(
      `/items/${encodeURIComponent(itemId)}/confirm-upload`,
      { method: 'POST', body: request ?? {} },
    );
    return confirmPdfUploadResponseSchema.parse(data);
  }

  public async getItemContentUrl(
    itemId: string,
  ): Promise<GetItemContentUrlResponse> {
    const data = await this.requestJson<unknown>(
      `/items/${encodeURIComponent(itemId)}/content-url`,
    );
    return getItemContentUrlResponseSchema.parse(data);
  }

  private async fetchContent(
    contentUrl: string,
    failureLabel: string,
  ): Promise<Response> {
    const res = await this.fetchImpl(contentUrl);
    if (!res.ok) {
      throw new ApiRequestError(
        res.status,
        'CONTENT_FETCH_FAILED',
        `Failed to fetch ${failureLabel} (HTTP ${res.status})`,
      );
    }
    return res;
  }

  public async fetchArticleHtml(contentUrl: string): Promise<string> {
    const res = await this.fetchContent(contentUrl, 'article content');
    return res.text();
  }

  public async fetchPdfBlob(contentUrl: string): Promise<Blob> {
    const res = await this.fetchContent(contentUrl, 'PDF binary');
    return res.blob();
  }
}
