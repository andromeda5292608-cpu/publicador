export type MediaType = "image" | "video";

export interface MediaItem {
  url: string;
  type: MediaType;
  mime?: string;
  filename?: string;
}

export interface MediaFile {
  data: Buffer;
  mime: string;
  filename: string;
}

export interface PublishInput {
  text: string;
  media: MediaItem[];
  credentials: any;
  settings: Record<string, string>;
  idempotencyKey: string;
  options?: Record<string, any>; // opciones de la publicación por red (p. ej. options.tiktok)
  fetchMedia: (m: MediaItem) => Promise<MediaFile>;
  env: Record<string, string | undefined>;
}

export interface PublishResult {
  id?: string;
  url?: string;
  // Si el proveedor renovó el token, devuelve las credenciales nuevas para guardarlas.
  credentials?: any;
}

export interface ConnectedAccount {
  name: string;
  handle?: string;
  credentials: any;
  settings?: Record<string, string>;
}

export interface FieldDef {
  key: string;
  label: string;
  type: "text" | "password" | "url";
  placeholder?: string;
  help?: string;
  optional?: boolean;
}

export interface Limits {
  maxChars?: number;
  requiresMedia?: boolean;
  requiresVideo?: boolean;
  requiresImage?: boolean;
  noVideo?: boolean;
  maxMedia?: number;
}

export interface OAuthContext {
  redirectUri: string;
  state: string;
  env: Record<string, string | undefined>;
}

export interface Provider {
  id: string;
  name: string;
  kind: "token" | "oauth" | "test";
  help: string; // ayuda corta en español
  fields?: FieldDef[];
  env?: string[]; // variables de entorno necesarias (proveedores OAuth)
  review?: string; // qué revisión o requisito pide la plataforma
  settingsFields?: FieldDef[]; // ajustes editables por cuenta (p. ej. tablero de Pinterest)
  limits: Limits;
  connect?(values: Record<string, string>, env: Record<string, string | undefined>): Promise<ConnectedAccount>;
  authUrl?(ctx: OAuthContext): string;
  callback?(code: string, ctx: OAuthContext): Promise<ConnectedAccount[]>;
  publish(input: PublishInput): Promise<PublishResult>;
}

export class ProviderError extends Error {
  retryable: boolean;
  status?: number;
  constructor(message: string, retryable = false, status?: number) {
    super(message);
    this.retryable = retryable;
    this.status = status;
  }
}
