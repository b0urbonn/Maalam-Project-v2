import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { LocalBackend } from '@/settings/storage';

export interface DeviceResources {
  model: string;
  soc: string;
  androidApi: number;
  arm64: boolean;
  totalRamBytes: number;
  availableRamBytes: number;
  lowMemory: boolean;
  freeStorageBytes: number;
  npuDetected: boolean;
  npuSource: 'nnapi' | 'vendor_driver' | 'chipset' | 'unknown';
  neuralDevices: string[];
  gpuAvailable: boolean;
  updatedAt: number;
}

export interface LocalDeviceReport extends DeviceResources {
  compatible: boolean;
  memoryReady: boolean;
  storageReady: boolean;
  requiredStorageBytes: number;
  requiredRamBytes: number;
  recommendedBackend: Exclude<LocalBackend, 'auto'>;
}

export type LocalDeviceCheck =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'ready'; report: LocalDeviceReport; refreshing?: boolean; refreshError?: string }
  | { state: 'error'; message: string };

type LiveResources = Pick<
  DeviceResources,
  'totalRamBytes' | 'availableRamBytes' | 'lowMemory' | 'freeStorageBytes' | 'updatedAt'
>;

// ScrollShield FP16 2-stage tensor arena (~101 MB Stage 1 + ~18 MB Stage 2 + OS headroom)
const SCROLLSHIELD_REQUIRED_RAM_BYTES = 512 * 1024 * 1024;
// ScrollShield models are bundled inside the APK; only ~16 MB cache space needed for temp frames
const SCROLLSHIELD_REQUIRED_STORAGE_BYTES = 16 * 1024 * 1024;

function nativeProbe() {
  if (Platform.OS !== 'android') throw new Error('Requires the Android app.');
  const native = requireOptionalNativeModule<{
    scan: () => Promise<DeviceResources>;
    getResources?: () => Promise<LiveResources>;
  }>('LocalAiDevice');
  if (!native) throw new Error('Update the app to enable hardware detection.');
  return native;
}

export async function scanLocalDevice(): Promise<LocalDeviceReport> {
  return evaluateResources(await nativeProbe().scan());
}

/** Cheap live sample: reuses chip/driver results without reopening GPU drivers. */
export async function refreshLocalDeviceResources(
  previous: LocalDeviceReport
): Promise<LocalDeviceReport> {
  const native = nativeProbe();
  const resources = native.getResources
    ? await native.getResources()
    : await native.scan();
  return evaluateResources({ ...previous, ...resources });
}

function evaluateResources(device: DeviceResources): LocalDeviceReport {
  const recommendedBackend: Exclude<LocalBackend, 'auto'> = device.gpuAvailable
    ? 'gpu'
    : device.npuDetected
    ? 'npu'
    : 'cpu';

  return {
    ...device,
    compatible: device.androidApi >= 26,
    memoryReady: device.totalRamBytes >= SCROLLSHIELD_REQUIRED_RAM_BYTES,
    storageReady: device.freeStorageBytes >= SCROLLSHIELD_REQUIRED_STORAGE_BYTES,
    requiredStorageBytes: SCROLLSHIELD_REQUIRED_STORAGE_BYTES,
    requiredRamBytes: SCROLLSHIELD_REQUIRED_RAM_BYTES,
    recommendedBackend,
  };
}
