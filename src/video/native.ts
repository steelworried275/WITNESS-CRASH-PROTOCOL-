import { requireNativeModule, requireNativeView } from 'expo';
import type { Ref, ComponentType } from 'react';
import type { ViewProps } from 'react-native';

export type Severity = 'minor' | 'severe';
export type VideoStatus = {
  phase: 'idle' | 'starting-rear' | 'rear' | 'starting-front' | 'front' | 'error';
  milliseconds: number;
  message: string;
};

export type Dashcam = {
  startRear(): Promise<void>;
  stop(): Promise<void>;
  preserveRear(incidentId: string): Promise<string>;
  captureFront(incidentId: string, severity: Severity, consent: boolean): Promise<string>;
  /** F08 : analyse ML Kit de l'aperçu avant pendant la capture de l'habitacle (JSON). */
  observeCabin?(samples: number, intervalMs: number): Promise<string>;
};

type DashcamProps = ViewProps & {
  ref?: Ref<Dashcam>;
  onStatus?: (event: { nativeEvent: VideoStatus }) => void;
};

export const DashcamPreview = requireNativeView('WitnessVideo') as ComponentType<DashcamProps>;

export const VideoNative = requireNativeModule<{
  newIncidentId(): string;
  getUploadStates(): Promise<Record<string, string>>;
  saveUploadState(clipId: string, state: string): Promise<void>;
}>('WitnessVideo');

export function newIncidentId() {
  return VideoNative.newIncidentId();
}
