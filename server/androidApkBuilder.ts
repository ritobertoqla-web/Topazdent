import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const DEFAULT_CERT_DIR = path.resolve(process.cwd(), '.studio-data', 'apk-signing');
const V2_SIGNATURE_BLOCK_ID = 0x7109871a;
const SIG_ALG_RSA_PKCS1_V15_SHA256 = 0x0103;
const CHUNK_SIZE_BYTES = 1024 * 1024;
const APK_SIG_BLOCK_MAGIC = Buffer.from('APK Sig Block 42', 'ascii');

const apkCache = new Map<string, Buffer>();

export interface StudioSigningCredentials {
  privateKeyPem: string;
  certificatePem: string;
  certificateDer: Buffer;
  publicKeySpkiDer: Buffer;
}

function readUleb128(buf: Buffer, offset: number): { value: number; bytesRead: number } {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length) {
    const b = buf[pos++];
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
  }
  return { value: result, bytesRead: pos - offset };
}

function writeUleb128(val: number): Buffer {
  const bytes: number[] = [];
  let v = val >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    bytes.push(b);
  } while (v !== 0);
  return Buffer.from(bytes);
}

function computeAdler32(data: Buffer): number {
  let s1 = 1;
  let s2 = 0;
  const MOD = 65521;
  for (let i = 0; i < data.length; i += 1) {
    s1 = (s1 + data[i]) % MOD;
    s2 = (s2 + s1) % MOD;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function computeCrc32(data: Buffer): number {
  return zlib.crc32(data) >>> 0;
}

function readDexStringAt(dex: Buffer, stringDataOff: number): string {
  const { bytesRead } = readUleb128(dex, stringDataOff);
  const start = stringDataOff + bytesRead;
  const nul = dex.indexOf(0, start);
  return dex.subarray(start, nul).toString('utf8');
}

function buildDexStringDataItem(text: string): Buffer {
  const utf8 = Buffer.from(text, 'utf8');
  const charLen = [...text].length;
  return Buffer.concat([writeUleb128(charLen), utf8, Buffer.from([0])]);
}

function finalizeDexChecksums(dex: Buffer): Buffer {
  dex.writeUInt32LE(dex.length, 0x20); // file_size
  const sha1 = crypto.createHash('sha1').update(dex.subarray(32)).digest();
  sha1.copy(dex, 12);
  const adler = computeAdler32(dex.subarray(12));
  dex.writeUInt32LE(adler, 8);
  return dex;
}

export function normalizeTargetOriginForApk(origin: string): string {
  const trimmed = String(origin || '').trim();
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('APK origin must be http or https.');
  }
  return `${parsed.protocol}//${parsed.host}/`;
}

/**
 * Patches the WebView STUDIO_URL and Retry button URL inside classes.dex
 * and recomputes the DEX SHA-1 signature and Adler32 checksum.
 * Supports both equal-length in-place replacement and arbitrary-length URLs.
 */
export function patchDexStudioUrl(rawDex: Buffer, targetOrigin: string): Buffer {
  const normalizedUrl = normalizeTargetOriginForApk(targetOrigin);
  const dex = Buffer.from(rawDex);

  const strIdsSize = dex.readUInt32LE(0x38);
  const strIdsOff = dex.readUInt32LE(0x3c);

  let studioUrlIdx = -1;
  let retryHtmlIdx = -1;
  let oldStudioUrl = '';
  let oldRetryHtml = '';

  for (let i = 0; i < strIdsSize; i += 1) {
    const strDataOff = dex.readUInt32LE(strIdsOff + i * 4);
    const s = readDexStringAt(dex, strDataOff);
    if (
      studioUrlIdx === -1 &&
      /^https?:\/\/[a-z0-9.-]+(:\d+)?\/$/i.test(s)
    ) {
      studioUrlIdx = i;
      oldStudioUrl = s;
    } else if (
      retryHtmlIdx === -1 &&
      s.includes('Retry Connection') &&
      s.includes('window.location.href=')
    ) {
      retryHtmlIdx = i;
      oldRetryHtml = s;
    }
  }

  if (studioUrlIdx === -1) {
    throw new Error('Could not locate STUDIO_URL string in classes.dex.');
  }

  const newRetryHtml = oldRetryHtml
    ? oldRetryHtml.replace(/https?:\/\/[^'"\s]+/gi, normalizedUrl)
    : '';

  const sameLenUrl =
    Buffer.byteLength(oldStudioUrl, 'utf8') === Buffer.byteLength(normalizedUrl, 'utf8');
  const sameLenHtml =
    !oldRetryHtml ||
    Buffer.byteLength(oldRetryHtml, 'utf8') === Buffer.byteLength(newRetryHtml, 'utf8');

  if (sameLenUrl && sameLenHtml) {
    // Clean in-place replacement (zero offset shifts)
    const urlItem = buildDexStringDataItem(normalizedUrl);
    const urlOff = dex.readUInt32LE(strIdsOff + studioUrlIdx * 4);
    urlItem.copy(dex, urlOff);

    if (retryHtmlIdx !== -1 && newRetryHtml) {
      const htmlItem = buildDexStringDataItem(newRetryHtml);
      const htmlOff = dex.readUInt32LE(strIdsOff + retryHtmlIdx * 4);
      htmlItem.copy(dex, htmlOff);
    }

    return finalizeDexChecksums(dex);
  }

  // Variable-length URL: append new string_data_items at old map_off and relocate map_list
  const oldMapOff = dex.readUInt32LE(0x34);
  const oldDataOff = dex.readUInt32LE(0x6c);
  const mapCount = dex.readUInt32LE(oldMapOff);
  const mapListBytes = Buffer.from(dex.subarray(oldMapOff, oldMapOff + 4 + mapCount * 12));

  const newUrlItem = buildDexStringDataItem(normalizedUrl);
  const newHtmlItem =
    retryHtmlIdx !== -1 && newRetryHtml
      ? buildDexStringDataItem(newRetryHtml)
      : Buffer.alloc(0);

  const prefixEnd = oldMapOff;
  const newUrlOff = prefixEnd;
  const newHtmlOff = newUrlOff + newUrlItem.length;
  const afterStrings = newHtmlOff + newHtmlItem.length;
  const padLen = (4 - (afterStrings % 4)) % 4;
  const newMapOff = afterStrings + padLen;
  const newFileSize = newMapOff + mapListBytes.length;

  // Update MAP_LIST item offset (type === 0x1000) inside copied mapListBytes
  for (let m = 0; m < mapCount; m += 1) {
    const itemType = mapListBytes.readUInt16LE(4 + m * 12);
    if (itemType === 0x1000) {
      mapListBytes.writeUInt32LE(newMapOff, 4 + m * 12 + 8);
    }
  }

  const out = Buffer.alloc(newFileSize);
  dex.subarray(0, prefixEnd).copy(out, 0);
  newUrlItem.copy(out, newUrlOff);
  if (newHtmlItem.length > 0) {
    newHtmlItem.copy(out, newHtmlOff);
  }
  mapListBytes.copy(out, newMapOff);

  out.writeUInt32LE(newUrlOff, strIdsOff + studioUrlIdx * 4);
  if (retryHtmlIdx !== -1 && newHtmlItem.length > 0) {
    out.writeUInt32LE(newHtmlOff, strIdsOff + retryHtmlIdx * 4);
  }
  out.writeUInt32LE(newMapOff, 0x34); // map_off
  out.writeUInt32LE(newFileSize - oldDataOff, 0x68); // data_size

  return finalizeDexChecksums(out);
}

interface ParsedZipEntry {
  name: string;
  compressMethod: number;
  dosTime: number;
  dosDate: number;
  uncompressedData: Buffer;
}

function readZipEntries(apkBuffer: Buffer): ParsedZipEntry[] {
  const eocdOff = apkBuffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocdOff === -1) {
    throw new Error('Invalid APK/ZIP archive (EOCD not found).');
  }
  const totalEntries = apkBuffer.readUInt16LE(eocdOff + 10);
  const cdOff = apkBuffer.readUInt32LE(eocdOff + 16);

  const entries: ParsedZipEntry[] = [];
  let pos = cdOff;
  for (let i = 0; i < totalEntries; i += 1) {
    if (apkBuffer.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('Corrupt Central Directory entry in APK.');
    }
    const compressMethod = apkBuffer.readUInt16LE(pos + 10);
    const dosTime = apkBuffer.readUInt16LE(pos + 12);
    const dosDate = apkBuffer.readUInt16LE(pos + 14);
    const compSize = apkBuffer.readUInt32LE(pos + 20);
    const nameLen = apkBuffer.readUInt16LE(pos + 28);
    const extraLen = apkBuffer.readUInt16LE(pos + 30);
    const commentLen = apkBuffer.readUInt16LE(pos + 32);
    const localHeaderOff = apkBuffer.readUInt32LE(pos + 42);
    const name = apkBuffer.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    const lNameLen = apkBuffer.readUInt16LE(localHeaderOff + 26);
    const lExtraLen = apkBuffer.readUInt16LE(localHeaderOff + 28);
    const dataStart = localHeaderOff + 30 + lNameLen + lExtraLen;
    const rawCompressed = apkBuffer.subarray(dataStart, dataStart + compSize);
    const uncompressedData =
      compressMethod === 0
        ? Buffer.from(rawCompressed)
        : zlib.inflateRawSync(rawCompressed);

    entries.push({
      name,
      compressMethod,
      dosTime,
      dosDate,
      uncompressedData,
    });
  }
  return entries;
}

export function ensureStudioSigningCredentials(
  certDir = DEFAULT_CERT_DIR,
): StudioSigningCredentials {
  fs.mkdirSync(certDir, { recursive: true });
  const keyPath = path.join(certDir, 'studio-apk-key.pem');
  const certPath = path.join(certDir, 'studio-apk-cert.pem');

  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '3650',
        '-sha256',
        '-subj',
        '/CN=topazedent.hup/O=topazedent.hup Studio',
      ],
      { stdio: 'ignore' },
    );
  }

  const privateKeyPem = fs.readFileSync(keyPath, 'utf8');
  const certificatePem = fs.readFileSync(certPath, 'utf8');
  const x509 = new crypto.X509Certificate(certificatePem);
  const certificateDer = Buffer.from(x509.raw);
  const publicKeySpkiDer = Buffer.from(
    x509.publicKey.export({ type: 'spki', format: 'der' }) as Buffer,
  );

  return {
    privateKeyPem,
    certificatePem,
    certificateDer,
    publicKeySpkiDer,
  };
}

