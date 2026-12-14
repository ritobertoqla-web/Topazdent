import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  buildSignedAndroidApkForOrigin,
  normalizeTargetOriginForApk,
  patchDexStudioUrl,
  verifySignedApkIntegrity,
} from './androidApkBuilder';

const TEMPLATE_APK_PATH = path.resolve(
  process.cwd(),
  'public',
  'downloads',
  'topazedent-hup.apk',
);

function extractZipEntry(apkBuffer: Buffer, targetName: string): Buffer {
  const eocdOff = apkBuffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.notEqual(eocdOff, -1);
  const totalEntries = apkBuffer.readUInt16LE(eocdOff + 10);
  const cdOff = apkBuffer.readUInt32LE(eocdOff + 16);
  let pos = cdOff;
  for (let i = 0; i < totalEntries; i += 1) {
    const method = apkBuffer.readUInt16LE(pos + 10);
    const compSize = apkBuffer.readUInt32LE(pos + 20);
    const nameLen = apkBuffer.readUInt16LE(pos + 28);
    const extraLen = apkBuffer.readUInt16LE(pos + 30);
    const commentLen = apkBuffer.readUInt16LE(pos + 32);
    const lfhOff = apkBuffer.readUInt32LE(pos + 42);
    const name = apkBuffer.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;
    if (name === targetName) {
      const lNameLen = apkBuffer.readUInt16LE(lfhOff + 26);
      const lExtraLen = apkBuffer.readUInt16LE(lfhOff + 28);
      const dataStart = lfhOff + 30 + lNameLen + lExtraLen;
      const raw = apkBuffer.subarray(dataStart, dataStart + compSize);
      return method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw);
    }
  }
  throw new Error(`Missing ZIP entry: ${targetName}`);
}

test('normalizeTargetOriginForApk normalizes protocol, host, and trailing slash', () => {
  assert.equal(
    normalizeTargetOriginForApk(
      'https://ais-pre-fswhahz72alpdj7rvgpcq6-865021521438.europe-west2.run.app/foo?x=1',
    ),
    'https://ais-pre-fswhahz72alpdj7rvgpcq6-865021521438.europe-west2.run.app/',
  );
  assert.throws(() => normalizeTargetOriginForApk('ftp://example.com'), /http or https/i);
});

test('patchDexStudioUrl updates STUDIO_URL & SHA-1 checksum for same-length and longer URLs', () => {
  const baseApk = fs.readFileSync(TEMPLATE_APK_PATH);
  const rawDex = extractZipEntry(baseApk, 'classes.dex');

  const sameLenDex = patchDexStudioUrl(
    rawDex,
    'https://ais-pre-fswhahz72alpdj7rvgpcq6-865021521438.europe-west2.run.app',
  );
  assert.equal(sameLenDex.subarray(0, 8).toString('ascii'), 'dex\n035\0');
  assert.equal(sameLenDex.readUInt32LE(0x20), sameLenDex.length);
  const shaSame = crypto.createHash('sha1').update(sameLenDex.subarray(32)).digest();
  assert.equal(shaSame.equals(sameLenDex.subarray(12, 32)), true);
  assert.equal(
    sameLenDex.includes(
      Buffer.from(
        'https://ais-pre-fswhahz72alpdj7rvgpcq6-865021521438.europe-west2.run.app/',
      ),
    ),
    true,
  );
  assert.equal(sameLenDex.includes(Buffer.from('zud3lsiawrk3y57c6g2o3u')), false);

  const customLongUrl =
    'https://custom-very-long-studio-domain-example-1234567890.europe-west2.run.app/';
  const longDex = patchDexStudioUrl(rawDex, customLongUrl);
  assert.equal(longDex.subarray(0, 8).toString('ascii'), 'dex\n035\0');
  assert.equal(longDex.readUInt32LE(0x20), longDex.length);
  const shaLong = crypto.createHash('sha1').update(longDex.subarray(32)).digest();
  assert.equal(shaLong.equals(longDex.subarray(12, 32)), true);
  assert.equal(longDex.includes(Buffer.from(customLongUrl)), true);
});

test('buildSignedAndroidApkForOrigin creates valid JAR v1 + APK v2 signed and aligned APK', () => {
  const tmpCertDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apk-test-cert-'));
  try {
    const targetOrigin =
      'https://ais-pre-fswhahz72alpdj7rvgpcq6-865021521438.europe-west2.run.app';
    const signedApk = buildSignedAndroidApkForOrigin({
      templateApkPath: TEMPLATE_APK_PATH,
      targetOrigin,
      certDir: tmpCertDir,
    });

    const check = verifySignedApkIntegrity(signedApk);
    assert.equal(check.validV2, true);
    assert.equal(check.validAlignment, true);
    assert.deepEqual(check.dexUrls, [`${targetOrigin}/`]);

    // Verify JAR v1 CMS detached signature using OpenSSL
    const sfBuf = extractZipEntry(signedApk, 'META-INF/TOPAZEDE.SF');
    const rsaBuf = extractZipEntry(signedApk, 'META-INF/TOPAZEDE.RSA');
    const sfPath = path.join(tmpCertDir, 'TOPAZEDE.SF');
    const rsaPath = path.join(tmpCertDir, 'TOPAZEDE.RSA');
    fs.writeFileSync(sfPath, sfBuf);
    fs.writeFileSync(rsaPath, rsaBuf);
    execFileSync(
      'openssl',
      [
        'cms',
        '-verify',
        '-noverify',
        '-inform',
        'DER',
        '-in',
        rsaPath,
        '-content',
        sfPath,
        '-out',
        path.join(tmpCertDir, 'verified.out'),
      ],
      { stdio: 'pipe' },
    );
  } finally {
    fs.rmSync(tmpCertDir, { recursive: true, force: true });
  }
});
