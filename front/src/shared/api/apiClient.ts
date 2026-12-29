export interface ApiDiagnosticItem {
  code: string;
  entityType: string;
  entityId?: string | null;
  message: string;
}

export interface ApiErrorPayload {
  code?: string;
  message?: string;
  fieldErrors?: Record<string, string[]>;
  diagnostics?: ApiDiagnosticItem[];
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly fieldErrors: Record<string, string[]>;
  public readonly diagnostics: ApiDiagnosticItem[];

  constructor(
    message: string,
    status: number,
    code = 'REQUEST_FAILED',
    fieldErrors: Record<string, string[]> = {},
    diagnostics: ApiDiagnosticItem[] = [],
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.diagnostics = diagnostics;
  }
}

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  token?: string | null;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, token, headers, ...rest } = options;

  const requestHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(headers as Record<string, string> | undefined),
  };

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...rest,
      headers: requestHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiClientError(
      'Não foi possível conectar ao servidor da API. Verifique se o backend está em execução.',
      0,
      'NETWORK_ERROR',
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  const data = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok || (response.status === 202 && data && typeof data === 'object' && 'code' in data)) {
    const payload = (data ?? {}) as ApiErrorPayload;
    throw new ApiClientError(
      payload.message ?? 'Ocorreu um erro ao processar sua solicitação.',
      response.status,
      payload.code ?? 'HTTP_ERROR',
      payload.fieldErrors ?? {},
      payload.diagnostics ?? [],
    );
  }

  return data as T;
}