function buildManifestAndSignatureFile(
  appEntries: ParsedZipEntry[],
): { manifestMf: Buffer; sigFileSf: Buffer } {
  const manifestLines: string[] = ['Manifest-Version: 1.0', ''];
  const sfEntries: Array<{ name: string; manifestSectionText: string }> = [];

  for (const entry of appEntries) {
    const sha256B64 = crypto
      .createHash('sha256')
      .update(entry.uncompressedData)
      .digest('base64');
    const section = `Name: ${entry.name}\r\nSHA-256-Digest: ${sha256B64}\r\n\r\n`;
    manifestLines.push(`Name: ${entry.name}`, `SHA-256-Digest: ${sha256B64}`, '');
    sfEntries.push({ name: entry.name, manifestSectionText: section });
  }

  const manifestText = manifestLines.join('\r\n');
  const manifestMf = Buffer.from(manifestText, 'utf8');
  const manifestDigestB64 = crypto
    .createHash('sha256')
    .update(manifestMf)
    .digest('base64');

  const sfLines: string[] = [
    'Signature-Version: 1.0',
    'Created-By: 1.0 (topazedent.hup Studio)',
    `SHA-256-Digest-Manifest: ${manifestDigestB64}`,
    'X-Android-APK-Signed: 2',
    '',
  ];

  for (const sec of sfEntries) {
    const secDigest = crypto
      .createHash('sha256')
      .update(Buffer.from(sec.manifestSectionText, 'utf8'))
      .digest('base64');
    sfLines.push(`Name: ${sec.name}`, `SHA-256-Digest: ${secDigest}`, '');
  }

  const sigFileSf = Buffer.from(sfLines.join('\r\n'), 'utf8');
  return { manifestMf, sigFileSf };
}

