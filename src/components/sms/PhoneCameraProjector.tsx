import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Cast,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sun,
  Trash2,
  Video,
  Volume2,
  Zap,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import type { AuthUserProfile } from '../../types';

interface ProjectorProps {
  schoolId: number;
  user: AuthUserProfile;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  showConfirm: (title: string, msg: string) => Promise<boolean>;
}

type ProjectorMode = 'computer' | 'science' | 'whiteboard' | 'circuit';
type DisplayTheme = 'whiteboard' | 'darklab' | 'blueprint' | 'neon';

export function PhoneCameraProjector({ schoolId, user, notify }: ProjectorProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');

  // Projector settings
  const [projectorMode, setProjectorMode] = useState<ProjectorMode>('computer');
  const [theme, setTheme] = useState<DisplayTheme>('darklab');
  const [zoomLevel, setZoomLevel] = useState<number>(1.0);
  const [brightness, setBrightness] = useState<number>(110);
  const [contrast, setContrast] = useState<number>(120);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [showLaser, setShowLaser] = useState<boolean>(true);
  const [laserPos, setLaserPos] = useState<{ x: number; y: number }>({ x: 50, y: 50 });
  const [frozen, setFrozen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [snapshots, setSnapshots] = useState<Array<{ id: string; url: string; title: string; time: string }>>([]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  const startCamera = useCallback(
    async (preferredId?: string) => {
      setCameraError(null);
      stopCamera();
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('Camera API is not supported in this browser environment.');
        return;
      }
      try {
        const constraints: MediaTrackConstraints = preferredId
          ? { deviceId: { exact: preferredId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
          : { facingMode: { ideal: facingMode }, width: { ideal: 1920 }, height: { ideal: 1080 } };

        const stream = await navigator.mediaDevices.getUserMedia({ video: constraints, audio: false });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraActive(true);

        if (navigator.mediaDevices.enumerateDevices) {
          const all = await navigator.mediaDevices.enumerateDevices();
          setDevices(all.filter((d) => d.kind === 'videoinput'));
        }
      } catch (err) {
        setCameraError(
          err instanceof Error
            ? err.message
            : 'Unable to access phone camera or laptop webcam. Please grant camera permission.',
        );
      }
    },
    [facingMode, stopCamera],
  );

  useEffect(() => {
    void startCamera();
    return () => {
      stopCamera();
    };
  }, [startCamera, stopCamera]);

  const handleCaptureSnapshot = () => {
    const video = videoRef.current;
    if (!video || !cameraActive) {
      notify('Camera feed not active for capture.', 'error');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.filter = `brightness(${brightness}%) contrast(${contrast}%)`;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/jpeg', 0.92);
    const nxt = {
      id: Math.random().toString(36).slice(2, 8),
      url,
      title: `${projectorMode.toUpperCase()} Practical Projection — ${new Date().toLocaleTimeString()}`,
      time: new Date().toLocaleTimeString(),
    };
    setSnapshots((prev) => [nxt, ...prev]);
    notify('Practical projection snapshot saved successfully.', 'success');
  };

  const handleMouseMoveProjector = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!showLaser) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
    setLaserPos({ x, y });
  };

  const themeClasses: Record<DisplayTheme, { bg: string; border: string; text: string; accent: string }> = {
    whiteboard: {
      bg: 'bg-slate-100 text-slate-900',
      border: 'border-slate-300',
      text: 'text-slate-800',
      accent: 'bg-emerald-600 text-white',
    },
    darklab: {
      bg: 'bg-slate-950 text-slate-100',
      border: 'border-slate-800',
      text: 'text-slate-200',
      accent: 'bg-cyan-600 text-white',
    },
    blueprint: {
      bg: 'bg-blue-950 text-blue-100',
      border: 'border-blue-800',
      text: 'text-blue-200',
      accent: 'bg-blue-600 text-white',
    },
    neon: {
      bg: 'bg-black text-emerald-400',
      border: 'border-emerald-800',
      text: 'text-emerald-300',
      accent: 'bg-emerald-500 text-black font-bold',
    },
  };

  const currentTheme = themeClasses[theme];

  return (
    <div className="space-y-5">
      {/* Top Banner */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-cyan-600 dark:text-cyan-400 flex items-center gap-1.5">
            <Cast className="w-4 h-4" /> Phone Camera Practical Projector
          </div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
            Computer &amp; Science Practical Live Projector Studio
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Use your phone or tablet camera to project physical computer hardware components, motherboards, circuit boards, and science apparatus onto the virtual classroom projector screen.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex bg-slate-100 dark:bg-slate-900 p-1 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
            {(['computer', 'science', 'circuit', 'whiteboard'] as ProjectorMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setProjectorMode(m)}
                className={`px-3 py-1.5 rounded-md font-medium capitalize transition-colors cursor-pointer ${
                  projectorMode === m ? 'bg-cyan-700 text-white' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Projector Stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left / Main Live Projector Viewer */}
        <div className="lg:col-span-8 space-y-4">
          <div
            onMouseMove={handleMouseMoveProjector}
            className={`relative rounded-2xl border-4 shadow-2xl overflow-hidden transition-all aspect-video ${currentTheme.bg} ${
              isFullscreen ? 'fixed inset-4 z-50 p-4 max-w-none m-auto h-[95vh]' : ''
            }`}
          >
            {/* Projector Header Bar overlay */}
            <div className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between pointer-events-none">
              <div className="bg-black/60 backdrop-blur-md px-3 py-1 rounded-full text-[11px] font-mono text-white flex items-center gap-2 border border-white/10 pointer-events-auto">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>PROJECTOR FEED: {projectorMode.toUpperCase()}</span>
                <span>·</span>
                <span>{cameraActive ? 'LIVE CAMERA' : 'STANDBY'}</span>
              </div>
              <div className="flex items-center gap-1.5 pointer-events-auto">
                <button
                  type="button"
                  onClick={() => setShowLaser(!showLaser)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                    showLaser ? 'bg-rose-600 text-white' : 'bg-black/50 text-slate-300'
                  }`}
                >
                  Laser Pointer: {showLaser ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsFullscreen(!isFullscreen)}
                  className="p-1.5 rounded-full bg-black/60 text-white hover:bg-black/80 transition-colors cursor-pointer"
                  title="Toggle Fullscreen"
                >
                  {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Camera Video Stream & Filters */}
            <div className="w-full h-full relative flex items-center justify-center overflow-hidden">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className={`w-full h-full object-cover transition-transform duration-200 ${frozen ? 'brightness-75' : ''}`}
                style={{
                  transform: `scale(${zoomLevel})`,
                  filter: `brightness(${brightness}%) contrast(${contrast}%)`,
                }}
              />

              {!cameraActive && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900/90 text-center p-6 space-y-3">
                  <Video className="w-12 h-12 text-cyan-400 animate-bounce" />
                  <p className="text-sm font-bold text-white">Initializing Phone Camera / Webcam...</p>
                  <p className="text-xs text-slate-400 max-w-sm">
                    {cameraError || 'Please allow camera access when prompted by your browser to start live projection.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => void startCamera()}
                    className="px-4 py-2 rounded-lg bg-cyan-600 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Retry Camera Connection
                  </button>
                </div>
              )}

              {/* Grid Overlay */}
              {showGrid && (
                <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3 border border-white/20">
                  {Array.from({ length: 9 }).map((_, i) => (
                    <div key={i} className="border border-white/10" />
                  ))}
                </div>
              )}

              {/* Laser Pointer Dot */}
              {showLaser && cameraActive && !frozen && (
                <div
                  className="absolute w-4 h-4 rounded-full bg-rose-500 shadow-[0_0_12px_#f43f5e] pointer-events-none transform -translate-x-1/2 -translate-y-1/2 z-30"
                  style={{ left: `${laserPos.x}%`, top: `${laserPos.y}%` }}
                />
              )}

              {frozen && (
                <div className="absolute bottom-4 left-1/2 transform -translate-x-1/2 bg-amber-500 text-black px-3 py-1 rounded-full text-xs font-bold shadow-lg animate-pulse">
                  PROJECTOR FEED FROZEN FOR INSPECTION
                </div>
              )}
            </div>

            {/* Projector Controls Footer bar inside viewer */}
            <div className="absolute bottom-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2 bg-black/70 backdrop-blur-md p-2 rounded-xl border border-white/15">
              <div className="flex items-center gap-2 text-xs text-white">
                <span className="font-semibold text-cyan-300">Zoom:</span>
                <input
                  type="range"
                  min="1"
                  max="3"
                  step="0.1"
                  value={zoomLevel}
                  onChange={(e) => setZoomLevel(Number(e.target.value))}
                  className="w-24 accent-cyan-400 cursor-pointer"
                />
                <span className="font-mono">{zoomLevel.toFixed(1)}x</span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFrozen(!frozen)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                    frozen ? 'bg-amber-600 text-white' : 'bg-white/20 text-white hover:bg-white/30'
                  }`}
                >
                  {frozen ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  {frozen ? 'Resume' : 'Freeze'}
                </button>
                <button
                  type="button"
                  onClick={handleCaptureSnapshot}
                  className="px-3 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" /> Snapshot
                </button>
              </div>
            </div>
          </div>

          {/* Practical Projector Instructions & Prompts */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Zap className="w-4 h-4 text-amber-500" /> How to use the Phone Camera Projector for Practical Computer &amp; Sciences
            </h3>
            <div className="grid md:grid-cols-2 gap-3 text-slate-600 dark:text-slate-300">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">Computer Studies Practical</p>
                <p>
                  Point your phone camera at computer motherboard components (RAM slots, Northbridge chip, CMOS battery, CPU heatsink), network crimping tools, logic gate integrated circuits, or breadboard Arduino circuits to project them live on screen.
                </p>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">Science Practicals (Physics / Chem / Bio)</p>
                <p>
                  Project titration burettes, chemical color reactions in test tubes, pendulum oscillations, or microscopic slide preparations in real time for the whole class to observe and record.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Sidebar: Camera Selection & Snapshot Gallery */}
        <div className="lg:col-span-4 space-y-5">
          {/* Projector Theme & Sensor Adjustments */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Sliders className="w-4 h-4 text-cyan-600" /> Projector Display &amp; Sensor Settings
            </h3>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Projector Theme</label>
              <div className="grid grid-cols-2 gap-2">
                {(['darklab', 'whiteboard', 'blueprint', 'neon'] as DisplayTheme[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTheme(t)}
                    className={`p-2 rounded-lg border text-center capitalize font-medium transition-colors cursor-pointer ${
                      theme === t
                        ? 'border-cyan-600 bg-cyan-50 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div>
                <div className="flex justify-between font-semibold mb-1">
                  <span>Brightness</span>
                  <span className="font-mono">{brightness}%</span>
                </div>
                <input
                  type="range"
                  min="50"
                  max="200"
                  value={brightness}
                  onChange={(e) => setBrightness(Number(e.target.value))}
                  className="w-full accent-cyan-600 cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between font-semibold mb-1">
                  <span>Contrast</span>
                  <span className="font-mono">{contrast}%</span>
                </div>
                <input
                  type="range"
                  min="50"
                  max="200"
                  value={contrast}
                  onChange={(e) => setContrast(Number(e.target.value))}
                  className="w-full accent-cyan-600 cursor-pointer"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Precision Grid Overlay</span>
              <button
                type="button"
                onClick={() => setShowGrid(!showGrid)}
                className={`px-3 py-1 rounded-lg font-semibold cursor-pointer ${
                  showGrid ? 'bg-cyan-600 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-600'
                }`}
              >
                {showGrid ? 'Active' : 'Hidden'}
              </button>
            </div>

            {devices.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Camera Input Source</label>
                <select
                  value={selectedDeviceId}
                  onChange={(e) => {
                    setSelectedDeviceId(e.target.value);
                    void startCamera(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                >
                  {devices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Camera Device ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Captured Snapshots Gallery */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Camera className="w-4 h-4 text-[#1b6b44]" /> Practical Snapshots ({snapshots.length})
            </h3>
            {snapshots.length === 0 ? (
              <p className="text-slate-500 py-4 text-center">
                Click "Snapshot" while projecting to record practical evidence for your report or lesson notes.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-80 overflow-y-auto">
                {snapshots.map((s) => (
                  <div
                    key={s.id}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center gap-3"
                  >
                    <img src={s.url} alt="Snapshot" className="w-16 h-12 object-cover rounded border border-slate-300" />
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-slate-900 dark:text-white truncate">{s.title}</p>
                      <p className="text-[11px] text-slate-500 font-mono">{s.time}</p>
                    </div>
                    <a
                      href={s.url}
                      download={`practical-snapshot-${s.id}.jpg`}
                      className="p-2 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white cursor-pointer"
                      title="Download Image"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
