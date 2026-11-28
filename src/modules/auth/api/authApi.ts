import { serverFetch } from "@shared/platform/serverUrl";
import type {
  AuthUser,
  LoginInput,
  RegisterInput,
  Session,
} from "../model/types";

/** Error carrying the backend's machine-readable code (e.g. "invalid_credentials"). */
export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    /** On a 429 `rate_limited`: seconds until another attempt is taken
     *  (NC-4, ADR-0045 amendment C). */
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Thrown when the backend is unreachable (offline / connection refused). */
export class NetworkError extends Error {
  constructor() {
    super("Network request failed");
    this.name = "NetworkError";
  }
}

/** The wait of a 429, from the body or else the Retry-After header. */
function retryAfter(body: unknown, header: string | null): number | undefined {
  const seconds = typeof body === "number" ? body : Number(header ?? NaN);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : undefined;
}

export async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  let res: Response;
  try {
    res = await serverFetch(path, {
      ...options,
      headers: { "Content-Type": "application/json", ...options.headers },
    });
  } catch {
    throw new NetworkError();
  }

  const data =
    res.status === 204 ? null : await res.json().catch(() => null);

  if (!res.ok) {
    const body = data as {
      code?: string;
      message?: string;
      retryAfterSeconds?: unknown;
    } | null;
    throw new ApiError(
      res.status,
      body?.code ?? "error",
      body?.message ?? `Request failed with status ${res.status}`,
      retryAfter(body?.retryAfterSeconds, res.headers.get("retry-after")),
    );
  }
  return data as T;
}

export const authApi = {
  /** A new account and its session, with the recovery codes shown once
   *  (SEC-08). */
  register: (input: RegisterInput) =>
    request<Session & { recoveryCodes?: string[] }>("/auth/register", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  login: (input: LoginInput) =>
    request<Session>("/auth/login", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  refresh: (refreshToken: string) =>
    request<Session>("/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refreshToken }),
    }),
  logout: (refreshToken: string) =>
    request<null>("/auth/logout", {
      method: "POST",
      body: JSON.stringify({ refreshToken }),
    }),
  me: (accessToken: string) =>
    request<AuthUser>("/auth/me", {
      headers: { authorization: `Bearer ${accessToken}` },
    }),
};
