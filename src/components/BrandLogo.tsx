import React from 'react';
import { motion } from 'motion/react';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  animated?: boolean;
  className?: string;
}

const SIZE_MAP = {
  sm: {
    icon: 30,
    text: 'text-[15px] sm:text-base',
    gap: 'gap-2.5',
  },
  md: {
    icon: 38,
    text: 'text-lg sm:text-xl',
    gap: 'gap-3',
  },
  lg: {
    icon: 54,
    text: 'text-2xl sm:text-[26px]',
    gap: 'gap-3.5',
  },
} as const;

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 'sm',
  animated = true,
  className = '',
}) => {
  const cfg = SIZE_MAP[size];
  const uid = React.useId().replace(/:/g, '');

  return (
    <motion.span
      className={`group inline-flex items-center ${cfg.gap} select-none whitespace-nowrap shrink-0 ${className}`}
      whileHover={animated ? { scale: 1.025 } : undefined}
      whileTap={animated ? { scale: 0.975 } : undefined}
      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
    >
      {/* 4D Geometric Harmonic Prism Emblem */}
      <span
        className="relative inline-flex items-center justify-center shrink-0"
        style={{ width: cfg.icon, height: cfg.icon }}
        aria-hidden="true"
      >
        <svg
          width={cfg.icon}
          height={cfg.icon}
          viewBox="0 0 64 64"
          fill="none"
          className="overflow-visible block"
        >
          <defs>
            <linearGradient id={`p4d_frame_${uid}`} x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FCD34D" />
              <stop offset="50%" stopColor="#F59E0B" />
              <stop offset="100%" stopColor="#10B981" />
            </linearGradient>
            <linearGradient id={`p4d_wave_${uid}`} x1="14" y1="42" x2="50" y2="18" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#F59E0B" />
              <stop offset="52%" stopColor="#FBBF24" />
              <stop offset="100%" stopColor="#34D399" />
            </linearGradient>
            <radialGradient id={`p4d_glow_${uid}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.28" />
              <stop offset="65%" stopColor="#10B981" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#0B0F17" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Subtle ambient radial core glow */}
          <circle cx="32" cy="32" r="29" fill={`url(#p4d_glow_${uid})`} />

          {/* Outer 4D rotating hexagonal lattice */}
          <g className={animated ? 'pola4d-orbit-cw' : undefined}>
            <polygon
              points="32,5 55,18.5 55,45.5 32,59 9,45.5 9,18.5"
              stroke={`url(#p4d_frame_${uid})`}
              strokeWidth="2.4"
              strokeLinejoin="round"
              fill="#0F172A"
              fillOpacity="0.72"
            />
            <circle cx="32" cy="5" r="2" fill="#FCD34D" />
            <circle cx="55" cy="45.5" r="2" fill="#34D399" />
            <circle cx="9" cy="45.5" r="2" fill="#F59E0B" />
          </g>

          {/* Counter-rotating inner 4D diamond wire */}
          <g className={animated ? 'pola4d-orbit-ccw' : undefined}>
            <polygon
              points="32,12 52,32 32,52 12,32"
              stroke="#38BDF8"
              strokeOpacity="0.4"
              strokeWidth="1.4"
              strokeDasharray="4 3"
              strokeLinejoin="round"
            />
          </g>

          {/* 4-Point Harmonic / Breakout Zigzag Path */}
          <polyline
            points="16,40 24.5,24.5 32,37.5 41,20.5 48.5,26"
            stroke="#0B0F17"
            strokeWidth="5.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.75"
          />
          <polyline
            points="16,40 24.5,24.5 32,37.5 41,20.5 48.5,26"
            stroke={`url(#p4d_wave_${uid})`}
            strokeWidth="3.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={animated ? 'pola4d-wave-path' : undefined}
          />

          {/* Harmonic Vertex Nodes */}
          <circle
            cx="24.5"
            cy="24.5"
            r="2.5"
            fill="#FCD34D"
            className={animated ? 'pola4d-node-1' : undefined}
          />
          <circle
            cx="32"
            cy="37.5"
            r="2.5"
            fill="#F59E0B"
            className={animated ? 'pola4d-node-2' : undefined}
          />
          <circle
            cx="41"
            cy="20.5"
            r="2.8"
            fill="#34D399"
            className={animated ? 'pola4d-node-3' : undefined}
          />
        </svg>
      </span>

      {/* Crisp Single-Line Stylized Wordmark */}
      <span className={`font-display font-bold tracking-tight leading-none ${cfg.text}`}>
        <span className="pola4d-wordmark-gradient">POLA4D</span>
        <span className="text-slate-500 mx-[1.5px]">-</span>
        <span className="text-slate-100 group-hover:text-white transition-colors">BTC</span>
        <span className="text-amber-400 group-hover:text-amber-300 transition-colors">MT5</span>
      </span>
    </motion.span>
  );
};
