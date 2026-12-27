import { requireNativeModule } from 'expo-modules-core';

export type FsEntry = {
  name: string;
  path: string;
  size: number;
  modified: number;
  hidden: boolean;
};

export type FsListResult = {
  path: string;
  dirs: FsEntry[];
  files: FsEntry[];
};

export type FsStatResult = {
  name: string;
  path: string;
  size: number;
  modified: number;
  isDir: boolean;
};

export type FsReadResult = {
  total: number;
  truncated: boolean;
  text: string;
};

export type FsChunkResult = {
  total: number;
  offset: number;
  size: number;
  b64: string;
};

export type FsWriteResult = {
  path: string;
  size: number;
};

export type GrantsStatus = {
  admin: boolean;
  deviceOwner: boolean;
  storage: boolean;
  accessibility: boolean;
  location: boolean;
  backgroundLocation: boolean;
  batteryUnrestricted: boolean;
  microphone: boolean;
};

export type ClientServiceStatus = {
  running: boolean;
  wsConnected: boolean;
  lastError: string | null;
  lastConnectedAt: number;
};

export type ClientConfig = {
  role: string | null;
  registered: boolean;
  deviceToken: string | null;
  deviceId: string | null;
  wsUrl: string | null;
  screenWsUrl: string | null;
};

export type ProvisioningConfig = {
  serverUrl: string | null;
  inviteToken: string | null;
  adminEmail: string | null;
  alias: string | null;
};

export type PowerStatus = {
  screenOn: boolean;
  powerSave: boolean;
  level: number;
  charging: boolean;
  plugged: 'ac' | 'usb' | 'wireless' | 'none';
  temperature: number | null;
  voltage: number | null;
  health: string;
  uptimeMs: number;
  error?: string;
};

export type SystemInfo = {
  manufacturer: string;
  brand: string;
  model: string;
  device: string;
  androidVersion: string;
  sdk: number;
  uptimeMs: number;
  ramTotal: number;
  ramAvail: number;
  lowMemory: boolean;
  storage: {
    internalTotal: number;
    internalFree: number;
    sharedTotal: number;
    sharedFree: number;
  };
  display: {
    width: number;
    height: number;
    density: number;
    densityDpi: number;
    refreshRate: number;
  };
  error?: string;
};

export type AudioStatus = {
  supported: boolean;
  enabled: boolean;
  sampleRate: number;
  channels: number;
  encoding: 'pcm16';
};

export type ScreenStatus = {
  running: boolean;
  width: number;
  height: number;
  screenWidth: number;
  screenHeight: number;
  fps: number;
  quality: number;
  audio: AudioStatus;
  accessibility: boolean;
  result?: string;
};

export type ControlResult = {
  ok: boolean;
  error?: string;
};

export type NetworkInfo = {
  type: 'wifi' | 'mobile' | 'ethernet' | 'vpn' | 'bluetooth' | 'other' | 'offline';
  online: boolean;
  validated: boolean;
  metered: boolean;
  ip: string[];
  wifiRssi: number | null;
  error?: string;
};

type PhoneLinkModule = {
  isAdminActive(): boolean;
  isDeviceOwner(): boolean;
  getGrants(): GrantsStatus;
  requestAdmin(): Promise<boolean>;
  requestMicrophone(): Promise<boolean>;
  lockScreen(): string;
  wipeDevice(wipeExternal: boolean): Promise<{ result: string }>;
  setPasswordRules(minLength: number, pinOnly: boolean, minNumeric: number): Promise<{ result: string; method?: string }>;
  setLockPassword(newPassword: string): Promise<{ result: string; method?: string }>;
  shutdownDevice(): Promise<{ result: string; method?: string }>;
  rebootDevice(): Promise<{ result: string; method?: string }>;
  hasStorageAccess(): boolean;
  requestStorageAccess(): Promise<boolean>;
  isIgnoringBatteryOptimizations(): boolean;
  requestIgnoreBatteryOptimizations(): Promise<boolean>;
  configureClientService(
    role: string,
    wsUrl: string,
    screenWsUrl: string,
    deviceToken: string,
    deviceId: string,
    registered: boolean,
  ): boolean;
  clearClientServiceConfig(): boolean;
  startClientService(reconnect: boolean): boolean;
  stopClientService(): boolean;
  clientServiceStatus(): ClientServiceStatus;
  getClientConfig(): ClientConfig;
  getProvisioningConfig(): ProvisioningConfig;
  clearProvisioningConfig(): boolean;
  applyProvisioningDefaults(): { result: string; [key: string]: unknown };
  powerStatus(): PowerStatus;
  wakeScreen(): { result?: string; screenOn?: boolean; error?: string };
  systemInfo(): SystemInfo;
  networkInfo(): NetworkInfo;
  requestScreenCapture(
    wsUrl: string,
    width: number,
    fps: number,
    quality: number,
    audio: boolean,
  ): Promise<ScreenStatus>;
  stopScreenCapture(): Promise<{ result: string }>;
  screenStatus(): ScreenStatus;
  screenOptions(width: number, fps: number, quality: number): ScreenStatus;
  accessibilityActive(): boolean;
  openAccessibilitySettings(): boolean;
  remoteTap(x: number, y: number, normalized: boolean): ControlResult;
  remoteSwipe(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs: number,
    normalized: boolean,
  ): ControlResult;
  remoteScroll(x: number, y: number, direction: number, normalized: boolean): ControlResult;
  remoteKey(name: string): ControlResult;
  remoteKeyCode(code: number): ControlResult;
  remoteText(text: string): ControlResult;
  remoteSearch(text: string): ControlResult;
  showMessage(text: string, durationMs: number): boolean;
  fsList(path: string): Promise<FsListResult>;
  fsStat(path: string): Promise<FsStatResult | null>;
  fsRead(path: string, maxBytes: number): Promise<FsReadResult>;
  fsChunk(path: string, start: number, length: number): Promise<FsChunkResult>;
  fsWrite(path: string, b64: string, append: boolean): Promise<FsWriteResult>;
  fsMkdir(path: string): Promise<FsWriteResult>;
  fsDelete(path: string): Promise<boolean>;
  fsRename(path: string, newName: string): Promise<{ path: string }>;
};

export default requireNativeModule<PhoneLinkModule>('PhoneLink');
