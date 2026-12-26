import { requireNativeModule, requireNativeViewManager } from 'expo-modules-core';
import { Platform } from 'react-native';

/**
 * Bridge to the native AdminScreen module (modules/admin-screen): owns a
 * dedicated admin WebSocket, performs the E2E handshake with the phone,
 * decrypts H.264 access units, and renders them via MediaCodec onto a
 * TextureView. Hermes has no WebCrypto and React Native has no WebCodecs,
 * so the whole pipeline lives natively; JS only starts/stops it and
 * receives status events ("encrypted" | "firstFrame" | "error").
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let nativeModule: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let NativeScreenView: any = null;

if (Platform.OS === 'android') {
  try {
    nativeModule = requireNativeModule('AdminScreen');
  } catch {
    nativeModule = null;
  }
  try {
    // Fabric registers the manager as ViewManagerAdapter_<Module>_<View>;
    // requireNativeViewManager(moduleName, viewName) builds exactly that.
    NativeScreenView = requireNativeViewManager('AdminScreen', 'AdminScreenView');
  } catch {
    NativeScreenView = null;
  }
}

export const AdminScreenView = NativeScreenView;

export function h264MirrorAvailable(): boolean {
  return Boolean(nativeModule && NativeScreenView);
}

export function startH264Mirror(wsUrl: string, deviceId: string): boolean {
  if (!nativeModule) return false;
  try {
    nativeModule.start(wsUrl, deviceId);
    return true;
  } catch {
    return false;
  }
}

export function stopH264Mirror(): void {
  try {
    nativeModule?.stop();
  } catch {
    // best effort
  }
}

export function onH264Status(
  cb: (state: string, message?: string) => void,
): () => void {
  if (!nativeModule?.addListener) return () => undefined;
  const sub = nativeModule.addListener('onStatus', (event: { state?: unknown; message?: unknown }) => {
    cb(String(event?.state || ''), event?.message ? String(event.message) : undefined);
  });
  return () => {
    try {
      sub?.remove?.();
    } catch {
      // ignore
    }
  };
}
