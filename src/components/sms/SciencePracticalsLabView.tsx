import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Atom,
  BookOpen,
  Cast,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  FlaskConical,
  Leaf,
  Loader2,
  Microscope,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  Sprout,
  Trash2,
  Upload,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { PRACTICAL_SUBJECTS, STARTER_SCIENCE_PRACTICALS } from '../../data/sciencePracticalsBank';
import type {
  AuthUserProfile,
  MicroscopeSpecimenRecord,
  PracticalLabLogRecord,
  SciencePracticalRecord,
} from '../../types';
import { PhoneMicroscopeStudio } from './PhoneMicroscopeStudio';
import { PhoneCameraProjector } from './PhoneCameraProjector';

interface ScienceLabProps {
  schoolId: number;
  user: AuthUserProfile;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  showConfirm: (title: string, msg: string) => Promise<boolean>;
  initialTab?: 'tutorials' | 'microscope' | 'projector';
}

const SUBJECT_ICONS: Record<string, typeof Atom> = {
  Physics: Atom,
  Chemistry: FlaskConical,
  Biology: Leaf,
  'Agricultural Science': Sprout,
  'Computer Studies': Cpu,
};

function formatTimeSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

interface InteractiveLabVideoProps {
  practical: SciencePracticalRecord;
  onJumpToMicroscope: () => void;
}

