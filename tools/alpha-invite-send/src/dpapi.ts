/** Windows DPAPI CurrentUser, in-process via crypt32. Never log plaintext. */
import { dlopen, FFIType, ptr, toArrayBuffer } from "bun:ffi";

const CRYPTPROTECT_UI_FORBIDDEN = 0x1;

const crypt32 = dlopen("crypt32.dll", {
  CryptProtectData: {
    args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u32, FFIType.ptr],
    returns: FFIType.i32,
  },
  CryptUnprotectData: {
    args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u32, FFIType.ptr],
    returns: FFIType.i32,
  },
});

const kernel32 = dlopen("kernel32.dll", {
  LocalFree: { args: [FFIType.ptr], returns: FFIType.ptr },
});

function allocBlob(data: Uint8Array): { blob: Uint8Array; pin: Uint8Array } {
  const blob = new Uint8Array(16);
  const view = new DataView(blob.buffer);
  view.setUint32(0, data.byteLength, true);
  view.setBigUint64(8, BigInt(ptr(data)), true);
  return { blob, pin: data };
}

function readAndFreeBlob(blob: Uint8Array): Uint8Array {
  const view = new DataView(blob.buffer, blob.byteOffset, 16);
  const len = view.getUint32(0, true);
  const p = view.getBigUint64(8, true);
  if (p === 0n || len === 0) return new Uint8Array();
  const data = new Uint8Array(toArrayBuffer(p as never, 0, len)).slice();
  kernel32.symbols.LocalFree(p as never);
  return data;
}

export function protectCurrentUser(plain: Uint8Array): Uint8Array {
  const input = allocBlob(plain);
  const out = new Uint8Array(16);
  const ok = crypt32.symbols.CryptProtectData(
    ptr(input.blob),
    null,
    null,
    null,
    null,
    CRYPTPROTECT_UI_FORBIDDEN,
    ptr(out),
  );
  void input.pin;
  if (!ok) throw new Error("DPAPI protect failed");
  return readAndFreeBlob(out);
}

export function unprotectCurrentUser(cipher: Uint8Array): Uint8Array {
  const input = allocBlob(cipher);
  const out = new Uint8Array(16);
  const ok = crypt32.symbols.CryptUnprotectData(
    ptr(input.blob),
    null,
    null,
    null,
    null,
    CRYPTPROTECT_UI_FORBIDDEN,
    ptr(out),
  );
  void input.pin;
  if (!ok) throw new Error("DPAPI unprotect failed");
  return readAndFreeBlob(out);
}