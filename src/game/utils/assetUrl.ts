interface ViteImportMetaEnv {
  BASE_URL?: string;
}

export function resolveAssetUrl(relativePath: string): string {
  const metaEnv = (import.meta as unknown as { env?: ViteImportMetaEnv }).env;
  const rawBase = metaEnv?.BASE_URL ?? './';
  const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  const cleanRel = relativePath.replace(/^\/+/, '');
  return `${normalizedBase}${cleanRel}`;
}