function signJarSignatureFileCms(
  sigFileSf: Buffer,
  creds: StudioSigningCredentials,
): Buffer {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apk-cms-'));
  try {
    const sfPath = path.join(tmpDir, 'TOPAZEDE.SF');
    const certPath = path.join(tmpDir, 'cert.pem');
    const keyPath = path.join(tmpDir, 'key.pem');
    const outPath = path.join(tmpDir, 'TOPAZEDE.RSA');
    fs.writeFileSync(sfPath, sigFileSf);
    fs.writeFileSync(certPath, creds.certificatePem);
    fs.writeFileSync(keyPath, creds.privateKeyPem);

    execFileSync(
      'openssl',
      [
        'cms',
        '-sign',
        '-in',
        sfPath,
        '-signer',
        certPath,
        '-inkey',
        keyPath,
        '-md',
        'sha256',
        '-binary',
        '-noattr',
        '-outform',
        'DER',
        '-out',
        outPath,
      ],
      { stdio: 'pipe' },
    );

    return fs.readFileSync(outPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function lengthPrefixed(buf: Buffer): Buffer {
  const out = Buffer.allocUnsafe(4 + buf.length);
  out.writeUInt32LE(buf.length, 0);
  buf.copy(out, 4);
  return out;
}

function splitChunksForApkV2(section: Buffer): Buffer[] {
  const chunks: Buffer[] = [];
  if (section.length === 0) return chunks;
  for (let off = 0; off < section.length; off += CHUNK_SIZE_BYTES) {
    chunks.push(section.subarray(off, Math.min(off + CHUNK_SIZE_BYTES, section.length)));
  }
  return chunks;
}

function computeApkV2ChunkedSha256(
  entriesBuf: Buffer,
  cdBuf: Buffer,
  eocdAtSigOffset: Buffer,
): Buffer {
  const allChunks = [
    ...splitChunksForApkV2(entriesBuf),
    ...splitChunksForApkV2(cdBuf),
    ...splitChunksForApkV2(eocdAtSigOffset),
  ];

  const chunkDigests: Buffer[] = [];
  const prefix = Buffer.allocUnsafe(5);
  prefix[0] = 0xa5;

  for (const chunk of allChunks) {
    prefix.writeUInt32LE(chunk.length, 1);
    const d = crypto.createHash('sha256').update(prefix).update(chunk).digest();
    chunkDigests.push(d);
  }

  const rootHeader = Buffer.allocUnsafe(5);
  rootHeader[0] = 0x5a;
  rootHeader.writeUInt32LE(chunkDigests.length, 1);
  const hash = crypto.createHash('sha256').update(rootHeader);
  for (const cd of chunkDigests) {
    hash.update(cd);
  }
  return hash.digest();
}

function buildApkV2SigningBlock(
  entriesBuf: Buffer,
  cdBuf: Buffer,
  eocdAtSigOffset: Buffer,
  creds: StudioSigningCredentials,
): Buffer {
  const topDigest = computeApkV2ChunkedSha256(entriesBuf, cdBuf, eocdAtSigOffset);

  const digestItem = Buffer.allocUnsafe(12 + topDigest.length);
  digestItem.writeUInt32LE(8 + topDigest.length, 0);
  digestItem.writeUInt32LE(SIG_ALG_RSA_PKCS1_V15_SHA256, 4);
  digestItem.writeUInt32LE(topDigest.length, 8);
  topDigest.copy(digestItem, 12);

  const digestsSeq = lengthPrefixed(digestItem);
  const certsSeq = lengthPrefixed(lengthPrefixed(creds.certificateDer));
  const attrsSeq = Buffer.alloc(4); // empty attributes (uint32 length 0)

  const signedData = Buffer.concat([digestsSeq, certsSeq, attrsSeq]);

  const rsaSig = crypto.sign('sha256', signedData, creds.privateKeyPem);
  const sigItem = Buffer.allocUnsafe(12 + rsaSig.length);
  sigItem.writeUInt32LE(8 + rsaSig.length, 0);
  sigItem.writeUInt32LE(SIG_ALG_RSA_PKCS1_V15_SHA256, 4);
  sigItem.writeUInt32LE(rsaSig.length, 8);
  rsaSig.copy(sigItem, 12);

  const signaturesSeq = lengthPrefixed(sigItem);
  const signer = Buffer.concat([
    lengthPrefixed(signedData),
    signaturesSeq,
    lengthPrefixed(creds.publicKeySpkiDer),
  ]);
  const signers = lengthPrefixed(lengthPrefixed(signer));

  // Pair: uint64(4 + signers.length) + uint32(V2_SIGNATURE_BLOCK_ID) + signers
  const pairHeader = Buffer.allocUnsafe(12);
  pairHeader.writeBigUInt64LE(BigInt(4 + signers.length), 0);
  pairHeader.writeUInt32LE(V2_SIGNATURE_BLOCK_ID, 8);
  const pairsBuf = Buffer.concat([pairHeader, signers]);

  // Block size excl first 8 bytes = pairsBuf.length + 8 (trailing size) + 16 (magic)
  const blockSizeExclTop8 = BigInt(pairsBuf.length + 8 + 16);
  const sizeU64 = Buffer.allocUnsafe(8);
  sizeU64.writeBigUInt64LE(blockSizeExclTop8, 0);

  return Buffer.concat([sizeU64, pairsBuf, sizeU64, APK_SIG_BLOCK_MAGIC]);
}

function buildAlignedSignedApkFromEntries(
  entries: ParsedZipEntry[],
  creds: StudioSigningCredentials,
): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = computeCrc32(entry.uncompressedData);
    const compData =
      entry.compressMethod === 0
        ? entry.uncompressedData
        : zlib.deflateRawSync(entry.uncompressedData, { level: 9 });

    // Ensure uncompressed entries (e.g. resources.arsc, ic_launcher.png) are 4-byte aligned
    let extraBuf = Buffer.alloc(0);
    if (entry.compressMethod === 0) {
      const dataStartWithoutExtra = offset + 30 + nameBuf.length;
      const rem = dataStartWithoutExtra % 4;
      if (rem !== 0) {
        extraBuf = Buffer.alloc(4 - rem, 0);
      }
    }

    const lfh = Buffer.allocUnsafe(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(entry.compressMethod, 8);
    lfh.writeUInt16LE(entry.dosTime, 10);
    lfh.writeUInt16LE(entry.dosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compData.length, 18);
    lfh.writeUInt32LE(entry.uncompressedData.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(extraBuf.length, 28);

    const localHeaderOff = offset;
    localParts.push(lfh, nameBuf, extraBuf, compData);
    offset += lfh.length + nameBuf.length + extraBuf.length + compData.length;

    const cdh = Buffer.allocUnsafe(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(entry.compressMethod, 10);
    cdh.writeUInt16LE(entry.dosTime, 12);
    cdh.writeUInt16LE(entry.dosDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compData.length, 20);
    cdh.writeUInt32LE(entry.uncompressedData.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(localHeaderOff, 42);

    cdParts.push(cdh, nameBuf);
  }

  const entriesBuf = Buffer.concat(localParts);
  const cdBuf = Buffer.concat(cdParts);

  const eocdForDigest = Buffer.allocUnsafe(22);
  eocdForDigest.writeUInt32LE(0x06054b50, 0);
  eocdForDigest.writeUInt16LE(0, 4);
  eocdForDigest.writeUInt16LE(0, 6);
  eocdForDigest.writeUInt16LE(entries.length, 8);
  eocdForDigest.writeUInt16LE(entries.length, 10);
  eocdForDigest.writeUInt32LE(cdBuf.length, 12);
  eocdForDigest.writeUInt32LE(entriesBuf.length, 16);
  eocdForDigest.writeUInt16LE(0, 20);

  const apkSigBlock = buildApkV2SigningBlock(
    entriesBuf,
    cdBuf,
    eocdForDigest,
    creds,
  );

  const eocdFinal = Buffer.from(eocdForDigest);
  eocdFinal.writeUInt32LE(entriesBuf.length + apkSigBlock.length, 16);

  return Buffer.concat([entriesBuf, apkSigBlock, cdBuf, eocdFinal]);
}

/**
 * Produces a validly signed (JAR v1 + APK Signature Scheme v2) Android APK
 * from the base APK template with STUDIO_URL patched to `targetOrigin`.
 */
export function buildSignedAndroidApkForOrigin(options: {
  templateApkPath: string;
  targetOrigin: string;
  certDir?: string;
}): Buffer {
  const normalizedOrigin = normalizeTargetOriginForApk(options.targetOrigin);
  const cacheKey = `${options.templateApkPath}::${normalizedOrigin}`;
  const cached = apkCache.get(cacheKey);
  if (cached) return cached;

  const templateBuf = fs.readFileSync(options.templateApkPath);
  const rawEntries = readZipEntries(templateBuf);
  const creds = ensureStudioSigningCredentials(options.certDir);

  const appEntries: ParsedZipEntry[] = [];
  let sampleTime = 0;
  let sampleDate = 0x0021;

  for (const entry of rawEntries) {
    if (entry.name.startsWith('META-INF/')) continue;
    sampleTime = entry.dosTime;
    sampleDate = entry.dosDate;
    if (entry.name === 'classes.dex') {
      appEntries.push({
        ...entry,
        uncompressedData: patchDexStudioUrl(entry.uncompressedData, normalizedOrigin),
      });
    } else {
      appEntries.push(entry);
    }
  }

  const { manifestMf, sigFileSf } = buildManifestAndSignatureFile(appEntries);
  const cmsSigDer = signJarSignatureFileCms(sigFileSf, creds);

  const allEntries: ParsedZipEntry[] = [
    ...appEntries,
    {
      name: 'META-INF/TOPAZEDE.SF',
      compressMethod: 8,
      dosTime: sampleTime,
      dosDate: sampleDate,
      uncompressedData: sigFileSf,
    },
    {
      name: 'META-INF/TOPAZEDE.RSA',
      compressMethod: 8,
      dosTime: sampleTime,
      dosDate: sampleDate,
      uncompressedData: cmsSigDer,
    },
    {
      name: 'META-INF/MANIFEST.MF',
      compressMethod: 8,
      dosTime: sampleTime,
      dosDate: sampleDate,
      uncompressedData: manifestMf,
    },
  ];

  const signedApk = buildAlignedSignedApkFromEntries(allEntries, creds);
  apkCache.set(cacheKey, signedApk);
  return signedApk;
}

/**
 * Verifies APK Signature Scheme v2 block integrity and DEX origin string.
 */
export function verifySignedApkIntegrity(apkBuffer: Buffer): {
  validV2: boolean;
  validAlignment: boolean;
  dexUrls: string[];
} {
  const eocdOff = apkBuffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocdOff === -1) {
    return { validV2: false, validAlignment: false, dexUrls: [] };
  }
  const cdSize = apkBuffer.readUInt32LE(eocdOff + 12);
  const cdOff = apkBuffer.readUInt32LE(eocdOff + 16);
  const cdBuf = apkBuffer.subarray(cdOff, cdOff + cdSize);

  const magicOff = cdOff - 16;
  const hasMagic =
    magicOff >= 24 && apkBuffer.subarray(magicOff, cdOff).equals(APK_SIG_BLOCK_MAGIC);
  if (!hasMagic) {
    return { validV2: false, validAlignment: false, dexUrls: [] };
  }

  const blockSizeBottom = Number(apkBuffer.readBigUInt64LE(magicOff - 8));
  const blockStart = cdOff - blockSizeBottom - 8;
  const blockSizeTop = Number(apkBuffer.readBigUInt64LE(blockStart));
  if (blockSizeTop !== blockSizeBottom) {
    return { validV2: false, validAlignment: false, dexUrls: [] };
  }

  const pairsBuf = apkBuffer.subarray(blockStart + 8, magicOff - 8);
  let pos = 0;
  let v2Val: Buffer | null = null;
  while (pos + 12 <= pairsBuf.length) {
    const pairLen = Number(pairsBuf.readBigUInt64LE(pos));
    const pairId = pairsBuf.readUInt32LE(pos + 8);
    if (pairId === V2_SIGNATURE_BLOCK_ID) {
      v2Val = pairsBuf.subarray(pos + 12, pos + 8 + pairLen);
      break;
    }
    pos += 8 + pairLen;
  }
  if (!v2Val) {
    return { validV2: false, validAlignment: false, dexUrls: [] };
  }

  const signersLen = v2Val.readUInt32LE(0);
  const signerLen = v2Val.readUInt32LE(4);
  const signer = v2Val.subarray(8, 8 + Math.min(signersLen - 4, signerLen));

  const sdLen = signer.readUInt32LE(0);
  const signedData = signer.subarray(4, 4 + sdLen);
  const sigsStart = 4 + sdLen;
  const sigsLen = signer.readUInt32LE(sigsStart);
  const sigs = signer.subarray(sigsStart + 4, sigsStart + 4 + sigsLen);
  const spkiStart = sigsStart + 4 + sigsLen;
  const spkiLen = signer.readUInt32LE(spkiStart);
  const spkiDer = signer.subarray(spkiStart + 4, spkiStart + 4 + spkiLen);

  // Extract digest from signedData
  const digestsLen = signedData.readUInt32LE(0);
  const digestItem = signedData.subarray(4, 4 + digestsLen);
  const digestLen = digestItem.readUInt32LE(8);
  const expectedTopDigest = digestItem.subarray(12, 12 + digestLen);

  // Extract RSA signature item from signatures sequence
  const sigItem = sigs;
  const rsaLen = sigItem.readUInt32LE(8);
  const rsaSig = sigItem.subarray(12, 12 + rsaLen);

  const entriesBuf = apkBuffer.subarray(0, blockStart);
  const eocdAtSigOffset = Buffer.from(apkBuffer.subarray(eocdOff, eocdOff + 22));
  eocdAtSigOffset.writeUInt32LE(blockStart, 16);

  const recomputedDigest = computeApkV2ChunkedSha256(
    entriesBuf,
    cdBuf,
    eocdAtSigOffset,
  );
  const digestMatches = recomputedDigest.equals(expectedTopDigest);

  const pubKey = crypto.createPublicKey({ key: spkiDer, format: 'der', type: 'spki' });
  const sigValid = crypto.verify('sha256', signedData, pubKey, rsaSig);

  // Verify stored entries alignment & extract DEX URLs
  let validAlignment = true;
  let dexUrls: string[] = [];
  const totalEntries = apkBuffer.readUInt16LE(eocdOff + 10);
  let cdPos = 0;
  for (let i = 0; i < totalEntries; i += 1) {
    const method = cdBuf.readUInt16LE(cdPos + 10);
    const compSize = cdBuf.readUInt32LE(cdPos + 20);
    const nameLen = cdBuf.readUInt16LE(cdPos + 28);
    const extraLen = cdBuf.readUInt16LE(cdPos + 30);
    const commentLen = cdBuf.readUInt16LE(cdPos + 32);
    const lfhOff = cdBuf.readUInt32LE(cdPos + 42);
    const name = cdBuf.subarray(cdPos + 46, cdPos + 46 + nameLen).toString('utf8');
    cdPos += 46 + nameLen + extraLen + commentLen;

    const lNameLen = apkBuffer.readUInt16LE(lfhOff + 26);
    const lExtraLen = apkBuffer.readUInt16LE(lfhOff + 28);
    const dataStart = lfhOff + 30 + lNameLen + lExtraLen;
    if (method === 0 && dataStart % 4 !== 0) {
      validAlignment = false;
    }
    if (name === 'classes.dex') {
      const dex = zlib.inflateRawSync(apkBuffer.subarray(dataStart, dataStart + compSize));
      const strCount = dex.readUInt32LE(0x38);
      const strOff = dex.readUInt32LE(0x3c);
      for (let sIdx = 0; sIdx < strCount; sIdx += 1) {
        const str = readDexStringAt(dex, dex.readUInt32LE(strOff + sIdx * 4));
        const matches = str.match(/https?:\/\/[a-z0-9.-]+(?:\/)?/gi);
        if (matches) {
          for (const m of matches) {
            if (m !== 'http://' && m !== 'https://' && !m.includes('accounts.google.com')) {
              dexUrls.push(m);
            }
          }
        }
      }
      dexUrls = Array.from(new Set(dexUrls));
    }
  }

  return {
    validV2: digestMatches && sigValid,
    validAlignment,
    dexUrls,
  };
}
