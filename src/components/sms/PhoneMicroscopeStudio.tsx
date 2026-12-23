import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  Camera,
  Crosshair,
  Download,
  Eye,
  FlipHorizontal,
  Focus,
  Grid,
  Lightbulb,
  Loader2,
  Maximize2,
  Microscope,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Sliders,
  SunMedium,
  Trash2,
  ZoomIn,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { MICROSCOPE_SPECIMEN_PRESETS } from '../../data/sciencePracticalsBank';
import type { AuthUserProfile, MicroscopeSpecimenRecord } from '../../types';

interface MicroscopeProps {
  schoolId: number;
  user: AuthUserProfile;
  specimens: MicroscopeSpecimenRecord[];
  onSpecimensChanged: () => Promise<void>;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  showConfirm: (title: string, msg: string) => Promise<boolean>;
}

type ObjectiveMag = '4x' | '10x' | '40x' | '100x';
type FilterPreset = 'brightfield' | 'darkfield' | 'phase' | 'iodine' | 'methylene' | 'gram' | 'fluorescence';
type ReticleMode = 'none' | 'micrometer' | 'crosshair' | 'hemocytometer';

const OBJECTIVE_TO_TOTAL: Record<ObjectiveMag, number> = {
  '4x': 40,
  '10x': 100,
  '40x': 400,
  '100x': 1000,
};

const FILTER_CSS_LABELS: Record<FilterPreset, { label: string; desc: string }> = {
  brightfield: { label: 'Brightfield', desc: 'Standard transmitted white condenser light' },
  darkfield: { label: 'Darkfield', desc: 'Oblique illumination on dark stage for motile microbes' },
  phase: { label: 'Phase Contrast', desc: 'High-edge relief for unstained transparent cells' },
  iodine: { label: 'Iodine Stain', desc: 'Amber-brown starch & plant nucleus contrast' },
  methylene: { label: 'Methylene Blue', desc: 'Selective blue nucleic & bacterial staining' },
  gram: { label: 'Gram / Violet', desc: 'Crystal-violet & safranin cellular differentiation' },
  fluorescence: { label: 'Fluorescence', desc: 'UV excitation glow on stained organelles' },
};

