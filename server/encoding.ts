const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * Strictly decodes a standard base64 string into UTF-8 text.
 * Rejects malformed input and enforces a maximum decoded byte length.
 */
export function decodeBase64Utf8(
  raw: string,
  fieldName: string,
  maxBytes: number
): string {
  const cleaned = raw.replace(/\s+/g, '');
  if (cleaned.length > 0 && (cleaned.length % 4 !== 0 || !BASE64_RE.test(cleaned))) {
    throw new Error(`Invalid base64 encoding in "${fieldName}".`);
  }

  // Fast upper-bound byte estimate before allocating
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  const estimatedBytes = Math.floor((cleaned.length * 3) / 4) - padding;
  if (estimatedBytes > maxBytes) {
    throw new Error(`Decoded "${fieldName}" exceeds maximum allowed size (${maxBytes} bytes).`);
  }

  const buf = Buffer.from(cleaned, 'base64');
  if (buf.length > maxBytes) {
    throw new Error(`Decoded "${fieldName}" exceeds maximum allowed size (${maxBytes} bytes).`);
  }
  return buf.toString('utf-8');
}
