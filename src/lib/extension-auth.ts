// Extension auth state, read directly from chrome.storage.local.
// Replaces the old inline <script> that copied storage values onto window globals
// (blocked by the MV3 extension CSP, and racy because storage reads are async).
// The PW token is only returned to callers that need it for the sync request;
// it is never put in React state, the UI, or any Gemini-bound request.

function hasExtensionStorage(): boolean {
  return typeof chrome !== 'undefined' && !!chrome.storage?.local;
}

function readStorage(keys: string[]): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    if (!hasExtensionStorage()) {
      resolve({});
      return;
    }
    try {
      chrome.storage.local.get(keys, (result) => resolve(result ?? {}));
    } catch {
      resolve({});
    }
  });
}

export const isExtensionContext = hasExtensionStorage;

export async function getPwSessionFlags(): Promise<{ sessionActive: boolean; skipLogin: boolean }> {
  const r = await readStorage(['pwSessionActive', 'skipPwLogin']);
  return { sessionActive: !!r.pwSessionActive, skipLogin: !!r.skipPwLogin };
}

export async function getPwAuthToken(): Promise<string | undefined> {
  const r = await readStorage(['pwAuthToken']);
  return typeof r.pwAuthToken === 'string' && r.pwAuthToken ? r.pwAuthToken : undefined;
}

export interface DetectedPwBatch {
  batchId: string;
  categoryId: string;
  categorySectionId: string;
}

export async function getDetectedPwBatch(): Promise<DetectedPwBatch | undefined> {
  const r = await readStorage(['pwDetectedBatch']);
  const batch = r.pwDetectedBatch as Partial<DetectedPwBatch> | undefined;
  return batch && typeof batch.batchId === 'string' ? {
    batchId: batch.batchId,
    categoryId: batch.categoryId || '',
    categorySectionId: batch.categorySectionId || '',
  } : undefined;
}

export function setSkipPwLogin(): void {
  if (hasExtensionStorage()) chrome.storage.local.set({ skipPwLogin: true });
}
