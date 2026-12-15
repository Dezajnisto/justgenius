/**
 * Шифрование ключей провайдеров на диске.
 *
 * Ключи никогда не уходят в интерфейс и не пишутся в БД открытым текстом:
 * safeStorage шифрует их средствами ОС (Windows DPAPI / macOS Keychain /
 * libsecret в Linux). Фолбэк к base64 - только если шифрование недоступно
 * в системе; префикс `plain:` честно говорит, что это не защита.
 */
import { safeStorage } from 'electron';

export function encryptSecret(plain) {
  const text = String(plain ?? '');
  if (!text) return '';
  if (safeStorage.isEncryptionAvailable()) {
    return 'enc:' + safeStorage.encryptString(text).toString('base64');
  }
  return 'plain:' + Buffer.from(text, 'utf8').toString('base64');
}

export function decryptSecret(stored) {
  const s = String(stored ?? '');
  if (!s) return '';
  if (s.startsWith('enc:')) {
    try {
      return safeStorage.decryptString(Buffer.from(s.slice(4), 'base64'));
    } catch {
      return '';
    }
  }
  if (s.startsWith('plain:')) {
    return Buffer.from(s.slice(6), 'base64').toString('utf8');
  }
  return '';
}

export function isEncrypted(stored) {
  return String(stored ?? '').startsWith('enc:');
}