export function PhoneMicroscopeStudio({
  schoolId,
  user,
  specimens,
  onSpecimensChanged,
  notify,
  showConfirm,
}: MicroscopeProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animFrameRef = useRef<number | null>(null);

  const [sourceMode, setSourceMode] = useState<'camera' | 'simulator'>('camera');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  // Simulator specimen preset when no physical sample is under camera
  const [simSpecimenId, setSimSpecimenId] = useState<string>(MICROSCOPE_SPECIMEN_PRESETS[0].id);

  // Adjustable optical & sensor parameters
  const [objective, setObjective] = useState<ObjectiveMag>('40x');
  const [digitalZoom, setDigitalZoom] = useState<number>(1.8);
  const [panX, setPanX] = useState<number>(0);
  const [panY, setPanY] = useState<number>(0);
  const [focusLevel, setFocusLevel] = useState<number>(85);
  const [brightness, setBrightness] = useState<number>(105);
  const [contrast, setContrast] = useState<number>(115);
  const [saturation, setSaturation] = useState<number>(105);
  const [irisAperture, setIrisAperture] = useState<number>(82);
  const [filterPreset, setFilterPreset] = useState<FilterPreset>('brightfield');
  const [reticle, setReticle] = useState<ReticleMode>('micrometer');
  const [eyepieceCircular, setEyepieceCircular] = useState<boolean>(true);
  const [frozen, setFrozen] = useState<boolean>(false);
  const [mirrorFeed, setMirrorFeed] = useState<boolean>(false);

  // Stage drag pan state
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origPanX: number; origPanY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origPanX: 0,
    origPanY: 0,
  });

  // Annotations & capture saving
  const [annotateMode, setAnnotateMode] = useState(false);
  const [pendingPinLabel, setPendingPinLabel] = useState('Nucleus');
  const [annotations, setAnnotations] = useState<Array<{ x: number; y: number; label: string }>>([]);
  const [specimenName, setSpecimenName] = useState('Pond Water Sample — Observation 1');
  const [sampleType, setSampleType] = useState('Water Sample');
  const [observations, setObservations] = useState('');
  const [savingCapture, setSavingCapture] = useState(false);
  const [gallerySearch, setGallerySearch] = useState('');

  const selectedPreset = useMemo(
    () => MICROSCOPE_SPECIMEN_PRESETS.find((p) => p.id === simSpecimenId) || MICROSCOPE_SPECIMEN_PRESETS[0],
    [simSpecimenId],
  );

  const totalMagnification = OBJECTIVE_TO_TOTAL[objective];
  const effectiveMagnification = Math.round(totalMagnification * digitalZoom);
  // Real-time calibrated scale bar width in micrometres
  const scaleBarUm = useMemo(() => {
    const raw = Math.max(5, Math.round(2500 / Math.max(40, effectiveMagnification)));
    if (raw >= 100) return 100;
    if (raw >= 50) return 50;
    if (raw >= 25) return 25;
    if (raw >= 10) return 10;
    return 5;
  }, [effectiveMagnification]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
    setTorchSupported(false);
    setTorchOn(false);
  }, []);

  const startCamera = useCallback(
    async (preferredDeviceId?: string) => {
      setCameraError(null);
      stopCamera();
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('Camera API is unavailable in this browser. Switch to Prepared Slide Simulator below.');
        setSourceMode('simulator');
        return;
      }
      try {
        const videoConstraints: MediaTrackConstraints = preferredDeviceId
          ? { deviceId: { exact: preferredDeviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
          : { facingMode: { ideal: facingMode }, width: { ideal: 1920 }, height: { ideal: 1080 } };
        const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraActive(true);
        setSourceMode('camera');

        // Inspect hardware torch capability (supported on most Android phones)
        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchSupported(Boolean(caps.torch));
        }

        // Refresh enumerated cameras
        if (navigator.mediaDevices.enumerateDevices) {
          const all = await navigator.mediaDevices.enumerateDevices();
          setDevices(all.filter((d) => d.kind === 'videoinput'));
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Camera access was declined or no camera was detected.';
        setCameraError(`${msg} — You can inspect prepared microorganisms immediately using Specimen Simulator mode.`);
        setSourceMode('simulator');
      }
    },
    [facingMode, stopCamera],
  );

  useEffect(() => {
    return () => {
      stopCamera();
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [stopCamera]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      notify('Hardware flashlight control is not supported on this device.', 'info');
    }
  };

  // Draw procedural microscopic organism slide onto offscreen canvas or direct canvas
  const drawSimulatedSlide = useCallback(
    (ctx: CanvasRenderingContext2D, w: number, h: number, timeMs: number) => {
      const t = timeMs * 0.001;
      // Base condenser gradient background
      const bg = ctx.createRadialGradient(w / 2, h / 2, 20, w / 2, h / 2, w * 0.65);
      if (filterPreset === 'darkfield') {
        bg.addColorStop(0, '#0f172a');
        bg.addColorStop(1, '#020617');
      } else if (filterPreset === 'fluorescence') {
        bg.addColorStop(0, '#04120e');
        bg.addColorStop(1, '#020409');
      } else if (filterPreset === 'iodine') {
        bg.addColorStop(0, '#fef3c7');
        bg.addColorStop(1, '#d97706');
      } else if (filterPreset === 'methylene') {
        bg.addColorStop(0, '#dbeafe');
        bg.addColorStop(1, '#60a5fa');
      } else if (filterPreset === 'gram') {
        bg.addColorStop(0, '#f3e8ff');
        bg.addColorStop(1, '#a855f7');
      } else {
        bg.addColorStop(0, '#f8fafc');
        bg.addColorStop(1, '#cbd5e1');
      }
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Subtle floating water micro-debris & dust particles
      ctx.save();
      for (let i = 0; i < 26; i++) {
        const px = ((i * 137 + Math.sin(t * 0.4 + i) * 28) % w + w) % w;
        const py = ((i * 89 + Math.cos(t * 0.35 + i * 2) * 24) % h + h) % h;
        ctx.fillStyle = filterPreset === 'darkfield' || filterPreset === 'fluorescence' ? 'rgba(148,163,184,0.35)' : 'rgba(71,85,105,0.22)';
        ctx.beginPath();
        ctx.arc(px, py, 1.5 + (i % 3), 0, Math.PI * 2);
        ctx.fill();
      }

      const cx = w / 2;
      const cy = h / 2;

      if (simSpecimenId === 'amoeba') {
        // Flowing pseudopodia Amoeba proteus
        ctx.save();
        ctx.translate(cx + Math.sin(t * 0.4) * 24, cy + Math.cos(t * 0.3) * 18);
        ctx.beginPath();
        const lobes = 72;
        for (let i = 0; i <= lobes; i++) {
          const a = (i / lobes) * Math.PI * 2;
          const r =
            110 +
            Math.sin(a * 4 + t * 1.1) * 28 +
            Math.cos(a * 3 - t * 0.8) * 22 +
            Math.sin(a * 7 + t * 0.5) * 10;
          const x = Math.cos(a) * r;
          const y = Math.sin(a) * r * 0.82;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fillStyle = filterPreset === 'fluorescence' ? 'rgba(34,211,238,0.28)' : 'rgba(148,163,184,0.38)';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = filterPreset === 'darkfield' ? '#38bdf8' : '#334155';
        ctx.stroke();

        // Nucleus
        ctx.beginPath();
        ctx.ellipse(-20, -10, 26, 20, 0.3, 0, Math.PI * 2);
        ctx.fillStyle = filterPreset === 'iodine' ? 'rgba(120,53,15,0.75)' : 'rgba(51,65,85,0.65)';
        ctx.fill();
        // Contractile vacuole
        const vacR = 14 + Math.sin(t * 1.6) * 5;
        ctx.beginPath();
        ctx.arc(38, 22, vacR, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.fill();
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        // Granules
        for (let g = 0; g < 38; g++) {
          const ga = g * 2.39996;
          const gr = (g / 38) * 85;
          ctx.fillStyle = filterPreset === 'fluorescence' ? '#22c55e' : '#475569';
          ctx.beginPath();
          ctx.arc(Math.cos(ga) * gr, Math.sin(ga) * gr * 0.75, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      } else if (simSpecimenId === 'paramecium') {
        // Swimming slipper-shaped Paramecium with beating cilia
        for (let c = 0; c < 2; c++) {
          ctx.save();
          const offset = c === 0 ? 0 : 125;
          const px = cx + Math.sin(t * 0.7 + c * 2) * (95 + c * 30);
          const py = cy + Math.cos(t * 0.55 + c) * (55 + c * 20) + (c === 1 ? -75 : 25);
          const angle = Math.atan2(Math.cos(t * 0.55 + c) * 55, Math.cos(t * 0.7 + c * 2) * 95);
          ctx.translate(px, py);
          ctx.rotate(angle);
          ctx.scale(c === 0 ? 1 : 0.72, c === 0 ? 1 : 0.72);

          // Cilia halo
          ctx.strokeStyle = filterPreset === 'darkfield' ? 'rgba(56,189,248,0.75)' : 'rgba(51,65,85,0.55)';
          ctx.lineWidth = 1.4;
          for (let k = 0; k < 44; k++) {
            const ka = (k / 44) * Math.PI * 2;
            const bx = Math.cos(ka) * 110;
            const by = Math.sin(ka) * 40;
            const wave = Math.sin(t * 14 + k * 0.7) * 5;
            ctx.beginPath();
            ctx.moveTo(bx, by);
            ctx.lineTo(bx + Math.cos(ka) * 11 + wave * 0.3, by + Math.sin(ka) * 11 + wave);
            ctx.stroke();
          }

          ctx.beginPath();
          ctx.ellipse(0, 0, 110, 40, 0, 0, Math.PI * 2);
          ctx.fillStyle = filterPreset === 'fluorescence' ? 'rgba(16,185,129,0.28)' : 'rgba(148,163,184,0.42)';
          ctx.fill();
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = filterPreset === 'darkfield' ? '#e2e8f0' : '#1e293b';
          ctx.stroke();

          // Macronucleus & two star contractile vacuoles
          ctx.beginPath();
          ctx.ellipse(-10 + offset * 0.02, -4, 24, 13, 0.2, 0, Math.PI * 2);
          ctx.fillStyle = filterPreset === 'methylene' ? '#1d4ed8' : '#475569';
          ctx.fill();

          [-65, 65].forEach((vx) => {
            ctx.beginPath();
            ctx.arc(vx, 0, 10 + Math.sin(t * 2) * 2, 0, Math.PI * 2);
            ctx.strokeStyle = '#94a3b8';
            ctx.stroke();
          });
          ctx.restore();
        }
      } else if (simSpecimenId === 'spirogyra') {
        // Filaments with helical green chloroplasts
        for (let row = -1; row <= 1; row++) {
          const ry = cy + row * 115;
          ctx.strokeStyle = '#166534';
          ctx.lineWidth = 3;
          ctx.fillStyle = 'rgba(187,247,208,0.35)';
          ctx.fillRect(0, ry - 42, w, 84);
          ctx.strokeRect(0, ry - 42, w, 84);

          // Transverse septa & helical chloroplast ribbon
          for (let sx = 0; sx < w; sx += 150) {
            ctx.beginPath();
            ctx.moveTo(sx, ry - 42);
            ctx.lineTo(sx, ry + 42);
            ctx.strokeStyle = '#14532d';
            ctx.lineWidth = 2.5;
            ctx.stroke();

            // Nucleus in cell center
            ctx.beginPath();
            ctx.arc(sx + 75, ry, 8, 0, Math.PI * 2);
            ctx.fillStyle = filterPreset === 'iodine' ? '#78350f' : '#334155';
            ctx.fill();
          }

          // Helical green chloroplast wave
          ctx.beginPath();
          for (let x = 0; x <= w; x += 4) {
            const y = ry + Math.sin(x * 0.055 + row) * 28;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = filterPreset === 'fluorescence' ? '#ef4444' : '#16a34a';
          ctx.lineWidth = 10;
          ctx.stroke();
        }
      } else if (simSpecimenId === 'onion_epidermis') {
        // Polygonal onion epidermal cell wall matrix
        const cellW = 128;
        const cellH = 66;
        for (let r = -2; r <= 8; r++) {
          for (let c = -1; c <= 7; c++) {
            const x = c * cellW + (r % 2 === 0 ? 0 : cellW * 0.5);
            const y = r * cellH;
            ctx.fillStyle = filterPreset === 'iodine' ? 'rgba(253,230,138,0.45)' : 'rgba(241,245,249,0.5)';
            ctx.strokeStyle = filterPreset === 'iodine' ? '#92400e' : '#334155';
            ctx.lineWidth = 3;
            ctx.fillRect(x, y, cellW, cellH);
            ctx.strokeRect(x, y, cellW, cellH);

            // Nucleus near wall
            const nx = x + 32 + ((r * 17 + c * 29) % 60);
            const ny = y + 20 + ((r * 13 + c * 11) % 24);
            ctx.beginPath();
            ctx.arc(nx, ny, 9, 0, Math.PI * 2);
            ctx.fillStyle = filterPreset === 'iodine' ? '#78350f' : filterPreset === 'methylene' ? '#1e40af' : '#475569';
            ctx.fill();
          }
        }
      } else if (simSpecimenId === 'blood_smear') {
        // Red blood cells & 2 leukocytes
        for (let i = 0; i < 42; i++) {
          const rx = ((i * 151 + 40) % (w - 60)) + 30 + Math.sin(t * 0.5 + i) * 3;
          const ry = ((i * 97 + 40) % (h - 60)) + 30 + Math.cos(t * 0.4 + i) * 3;
          ctx.beginPath();
          ctx.arc(rx, ry, 24, 0, Math.PI * 2);
          ctx.fillStyle = filterPreset === 'gram' ? 'rgba(239,68,68,0.65)' : 'rgba(220,38,38,0.72)';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(rx, ry, 10, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(254,202,202,0.75)';
          ctx.fill();
        }
        // Two large white blood cells (multi-lobed nucleus)
        [
          { x: cx - 75, y: cy - 30 },
          { x: cx + 95, y: cy + 50 },
        ].forEach((wbc) => {
          ctx.beginPath();
          ctx.arc(wbc.x, wbc.y, 44, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(226,232,240,0.88)';
          ctx.fill();
          ctx.strokeStyle = '#6d28d9';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          // Lobed purple nucleus
          [
            [-14, -8],
            [12, -10],
            [0, 14],
          ].forEach(([dx, dy]) => {
            ctx.beginPath();
            ctx.arc(wbc.x + dx, wbc.y + dy, 13, 0, Math.PI * 2);
            ctx.fillStyle = '#5b21b6';
            ctx.fill();
          });
        });
      } else {
        // Soil Nematode + silt grains
        for (let s = 0; s < 35; s++) {
          ctx.fillStyle = s % 3 === 0 ? 'rgba(120,53,15,0.45)' : 'rgba(100,116,139,0.4)';
          ctx.beginPath();
          ctx.arc(((s * 173) % w), ((s * 109) % h), 6 + (s % 12), 0, Math.PI * 2);
          ctx.fill();
        }
        // Writhing soil nematode
        ctx.beginPath();
        for (let i = 0; i <= 60; i++) {
          const frac = i / 60;
          const x = cx - 180 + frac * 360;
          const y = cy + Math.sin(frac * Math.PI * 3 - t * 3.5) * 48;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.lineCap = 'round';
        ctx.lineWidth = 14;
        ctx.strokeStyle = filterPreset === 'methylene' ? '#1d4ed8' : '#334155';
        ctx.stroke();
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#cbd5e1';
        ctx.stroke();
      }

      ctx.restore();
    },
    [filterPreset, simSpecimenId],
  );

  // Main render loop drawing either live camera feed OR simulated specimen with all optical controls
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let running = true;

    const renderFrame = (timeMs: number) => {
      if (!running) return;
      const w = canvas.width;
      const h = canvas.height;

      if (!frozen) {
        ctx.save();
        ctx.clearRect(0, 0, w, h);

        // Optical blur simulation from Focus knob (sharpest at focusLevel = 85)
        const blurPx = Math.abs(focusLevel - 85) * 0.14;
        const filterParts: string[] = [];
        if (blurPx > 0.2) filterParts.push(`blur(${blurPx.toFixed(1)}px)`);
        filterParts.push(`brightness(${brightness}%)`);
        filterParts.push(`contrast(${contrast}%)`);
        filterParts.push(`saturate(${saturation}%)`);

        if (filterPreset === 'darkfield') filterParts.push('invert(92%) hue-rotate(180deg)');
        else if (filterPreset === 'phase') filterParts.push('grayscale(85%) contrast(165%)');
        else if (filterPreset === 'iodine') filterParts.push('sepia(82%) saturate(150%)');
        else if (filterPreset === 'methylene') filterParts.push('hue-rotate(190deg) saturate(165%)');
        else if (filterPreset === 'gram') filterParts.push('hue-rotate(255deg) saturate(145%)');
        else if (filterPreset === 'fluorescence') filterParts.push('contrast(175%) saturate(220%)');

        ctx.filter = filterParts.join(' ');

        // Objective turret relative scale + continuous digital zoom + pan X/Y
        const objScale = objective === '4x' ? 0.75 : objective === '10x' ? 1.0 : objective === '40x' ? 1.55 : 2.15;
        const totalScale = objScale * digitalZoom;

        ctx.translate(w / 2 + panX, h / 2 + panY);
        ctx.scale(mirrorFeed ? -totalScale : totalScale, totalScale);
        ctx.translate(-w / 2, -h / 2);

        const video = videoRef.current;
        if (sourceMode === 'camera' && cameraActive && video && video.readyState >= 2) {
          // Cover crop video cleanly into 960x720 canvas
          const vw = video.videoWidth || w;
          const vh = video.videoHeight || h;
          const scale = Math.max(w / vw, h / vh);
          const dw = vw * scale;
          const dh = vh * scale;
          ctx.drawImage(video, (w - dw) / 2, (h - dh) / 2, dw, dh);
        } else {
          drawSimulatedSlide(ctx, w, h, timeMs);
        }
        ctx.restore();

        // Condenser Iris Aperture vignette overlay
        if (irisAperture < 98) {
          const innerR = (w * 0.25) + (irisAperture / 100) * (w * 0.36);
          const vig = ctx.createRadialGradient(w / 2, h / 2, innerR * 0.55, w / 2, h / 2, innerR);
          vig.addColorStop(0, 'rgba(0,0,0,0)');
          vig.addColorStop(1, 'rgba(2,6,23,0.92)');
          ctx.fillStyle = vig;
          ctx.fillRect(0, 0, w, h);
        }
      }

      if (!frozen) {
        animFrameRef.current = requestAnimationFrame(renderFrame);
      }
    };

    animFrameRef.current = requestAnimationFrame(renderFrame);
    return () => {
      running = false;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [
    brightness,
    cameraActive,
    contrast,
    digitalZoom,
    drawSimulatedSlide,
    filterPreset,
    focusLevel,
    frozen,
    irisAperture,
    mirrorFeed,
    objective,
    panX,
    panY,
    saturation,
    sourceMode,
  ]);

  // Compose final annotated photomicrograph with optional reticle & scale bar for export / save
  const buildCapturedImageDataUrl = (): string => {
    const src = canvasRef.current;
    if (!src) return '';
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext('2d');
    if (!ctx) return '';

    if (eyepieceCircular) {
      ctx.fillStyle = '#020617';
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.save();
      ctx.beginPath();
      ctx.arc(out.width / 2, out.height / 2, Math.min(out.width, out.height) * 0.46, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(src, 0, 0);
      ctx.restore();
    } else {
      ctx.drawImage(src, 0, 0);
    }

    // Draw scale bar and optical metadata footer stamp
    ctx.fillStyle = 'rgba(2, 6, 23, 0.78)';
    ctx.fillRect(24, out.height - 54, 340, 32);
    ctx.fillStyle = '#22d3ee';
    ctx.fillRect(38, out.height - 34, 80, 4);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(`${scaleBarUm} µm   |   ${effectiveMagnification}x (${objective} obj)   |   ${FILTER_CSS_LABELS[filterPreset].label}`, 128, out.height - 33);

    // Draw annotation pins
    annotations.forEach((pin, idx) => {
      const px = (pin.x / 100) * out.width;
      const py = (pin.y / 100) * out.height;
      ctx.beginPath();
      ctx.arc(px, py, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#06b6d4';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = 'rgba(2,6,23,0.85)';
      ctx.fillRect(px + 12, py - 12, Math.max(70, pin.label.length * 8.5 + 24), 22);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(`${idx + 1}. ${pin.label}`, px + 18, py + 3);
    });

    return out.toDataURL('image/jpeg', 0.88);
  };

  const handleViewportClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!annotateMode) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 1000) / 10;
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 1000) / 10;
    const label = pendingPinLabel.trim() || `Feature ${annotations.length + 1}`;
    setAnnotations((prev) => [...prev, { x, y, label }]);
    setAnnotateMode(false);
  };

  const handleSaveSpecimen = async () => {
    if (!specimenName.trim()) {
      notify('Enter a specimen name before saving.', 'error');
      return;
    }
    const dataUrl = buildCapturedImageDataUrl();
    if (!dataUrl) return;
    setSavingCapture(true);
    try {
      const res = await authFetch('/api/sms/microscope/specimens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          specimenName: specimenName.trim(),
          sampleType,
          magnification: `${effectiveMagnification}x (${objective})`,
          digitalZoom: `${digitalZoom.toFixed(1)}x`,
          filterPreset,
          focusLevel,
          brightness,
          contrast,
          imageDataUrl: dataUrl,
          annotations,
          observations: observations.trim(),
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Failed to save specimen capture');
      notify('Photomicrograph saved to School Microscope Archive.', 'success');
      await onSpecimensChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save capture', 'error');
    } finally {
      setSavingCapture(false);
    }
  };

  const handleDownloadCapture = () => {
    const dataUrl = buildCapturedImageDataUrl();
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${specimenName.replace(/[^a-zA-Z0-9_-]/g, '_') || 'specimen'}_${effectiveMagnification}x.jpg`;
    a.click();
  };

  const handleDeleteSpecimen = async (id: number) => {
    const ok = await showConfirm('Delete Specimen Capture', 'Remove this saved photomicrograph from the school archive?');
    if (!ok) return;
    try {
      const res = await authFetch(`/api/sms/microscope/specimens/${id}`, {
        method: 'DELETE',
        headers: { 'x-school-id': String(schoolId) },
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Unable to delete');
      }
      notify('Specimen deleted.', 'success');
      await onSpecimensChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete', 'error');
    }
  };

  const resetOptics = () => {
    setObjective('40x');
    setDigitalZoom(1.8);
    setPanX(0);
    setPanY(0);
    setFocusLevel(85);
    setBrightness(105);
    setContrast(115);
    setSaturation(105);
    setIrisAperture(82);
    setFilterPreset('brightfield');
    setFrozen(false);
  };

  const filteredSpecimens = useMemo(() => {
    const q = gallerySearch.trim().toLowerCase();
    if (!q) return specimens;
    return specimens.filter(
      (s) =>
        s.specimenName.toLowerCase().includes(q) ||
        s.sampleType.toLowerCase().includes(q) ||
        s.actorName.toLowerCase().includes(q),
    );
  }, [gallerySearch, specimens]);

  return (
    <div className="space-y-6">
      {/* Hidden video element capturing phone/device camera frames */}
      <video ref={videoRef} playsInline muted className="hidden" />

      {/* Top Precision Telemetry Ribbon */}
      <div className="bg-slate-950 text-slate-100 rounded-xl border border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
          <span className="inline-flex items-center gap-1.5 font-semibold text-cyan-400">
            <Microscope className="w-4 h-4" />
            OPTICAL MICROSCOPE STUDIO
          </span>
          <span className="text-slate-500" aria-hidden="true">·</span>
          <span>
            SOURCE:{' '}
            <strong className={cameraActive && sourceMode === 'camera' ? 'text-emerald-400' : 'text-amber-400'}>
              {cameraActive && sourceMode === 'camera' ? 'LIVE CAMERA' : 'SPECIMEN SIMULATOR'}
            </strong>
          </span>
          <span className="text-slate-500" aria-hidden="true">·</span>
          <span>
            TOTAL MAG: <strong className="text-white">{effectiveMagnification}x</strong> ({objective} obj × {digitalZoom.toFixed(1)}x)
          </span>
          <span className="text-slate-500" aria-hidden="true">·</span>
          <span>
            FOCUS: <strong className={Math.abs(focusLevel - 85) <= 6 ? 'text-emerald-400' : 'text-amber-400'}>{focusLevel}%</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => void startCamera(selectedDeviceId || undefined)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                sourceMode === 'camera' && cameraActive
                  ? 'bg-cyan-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              {cameraActive ? 'Restart Camera' : 'Start Phone Camera'}
            </button>
            <button
              type="button"
              onClick={() => {
                stopCamera();
                setSourceMode('simulator');
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                sourceMode === 'simulator'
                  ? 'bg-cyan-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              Slide Simulator
            </button>
          </div>

          {sourceMode === 'camera' && (
            <>
              <button
                type="button"
                onClick={() => {
                  const next = facingMode === 'environment' ? 'user' : 'environment';
                  setFacingMode(next);
                  setSelectedDeviceId('');
                  setTimeout(() => void startCamera(), 50);
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs font-medium text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                title="Switch rear macro / front camera"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {facingMode === 'environment' ? 'Rear Cam' : 'Front Cam'}
              </button>
              {torchSupported && (
                <button
                  type="button"
                  onClick={() => void toggleTorch()}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    torchOn
                      ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                      : 'border-slate-700 text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <Lightbulb className="w-3.5 h-3.5" />
                  {torchOn ? 'LED On' : 'LED Light'}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {cameraError && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3">
          <span>{cameraError}</span>
          <button
            type="button"
            onClick={() => setCameraError(null)}
            className="text-amber-800 dark:text-amber-300 underline font-semibold shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Split Console: Left Optical Control Deck + Right Ocular Stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left Control Column */}
        <div className="lg:col-span-4 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 text-xs">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
              <Sliders className="w-4 h-4 text-cyan-600" /> Optical Calibration Deck
            </h3>
            <button
              type="button"
              onClick={resetOptics}
              className="text-slate-500 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 font-medium cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset
            </button>
          </div>

          {sourceMode === 'camera' && devices.length > 1 && (
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Camera Lens Selection</label>
              <select
                value={selectedDeviceId}
                onChange={(e) => {
                  setSelectedDeviceId(e.target.value);
                  void startCamera(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
              >
                <option value="">Default ({facingMode === 'environment' ? 'Rear Camera' : 'Front Camera'})</option>
                {devices.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Camera Lens ${i + 1}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {sourceMode === 'simulator' && (
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Prepared Specimen Slide</label>
              <select
                value={simSpecimenId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSimSpecimenId(nextId);
                  const found = MICROSCOPE_SPECIMEN_PRESETS.find((p) => p.id === nextId);
                  if (found) {
                    setObjective(found.recommendedMag === '40x' ? '4x' : found.recommendedMag === '100x' ? '10x' : found.recommendedMag === '400x' ? '40x' : '100x');
                    setFilterPreset(found.recommendedFilter);
                    setSpecimenName(found.name);
                    setSampleType(found.sampleType);
                    setObservations(found.notes);
                  }
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-medium"
              >
                {MICROSCOPE_SPECIMEN_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {p.scientificName}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">{selectedPreset.notes}</p>
            </div>
          )}

          {/* Objective Turret */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Objective Lens Turret (×10 Ocular)</span>
              <span className="font-mono tabular-nums font-bold text-cyan-600">{totalMagnification}x</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {(['4x', '10x', '40x', '100x'] as ObjectiveMag[]).map((obj) => (
                <button
                  key={obj}
                  type="button"
                  onClick={() => setObjective(obj)}
                  className={`py-2 rounded-lg border font-mono font-bold transition-colors cursor-pointer ${
                    objective === obj
                      ? 'bg-cyan-600 text-white border-cyan-600'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {obj}
                </button>
              ))}
            </div>
          </div>

          {/* Digital Zoom + Coarse/Fine Focus */}
          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1">
                  <ZoomIn className="w-3.5 h-3.5" /> Digital Zoom
                </label>
                <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">{digitalZoom.toFixed(1)}x</span>
              </div>
              <input
                type="range"
                min={1.0}
                max={8.0}
                step={0.1}
                value={digitalZoom}
                onChange={(e) => setDigitalZoom(Number(e.target.value))}
                className="w-full accent-cyan-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1">
                  <Focus className="w-3.5 h-3.5" /> Fine / Coarse Focus
                </label>
                <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">{focusLevel}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={focusLevel}
                onChange={(e) => setFocusLevel(Number(e.target.value))}
                className="w-full accent-cyan-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1">
                  <SunMedium className="w-3.5 h-3.5" /> Condenser Brightness
                </label>
                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">{brightness}%</span>
              </div>
              <input
                type="range"
                min={40}
                max={200}
                value={brightness}
                onChange={(e) => setBrightness(Number(e.target.value))}
                className="w-full accent-cyan-600"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold text-slate-700 dark:text-slate-300">Contrast</label>
                  <span className="font-mono tabular-nums">{contrast}%</span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={220}
                  value={contrast}
                  onChange={(e) => setContrast(Number(e.target.value))}
                  className="w-full accent-cyan-600"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold text-slate-700 dark:text-slate-300">Saturation</label>
                  <span className="font-mono tabular-nums">{saturation}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={200}
                  value={saturation}
                  onChange={(e) => setSaturation(Number(e.target.value))}
                  className="w-full accent-cyan-600"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">Iris Diaphragm Aperture</label>
                <span className="font-mono tabular-nums">{irisAperture}%</span>
              </div>
              <input
                type="range"
                min={25}
                max={100}
                value={irisAperture}
                onChange={(e) => setIrisAperture(Number(e.target.value))}
                className="w-full accent-cyan-600"
              />
            </div>
          </div>

          {/* Optical Staining & Illumination Mode */}
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Optical Stain / Illumination Filter</label>
            <div className="grid grid-cols-2 gap-1.5">
              {(Object.keys(FILTER_CSS_LABELS) as FilterPreset[]).map((fk) => (
                <button
                  key={fk}
                  type="button"
                  onClick={() => setFilterPreset(fk)}
                  className={`px-2.5 py-1.5 rounded-lg border text-left font-medium transition-colors cursor-pointer ${
                    filterPreset === fk
                      ? 'bg-slate-900 dark:bg-cyan-600 text-white border-slate-900 dark:border-cyan-600'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {FILTER_CSS_LABELS[fk].label}
                </button>
              ))}
            </div>
          </div>

          {/* Calibration Reticle & Stage View */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Calibration Reticle</label>
              <select
                value={reticle}
                onChange={(e) => setReticle(e.target.value as ReticleMode)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
              >
                <option value="micrometer">Micrometer Scale</option>
                <option value="crosshair">Crosshair + Grid</option>
                <option value="hemocytometer">Hemocytometer Grid</option>
                <option value="none">No Reticle</option>
              </select>
            </div>
            <div className="flex flex-col justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setEyepieceCircular((v) => !v)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1 font-medium cursor-pointer"
              >
                {eyepieceCircular ? <Maximize2 className="w-3.5 h-3.5" /> : <Crosshair className="w-3.5 h-3.5" />}
                {eyepieceCircular ? 'Full Sensor' : 'Ocular Ring'}
              </button>
            </div>
          </div>
        </div>

        {/* Right Ocular Stage & Capture Column */}
        <div className="lg:col-span-8 flex flex-col gap-4">
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex flex-col gap-3">
            {/* Viewport toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFrozen((f) => !f)}
                  className={`px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                    frozen ? 'bg-amber-600 text-white' : 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                  }`}
                >
                  {frozen ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  {frozen ? 'Resume Live Feed' : 'Freeze Frame'}
                </button>
                <button
                  type="button"
                  onClick={() => setMirrorFeed((m) => !m)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FlipHorizontal className="w-3.5 h-3.5" /> Flip
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPanX(0);
                    setPanY(0);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Grid className="w-3.5 h-3.5" /> Center Stage
                </button>
              </div>

              <div className="flex items-center gap-2">
                <input
                  value={pendingPinLabel}
                  onChange={(e) => setPendingPinLabel(e.target.value)}
                  placeholder="Organelle label"
                  className="w-32 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => setAnnotateMode((a) => !a)}
                  className={`px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    annotateMode ? 'bg-cyan-600 text-white' : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" /> {annotateMode ? 'Click Slide to Pin' : 'Pin Label'}
                </button>
                {annotations.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAnnotations([])}
                    className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/60 text-slate-300 cursor-pointer"
                  >
                    Clear Pins
                  </button>
                )}
              </div>
            </div>

            {/* Interactive Microscope Canvas Stage */}
            <div
              onClick={handleViewportClick}
              onMouseDown={(e) => {
                if (annotateMode) return;
                dragRef.current = { active: true, startX: e.clientX, startY: e.clientY, origPanX: panX, origPanY: panY };
              }}
              onMouseMove={(e) => {
                if (!dragRef.current.active) return;
                setPanX(dragRef.current.origPanX + (e.clientX - dragRef.current.startX));
                setPanY(dragRef.current.origPanY + (e.clientY - dragRef.current.startY));
              }}
              onMouseUp={() => {
                dragRef.current.active = false;
              }}
              onMouseLeave={() => {
                dragRef.current.active = false;
              }}
              className={`relative w-full aspect-[4/3] max-h-[520px] bg-black rounded-xl overflow-hidden select-none flex items-center justify-center ${
                annotateMode ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
              }`}
            >
              <canvas
                ref={canvasRef}
                width={960}
                height={720}
                className={`w-full h-full object-contain transition-all ${
                  eyepieceCircular ? 'rounded-full max-w-[92%] max-h-[92%] border-4 border-slate-800 shadow-2xl' : ''
                }`}
              />

              {/* SVG Optical Reticle Overlay */}
              {reticle !== 'none' && (
                <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none">
                  {reticle === 'crosshair' && (
                    <>
                      <line x1="50" y1="5" x2="50" y2="95" stroke="rgba(34,211,238,0.45)" strokeWidth="0.25" />
                      <line x1="5" y1="50" x2="95" y2="50" stroke="rgba(34,211,238,0.45)" strokeWidth="0.25" />
                      {[20, 35, 65, 80].map((v) => (
                        <g key={v}>
                          <line x1={v} y1="48.5" x2={v} y2="51.5" stroke="rgba(34,211,238,0.65)" strokeWidth="0.25" />
                          <line x1="48.5" y1={v} x2="51.5" y2={v} stroke="rgba(34,211,238,0.65)" strokeWidth="0.25" />
                        </g>
                      ))}
                      <circle cx="50" cy="50" r="18" fill="none" stroke="rgba(34,211,238,0.35)" strokeWidth="0.25" strokeDasharray="1 1" />
                    </>
                  )}
                  {reticle === 'micrometer' && (
                    <g>
                      <line x1="25" y1="50" x2="75" y2="50" stroke="rgba(34,211,238,0.7)" strokeWidth="0.3" />
                      {Array.from({ length: 21 }).map((_, idx) => {
                        const x = 25 + idx * 2.5;
                        const tall = idx % 5 === 0 ? 3 : 1.4;
                        return (
                          <line
                            key={idx}
                            x1={x}
                            y1={50 - tall}
                            x2={x}
                            y2={50 + tall}
                            stroke="rgba(34,211,238,0.75)"
                            strokeWidth="0.25"
                          />
                        );
                      })}
                    </g>
                  )}
                  {reticle === 'hemocytometer' && (
                    <g stroke="rgba(34,211,238,0.35)" strokeWidth="0.2">
                      {[30, 40, 50, 60, 70].map((p) => (
                        <g key={p}>
                          <line x1={p} y1="20" x2={p} y2="80" />
                          <line x1="20" y1={p} x2="80" y2={p} />
                        </g>
                      ))}
                    </g>
                  )}
                </svg>
              )}

              {/* Annotation Pins */}
              {annotations.map((pin, idx) => (
                <div
                  key={`${pin.x}-${pin.y}-${idx}`}
                  style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
                  className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none flex items-center gap-1.5"
                >
                  <span className="w-4 h-4 rounded-full bg-cyan-500 border-2 border-white text-[9px] font-bold text-slate-950 flex items-center justify-center">
                    {idx + 1}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-950/90 border border-cyan-500/40 text-[11px] font-semibold text-white whitespace-nowrap">
                    {pin.label}
                  </span>
                </div>
              ))}

              {/* Calibrated Field-of-View Scale Bar HUD */}
              <div className="absolute bottom-3 left-3 bg-slate-950/85 border border-slate-700 rounded-lg px-3 py-1.5 text-[11px] font-mono tabular-nums text-slate-100 flex items-center gap-3 pointer-events-none">
                <div className="flex flex-col">
                  <div className="w-16 h-1 bg-cyan-400 mb-0.5" />
                  <span>{scaleBarUm} µm</span>
                </div>
                <span className="text-slate-500">·</span>
                <span>{effectiveMagnification}x</span>
                <span className="text-slate-500">·</span>
                <span>{FILTER_CSS_LABELS[filterPreset].label}</span>
              </div>
            </div>
          </div>

          {/* Specimen Capture & Observation Logger */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
            <div className="grid sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Specimen / Organism Name *</label>
                <input
                  value={specimenName}
                  onChange={(e) => setSpecimenName(e.target.value)}
                  placeholder="e.g., Amoeba proteus (Pond Water)"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Subject / Sample Category</label>
                <select
                  value={sampleType}
                  onChange={(e) => setSampleType(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                >
                  <option value="Biology">Biology</option>
                  <option value="Water Sample">Water Sample</option>
                  <option value="Tissue">Plant / Animal Tissue</option>
                  <option value="Agriculture">Agricultural Soil / Flora</option>
                  <option value="Chemistry">Crystals / Salt Sample</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Microscopic Observation & Drawing Notes</label>
              <textarea
                rows={2}
                value={observations}
                onChange={(e) => setObservations(e.target.value)}
                placeholder="Describe cell wall, nucleus, motility, cilia, chloroplasts, or crystalline structures observed..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="text-slate-500 dark:text-slate-400">
                Tip: Clip a mobile macro lens over your phone rear camera or hold directly over a prepared slide, adjust focus &amp; zoom, then capture.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadCapture}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Download JPG
                </button>
                <button
                  type="button"
                  disabled={savingCapture}
                  onClick={() => void handleSaveSpecimen()}
                  className="px-4 py-2 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {savingCapture ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  Capture &amp; Save Slide
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Saved School Microscope Specimen Archive */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Saved Microscope Specimen Gallery</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {specimens.length} photomicrograph{specimens.length === 1 ? '' : 's'} archived by teachers and students
            </p>
          </div>
          <input
            value={gallerySearch}
            onChange={(e) => setGallerySearch(e.target.value)}
            placeholder="Filter specimens by organism or observer..."
            className="w-64 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
          />
        </div>

        {filteredSpecimens.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
            No captured slides yet. Focus a specimen above and click &ldquo;Capture &amp; Save Slide&rdquo; to archive your observation.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredSpecimens.map((sp) => (
              <div
                key={sp.id}
                className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-slate-50/50 dark:bg-slate-900/40 flex flex-col"
              >
                <div className="aspect-[4/3] bg-black relative">
                  <img
                    src={sp.imageDataUrl}
                    alt={sp.specimenName}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-3.5 text-xs space-y-1.5 flex-1 flex flex-col justify-between">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white truncate">{sp.specimenName}</p>
                    <p className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {sp.sampleType} · {sp.magnification} · {sp.filterPreset}
                    </p>
                    {sp.observations && (
                      <p className="mt-1.5 text-slate-600 dark:text-slate-300 line-clamp-2">{sp.observations}</p>
                    )}
                  </div>
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="truncate">By {sp.actorName}</span>
                    {(sp.actorKey === user.actorKey || user.permissions?.includes('teach') || user.schoolRole === 'SUPER_ADMIN') && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteSpecimen(sp.id)}
                        className="text-rose-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" /> Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
