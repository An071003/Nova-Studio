import { ERROR_CODES, NovaError } from '@nova/shared';

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = nums as [number, number, number, number];
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

/**
 * Validates user-supplied LLM `baseUrl` against SSRF vectors.
 * Local loopback (`localhost` / `127.0.0.1`) is allowed only for local `ollama` mode;
 * remote OpenAI-compatible endpoints must use HTTPS on a public hostname.
 */
export function assertSafeAiBaseUrl(rawUrl: string, provider: 'ollama' | 'openai'): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new NovaError(ERROR_CODES.VALIDATION_FAILED, 'Invalid AI provider base URL');
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new NovaError(ERROR_CODES.VALIDATION_FAILED, 'AI provider URL must use HTTP/HTTPS');
  }

  if (provider === 'ollama') {
    if (!isLoopback && parsed.protocol !== 'https:') {
      throw new NovaError(
        ERROR_CODES.VALIDATION_FAILED,
        'Remote Ollama URL must use HTTPS unless pointing to localhost/127.0.0.1',
      );
    }
    if (!isLoopback && (isPrivateIpv4(host) || host.endsWith('.internal') || host.endsWith('.local'))) {
      throw new NovaError(ERROR_CODES.VALIDATION_FAILED, 'Private network AI endpoint is blocked');
    }
    return parsed.toString().replace(/\/+$/, '');
  }

  // OpenAI / remote compatible endpoint: strict public HTTPS only
  if (parsed.protocol !== 'https:') {
    throw new NovaError(ERROR_CODES.VALIDATION_FAILED, 'OpenAI-compatible baseUrl must use HTTPS');
  }
  if (isLoopback || isPrivateIpv4(host) || host.endsWith('.internal') || host.endsWith('.local')) {
    throw new NovaError(ERROR_CODES.VALIDATION_FAILED, 'Private or loopback URL blocked for SSRF protection');
  }
  return parsed.toString().replace(/\/+$/, '');
}
