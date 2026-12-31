import type { CameraStatus } from '../types/spatial';

export interface CameraDeviceInfo {
  deviceId: string;
  label: string;
}

export interface CameraConfig {
  deviceId?: string;
  width: number;
  height: number;
  mirror: boolean;
}

export interface CameraStateCallback {
  onStatus: (status: CameraStatus, message?: string) => void;
  onDevices?: (devices: CameraDeviceInfo[]) => void;
}

export class CameraManager {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private status: CameraStatus = 'idle';
  private config: CameraConfig = { width: 640, height: 480, mirror: true };
  private callbacks: CameraStateCallback;

  constructor(callbacks: CameraStateCallback) {
    this.callbacks = callbacks;
  }

  getStatus(): CameraStatus {
    return this.status;
  }

  getConfig(): CameraConfig {
    return { ...this.config };
  }

  getVideoElement(): HTMLVideoElement | null {
    return this.video;
  }

  attachVideoElement(video: HTMLVideoElement): void {
    this.video = video;
    video.playsInline = true;
    video.muted = true;
    video.autoplay = true;
    if (this.stream) {
      video.srcObject = this.stream;
      void video.play().catch(() => {});
    }
  }

  async listDevices(): Promise<CameraDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const list = await navigator.mediaDevices.enumerateDevices();
    const cams = list
      .filter((d) => d.kind === 'videoinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Camera ${idx + 1}`,
      }));
    this.callbacks.onDevices?.(cams);
    return cams;
  }

  async start(partial?: Partial<CameraConfig>): Promise<boolean> {
    if (partial) {
      this.config = { ...this.config, ...partial };
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.setStatus('unavailable', 'Webcam API unavailable in this browser or context (requires HTTPS or localhost).');
      return false;
    }

    this.stopStreamOnly();
    this.setStatus('requesting', 'Requesting webcam access…');

    const constraints: MediaStreamConstraints = {
      audio: false,
      video: {
        width: { ideal: this.config.width },
        height: { ideal: this.config.height },
        frameRate: { ideal: 30, max: 60 },
        ...(this.config.deviceId
          ? { deviceId: { exact: this.config.deviceId } }
          : { facingMode: 'user' }),
      },
    };

    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      this.stream = stream;

      if (!this.video) {
        const el = document.createElement('video');
        el.playsInline = true;
        el.muted = true;
        el.autoplay = true;
        this.video = el;
      }

      this.video.srcObject = stream;
      await this.video.play();

      // Track unexpected camera unplugging
      const track = stream.getVideoTracks()[0];
      if (track) {
        track.onended = () => {
          this.stopStreamOnly();
          this.setStatus('unavailable', 'Camera disconnected.');
        };
      }

      await this.listDevices();
      this.setStatus('ready', `Camera active (${this.video.videoWidth || this.config.width}×${this.video.videoHeight || this.config.height})`);
      return true;
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.setStatus('denied', 'Camera permission denied. Enable webcam access in browser settings or use mouse & keyboard controls.');
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
        this.setStatus('unavailable', 'No compatible webcam found. Connect a camera or continue with mouse & keyboard.');
      } else {
        const msg = err instanceof Error ? err.message : 'Unable to start camera.';
        this.setStatus('error', msg);
      }
      return false;
    }
  }

  async updateConfig(partial: Partial<CameraConfig>): Promise<void> {
    const needsRestart =
      (partial.deviceId !== undefined && partial.deviceId !== this.config.deviceId) ||
      (partial.width !== undefined && partial.width !== this.config.width) ||
      (partial.height !== undefined && partial.height !== this.config.height);

    this.config = { ...this.config, ...partial };
    if (needsRestart && this.status === 'ready') {
      await this.start();
    }
  }

  stop(): void {
    this.stopStreamOnly();
    this.setStatus('idle', 'Camera paused.');
  }

  private stopStreamOnly(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
  }

  private setStatus(status: CameraStatus, message?: string): void {
    this.status = status;
    this.callbacks.onStatus(status, message);
  }
}
