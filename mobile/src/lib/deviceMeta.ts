import * as Device from 'expo-device';

export function buildDeviceMeta() {
  return {
    name: Device.deviceName ?? Device.modelName ?? 'Client Phone',
    model: Device.modelName ?? null,
    brand: Device.brand ?? null,
    os: Device.osName ?? 'Android',
    osVersion: Device.osVersion ?? null,
    sdk: Device.platformApiLevel ?? null,
  };
}
