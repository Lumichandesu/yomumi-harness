/** Windows DPAPI CurrentUser, in-process via crypt32. Loaded lazily. Never log plaintext. */
import { dlopen, FFIType, ptr, toArrayBuffer } from "bun:ffi";

const CRYPTPROTECT_UI_FORBIDDEN = 0x1;

type Crypt32 = ReturnType<typeof loadCrypt32>;
type Kernel32 = ReturnType<typeof loadKernel32>;

function loadCrypt32() {
  return dlopen("crypt32.dll", {
    CryptProtectData: {
      args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u32, FFIType.ptr],
      returns: FFIType.i32,
    },
    CryptUnprotectData: {
      args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u32, FFIType.ptr],
      returns: FFIType.i32,
    },
  });
}

function loadKernel32() {
  return dlopen("kernel32.dll", {
    LocalFree: { args: [FFIType.ptr], returns: FFIType.ptr },
  });
}

let crypt32: Crypt32 | undefined;
let kernel32: Kernel32 | undefined;

function libs(): { crypt32: Crypt32; kernel32: Kernel32 } {
  if (process.platform !== "win32") {
    throw new Error("DPAPI is only available on Windows");
  }
  crypt32 ??= loadCrypt32();
  kernel32 ??= loadKernel32();
  return { crypt32, kernel32 };
}

function allocBlob(data: Uint8Array): { blob: Uint8Array; pin: Uint8Array } {
  const blob = new Uint8Array(16);
  const view = new DataView(blob.buffer);
  view.setUint32(0, data.byteLength, true);
  view.setBigUint64(8, BigInt(ptr(data)), true);
  return { blob, pin: data };
}

function readAndFreeBlob(blob: Uint8Array, k32: Kernel32): Uint8Array {
  const view = new DataView(blob.buffer, blob.byteOffset, 16);
  const len = view.getUint32(0, true);
  const p = view.getBigUint64(8, true);
  if (p === 0n || len === 0) return new Uint8Array();
  const data = new Uint8Array(toArrayBuffer(p as never, 0, len)).slice();
  k32.symbols.LocalFree(p as never);
  return data;
}

export function protectCurrentUser(plain: Uint8Array): Uint8Array {
  const { crypt32: c32, kernel32: k32 } = libs();
  const input = allocBlob(plain);
  const out = new Uint8Array(16);
  const ok = c32.symbols.CryptProtectData(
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
  return readAndFreeBlob(out, k32);
}

export function unprotectCurrentUser(cipher: Uint8Array): Uint8Array {
  const { crypt32: c32, kernel32: k32 } = libs();
  const input = allocBlob(cipher);
  const out = new Uint8Array(16);
  const ok = c32.symbols.CryptUnprotectData(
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
  return readAndFreeBlob(out, k32);
}