function InteractiveLabVideoPlayer({ practical, onJumpToMicroscope }: InteractiveLabVideoProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [playing, setPlaying] = useState(true);
  const [progressSec, setProgressSec] = useState(0);
  const [speed, setSpeed] = useState<number>(1);
  const [voiceEnabled, setVoiceEnabled] = useState(false);

  // Interactive toggles for Computer Logic Gates & Chemistry/Physics trials
  const [logicA, setLogicA] = useState(1);
  const [logicB, setLogicB] = useState(0);
  const [logicGate, setLogicGate] = useState<'AND' | 'OR' | 'XOR' | 'NAND'>('AND');

  const totalSec = 90;

  const activeStepIdx = useMemo(() => {
    if (!practical.steps || practical.steps.length === 0) return 0;
    let idx = 0;
    for (let i = 0; i < practical.steps.length; i++) {
      if (progressSec >= practical.steps[i].timestampSec) idx = i;
    }
    return idx;
  }, [practical.steps, progressSec]);

  const activeStep = practical.steps[activeStepIdx] || null;

  useEffect(() => {
    setProgressSec(0);
    setPlaying(true);
  }, [practical.id]);

  // Voice narration when active step changes
  useEffect(() => {
    if (!voiceEnabled || !activeStep || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const voices = window.speechSynthesis.getVoices();
    const nigerianVoice =
      voices.find((v) => v.lang.toLowerCase().includes('en-ng') || v.name.toLowerCase().includes('nigeria')) ||
      voices.find((v) => v.lang.toLowerCase().startsWith('en')) ||
      null;

    const speechText = `Step ${activeStepIdx + 1}. ${activeStep.heading}. ${activeStep.detail}`;
    const u = new SpeechSynthesisUtterance(speechText);
    if (nigerianVoice) u.voice = nigerianVoice;
    u.lang = 'en-NG';
    u.rate = 0.94;
    u.pitch = 1.0;
    window.speechSynthesis.speak(u);
    return () => {
      window.speechSynthesis.cancel();
    };
  }, [activeStepIdx, activeStep, voiceEnabled]);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = ((now - last) / 1000) * speed;
      last = now;
      setProgressSec((prev) => {
        const nxt = prev + dt;
        return nxt >= totalSec ? 0 : nxt;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed]);

  // Draw live scientific apparatus video animation synced to progressSec
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const t = progressSec;
    const frac = t / totalSec;
    const sim = practical.simulationKey || '';

    ctx.clearRect(0, 0, w, h);

    // Lab studio gradient backdrop
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0f172a');
    bg.addColorStop(1, '#1e293b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle precision coordinate grid
    ctx.strokeStyle = 'rgba(148,163,184,0.08)';
    ctx.lineWidth = 1;
    for (let gx = 0; gx < w; gx += 40) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }
    for (let gy = 0; gy < h; gy += 40) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    // Lab bench surface
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, h - 54, w, 54);
    ctx.strokeStyle = '#334155';
    ctx.beginPath();
    ctx.moveTo(0, h - 54);
    ctx.lineTo(w, h - 54);
    ctx.stroke();

    if (sim === 'physics_pendulum') {
      // Retort stand + oscillating bob
      ctx.fillStyle = '#64748b';
      ctx.fillRect(140, h - 64, 150, 10);
      ctx.fillRect(180, 62, 10, h - 126);
      ctx.fillRect(180, 62, 175, 10);

      const L = 190 - Math.floor(frac * 3) * 20;
      const theta = 0.24 * Math.sin(t * 3.5);
      const px = 345;
      const py = 72;
      const bx = px + Math.sin(theta) * L;
      const by = py + Math.cos(theta) * L;

      // Dashed equilibrium line
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(34,211,238,0.35)';
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px, py + L + 25);
      ctx.stroke();
      ctx.setLineDash([]);

      // String
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(bx, by);
      ctx.stroke();

      // Brass bob
      ctx.beginPath();
      ctx.arc(bx, by, 18, 0, Math.PI * 2);
      ctx.fillStyle = '#f59e0b';
      ctx.fill();
      ctx.strokeStyle = '#fef3c7';
      ctx.stroke();

      // Live digital stopwatch HUD
      ctx.fillStyle = 'rgba(2,6,23,0.85)';
      ctx.fillRect(500, 80, 220, 120);
      ctx.strokeStyle = '#06b6d4';
      ctx.strokeRect(500, 80, 220, 120);
      ctx.fillStyle = '#22d3ee';
      ctx.font = 'bold 13px monospace';
      ctx.fillText('PENDULUM TELEMETRY', 520, 106);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '14px monospace';
      ctx.fillText(`Length L: ${(0.8 - Math.floor(frac * 3) * 0.1).toFixed(2)} m`, 520, 134);
      ctx.fillText(`Angle θ : ${(theta * (180 / Math.PI)).toFixed(1)}°`, 520, 158);
      ctx.fillText(`Period T: ${(2 * Math.PI * Math.sqrt((0.8 - Math.floor(frac * 3) * 0.1) / 9.81)).toFixed(2)} s`, 520, 182);
    } else if (sim === 'physics_ohms_law') {
      // Circuit schematic with animated electrons & meters
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3;
      ctx.strokeRect(140, 100, 480, 210);

      // Electrons flowing
      const numDots = 16;
      const currentAmp = 0.25 + ((Math.sin(t * 0.6) + 1) / 2) * 0.75;
      for (let i = 0; i < numDots; i++) {
        const p = ((i / numDots) + t * 0.12 * currentAmp) % 1;
        let ex = 140;
        let ey = 100;
        if (p < 0.35) {
          ex = 140 + (p / 0.35) * 480;
          ey = 100;
        } else if (p < 0.5) {
          ex = 620;
          ey = 100 + ((p - 0.35) / 0.15) * 210;
        } else if (p < 0.85) {
          ex = 620 - ((p - 0.5) / 0.35) * 480;
          ey = 310;
        } else {
          ex = 140;
          ey = 310 - ((p - 0.85) / 0.15) * 210;
        }
        ctx.beginPath();
        ctx.arc(ex, ey, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#facc15';
        ctx.fill();
      }

      // Resistor box
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(325, 82, 110, 36);
      ctx.strokeStyle = '#f59e0b';
      ctx.strokeRect(325, 82, 110, 36);
      ctx.fillStyle = '#fde68a';
      ctx.font = 'bold 14px monospace';
      ctx.fillText('R = 5.0 Ω', 343, 105);

      // Ammeter & Voltmeter Readouts
      ctx.fillStyle = '#020617';
      ctx.beginPath();
      ctx.arc(230, 310, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#22c55e';
      ctx.stroke();
      ctx.fillStyle = '#4ade80';
      ctx.font = 'bold 13px monospace';
      ctx.fillText(`${currentAmp.toFixed(2)}A`, 207, 315);

      ctx.fillStyle = '#020617';
      ctx.beginPath();
      ctx.arc(520, 310, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#06b6d4';
      ctx.stroke();
      ctx.fillStyle = '#22d3ee';
      ctx.fillText(`${(currentAmp * 5).toFixed(2)}V`, 497, 315);
    } else if (sim === 'physics_prism') {
      // Triangular glass prism + white light dispersing into ROYGBIV spectrum
      ctx.beginPath();
      ctx.moveTo(370, 90);
      ctx.lineTo(250, 300);
      ctx.lineTo(490, 300);
      ctx.closePath();
      ctx.fillStyle = 'rgba(148,163,184,0.18)';
      ctx.fill();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Incident beam
      const sweepY = 210 + Math.sin(t * 0.9) * 18;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(70, sweepY + 42);
      ctx.lineTo(310, 196);
      ctx.stroke();

      // Dispersed internal & emergent rainbow rays
      const spectrum = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#8b5cf6'];
      spectrum.forEach((col, i) => {
        ctx.strokeStyle = col;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(310, 196);
        ctx.lineTo(436 + i * 3, 206 + i * 6);
        ctx.lineTo(710, 225 + i * 16);
        ctx.stroke();
      });
    } else if (sim === 'chemistry_titration') {
      // Burette + drops + Conical flask endpoint colour shift
      ctx.fillStyle = '#475569';
      ctx.fillRect(190, 42, 12, h - 96);
      ctx.fillRect(190, 110, 120, 8);

      // Burette body
      ctx.fillStyle = 'rgba(226,232,240,0.15)';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.fillRect(306, 48, 22, 165);
      ctx.strokeRect(306, 48, 22, 165);

      const levelH = Math.max(20, 150 * (1 - frac * 0.82));
      ctx.fillStyle = 'rgba(56,189,248,0.65)';
      ctx.fillRect(308, 212 - levelH, 18, levelH);

      // Falling drop
      const dropY = 222 + ((t * 95) % 62);
      ctx.beginPath();
      ctx.arc(317, dropY, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#7dd3fc';
      ctx.fill();

      // Conical flask
      ctx.beginPath();
      ctx.moveTo(298, 268);
      ctx.lineTo(336, 268);
      ctx.lineTo(372, h - 62);
      ctx.lineTo(262, h - 62);
      ctx.closePath();
      // Colour transition from Methyl Orange yellow (#facc15) -> orange-pink (#fb7185) at endpoint (frac >= 0.65)
      ctx.fillStyle = frac < 0.62 ? 'rgba(250, 204, 21, 0.72)' : frac < 0.72 ? 'rgba(251, 146, 60, 0.78)' : 'rgba(244, 63, 94, 0.78)';
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.stroke();

      // Titration readout box
      ctx.fillStyle = 'rgba(2,6,23,0.88)';
      ctx.fillRect(460, 100, 250, 120);
      ctx.strokeStyle = '#22c55e';
      ctx.strokeRect(460, 100, 250, 120);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 14px monospace';
      ctx.fillText(`Burette Vol : ${(frac * 27.5).toFixed(2)} cm³`, 480, 134);
      ctx.fillText(`Endpoint    : ${frac >= 0.65 ? 'REACHED (Pink)' : 'Swirling...'}`, 480, 162);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px monospace';
      ctx.fillText('2HCl + Na₂CO₃ → 2NaCl + H₂O + CO₂', 480, 194);
    } else if (sim === 'chemistry_salt_analysis' || sim === 'biology_food_tests') {
      // 4 Colourimetric Test Tubes in rack
      const labels =
        sim === 'biology_food_tests'
          ? ['Starch (Blue-Black)', 'Glucose (Brick-Red)', 'Protein (Violet)', 'Lipid (Sudan Red)']
          : ['Cu²⁺ + NH₃', 'Fe²⁺ + NaOH', 'Fe³⁺ + NaOH', 'SO₄²⁻ + BaCl₂'];
      const colors =
        sim === 'biology_food_tests'
          ? ['#1e1b4b', '#dc2626', '#7c3aed', '#ef4444']
          : ['#1d4ed8', '#15803d', '#9a3412', '#f1f5f9'];

      labels.forEach((lbl, idx) => {
        const tx = 135 + idx * 145;
        const fillProgress = Math.min(1, Math.max(0.15, frac * 2.2 - idx * 0.28));
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(tx, 100, 48, 195, [4, 4, 24, 24]);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = colors[idx];
        ctx.beginPath();
        ctx.roundRect(tx + 3, 295 - fillProgress * 120, 42, fillProgress * 120 - 3, [2, 2, 20, 20]);
        ctx.fill();

        ctx.fillStyle = '#e2e8f0';
        ctx.font = '11px sans-serif';
        ctx.fillText(lbl, tx - 14, 322);
      });
    } else if (sim === 'chemistry_reaction_rate') {
      // Conical flask over black X disappearing as sulphur precipitates
      const opacity = Math.max(0.04, 1 - frac * 1.15);
      ctx.strokeStyle = `rgba(255,255,255,${opacity})`;
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(280, 175);
      ctx.lineTo(360, 255);
      ctx.moveTo(360, 175);
      ctx.lineTo(280, 255);
      ctx.stroke();

      // Colloidal yellow sulphur cloud increasing
      ctx.beginPath();
      ctx.arc(320, 215, 92, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(250, 204, 21, ${Math.min(0.88, frac * 0.95)})`;
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 16px monospace';
      ctx.fillText(`Turbidity: ${Math.min(100, Math.round(frac * 100))}%`, 470, 180);
      ctx.fillText(`Elapsed  : ${(t * 0.45).toFixed(1)} s`, 470, 212);
    } else if (sim === 'biology_microscopy' || sim === 'biology_osmosis') {
      // Plant cell osmotic swelling or stained onion cells
      const swell = sim === 'biology_osmosis' ? Math.sin(t * 1.2) * 14 : 0;
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 3; c++) {
          const cx = 140 + c * 170;
          const cy = 92 + r * 115;
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = 4;
          ctx.strokeRect(cx, cy, 150, 96);
          ctx.fillStyle = 'rgba(34,197,94,0.18)';
          ctx.fillRect(cx + 8 - swell * 0.3, cy + 8 - swell * 0.2, 134 + swell * 0.6, 80 + swell * 0.4);
          ctx.beginPath();
          ctx.arc(cx + 75, cy + 48, 14, 0, Math.PI * 2);
          ctx.fillStyle = '#d97706';
          ctx.fill();
        }
      }
    } else if (sim.startsWith('agri_')) {
      // Soil sedimentation cylinder (humus, clay, silt, sand)
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 3;
      ctx.strokeRect(230, 62, 110, 265);
      // Sand
      ctx.fillStyle = '#d97706';
      ctx.fillRect(233, 250, 104, 74);
      // Silt
      ctx.fillStyle = '#92400e';
      ctx.fillRect(233, 200, 104, 50);
      // Clay
      ctx.fillStyle = '#78350f';
      ctx.fillRect(233, 160, 104, 40);
      // Water + Humus
      ctx.fillStyle = 'rgba(56,189,248,0.4)';
      ctx.fillRect(233, 88, 104, 72);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(233, 82, 104, 10);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 13px monospace';
      ctx.fillText('Floating Organic Humus', 370, 92);
      ctx.fillText('Colloidal Clay (18%)', 370, 182);
      ctx.fillText('Fine Silt Fraction (24%)', 370, 228);
      ctx.fillText('Coarse & Fine Sand (58%)', 370, 286);
    } else if (sim === 'computer_logic_gates') {
      // Interactive Logic Gate simulation
      const out =
        logicGate === 'AND'
          ? logicA & logicB
          : logicGate === 'OR'
            ? logicA | logicB
            : logicGate === 'XOR'
              ? logicA ^ logicB
              : Number(!(logicA & logicB));

      // Input wires
      ctx.lineWidth = 5;
      ctx.strokeStyle = logicA ? '#22c55e' : '#475569';
      ctx.beginPath();
      ctx.moveTo(150, 145);
      ctx.lineTo(310, 145);
      ctx.stroke();

      ctx.strokeStyle = logicB ? '#22c55e' : '#475569';
      ctx.beginPath();
      ctx.moveTo(150, 235);
      ctx.lineTo(310, 235);
      ctx.stroke();

      // Gate block
      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(310, 115, 140, 150, 18);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 24px monospace';
      ctx.fillText(logicGate, 354, 198);

      // Output wire + LED
      ctx.strokeStyle = out ? '#22c55e' : '#475569';
      ctx.beginPath();
      ctx.moveTo(450, 190);
      ctx.lineTo(590, 190);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(615, 190, 26, 0, Math.PI * 2);
      ctx.fillStyle = out ? '#22c55e' : '#334155';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 14px monospace';
      ctx.fillText(`Q=${out}`, 600, 195);
    } else {
      // Computer Network Star Switch & Packet Transfer
      const nodes = [
        { x: 160, y: 100, label: 'PC-1 (.10)' },
        { x: 600, y: 100, label: 'PC-2 (.11)' },
        { x: 160, y: 290, label: 'PC-3 (.12)' },
        { x: 600, y: 290, label: 'Router (.1)' },
      ];
      nodes.forEach((n, idx) => {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(380, 195);
        ctx.lineTo(n.x, n.y);
        ctx.stroke();

        const pkt = ((t * 0.7 + idx * 0.25) % 1);
        const px = 380 + (n.x - 380) * pkt;
        const py = 195 + (n.y - 195) * pkt;
        ctx.beginPath();
        ctx.arc(px, py, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#facc15';
        ctx.fill();

        ctx.fillStyle = '#1e293b';
        ctx.fillRect(n.x - 45, n.y - 20, 90, 40);
        ctx.strokeStyle = '#64748b';
        ctx.strokeRect(n.x - 45, n.y - 20, 90, 40);
        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 11px monospace';
        ctx.fillText(n.label, n.x - 35, n.y + 4);
      });

      ctx.fillStyle = '#0ea5e9';
      ctx.fillRect(320, 170, 120, 50);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px monospace';
      ctx.fillText('8-PORT SWITCH', 332, 199);
    }

    // Bottom caption strip inside video canvas
    if (activeStep) {
      ctx.fillStyle = 'rgba(2, 6, 23, 0.84)';
      ctx.fillRect(20, h - 46, w - 40, 34);
      ctx.fillStyle = '#22d3ee';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(`STEP ${activeStepIdx + 1}: ${activeStep.heading}`, 34, h - 25);
    }
  }, [activeStep, activeStepIdx, logicA, logicB, logicGate, practical.simulationKey, progressSec]);

  return (
    <div className="bg-slate-950 rounded-xl border border-slate-800 overflow-hidden">
      <div className="relative aspect-video bg-black flex items-center justify-center">
        <canvas ref={canvasRef} width={760} height={410} className="w-full h-full object-contain" />
        {practical.simulationKey === 'biology_microscopy' && (
          <button
            type="button"
            onClick={onJumpToMicroscope}
            className="absolute top-3 right-3 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow cursor-pointer"
          >
            <Microscope className="w-3.5 h-3.5" /> Open Phone Microscope Studio
          </button>
        )}
      </div>

      {practical.simulationKey === 'computer_logic_gates' && (
        <div className="px-4 py-2.5 bg-slate-900 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-cyan-300">Interactive Circuit Inputs:</span>
            <button
              type="button"
              onClick={() => setLogicA((v) => (v ? 0 : 1))}
              className={`px-2.5 py-1 rounded font-mono font-bold cursor-pointer ${logicA ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300'}`}
            >
              A = {logicA}
            </button>
            <button
              type="button"
              onClick={() => setLogicB((v) => (v ? 0 : 1))}
              className={`px-2.5 py-1 rounded font-mono font-bold cursor-pointer ${logicB ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300'}`}
            >
              B = {logicB}
            </button>
          </div>
          <div className="flex items-center gap-1">
            {(['AND', 'OR', 'XOR', 'NAND'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setLogicGate(g)}
                className={`px-2.5 py-1 rounded font-mono font-semibold cursor-pointer ${logicGate === g ? 'bg-cyan-600 text-white' : 'bg-slate-800 text-slate-300'}`}
              >
                {g}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Video Player Controls Bar */}
      <div className="px-4 py-3 bg-slate-900 border-t border-slate-800 space-y-2 text-xs text-slate-200">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            className="w-8 h-8 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          </button>
          <span className="font-mono tabular-nums text-[11px] w-20 shrink-0">
            {formatTimeSec(progressSec)} / {formatTimeSec(totalSec)}
          </span>
          <input
            type="range"
            min={0}
            max={totalSec}
            step={0.5}
            value={progressSec}
            onChange={(e) => setProgressSec(Number(e.target.value))}
            className="flex-1 accent-cyan-500"
          />
          <button
            type="button"
            onClick={() => setSpeed((s) => (s === 1 ? 1.5 : s === 1.5 ? 0.75 : 1))}
            className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 font-mono cursor-pointer"
          >
            {speed}x
          </button>
          <button
            type="button"
            onClick={() => setVoiceEnabled((v) => !v)}
            className={`px-2.5 py-1 rounded inline-flex items-center gap-1 cursor-pointer ${
              voiceEnabled ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300'
            }`}
            title="Toggle spoken step-by-step tutorial narration"
          >
            {voiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            Voice Guide
          </button>
        </div>

        {/* Synchronized Chapter Markers */}
        {practical.steps.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {practical.steps.map((st, idx) => (
              <button
                key={`${st.heading}-${idx}`}
                type="button"
                onClick={() => {
                  setProgressSec(st.timestampSec);
                  setPlaying(true);
                }}
                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                  idx === activeStepIdx
                    ? 'bg-cyan-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {formatTimeSec(st.timestampSec)} · {st.heading}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// Authenticated Video Attachment Streamer using Bearer token -> Blob URL
function AuthenticatedVideoAttachment({ attachmentId, schoolId }: { attachmentId: number; schoolId: number }) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setErr(null);

    authFetch(`/api/sms/attachments/${attachmentId}/download`, {
      headers: { 'x-school-id': String(schoolId) },
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('Unable to stream practical video.');
        const blob = await res.blob();
        createdUrl = URL.createObjectURL(blob);
        if (active) setBlobUrl(createdUrl);
      })
      .catch((e) => {
        if (active) setErr(e instanceof Error ? e.message : 'Video failed to load');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [attachmentId, schoolId]);

  if (loading) {
    return (
      <div className="aspect-video bg-slate-950 rounded-xl flex items-center justify-center text-slate-300 text-xs gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading laboratory video...
      </div>
    );
  }
  if (err || !blobUrl) {
    return (
      <div className="aspect-video bg-slate-950 rounded-xl flex items-center justify-center text-rose-400 text-xs p-4 text-center">
        {err || 'Video unavailable'}
      </div>
    );
  }
  return <video src={blobUrl} controls playsInline className="w-full aspect-video rounded-xl bg-black" />;
}

export function SciencePracticalsLabView({ schoolId, user, notify, showConfirm, initialTab }: ScienceLabProps) {
  const [studioTab, setStudioTab] = useState<'tutorials' | 'microscope' | 'projector'>(initialTab || 'tutorials');
  useEffect(() => {
    if (initialTab) {
      setStudioTab(initialTab);
    }
  }, [initialTab]);
  const [subjectFilter, setSubjectFilter] = useState<string>('All');
  const [searchText, setSearchText] = useState('');
  const [loading, setLoading] = useState(true);

  const [practicals, setPracticals] = useState<SciencePracticalRecord[]>([]);
  const [logs, setLogs] = useState<PracticalLabLogRecord[]>([]);
  const [specimens, setSpecimens] = useState<MicroscopeSpecimenRecord[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  // Student / Teacher Lab Notebook state
  const [readingsText, setReadingsText] = useState('');
  const [obsText, setObsText] = useState('');
  const [concText, setConcText] = useState('');
  const [savingLog, setSavingLog] = useState(false);

  // Teacher / Admin Create Video Practical Modal
  const [showCreate, setShowCreate] = useState(false);
  const [newSubject, setNewSubject] = useState<string>('Physics');
  const [newClassLevel, setNewClassLevel] = useState('SS1–SS3');
  const [newTitle, setNewTitle] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [newDuration, setNewDuration] = useState(12);
  const [newVideoType, setNewVideoType] = useState<'interactive' | 'upload' | 'embed'>('embed');
  const [newVideoUrl, setNewVideoUrl] = useState('');
  const [newApparatus, setNewApparatus] = useState('');
  const [newStepsText, setNewStepsText] = useState('');
  const [newExpectedObs, setNewExpectedObs] = useState('');
  const [newSafety, setNewSafety] = useState('');
  const [uploadedAttachmentId, setUploadedAttachmentId] = useState<number | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [creatingPractical, setCreatingPractical] = useState(false);

  const canManagePracticals =
    !user.studentId && (user.schoolRole === 'SUPER_ADMIN' || user.permissions?.includes('teach') || user.permissions?.includes('settings'));

  const loadLabData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/sms/practicals', { headers: { 'x-school-id': String(schoolId) } });
      if (!res.ok) throw new Error('Failed to load Science Practicals');
      const d = (await res.json()) as {
        practicals?: SciencePracticalRecord[];
        logs?: PracticalLabLogRecord[];
        specimens?: MicroscopeSpecimenRecord[];
      };
      const list = d.practicals ?? [];
      setPracticals(list);
      setLogs(d.logs ?? []);
      setSpecimens(d.specimens ?? []);
      setSelectedId((curr) => (curr && list.some((p) => p.id === curr) ? curr : list[0]?.id ?? null));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load Science Practicals', 'error');
    } finally {
      setLoading(false);
    }
  }, [schoolId, notify]);

  useEffect(() => {
    void loadLabData();
  }, [loadLabData]);

  const filteredPracticals = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return practicals.filter((p) => {
      if (subjectFilter !== 'All' && p.subjectName !== subjectFilter) return false;
      if (q && !p.title.toLowerCase().includes(q) && !p.summary.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [practicals, subjectFilter, searchText]);

  const activePractical = useMemo(
    () => filteredPracticals.find((p) => p.id === selectedId) || filteredPracticals[0] || null,
    [filteredPracticals, selectedId],
  );

  // Pre-fill starter reading template when changing selected practical
  useEffect(() => {
    if (!activePractical) return;
    const starter = STARTER_SCIENCE_PRACTICALS.find((s) => s.simulationKey === activePractical.simulationKey);
    if (starter && starter.defaultReadings.length > 0) {
      setReadingsText(starter.defaultReadings.map((r) => `${r.label}: ${r.value}`).join('\n'));
    } else {
      setReadingsText('');
    }
    setObsText('');
    setConcText('');
  }, [activePractical]);

  const activePracticalLogs = useMemo(
    () => (activePractical ? logs.filter((l) => l.practicalId === activePractical.id) : []),
    [logs, activePractical],
  );

  const handleVideoFileUpload = async (file: File) => {
    setUploadingVideo(true);
    try {
      const fd = new FormData();
      fd.append('video', file);
      const res = await authFetch('/api/sms/practicals/upload-video', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: fd,
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Video upload failed');
      setUploadedAttachmentId(d.attachmentId);
      setUploadedFileName(d.fileName);
      notify('Practical video uploaded cleanly.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to upload video', 'error');
    } finally {
      setUploadingVideo(false);
    }
  };

  const handleCreatePractical = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      notify('Enter a practical title.', 'error');
      return;
    }
    setCreatingPractical(true);
    try {
      const apparatus = newApparatus
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const steps = newStepsText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line, idx) => {
          const [headingPart, detailPart] = line.includes('|') ? line.split('|') : [`Step ${idx + 1}`, line];
          return {
            timestampSec: idx * 25,
            heading: headingPart.trim(),
            detail: (detailPart || headingPart).trim(),
          };
        });

      const res = await authFetch('/api/sms/practicals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          subjectName: newSubject,
          classLevel: newClassLevel,
          title: newTitle.trim(),
          summary: newSummary.trim(),
          durationMinutes: newDuration,
          videoType: newVideoType,
          videoUrl: newVideoUrl.trim(),
          attachmentId: uploadedAttachmentId,
          apparatus,
          steps,
          expectedObservation: newExpectedObs.trim(),
          safetyNotes: newSafety.trim(),
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Failed to save practical');
      notify('Video practical tutorial published.', 'success');
      setShowCreate(false);
      setNewTitle('');
      setNewSummary('');
      setNewVideoUrl('');
      setNewApparatus('');
      setNewStepsText('');
      setUploadedAttachmentId(null);
      setUploadedFileName('');
      await loadLabData();
      if (d.practical?.id) setSelectedId(d.practical.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create practical', 'error');
    } finally {
      setCreatingPractical(false);
    }
  };

  const handleDeletePractical = async (id: number) => {
    const ok = await showConfirm('Delete Practical Tutorial', 'Remove this practical video tutorial from the school library?');
    if (!ok) return;
    try {
      const res = await authFetch(`/api/sms/practicals/${id}`, {
        method: 'DELETE',
        headers: { 'x-school-id': String(schoolId) },
      });
      if (!res.ok) throw new Error('Failed to delete tutorial');
      notify('Practical removed.', 'success');
      await loadLabData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const handleSaveLabLog = async (e: FormEvent) => {
    e.preventDefault();
    if (!activePractical) return;
    const readings = readingsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const idx = line.indexOf(':');
        return idx > 0
          ? { label: line.slice(0, idx).trim(), value: line.slice(idx + 1).trim() }
          : { label: 'Reading', value: line };
      });
    setSavingLog(true);
    try {
      const res = await authFetch(`/api/sms/practicals/${activePractical.id}/logs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          readings,
          observations: obsText.trim(),
          conclusion: concText.trim(),
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Failed to save lab log');
      notify('Practical lab notebook saved.', 'success');
      setObsText('');
      setConcText('');
      await loadLabData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save lab log', 'error');
    } finally {
      setSavingLog(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Unified Science Lab & Microscope Header */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Science Practicals &amp; Digital Microscope Studio
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Video laboratory tutorials for Physics, Chemistry, Biology, Agricultural Science &amp; Computer Studies · Live Phone Camera Microscope
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setStudioTab('tutorials')}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                studioTab === 'tutorials'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              <Video className="w-3.5 h-3.5" /> Video Practical Tutorials
            </button>
            <button
              type="button"
              onClick={() => setStudioTab('microscope')}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                studioTab === 'microscope'
                  ? 'bg-cyan-700 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              <Microscope className="w-3.5 h-3.5" /> Phone Camera Microscope
            </button>
            <button
              type="button"
              onClick={() => setStudioTab('projector')}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                studioTab === 'projector'
                  ? 'bg-emerald-700 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              <Cast className="w-3.5 h-3.5" /> Phone Camera Projector
            </button>
          </div>

          {canManagePracticals && studioTab === 'tutorials' && (
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="px-4 py-2 rounded-lg bg-[#1b6b44] hover:opacity-95 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add Practical Video
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading laboratory practicals &amp; specimens...
        </div>
      ) : studioTab === 'microscope' ? (
        <PhoneMicroscopeStudio
          schoolId={schoolId}
          user={user}
          specimens={specimens}
          onSpecimensChanged={loadLabData}
          notify={notify}
          showConfirm={showConfirm}
        />
      ) : studioTab === 'projector' ? (
        <PhoneCameraProjector schoolId={schoolId} user={user} notify={notify} showConfirm={showConfirm} />
      ) : (
        <div className="space-y-5">
          {/* Teacher / Admin Create Practical Modal Panel */}
          {showCreate && canManagePracticals && (
            <form
              onSubmit={handleCreatePractical}
              className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Publish New Video Practical Tutorial</h3>
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Close
                </button>
              </div>

              <div className="grid sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Subject *</label>
                  <select
                    value={newSubject}
                    onChange={(e) => setNewSubject(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {PRACTICAL_SUBJECTS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Class Level</label>
                  <input
                    value={newClassLevel}
                    onChange={(e) => setNewClassLevel(e.target.value)}
                    placeholder="SS1–SS3"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Duration (mins)</label>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={newDuration}
                    onChange={(e) => setNewDuration(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Video Source</label>
                  <select
                    value={newVideoType}
                    onChange={(e) => setNewVideoType(e.target.value as 'interactive' | 'upload' | 'embed')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="embed">YouTube / Vimeo Video URL</option>
                    <option value="upload">Upload MP4 / WebM Video</option>
                    <option value="interactive">Guided Step Lab Player</option>
                  </select>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Practical Title *</label>
                  <input
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="e.g., Determination of Focal Length of Convex Lens"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>

                {newVideoType === 'embed' && (
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">YouTube or Vimeo HTTPS URL *</label>
                    <input
                      required
                      value={newVideoUrl}
                      onChange={(e) => setNewVideoUrl(e.target.value)}
                      placeholder="https://www.youtube.com/watch?v=..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                )}

                {newVideoType === 'upload' && (
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Upload Practical Video (MP4/WebM, max 60 MB)</label>
                    <div className="flex items-center gap-2">
                      <label className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 cursor-pointer inline-flex items-center gap-1.5 font-semibold">
                        <Upload className="w-3.5 h-3.5" />
                        {uploadingVideo ? 'Uploading...' : uploadedFileName ? uploadedFileName : 'Choose Video File'}
                        <input
                          type="file"
                          accept="video/mp4,video/webm,video/ogg"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleVideoFileUpload(f);
                          }}
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Practical Objective Summary</label>
                <input
                  value={newSummary}
                  onChange={(e) => setNewSummary(e.target.value)}
                  placeholder="Aim and scientific principle covered in this practical"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Apparatus List (one per line)</label>
                  <textarea
                    rows={3}
                    value={newApparatus}
                    onChange={(e) => setNewApparatus(e.target.value)}
                    placeholder={'Convex lens\nOptical bench\nIlluminated object & screen'}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                    Procedure Steps (Title | Instruction per line)
                  </label>
                  <textarea
                    rows={3}
                    value={newStepsText}
                    onChange={(e) => setNewStepsText(e.target.value)}
                    placeholder={'Mount Lens | Place lens at 25 cm from illuminated cross-wire\nFocus Screen | Adjust screen until sharp inverted image forms'}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Expected Observation</label>
                  <input
                    value={newExpectedObs}
                    onChange={(e) => setNewExpectedObs(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Lab Safety Precautions</label>
                  <input
                    value={newSafety}
                    onChange={(e) => setNewSafety(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingPractical || uploadingVideo}
                  className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {creatingPractical ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  Publish Tutorial
                </button>
              </div>
            </form>
          )}

          {/* Subject Filter Ribbon */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
              {['All', ...PRACTICAL_SUBJECTS].map((subj) => (
                <button
                  key={subj}
                  type="button"
                  onClick={() => setSubjectFilter(subj)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    subjectFilter === subj
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  {subj === 'All' ? 'All Subjects' : subj}
                </button>
              ))}
            </div>

            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search practical experiments..."
              className="w-64 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
          </div>

          {/* Two-Column Lab Stage: Left Experiment Playlist + Right Video Tutorial & Notebook */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Practical Catalog */}
            <div className="lg:col-span-4 space-y-2 max-h-[820px] overflow-y-auto pr-1">
              {filteredPracticals.length === 0 ? (
                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-center text-xs text-slate-500">
                  No practical tutorials match this filter.
                </div>
              ) : (
                filteredPracticals.map((p) => {
                  const Icon = SUBJECT_ICONS[p.subjectName] || FlaskConical;
                  const active = activePractical?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedId(p.id)}
                      className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-cyan-950/60 dark:border-cyan-600'
                          : 'bg-white dark:bg-[#111827] border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className={`text-[11px] font-medium flex items-center gap-1.5 ${active ? 'text-cyan-300' : 'text-slate-500 dark:text-slate-400'}`}>
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span>{p.subjectName}</span>
                            <span aria-hidden="true">·</span>
                            <span>{p.classLevel}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{p.durationMinutes}m</span>
                          </div>
                          <p className={`mt-1 text-sm font-bold leading-snug ${active ? 'text-white' : 'text-slate-900 dark:text-white'}`}>
                            {p.title}
                          </p>
                          <p className={`mt-1 text-xs line-clamp-2 ${active ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'}`}>
                            {p.summary}
                          </p>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Right Active Video Player, Apparatus & Lab Notebook */}
            <div className="lg:col-span-8 space-y-5">
              {activePractical ? (
                <>
                  {/* Video Player Section */}
                  {activePractical.videoType === 'upload' && activePractical.attachmentId ? (
                    <AuthenticatedVideoAttachment attachmentId={activePractical.attachmentId} schoolId={schoolId} />
                  ) : activePractical.videoType === 'embed' && activePractical.videoUrl ? (
                    <div className="bg-black rounded-xl overflow-hidden border border-slate-800 aspect-video">
                      <iframe
                        src={activePractical.videoUrl}
                        title={activePractical.title}
                        className="w-full h-full"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                        referrerPolicy="strict-origin-when-cross-origin"
                      />
                    </div>
                  ) : (
                    <InteractiveLabVideoPlayer
                      practical={activePractical}
                      onJumpToMicroscope={() => setStudioTab('microscope')}
                    />
                  )}

                  {/* Details, Apparatus & Safety */}
                  <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
                      <div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {activePractical.subjectName} · {activePractical.classLevel} · Prepared by {activePractical.createdByName || 'Science Department'}
                        </div>
                        <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">{activePractical.title}</h3>
                        <p className="text-slate-600 dark:text-slate-300 mt-1">{activePractical.summary}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {activePractical.subjectName === 'Biology' && (
                          <button
                            type="button"
                            onClick={() => setStudioTab('microscope')}
                            className="px-3 py-1.5 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Microscope className="w-3.5 h-3.5" /> Launch Microscope
                          </button>
                        )}
                        {canManagePracticals && (
                          <button
                            type="button"
                            onClick={() => void handleDeletePractical(activePractical.id)}
                            className="px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Remove
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid md:grid-cols-2 gap-4">
                      <div>
                        <h4 className="font-bold text-slate-900 dark:text-white mb-2 flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5 text-[#1b6b44]" /> Required Apparatus &amp; Reagents
                        </h4>
                        <ul className="space-y-1.5 text-slate-700 dark:text-slate-300 list-disc pl-4">
                          {activePractical.apparatus.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>

                      <div className="space-y-3">
                        {activePractical.expectedObservation && (
                          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
                            <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 mb-1">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Expected Observation &amp; Result
                            </p>
                            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{activePractical.expectedObservation}</p>
                          </div>
                        )}
                        {activePractical.safetyNotes && (
                          <div className="p-3 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60">
                            <p className="font-bold text-amber-900 dark:text-amber-300 flex items-center gap-1.5 mb-1">
                              <AlertTriangle className="w-3.5 h-3.5" /> Laboratory Safety Note
                            </p>
                            <p className="text-amber-900 dark:text-amber-200 leading-relaxed">{activePractical.safetyNotes}</p>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Full Step-by-Step Procedure */}
                    {activePractical.steps.length > 0 && (
                      <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                        <h4 className="font-bold text-slate-900 dark:text-white mb-2.5">Step-by-Step Practical Procedure</h4>
                        <div className="space-y-2">
                          {activePractical.steps.map((st, idx) => (
                            <div
                              key={idx}
                              className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-start gap-3"
                            >
                              <span className="font-mono tabular-nums font-bold text-cyan-700 dark:text-cyan-400 shrink-0">
                                {String(idx + 1).padStart(2, '0')}.
                              </span>
                              <div>
                                <p className="font-bold text-slate-900 dark:text-white">{st.heading}</p>
                                <p className="text-slate-600 dark:text-slate-300 mt-0.5">{st.detail}</p>
                                {st.caution && (
                                  <p className="text-amber-700 dark:text-amber-300 mt-1 font-medium">Precaution: {st.caution}</p>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Practical Lab Notebook & Observation Submission */}
                  <form
                    onSubmit={handleSaveLabLog}
                    className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs"
                  >
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <ClipboardCheck className="w-4 h-4 text-[#1b6b44]" /> Practical Lab Notebook &amp; Readings
                    </h4>

                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Experimental Readings / Measurements (Label: Value per line)
                      </label>
                      <textarea
                        rows={3}
                        value={readingsText}
                        onChange={(e) => setReadingsText(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-slate-900 dark:text-white"
                      />
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Observations *</label>
                        <textarea
                          rows={2}
                          required
                          value={obsText}
                          onChange={(e) => setObsText(e.target.value)}
                          placeholder="Record colour changes, oscillations, precipitates, or measurements observed..."
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Conclusion / Inference *</label>
                        <textarea
                          rows={2}
                          required
                          value={concText}
                          onChange={(e) => setConcText(e.target.value)}
                          placeholder="State the final deduction or calculated constant..."
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={savingLog}
                        className="px-4 py-2 rounded-lg bg-[#1b6b44] hover:opacity-95 text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        {savingLog ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                        Save Lab Entry
                      </button>
                    </div>

                    {activePracticalLogs.length > 0 && (
                      <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                        <p className="font-bold text-slate-900 dark:text-white">
                          Recorded Lab Entries ({activePracticalLogs.length})
                        </p>
                        <div className="space-y-2 max-h-60 overflow-y-auto">
                          {activePracticalLogs.map((l) => (
                            <div
                              key={l.id}
                              className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-1"
                            >
                              <div className="flex items-center justify-between text-[11px] text-slate-500">
                                <span className="font-semibold text-slate-800 dark:text-slate-200">
                                  {l.actorName} ({l.actorRole})
                                </span>
                                <span className="font-mono tabular-nums">
                                  {l.createdAt ? new Date(l.createdAt).toLocaleDateString() : ''}
                                </span>
                              </div>
                              {l.readings.length > 0 && (
                                <p className="font-mono text-[11px] text-cyan-700 dark:text-cyan-300">
                                  {l.readings.map((r) => `${r.label}: ${r.value}`).join(' | ')}
                                </p>
                              )}
                              <p className="text-slate-700 dark:text-slate-300">
                                <strong>Observation:</strong> {l.observations}
                              </p>
                              <p className="text-slate-700 dark:text-slate-300">
                                <strong>Conclusion:</strong> {l.conclusion}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </form>
                </>
              ) : (
                <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
                  Select a practical tutorial from the left panel to begin.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
