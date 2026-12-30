import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
}

let certCache: CertCache | null = null;
let cachedProjectId: string | null = null;

function resolveFirebaseProjectId(): string {
  if (cachedProjectId) return cachedProjectId;
  const fromEnv = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
  if (fromEnv && fromEnv.trim().length > 0) {
    cachedProjectId = fromEnv.trim();
    return cachedProjectId;
  }
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (typeof parsed?.projectId === 'string' && parsed.projectId.trim().length > 0) {
      const resolved = parsed.projectId.trim();
      cachedProjectId = resolved;
      return resolved;
    }
  } catch {
    // Fallback below
  }
  return '';
}

function base64UrlToBuffer(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

async function fetchGoogleCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && certCache.expiresAt > now) {
    return certCache.certs;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(GOOGLE_CERTS_URL, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`Failed to fetch Firebase public keys (HTTP ${response.status})`);
    }
    const certs = (await response.json()) as Record<string, string>;
    const cacheControl = response.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Math.min(86400, Math.max(60, parseInt(maxAgeMatch[1], 10))) : 3600;
    certCache = {
      certs,
      expiresAt: now + maxAgeSec * 1000
    };
    return certs;
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
  name?: string;
}

/**
 * Verifies a Firebase Auth ID token using Google's public x509 certificates.
 * Requires no IAM permissions or service account keys.
 */
export async function verifyFirebaseIdToken(authHeader: string | undefined): Promise<VerifiedFirebaseUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const projectId = resolveFirebaseProjectId();
  if (!projectId) {
    throw new Error('Firebase projectId is not configured on the server.');
  }

  let header: any;
  let payload: any;
  try {
    header = JSON.parse(base64UrlToBuffer(parts[0]).toString('utf-8'));
    payload = JSON.parse(base64UrlToBuffer(parts[1]).toString('utf-8'));
  } catch {
    return null;
  }

  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) {
    return null;
  }

  let certs = await fetchGoogleCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await fetchGoogleCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    return null;
  }

  const signedContent = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf-8');
  const signature = base64UrlToBuffer(parts[2]);

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(signedContent);
  verifier.end();
  const isValidSig = verifier.verify(certPem, signature);
  if (!isValidSig) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (
    payload?.aud !== projectId ||
    payload?.iss !== expectedIssuer ||
    typeof payload?.sub !== 'string' ||
    payload.sub.trim().length === 0 ||
    payload.sub.length > 128 ||
    typeof payload?.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload?.iat !== 'number' ||
    payload.iat > nowSec + 60
  ) {
    return null;
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    name: typeof payload.name === 'string' ? payload.name : undefined
  };
}
